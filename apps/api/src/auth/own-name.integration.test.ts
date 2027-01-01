// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own name against the test database, in the full API: empty until
// they give it, changed by them alone, and recorded without the name.

import { randomBytes } from 'node:crypto';

import type { OwnName } from '@pixel-scientists/domain/auth';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { connectionSettings, withClient } from '../../../../packages/db/test/connect.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  testSlug,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { buildApp } from '../app.ts';
import { Secret } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { newToken } from './cookies.ts';
import { createAuth, loadAuthSettings, type Auth } from './index.ts';
import { hashPassword } from './passwords.ts';

const CONSOLE = 'https://console.example.org';
const PORTAL = 'https://apply.example.org';
const PASSWORD = 'a long synthetic passphrase';
const NAME = '/api/auth/account/name';

let app: FastifyInstance;
let auth: Auth;
let database: ApiDatabase;
let tenant: TestTenant;

interface Applicant {
  readonly userId: string;
  readonly membership: string;
  readonly token: string;
}

const call = (method: 'GET' | 'POST', url: string, token?: string, payload?: object) =>
  app.inject({
    method,
    url,
    remoteAddress: `10.${[...randomBytes(3)].join('.')}`,
    headers: {
      host: 'apply.example.org',
      ...(method === 'GET' ? {} : { origin: PORTAL }),
      ...(token === undefined ? {} : { cookie: `__Host-tps_portal_session=${token}` }),
    },
    ...(payload === undefined ? {} : { payload }),
  });

/** Someone signed in to the portal, who needs no second factor. */
async function anApplicant(): Promise<Applicant> {
  const email = `${testSlug()}@example.test`;
  const hash = await hashPassword(PASSWORD);
  const userId = await withClient('app_auth', async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'INSERT INTO auth."user" (email, email_verified) VALUES ($1, true) RETURNING id',
      [email],
    );
    const id = rows[0]?.id ?? '';
    await client.query(
      `INSERT INTO auth.account (user_id, account_id, provider_id, password)
       VALUES ($1::uuid, $1::text, 'credential', $2)`,
      [id, hash],
    );
    return id;
  });
  const membership = await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.membership', {
      tenant_id: tenant.id,
      user_id: userId,
      roles: ['applicant'],
    }),
  );
  const signedIn = await app.inject({
    method: 'POST',
    url: `/api/auth/tenants/${tenant.slug}/sign-in`,
    headers: { host: 'apply.example.org', origin: PORTAL },
    payload: { email, password: PASSWORD },
  });
  const cookie = /^__Host-tps_portal_session=([^;]*);/.exec(
    String(signedIn.headers['set-cookie']),
  )?.[1];
  if (cookie === undefined) throw new Error(signedIn.body);
  return { userId, membership, token: cookie };
}

const ok = (response: LightMyRequestResponse): LightMyRequestResponse => {
  expect(response.statusCode, response.body).toBe(200);
  return response;
};
const nameOf = async (of: Applicant) => ok(await call('GET', NAME, of.token)).json<OwnName>();
const change = (of: Applicant, body: object) => call('POST', NAME, of.token, body);

beforeAll(async () => {
  const api = connectionSettings('app_api');
  const settings = loadAuthSettings({
    TPS_DEV: '1',
    TPS_DB_HOST: api.host,
    TPS_AUTH_SECRET: newToken(),
    TPS_DB_APP_AUTH_PASSWORD: connectionSettings('app_auth').password,
    TPS_CONSOLE_ORIGIN: CONSOLE,
    TPS_PORTAL_ORIGIN: PORTAL,
  });
  const logger = createLogger({ level: 'silent' });
  const connection = {
    host: api.host,
    port: api.port,
    database: api.database,
    password: new Secret(api.password),
  };
  auth = createAuth(settings, {
    database: connection,
    log: logger,
    commonPasswords: new Set(['synthetic common password']),
  });
  database = openDatabase(connection, logger);
  const modules = composeModules({
    publicTenants: database.publicTenants,
    database,
    mail: { portalOrigin: PORTAL } as never,
    agents: { consoleBase: CONSOLE, accessLostSince: (...args) => auth.accessLostSince(...args) },
  });
  app = await buildApp({
    logger,
    checkDatabase: () => Promise.resolve(),
    auth,
    inTenant: database.inTenant,
    routes: modules.routes,
    resolvers: modules.resolvers,
  });
  tenant = await createTestTenant();
}, 60_000);

afterAll(async () => {
  await app.close();
  await auth.close();
  await database.close();
});

describe('a member’s own name', { timeout: 60_000 }, () => {
  it('is empty at first, theirs to give, and recorded without the name itself', async () => {
    const someone = await anApplicant();
    const other = await anApplicant();
    expect(await nameOf(someone)).toEqual({ givenName: null, familyName: null });

    const given = { givenName: 'Mary', familyName: 'Somerville' };
    expect(
      ok(await change(someone, { givenName: ' Mary ', familyName: 'Somerville' })).json(),
    ).toEqual(given);
    expect(await nameOf(someone)).toEqual(given);
    // The same again is no change, so nothing more is recorded.
    ok(await change(someone, given));
    expect(await nameOf(other)).toEqual({ givenName: null, familyName: null });

    const recorded = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ all: string }>(
        `SELECT e::text AS all FROM app.audit_event e
          WHERE action = 'party.person.updated' AND actor_id = $1`,
        [someone.membership],
      );
      return rows;
    });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.all).toContain('party.person.given_name');
    expect(recorded[0]?.all).not.toContain('Somerville');

    // What it said before is kept for staff, as for a change made anywhere else.
    ok(await change(someone, { ...given, familyName: 'Greig' }));
    const kept = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ old_value: string | null; new_value: string }>(
        `SELECT old_value, new_value FROM party.value_history
          WHERE changed_by = $1 AND field_id = 'person.family_name' ORDER BY changed_at`,
        [someone.membership],
      );
      return rows;
    });
    expect(kept).toEqual([
      { old_value: null, new_value: 'Somerville' },
      { old_value: 'Somerville', new_value: 'Greig' },
    ]);
  });

  it('needs both parts, and somebody signed in', async () => {
    const someone = await anApplicant();
    for (const body of [{ givenName: 'Mary' }, { givenName: '  ', familyName: 'Somerville' }]) {
      expect((await change(someone, body)).statusCode).toBe(400);
    }
    expect((await call('GET', NAME)).statusCode).toBe(401);
    expect(await nameOf(someone)).toEqual({ givenName: null, familyName: null });
  });
});
