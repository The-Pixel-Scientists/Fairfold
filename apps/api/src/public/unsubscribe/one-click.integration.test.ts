// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A mailbox provider's one-click unsubscribe through the real auth guard
// (RFC 8058, ADR 0033), against the test database: a POST with no Origin
// unsubscribes once, and the guard still refuses the same POST from a
// foreign origin, so only the route's signed token and the exemption let it in.

import { randomBytes } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { connectionSettings } from '../../../../../packages/db/test/connect.ts';
import { addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { buildApp } from '../../app.ts';
import { createAuth, loadAuthSettings, type Auth } from '../../auth/index.ts';
import { Secret } from '../../config.ts';
import { openDatabase, type ApiDatabase } from '../../database.ts';
import { signUnsubscribeToken, unsubscribeKeys } from '../../email/unsubscribe-token.ts';
import { createLogger } from '../../logger.ts';
import { composeModules } from '../../modules.ts';

// Each request runs a statement on a connection shared with other lanes.
vi.setConfig({ testTimeout: 30_000 });

const SECRET = 'a-test-secret-that-is-at-least-32-bytes';
const keys = unsubscribeKeys(new Map([[1, SECRET]]), 1);
const PORTAL = 'https://apply.example.org';
const URL = '/api/public/unsubscribe';
const FORM = { host: 'apply.example.org', 'content-type': 'application/x-www-form-urlencoded' };
const ONE_CLICK = 'List-Unsubscribe=One-Click';

let api: FastifyInstance;
let auth: Auth;
let database: ApiDatabase;
let tenant: TestTenant;
let member: string;

beforeAll(async () => {
  const appApi = connectionSettings('app_api');
  const connection = {
    host: appApi.host,
    port: appApi.port,
    database: appApi.database,
    password: new Secret(appApi.password),
  };
  const logger = createLogger({ level: 'silent' });
  auth = createAuth(
    loadAuthSettings({
      TPS_DEV: '1',
      TPS_DB_HOST: appApi.host,
      TPS_AUTH_SECRET: randomBytes(32).toString('base64url'),
      TPS_DB_APP_AUTH_PASSWORD: connectionSettings('app_auth').password,
      TPS_CONSOLE_ORIGIN: 'https://console.example.org',
      TPS_PORTAL_ORIGIN: PORTAL,
    }),
    { database: connection, log: logger, commonPasswords: new Set(['synthetic']) },
  );
  database = openDatabase(connection, logger);
  const secrets = { current: 1, versions: new Map([[1, new Secret(SECRET)]]) };
  api = await buildApp({
    logger,
    checkDatabase: () => Promise.resolve(),
    inTenant: database.inTenant,
    auth,
    ...composeModules({
      publicTenants: database.publicTenants,
      database,
      auth,
      settings: {
        crm: undefined,
        marketing: { suppression: secrets, unsubscribe: secrets },
        forms: undefined,
        assure: { registryKeys: {}, sanctionsListUrl: undefined },
      },
    }),
  });
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
}, 60_000);

afterAll(async () => {
  await api.close();
  await auth.close();
  await database.close();
});

const addConsenting = (): Promise<string> =>
  asMigratorIn(tenant.id, async (client) => {
    const person = await addPerson(client, tenant);
    await insertRow(client, 'party.consent', {
      tenant_id: tenant.id,
      person_id: person,
      purpose: 'future_funding',
      channel: 'email',
      state: 'given',
      privacy_notice_version: '2026-11',
      source: 'portal',
      recorded_by: member,
    });
    return person;
  });

const tokenFor = (personId: string) =>
  signUnsubscribeToken(keys, {
    tenantId: tenant.id,
    personId,
    purpose: 'future_funding',
    channel: 'email',
    address: { hash: randomBytes(32), keyVersion: 1 },
  });

const post = (token: string, headers: Record<string, string> = {}) =>
  api.inject({
    method: 'POST',
    url: `${URL}?token=${token}`,
    headers: { ...FORM, ...headers },
    payload: ONE_CLICK,
  });

const suppressions = (personId: string) =>
  asMigratorIn(tenant.id, async (client) =>
    Number(
      (
        await client.query<{ n: string }>(
          'SELECT count(*) AS n FROM party.suppression WHERE person_id = $1',
          [personId],
        )
      ).rows[0]?.n,
    ),
  );

const MULTIPART = {
  host: 'apply.example.org',
  'content-type': 'multipart/form-data; boundary=----mailbox',
};
const MULTIPART_BODY =
  '------mailbox\r\nContent-Disposition: form-data; name="List-Unsubscribe"\r\n\r\nOne-Click\r\n------mailbox--\r\n';

describe('a one-click unsubscribe through the real guard', () => {
  it('unsubscribes once when a provider posts multipart with no origin', async () => {
    const person = await addConsenting();
    const token = tokenFor(person);
    const send = () =>
      api.inject({
        method: 'POST',
        url: `${URL}?token=${token}`,
        headers: MULTIPART,
        payload: MULTIPART_BODY,
      });

    const first = await send();
    const again = await send();

    expect([first.statusCode, first.json()]).toEqual([200, { outcome: 'unsubscribed' }]);
    expect([again.statusCode, again.json()]).toEqual([200, { outcome: 'already_unsubscribed' }]);
    expect(await suppressions(person)).toBe(1);
  });

  it('refuses multipart from a foreign origin, and records nothing', async () => {
    const person = await addConsenting();

    const refused = await api.inject({
      method: 'POST',
      url: `${URL}?token=${tokenFor(person)}`,
      headers: { ...MULTIPART, origin: 'https://evil.example' },
      payload: MULTIPART_BODY,
    });

    expect(refused.statusCode).toBe(403);
    expect(await suppressions(person)).toBe(0);
  });

  it('unsubscribes once when the post carries no origin, and answers already unsubscribed after', async () => {
    const person = await addConsenting();
    const token = tokenFor(person);

    const first = await post(token);
    const again = await post(token);

    expect([first.statusCode, first.json()]).toEqual([200, { outcome: 'unsubscribed' }]);
    expect([again.statusCode, again.json()]).toEqual([200, { outcome: 'already_unsubscribed' }]);
    expect(await suppressions(person)).toBe(1);
  });

  it('is refused from a foreign origin, and records nothing', async () => {
    const person = await addConsenting();
    const token = tokenFor(person);

    const refused = await Promise.all(
      ['https://evil.example', 'https://console.example.org', 'null'].map((origin) =>
        post(token, { origin }),
      ),
    );

    expect(refused.map((response) => response.statusCode)).toEqual([403, 403, 403]);
    expect(await suppressions(person)).toBe(0);
  });

  it('is refused with no origin from the console host, and as JSON', async () => {
    const person = await addConsenting();
    const token = tokenFor(person);

    const console = await post(token, { host: 'console.example.org' });
    const json = await post(token, { 'content-type': 'application/json' });

    expect([console.statusCode, json.statusCode]).toEqual([403, 403]);
    expect(await suppressions(person)).toBe(0);
  });
});
