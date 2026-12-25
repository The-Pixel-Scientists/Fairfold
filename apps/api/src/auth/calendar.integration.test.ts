// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own calendar link against the test database (ADR 0093), in the
// full API: made, replaced and stopped by its member alone, its address said
// once and its secret kept as a hash, and gone once their sessions are ended
// everywhere. What it holds is ../../test/calendar-link.integration.test.ts.

import { randomBytes, randomUUID } from 'node:crypto';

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
const LINK = '/api/auth/account/calendar';

let app: FastifyInstance;
let auth: Auth;
let database: ApiDatabase;
let tenant: TestTenant;

interface Applicant {
  readonly userId: string;
  readonly membership: string;
  readonly token: string;
}

const call = (method: 'GET' | 'POST' | 'DELETE', url: string, token?: string) =>
  app.inject({
    method,
    url,
    remoteAddress: `10.${[...randomBytes(3)].join('.')}`,
    headers: {
      host: 'apply.example.org',
      ...(method === 'GET' ? {} : { origin: PORTAL }),
      ...(token === undefined ? {} : { cookie: `__Host-tps_portal_session=${token}` }),
    },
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

interface Made {
  readonly address: string;
  readonly link: { readonly madeAt: string; readonly readAt: string | null };
}

const ok = (response: LightMyRequestResponse): LightMyRequestResponse => {
  expect(response.statusCode, response.body).toBe(200);
  return response;
};
const make = async (of: Applicant) => ok(await call('POST', LINK, of.token)).json<Made>();
const linkOf = async (of: Applicant) =>
  ok(await call('GET', LINK, of.token)).json<{ link: Made['link'] | null }>().link;

/** What a calendar app gets, which sends no cookie. */
const readAt = async (address: string) => {
  const { pathname, search } = new URL(address);
  return (await call('GET', `${pathname}${search}`)).statusCode;
};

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

describe('a calendar link', { timeout: 60_000 }, () => {
  it('says its address once, keeps only a hash, and is recorded without either', async () => {
    const someone = await anApplicant();
    expect(await linkOf(someone)).toBeNull();
    const { address, link } = await make(someone);
    expect(address).toMatch(
      /^https:\/\/apply\.example\.org\/api\/public\/calendar\?key=fcd_[\w-]{64}$/,
    );
    expect(await linkOf(someone)).toEqual(link);
    expect(await readAt(address)).toBe(200);
    expect((await linkOf(someone))?.readAt).not.toBeNull();

    const key = new URL(address).searchParams.get('key') ?? '';
    const kept = await asMigratorIn(tenant.id, async (client) => {
      const { rows: feeds } = await client.query<{ all: string }>(
        'SELECT f::text AS all FROM app.calendar_feed f WHERE membership_id = $1',
        [someone.membership],
      );
      const { rows: events } = await client.query<{ action: string; changes: unknown }>(
        "SELECT action, changes FROM app.audit_event WHERE actor_id = $1 AND action LIKE 'platform.calendar%'",
        [someone.membership],
      );
      return { feeds, events };
    });
    expect(kept.feeds).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toContain(key.slice(4));
    expect(kept.events.map(({ action }) => action)).toEqual(['platform.calendar_feed.made']);
  });

  it('is one at a time: making another, or stopping it, ends the one before', async () => {
    const someone = await anApplicant();
    const first = await make(someone);
    const second = await make(someone);
    expect(await readAt(first.address)).toBe(404);
    expect(await readAt(second.address)).toBe(200);
    expect((await call('DELETE', LINK, someone.token)).statusCode).toBe(204);
    expect(await readAt(second.address)).toBe(404);
    expect(await linkOf(someone)).toBeNull();
    // Stopping what has stopped already changes nothing.
    expect((await call('DELETE', LINK, someone.token)).statusCode).toBe(204);
  });

  it("is its member's alone", async () => {
    const [someone, other] = [await anApplicant(), await anApplicant()];
    const { address } = await make(someone);
    expect(await linkOf(other)).toBeNull();
    expect((await call('DELETE', LINK, other.token)).statusCode).toBe(204);
    expect(await readAt(address)).toBe(200);
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      expect((await call(method, LINK)).statusCode).toBe(401);
    }
  });

  it('ends when their sessions are ended everywhere', async () => {
    const someone = await anApplicant();
    const { address } = await make(someone);
    await auth.revokeSessions({ userId: someone.userId, requestId: randomUUID() });
    expect(await readAt(address)).toBe(404);
  });
});
