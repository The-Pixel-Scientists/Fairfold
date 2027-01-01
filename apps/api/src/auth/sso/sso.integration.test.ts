// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Single sign-on through the whole API against the test database, with a
// stand-in OIDC provider (its discovery document, token endpoint and keys)
// and a stand-in DNS: an administrator adds a provider and proves a domain,
// then staff sign in through it. The administrator's session is a real
// session row, so the real auth module reads it.

import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { connectionSettings, withClient } from '../../../../../packages/db/test/connect.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  testSlug,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { expectOlderCopyRefused } from '../../../test/older-copy-steps.ts';
import { buildApp } from '../../app.ts';
import { Secret } from '../../config.ts';
import { openDatabase, type ApiDatabase } from '../../database.ts';
import { createLogger } from '../../logger.ts';
import { composeModules } from '../../modules.ts';
import { hashToken, newToken, SESSION_COOKIES } from '../cookies.ts';
import { createAuth, loadAuthSettings, type Auth } from '../index.ts';
import { BROWSER_COOKIE } from './oidc/flow.ts';

const CONSOLE = 'https://console.example.org';
const ISSUER = 'https://login.idp.example/tenant/v2.0';
const TOKEN_ENDPOINT = 'https://login.idp.example/tenant/oauth2/v2.0/token';
const CLIENT_ID = 'fairfold-console';
const CLIENT_SECRET = 'a client secret';
const GOOGLE = 'https://accounts.google.com';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

let app: FastifyInstance;
let auth: Auth;
let database: ApiDatabase;
let tenant: TestTenant;
let other: TestTenant;
let adminCookie: string;
let otherAdminCookie: string;

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const KID = 'key-1';

