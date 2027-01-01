// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own calendar link against the test database (ADR 0093), in the
// full API: made, replaced and stopped by its member alone, its address said
// once and its secret kept as a hash, and gone once their sessions are ended
// everywhere. It outlasts leaving the team, as the rest of somebody's own use
// of the portal does (#1199). What it holds is ../../test/calendar-link.integration.test.ts.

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
import { hashToken, newToken } from './cookies.ts';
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
    auth,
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

/** A complete console session, signed in just now. */
async function atTheConsole(userId: string): Promise<string> {
  const token = newToken();
  await withClient('app_auth', (client) =>
    client.query(
      `INSERT INTO auth.session (user_id, token_hash, app, active_tenant_id, mfa_state, expires_at,
                                 reauthenticated_at)
       VALUES ($1, $2, 'console', $3, 'complete', now() + interval '1 hour', now())`,
      [userId, hashToken(token), tenant.id],
    ),
  );
  return token;
}

const console_ = (method: 'GET' | 'POST' | 'DELETE', url: string, token: string) =>
  app.inject({
    method,
    url,
    headers: {
      host: 'console.example.org',
      ...(method === 'GET' ? {} : { origin: CONSOLE, 'idempotency-key': randomUUID() }),
      cookie: `__Host-tps_console_session=${token}`,
    },
  });

const setRoles = (who: Applicant, roles: string[]) =>
  asMigratorIn(tenant.id, (client) =>
    client.query('UPDATE app.membership SET roles = $2 WHERE id = $1', [who.membership, roles]),
  );

interface Seen {
  readonly activeMembership: { readonly roles: string[] } | null;
  readonly memberships: readonly { readonly id: string; readonly roles: string[] }[];
  readonly permissions: readonly string[];
}

describe('leaving the team (#1199)', { timeout: 60_000 }, () => {
  const ways = [
    ['suspended', 'POST', '/suspend'],
    ['removed', 'DELETE', ''],
  ] as const;

  it.each(ways)(
    'keeps what a %s colleague does in the portal, and ends the console at once',
    async (status, method, path) => {
      const admin = await anApplicant();
      await setRoles(admin, ['tenant_admin']);
      const colleague = await anApplicant();
      await setRoles(colleague, ['applicant', 'programme_manager', 'tenant_admin']);
      const { address } = await make(colleague);
      const atWork = await atTheConsole(colleague.userId);
      const before = new Date(Date.now() - 1000);
      expect((await console_('GET', '/api/console/team', atWork)).statusCode).toBe(200);

      const left = await console_(
        method,
        `/api/console/team/members/${colleague.membership}${path}`,
        await atTheConsole(admin.userId),
      );
      expect(left.statusCode, left.body).toBeLessThan(300);

      // The console: the session they had is over, and one they open now holds nothing.
      expect((await console_('GET', '/api/auth/session', atWork)).statusCode).toBe(401);
      const later = await atTheConsole(colleague.userId);
      expect((await console_('GET', '/api/auth/session', later)).json<Seen>()).toMatchObject({
        activeMembership: null,
        memberships: [],
        permissions: [],
      });
      expect((await console_('GET', '/api/console/team', later)).statusCode).toBe(403);
      // An agent's connection asks this, and ends.
      expect(await auth.accessLostSince(colleague.userId, tenant.id, before)).toBe(true);

      // The portal: the same session goes on, with the portal's role and no other.
      const seen = ok(await call('GET', '/api/auth/session', colleague.token)).json<Seen>();
      expect(seen).toMatchObject({
        activeMembership: { roles: ['applicant'] },
        memberships: [{ id: colleague.membership, roles: ['applicant'] }],
      });
      expect(seen.permissions).not.toContain('platform.members.manage');
      ok(await call('GET', '/api/portal/organisations', colleague.token));
      ok(await call('GET', '/api/auth/account/name', colleague.token));
      expect(await readAt(address)).toBe(200);
      expect(await linkOf(colleague)).not.toBeNull();
      const row = await asMigratorIn(
        tenant.id,
        async (client) =>
          (
            await client.query<{ status: string }>(
              'SELECT status FROM app.membership WHERE id = $1',
              [colleague.membership],
            )
          ).rows[0],
      );
      expect(row?.status).toBe(status);
    },
  );

  it('ends every session of a colleague with no part in the portal', async () => {
    const admin = await anApplicant();
    await setRoles(admin, ['tenant_admin']);
    const colleague = await anApplicant();
    await setRoles(colleague, ['reviewer']);
    const suspended = await console_(
      'POST',
      `/api/console/team/members/${colleague.membership}/suspend`,
      await atTheConsole(admin.userId),
    );
    expect(suspended.statusCode, suspended.body).toBe(200);
    expect((await call('GET', '/api/auth/session', colleague.token)).statusCode).toBe(401);
  });

  it('lets nobody into the portal with a membership an erasure ended', async () => {
    const someone = await anApplicant();
    await asMigratorIn(tenant.id, (client) =>
      client.query("UPDATE app.membership SET status = 'removed' WHERE id = $1", [
        someone.membership,
      ]),
    );
    expect(ok(await call('GET', '/api/auth/session', someone.token)).json<Seen>()).toMatchObject({
      activeMembership: null,
      memberships: [],
    });
    expect((await call('GET', '/api/portal/organisations', someone.token)).statusCode).toBe(403);
  });
});