/** What the stand-in provider puts in the next ID token. */
let claims: (nonce: string) => Record<string, unknown> = () => ({});
let tokenRequests: URLSearchParams[] = [];
/** The TXT records the stand-in DNS holds, by name. */
const txt = new Map<string, string[][]>();

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function idToken(body: Record<string, unknown>): string {
  const signed = `${encode({ alg: 'RS256', kid: KID, typ: 'JWT' })}.${encode(body)}`;
  return `${signed}.${sign('sha256', Buffer.from(signed), privateKey).toString('base64url')}`;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The stand-in provider's answer to `url`. */
function provider(url: string, body: string): Response {
  if (url === `${ISSUER}/.well-known/openid-configuration`) {
    return json({
      issuer: ISSUER,
      authorization_endpoint: 'https://login.idp.example/tenant/oauth2/v2.0/authorize',
      token_endpoint: TOKEN_ENDPOINT,
      jwks_uri: 'https://login.idp.example/tenant/discovery/v2.0/keys',
    });
  }
  if (url === `${GOOGLE}/.well-known/openid-configuration`) {
    return json({
      issuer: GOOGLE,
      authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      token_endpoint: GOOGLE_TOKEN,
      jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
    });
  }
  if (url === TOKEN_ENDPOINT || url === GOOGLE_TOKEN) {
    const form = new URLSearchParams(body);
    tokenRequests.push(form);
    if (form.get('client_secret') !== CLIENT_SECRET) return json({ error: 'invalid_client' }, 401);
    const nonce = form.get('code') ?? '';
    return json({ id_token: idToken(claims(nonce)), token_type: 'Bearer' });
  }
  return json({}, 404);
}

const fetcher: typeof fetch = (input, init) =>
  Promise.resolve(
    provider(
      input instanceof Request ? input.url : input.toString(),
      typeof init?.body === 'string' ? init.body : '',
    ),
  );

const keysFetcher = () =>
  Promise.resolve({
    keys: [{ ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }],
  });

async function adminSession(target: TestTenant): Promise<string> {
  const userId = await createTestUser();
  await asMigratorIn(target.id, (client) =>
    insertRow(client, 'app.membership', {
      tenant_id: target.id,
      user_id: userId,
      roles: ['tenant_admin'],
      status: 'active',
    }),
  );
  const token = newToken();
  await withClient('migrator', (client) =>
    client.query(
      `INSERT INTO auth.session (user_id, token_hash, app, active_tenant_id, mfa_state, expires_at,
                                 reauthenticated_at, ip_address)
       VALUES ($1, $2, 'console', $3, 'complete', now() + interval '1 hour', now(), '192.0.2.1')`,
      [userId, hashToken(token), target.id],
    ),
  );
  return `${SESSION_COOKIES.console}=${token}`;
}

function inConsole(
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  openedAt?: string,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
      host: 'console.example.org',
      cookie,
      'idempotency-key': randomUUID(),
      ...(method === 'GET' ? {} : { origin: CONSOLE }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

const oidcProvider = {
  kind: 'oidc',
  name: 'Example Trust sign-in',
  issuer: ISSUER,
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  mfa: { amr: ['mfa'], acr: [] },
};

let providerId: string;
let domain: string;

/** Start a sign-in for `email`: the provider's address and the browser cookie. */
async function start(email: string, slug = tenant.slug) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/auth/tenants/${slug}/sso/start`,
    headers: { host: 'console.example.org', origin: CONSOLE },
    payload: { email },
  });
  expect(response.statusCode).toBe(200);
  const { url } = response.json<{ url: string | null }>();
  const cookie = [response.headers['set-cookie']]
    .flat()
    .find((value) => value?.startsWith(BROWSER_COOKIE));
  return { url, cookie: cookie?.split(';')[0] ?? '' };
}

/** Finish it with the provider's answer; the code carries the nonce to the stand-in. */
async function finish(
  begun: { url: string | null; cookie: string },
  options: { cookie?: string; state?: string } = {},
) {
  const address = new URL(begun.url ?? '');
  const state = options.state ?? address.searchParams.get('state') ?? '';
  const nonce = address.searchParams.get('nonce') ?? '';
  const response = await app.inject({
    method: 'GET',
    url: `/api/auth/tenants/${tenant.slug}/sso/oidc/${providerId}/callback?state=${state}&code=${nonce}`,
    headers: { host: 'console.example.org', cookie: options.cookie ?? begun.cookie },
  });
  return response;
}

/** Where the answer sends the browser. */
const where = (response: LightMyRequestResponse) => [response.headers.location].flat()[0];

const sessionOf = (response: LightMyRequestResponse) =>
  [response.headers['set-cookie']]
    .flat()
    .find((value) => value?.startsWith(SESSION_COOKIES.console));

async function member(email: string, roles = ['reviewer']): Promise<string> {
  const userId = await withClient('app_auth', async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'INSERT INTO auth."user" (email, email_verified) VALUES ($1, true) RETURNING id',
      [email],
    );
    return rows[0]?.id ?? '';
  });
  await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.membership', {
      tenant_id: tenant.id,
      user_id: userId,
      roles,
      status: 'active',
    }),
  );
  return userId;
}

const mfaStates = (userId: string) =>
  withClient('migrator', async (client) =>
    (
      await client.query<{ mfa_state: string }>(
        'SELECT mfa_state FROM auth.session WHERE user_id = $1 ORDER BY created_at',
        [userId],
      )
    ).rows.map(({ mfa_state }) => mfa_state),
  );

const person =
  (subject: string, email: string, more: object = {}) =>
  (nonce: string) => ({
    iss: ISSUER,
    sub: subject,
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 300,
    iat: Math.floor(Date.now() / 1000),
    nonce,
    email,
    ...more,
  });

beforeAll(async () => {
  const api = connectionSettings('app_api');
  const appAuth = connectionSettings('app_auth');
  const logger = createLogger({ level: 'silent' });
  const connection = {
    host: api.host,
    port: api.port,
    database: api.database,
    password: new Secret(api.password),
  };
  auth = createAuth(
    loadAuthSettings({
      TPS_DEV: '1',
      TPS_DB_HOST: api.host,
      TPS_AUTH_SECRET: newToken(),
      TPS_AUTH_BREACH_CHECK: 'off',
      TPS_DB_APP_AUTH_PASSWORD: appAuth.password,
      TPS_CONSOLE_ORIGIN: CONSOLE,
      TPS_PORTAL_ORIGIN: 'https://apply.example.org',
    }),
    {
      database: connection,
      log: logger,
      sso: { fetcher, keysFetcher, lookupTxt: (name) => Promise.resolve(txt.get(name) ?? []) },
    },
  );
  database = openDatabase(connection, logger);
  app = await buildApp({
    logger,
    checkDatabase: () => Promise.resolve(),
    inTenant: database.inTenant,
    auth,
    ...composeModules({ publicTenants: database.publicTenants, auth }),
  });
  [tenant, other] = await Promise.all([createTestTenant(), createTestTenant()]);
  [adminCookie, otherAdminCookie] = await Promise.all([adminSession(tenant), adminSession(other)]);
  domain = `${testSlug()}.example`;
}, 60_000);

afterAll(async () => {
  await app.close();
  await auth.close();
  await database.close();
});

describe('setting up single sign-on', { timeout: 60_000 }, () => {
  it('adds an OIDC provider from its discovery document, and never answers the secret', async () => {
    const added = await inConsole(adminCookie, 'POST', '/console/sso/providers', oidcProvider);
    expect(added.statusCode).toBe(201);
    const body = added.json<{ id: string; redirectUri: string }>();
    providerId = body.id;
    expect(body).toMatchObject({
      kind: 'oidc',
      issuer: ISSUER,
      clientId: CLIENT_ID,
      redirectUri: `${CONSOLE}/api/auth/tenants/${tenant.slug}/sso/oidc/${providerId}/callback`,
      domains: [],
    });
    expect(added.body).not.toContain(CLIENT_SECRET);

    const listed = await inConsole(adminCookie, 'GET', '/console/sso/providers');
    expect(listed.json<{ providers: { id: string }[] }>().providers.map(({ id }) => id)).toEqual([
      providerId,
    ]);
    // Another funder sees none of it.
    const elsewhere = await inConsole(
      otherAdminCookie,
      'GET',
      `/console/sso/providers/${providerId}`,
    );
    expect(elsewhere.statusCode).toBe(404);
  });

  it('changes a provider, keeps a secret left out, and records what changed but no secret', async () => {
    const stored = () =>
      asMigratorIn(tenant.id, async (client) => {
        const provider = await client.query<{ client_secret: string }>(
          'SELECT client_secret FROM auth.sso_provider WHERE id = $1',
          [providerId],
        );
        const events = await client.query<{ changes: unknown }>(
          `SELECT changes FROM app.audit_event
           WHERE action = 'platform.sso.provider_changed' AND entity_id = $1 ORDER BY occurred_at`,
          [providerId],
        );
        return {
          secret: provider.rows[0]?.client_secret,
          changes: events.rows.map(({ changes }) => changes),
        };
      });
    const before = await stored();
    const url = `/console/sso/providers/${providerId}`;

    const changed = await inConsole(adminCookie, 'PUT', url, {
      ...oidcProvider,
      clientSecret: undefined,
      name: 'Example Trust staff',
      clientId: 'another-client',
      mfa: { amr: ['mfa'], acr: ['urn:example:mfa'] },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({
      name: 'Example Trust staff',
      clientId: 'another-client',
      mfa: { amr: ['mfa'], acr: ['urn:example:mfa'] },
    });
    expect((await stored()).secret).toEqual(before.secret);

    // Back again, with the secret typed: the later tests sign in with these.
    const restored = await inConsole(adminCookie, 'PUT', url, oidcProvider);
    expect(restored.statusCode).toBe(200);
    expect(restored.body).not.toContain(CLIENT_SECRET);
    const after = await stored();
    expect(after.secret).not.toEqual(before.secret);
    expect(after.changes).toEqual([
      {
        'auth.sso_provider.name': { before: oidcProvider.name, after: 'Example Trust staff' },
        'auth.sso_provider.client_id': { before: oidcProvider.clientId, after: 'another-client' },
        'auth.sso_provider.mfa_acr': { before: oidcProvider.mfa.acr, after: ['urn:example:mfa'] },
      },
      {
        'auth.sso_provider.name': { before: 'Example Trust staff', after: oidcProvider.name },
        'auth.sso_provider.client_id': { before: 'another-client', after: oidcProvider.clientId },
        'auth.sso_provider.client_secret': {},
        'auth.sso_provider.mfa_acr': { before: ['urn:example:mfa'], after: oidcProvider.mfa.acr },
      },
    ]);
  });

  it('refuses a change made from an older copy of a provider, and changes nothing', async () => {
    const url = `/console/sso/providers/${providerId}`;
    await expectOlderCopyRefused({
      read: async () =>
        (await inConsole(adminCookie, 'GET', url)).json<{ name: string; updatedAt: string }>(),
      save: (which, openedAt) =>
        inConsole(
          adminCookie,
          'PUT',
          url,
          {
            ...oidcProvider,
            clientSecret: undefined,
            name: which === 'first' ? 'Example Trust staff' : oidcProvider.name,
          },
          openedAt,
        ),
    });
  });

  it('refuses a SAML provider unless the operator has switched SAML on', async () => {
    const refused = await inConsole(adminCookie, 'POST', '/console/sso/providers', {
      kind: 'saml',
      name: 'Example SAML',
      entityId: 'https://idp.example/saml',
      ssoUrl: 'https://idp.example/saml/sso',
      certificates: [
        '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ==\n-----END CERTIFICATE-----',
      ],
      mfaContexts: [],
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ errors: { field: string }[] }>().errors[0]?.field).toBe('body.kind');
  });

  it('verifies a domain once its DNS record holds the token, and refuses it to another funder', async () => {
    const added = await inConsole(
      adminCookie,
      'POST',
      `/console/sso/providers/${providerId}/domains`,
      {
        domain,
      },
    );
    expect(added.statusCode).toBe(201);
    const claim = added.json<{
      id: string;
      status: string;
      dnsRecord: { name: string; value: string };
    }>();
    expect(claim).toMatchObject({ status: 'pending', dnsRecord: { type: 'TXT' } });

    const early = await inConsole(
      adminCookie,
      'POST',
      `/console/sso/providers/${providerId}/domains/${claim.id}/verify`,
    );
    expect(early.statusCode).toBe(409);

    txt.set(claim.dnsRecord.name, [[claim.dnsRecord.value]]);
    const verified = await inConsole(
      adminCookie,
      'POST',
      `/console/sso/providers/${providerId}/domains/${claim.id}/verify`,
    );
    expect(verified.statusCode).toBe(200);
    expect(verified.json()).toMatchObject({ status: 'verified' });

    // The other funder proves its own claim on the same domain, and is still refused.
    const theirs = await inConsole(
      otherAdminCookie,
      'POST',
      '/console/sso/providers',
      oidcProvider,
    );
    const theirId = theirs.json<{ id: string }>().id;
    const theirClaim = (
      await inConsole(otherAdminCookie, 'POST', `/console/sso/providers/${theirId}/domains`, {
        domain,
      })
    ).json<{ id: string; dnsRecord: { name: string; value: string } }>();
    txt.set(theirClaim.dnsRecord.name, [
      ...(txt.get(theirClaim.dnsRecord.name) ?? []),
      [theirClaim.dnsRecord.value],
    ]);
    const conflict = await inConsole(
      otherAdminCookie,
      'POST',
      `/console/sso/providers/${theirId}/domains/${theirClaim.id}/verify`,
    );
    expect(conflict.statusCode).toBe(409);
    expect(conflict.body).not.toContain(tenant.slug);
  });
});

describe('signing in through single sign-on', { timeout: 60_000 }, () => {
  it('starts nothing for an address whose domain has no verified provider', async () => {
    expect((await start('someone@elsewhere.example')).url).toBeNull();
  });

  it('signs a member in, and waits for local MFA when the provider asserted none', async () => {
    const email = `ada@${domain}`;
    const userId = await member(email);
    claims = person('subject-ada', email);
    tokenRequests = [];

    const begun = await start(email);
    expect(begun.url).toMatch(/^https:\/\/login\.idp\.example\/tenant\/oauth2\/v2\.0\/authorize\?/);
    const address = new URL(begun.url ?? '');
    expect(address.searchParams.get('code_challenge_method')).toBe('S256');
    expect(begun.cookie).toMatch(new RegExp(`^${BROWSER_COOKIE}=`));

    const done = await finish(begun);
    expect(done.statusCode).toBe(303);
    expect(where(done)).toBe(`${CONSOLE}/${tenant.slug}/sign-in/sso`);
    expect(sessionOf(done)).toBeDefined();
    expect(tokenRequests[0]?.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await mfaStates(userId)).toEqual(['enrol']);
  });

  it('completes MFA when the provider asserted it, and finds the linked identity again', async () => {
    const email = `grace@${domain}`;
    const userId = await member(email);
    claims = person('subject-grace', email, { amr: ['pwd', 'mfa'] });
    expect(where(await finish(await start(email)))).toMatch(/\/sign-in\/sso$/);
    // A second sign-in finds the identity by its subject, even with a new address.
    claims = person('subject-grace', `grace.hopper@${domain}`, { amr: ['mfa'] });
    expect(where(await finish(await start(email)))).toMatch(/\/sign-in\/sso$/);
    expect(await mfaStates(userId)).toEqual(['complete', 'complete']);
  });

  it('refuses a sign-in finished in another browser, or twice', async () => {
    const email = `alan@${domain}`;
    await member(email);
    claims = person('subject-alan', email);
    const begun = await start(email);
    const elsewhere = await finish(begun, { cookie: `${BROWSER_COOKIE}=${newToken()}` });
    expect(where(elsewhere)).toBe(`${CONSOLE}/${tenant.slug}/sign-in/sso/failed?reason=expired`);
    expect(sessionOf(elsewhere)).toBeUndefined();

    const again = await start(email);
    expect((await finish(again)).statusCode).toBe(303);
    expect(where(await finish(again))).toMatch(/reason=expired$/);
  });

  it('refuses someone the funder has not let in, and makes no account for them', async () => {
    const email = `stranger@${domain}`;
    claims = person('subject-stranger', email);
    const done = await finish(await start(email));
    expect(where(done)).toMatch(/reason=not_invited$/);
    const found = await withClient(
      'migrator',
      async (client) =>
        (await client.query('SELECT 1 FROM auth."user" WHERE email = $1', [email])).rows.length,
    );
    expect(found).toBe(0);
  });

  it('makes an account for someone with an invitation waiting', async () => {
    const email = `invited@${domain}`;
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.invitation', {
        tenant_id: tenant.id,
        email,
        roles: ['reviewer'],
        token_hash: hashToken(newToken()),
      }),
    );
    claims = person('subject-invited', email);
    const done = await finish(await start(email));
    expect(where(done)).toMatch(/\/sign-in\/sso$/);
  });

  it('refuses an address outside the verified domains, and a token with the wrong nonce', async () => {
    const email = `linus@${domain}`;
    await member(email);
    claims = person('subject-linus', 'linus@elsewhere.example');
    expect(where(await finish(await start(email)))).toMatch(/reason=foreign_domain$/);

    claims = (nonce) => person('subject-linus', email)(`${nonce}x`);
    expect(where(await finish(await start(email)))).toMatch(/reason=token_refused$/);
  });
});

describe('confirming it is you through single sign-on', { timeout: 60_000 }, () => {
  const now = () => Math.floor(Date.now() / 1000);

  /** A complete console session for a member who signs in through the provider. */
  async function signedIn(subject: string, email: string) {
    const userId = await member(email);
    claims = person(subject, email, { amr: ['mfa'] });
    const done = await finish(await start(email));
    const cookie = sessionOf(done)?.split(';')[0] ?? '';
    expect(cookie).not.toBe('');
    return { userId, cookie };
  }

  async function stepUp(cookie: string, body: object = {}) {
    const response = await inConsole(cookie, 'POST', '/auth/sso/step-up', body);
    const browser = [response.headers['set-cookie']]
      .flat()
      .find((value) => value?.startsWith(BROWSER_COOKIE));
    return {
      response,
      begun: {
        url: response.json<{ url: string | null }>().url,
        cookie: browser?.split(';')[0] ?? '',
      },
    };
  }

  const recentSessions = (userId: string) =>
    withClient('migrator', async (client) =>
      (
        await client.query<{ fresh: boolean }>(
          `SELECT reauthenticated_at > now() - interval '1 minute' AS fresh
             FROM auth.session WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at`,
          [userId],
        )
      ).rows.map(({ fresh }) => fresh),
    );

  it('makes the provider ask again, then replaces the session with one confirmed now', async () => {
    const email = `margaret@${domain}`;
    const { userId, cookie } = await signedIn('subject-margaret', email);
    await withClient('migrator', (client) =>
      client.query('UPDATE auth.session SET reauthenticated_at = NULL WHERE user_id = $1', [
        userId,
      ]),
    );

    const { response, begun } = await stepUp(cookie);
    expect(response.statusCode).toBe(200);
    const address = new URL(begun.url ?? '');
    expect(address.searchParams.get('prompt')).toBe('login');
    expect(address.searchParams.get('max_age')).toBe('0');
    expect(begun.cookie).toMatch(new RegExp(`^${BROWSER_COOKIE}=`));

    claims = person('subject-margaret', email, { auth_time: now() });
    const done = await finish(begun);
    expect(where(done)).toBe(`${CONSOLE}/${tenant.slug}/sign-in/sso/confirmed`);
    expect(sessionOf(done)).toBeDefined();
    expect(await recentSessions(userId)).toEqual([true]);
  });

  it('refuses a sign-in the provider did not ask for again, or another person', async () => {
    const email = `katherine@${domain}`;
    const { cookie } = await signedIn('subject-katherine', email);

    claims = person('subject-katherine', email, { auth_time: now() - 3600 });
    expect(where(await finish((await stepUp(cookie)).begun))).toMatch(/reason=token_refused$/);

    const theirs = `dorothy@${domain}`;
    await signedIn('subject-dorothy', theirs);
    claims = person('subject-dorothy', theirs, { auth_time: now() });
    const other = await finish((await stepUp(cookie)).begun);
    expect(where(other)).toMatch(/reason=not_you$/);
    expect(sessionOf(other)).toBeUndefined();
  });

  it('asks for the code of an account with an authenticator app', async () => {
    const email = `mary@${domain}`;
    const { userId, cookie } = await signedIn('subject-mary', email);
    await withClient('app_auth', (client) =>
      client.query(
        'INSERT INTO auth.two_factor (user_id, secret, verified) VALUES ($1, $2, true)',
        [userId, 'a'.repeat(80)],
      ),
    );
    const { response, begun } = await stepUp(cookie);
    expect(response.statusCode).toBe(401);
    expect(begun.cookie).toBe('');
  });

  it('starts nothing for an account with no identity at a provider', async () => {
    const { response, begun } = await stepUp(adminCookie);
    expect(response.statusCode).toBe(200);
    expect(begun.url).toBeNull();
  });
});

describe('a session single sign-on vouched for', { timeout: 60_000 }, () => {
  it('stays with its funder, even for a person who is a member elsewhere too', async () => {
    const email = `ida@${domain}`;
    const userId = await member(email);
    await asMigratorIn(other.id, (client) =>
      insertRow(client, 'app.membership', {
        tenant_id: other.id,
        user_id: userId,
        roles: ['tenant_admin'],
        status: 'active',
      }),
    );
    claims = person('subject-ida', email, { amr: ['mfa'] });
    const cookie = sessionOf(await finish(await start(email)))?.split(';')[0] ?? '';

    const session = await inConsole(cookie, 'GET', '/auth/session');
    const elsewhere = session
      .json<{ memberships: { id: string; tenant: { slug: string } }[] }>()
      .memberships.find(({ tenant: { slug } }) => slug === other.slug);
    expect(elsewhere).toBeDefined();

    const switched = await inConsole(cookie, 'POST', '/auth/switch-tenant', {
      membershipId: elsewhere?.id,
    });
    expect(switched.statusCode).toBe(403);
    expect(switched.json<{ detail: string }>().detail).toMatch(/single sign-on/);
    expect(sessionOf(switched)).toBeUndefined();

    // The database holds it too, whatever the code does.
    await expect(
      withClient('migrator', (client) =>
        client.query(
          'UPDATE auth.session SET active_tenant_id = $1 WHERE user_id = $2 AND sso_tenant_id IS NOT NULL',
          [other.id, userId],
        ),
      ),
    ).rejects.toThrow(/session_sso_tenant/);
  });
});

describe('single sign-on through Google', { timeout: 60_000 }, () => {
  it('lets in only accounts of a Workspace on a verified domain, not personal ones', async () => {
    const workspace = `${testSlug()}.example`;
    const added = await inConsole(otherAdminCookie, 'POST', '/console/sso/providers', {
      ...oidcProvider,
      name: 'Google Workspace',
      issuer: GOOGLE,
    });
    expect(added.statusCode).toBe(201);
    const googleId = added.json<{ id: string }>().id;
    const claim = (
      await inConsole(otherAdminCookie, 'POST', `/console/sso/providers/${googleId}/domains`, {
        domain: workspace,
      })
    ).json<{ id: string; dnsRecord: { name: string; value: string } }>();
    txt.set(claim.dnsRecord.name, [[claim.dnsRecord.value]]);
    expect(
      (
        await inConsole(
          otherAdminCookie,
          'POST',
          `/console/sso/providers/${googleId}/domains/${claim.id}/verify`,
        )
      ).statusCode,
    ).toBe(200);

    const email = `rosalind@${workspace}`;
    const userId = await withClient('app_auth', async (client) => {
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO auth."user" (email, email_verified) VALUES ($1, true) RETURNING id',
        [email],
      );
      return rows[0]?.id ?? '';
    });
    await asMigratorIn(other.id, (client) =>
      insertRow(client, 'app.membership', {
        tenant_id: other.id,
        user_id: userId,
        roles: ['reviewer'],
        status: 'active',
      }),
    );

    const signIn = async () => {
      const begun = await start(email, other.slug);
      const address = new URL(begun.url ?? '');
      return app.inject({
        method: 'GET',
        url: `/api/auth/tenants/${other.slug}/sso/oidc/${googleId}/callback?state=${address.searchParams.get('state') ?? ''}&code=${address.searchParams.get('nonce') ?? ''}`,
        headers: { host: 'console.example.org', cookie: begun.cookie },
      });
    };
    const google = (more: object) => (nonce: string) => ({
      ...person('google-rosalind', email, more)(nonce),
      iss: GOOGLE,
      email_verified: true,
    });

    claims = google({});
    expect(where(await signIn())).toMatch(/reason=foreign_domain$/);
    claims = google({ hd: 'gmail-lookalike.example' });
    expect(where(await signIn())).toMatch(/reason=foreign_domain$/);
    claims = google({ hd: workspace });
    expect(where(await signIn())).toBe(`${CONSOLE}/${other.slug}/sign-in/sso`);
  });

  it('refuses an Entra address whose domain the directory has not verified', async () => {
    const email = `chien-shiung@${domain}`;
    await member(email);
    claims = person('subject-chien-shiung', email, { xms_edov: false });
    expect(where(await finish(await start(email)))).toMatch(/reason=email_missing$/);
  });
});
