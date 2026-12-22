// SPDX-License-Identifier: AGPL-3.0-or-later
//
// SAML sign-in through the whole API against the test database, with a
// stand-in provider that signs its answers (test/saml-provider.ts). Each
// refusal ADR 0010 asks for that needs more than the response itself is
// here; the ones the response alone decides are in response.test.ts.

import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { inflateRawSync } from 'node:zlib';

import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { connectionSettings, withClient } from '../../../../../../packages/db/test/connect.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  testSlug,
  type TestTenant,
} from '../../../../../../packages/db/test/tenants.ts';
import {
  MFA_CONTEXT,
  posted,
  responseXml,
  signed,
  signingKey,
  type ResponseParts,
} from '../../../../test/saml-provider.ts';
import { buildApp } from '../../../app.ts';
import { Secret } from '../../../config.ts';
import { openDatabase, type ApiDatabase } from '../../../database.ts';
import { createLogger } from '../../../logger.ts';
import { composeModules } from '../../../modules.ts';
import { hashToken, newToken, SESSION_COOKIES } from '../../cookies.ts';
import { createAuth, loadAuthSettings, type Auth } from '../../index.ts';
import { BROWSER_COOKIE } from '../oidc/flow.ts';
import { HANDLE_SECONDS } from './flow.ts';

const CONSOLE = 'https://console.example.org';
const IDP = 'https://idp.example/saml';
const SSO_URL = 'https://idp.example/saml/sso';
const FORM = 'application/x-www-form-urlencoded';

const idp = signingKey();
const ours = signingKey();

interface Running {
  readonly app: FastifyInstance;
  readonly auth: Auth;
}

let database: ApiDatabase;
let on: Running;
/** The same service as an operator who left SAML alone runs it. */
let off: Running;
let tenant: TestTenant;
let other: TestTenant;
let adminCookie: string;
let otherCookie: string;
let domain: string;
let providerId: string;
let otherProviderId: string;
const txt = new Map<string, string[][]>();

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
  app = on.app,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method,
    url: `/api${url}`,
    headers: {
      host: 'console.example.org',
      cookie,
      'idempotency-key': randomUUID(),
      ...(method === 'GET' ? {} : { origin: CONSOLE }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

const settings = {
  kind: 'saml',
  name: 'Example SAML',
  entityId: IDP,
  ssoUrl: SSO_URL,
  certificates: [idp.certificate],
  mfaContexts: [MFA_CONTEXT],
};

interface Begun {
  readonly url: string;
  readonly cookie: string;
  readonly relayState: string;
  readonly requestId: string;
  readonly xml: string;
}

function readStart(response: LightMyRequestResponse): Begun {
  expect(response.statusCode).toBe(200);
  const url = response.json<{ url: string | null }>().url ?? '';
  const parameters = new URL(url).searchParams;
  const xml = inflateRawSync(Buffer.from(parameters.get('SAMLRequest') ?? '', 'base64')).toString(
    'utf8',
  );
  const cookie = [response.headers['set-cookie']]
    .flat()
    .find((value) => value?.startsWith(BROWSER_COOKIE));
  return {
    url,
    xml,
    cookie: cookie?.split(';')[0] ?? '',
    relayState: parameters.get('RelayState') ?? '',
    requestId: / ID="([^"]+)"/.exec(xml)?.[1] ?? '',
  };
}

const start = async (email: string, app = on.app) =>
  app.inject({
    method: 'POST',
    url: `/api/auth/tenants/${tenant.slug}/sso/start`,
    headers: { host: 'console.example.org', origin: CONSOLE },
    payload: { email },
  });
const begin = async (email: string) => readStart(await start(email));

const entityIdFor = (slug: string, id: string) =>
  `${CONSOLE}/api/auth/tenants/${slug}/sso/saml/${id}`;

const parts = (requestId: string | undefined, subject: string, email: string): ResponseParts => ({
  issuer: IDP,
  audience: entityIdFor(tenant.slug, providerId),
  acsUrl: `${entityIdFor(tenant.slug, providerId)}/acs`,
  requestId,
  subject,
  email,
});
const answer = (from: ResponseParts) => signed(responseXml(from), 'Assertion', idp);

/** The provider's page posts the answer, from its own site and without our cookie. */
function post(
  xml: string,
  relayState: string | undefined,
  at: { slug?: string; id?: string; headers?: object; app?: FastifyInstance } = {},
): Promise<LightMyRequestResponse> {
  return (at.app ?? on.app).inject({
    method: 'POST',
    url: `/api/auth/tenants/${at.slug ?? tenant.slug}/sso/saml/${at.id ?? providerId}/acs`,
    headers: {
      host: 'console.example.org',
      origin: 'https://idp.example',
      'content-type': FORM,
      ...at.headers,
    },
    payload: new URLSearchParams({
      SAMLResponse: posted(xml),
      ...(relayState === undefined ? {} : { RelayState: relayState }),
    }).toString(),
  });
}

const where = (response: LightMyRequestResponse) => [response.headers.location].flat()[0] ?? '';

/** The browser follows the answer's redirect, with the cookie it was given at the start. */
const follow = (response: LightMyRequestResponse, cookie: string) =>
  on.app.inject({
    method: 'GET',
    url: where(response).replace(CONSOLE, ''),
    headers: { host: 'console.example.org', ...(cookie === '' ? {} : { cookie }) },
  });

const sessionOf = (response: LightMyRequestResponse) =>
  [response.headers['set-cookie']]
    .flat()
    .find((value) => value?.startsWith(SESSION_COOKIES.console))
    ?.split(';')[0];

async function signIn(subject: string, email: string, more: Partial<ResponseParts> = {}) {
  const begun = await begin(email);
  const checked = await post(
    answer({ ...parts(begun.requestId, subject, email), ...more }),
    begun.relayState,
  );
  return where(checked).includes('/complete?') ? follow(checked, begun.cookie) : checked;
}

async function member(email: string): Promise<string> {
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
      roles: ['reviewer'],
      status: 'active',
    }),
  );
  return userId;
}

const query = <T extends object>(sql: string, values: unknown[]) =>
  withClient('migrator', async (client) => (await client.query<T>(sql, values)).rows);

const mfaStates = async (userId: string) =>
  (
    await query<{ mfa_state: string }>(
      'SELECT mfa_state FROM auth.session WHERE user_id = $1 ORDER BY created_at',
      [userId],
    )
  ).map(({ mfa_state }) => mfa_state);

/** The reason the last refused sign-in at the funder was kept with. */
const lastReason = async () =>
  (
    await query<{ reason: string }>(
      `SELECT reason FROM auth.audit_event
        WHERE tenant_id = $1 AND code = 'sign_in_failed' ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [tenant.id],
    )
  )[0]?.reason;

async function verifyDomain(cookie: string, id: string, name: string): Promise<void> {
  const claim = (
    await inConsole(cookie, 'POST', `/console/sso/providers/${id}/domains`, { domain: name })
  ).json<{ id: string; dnsRecord: { name: string; value: string } }>();
  txt.set(claim.dnsRecord.name, [[claim.dnsRecord.value]]);
  const done = await inConsole(
    cookie,
    'POST',
    `/console/sso/providers/${id}/domains/${claim.id}/verify`,
  );
  expect(done.statusCode).toBe(200);
}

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
  database = openDatabase(connection, logger);
  const secret = newToken();
  const run = async (saml: 'on' | 'off'): Promise<Running> => {
    const auth = createAuth(
      loadAuthSettings({
        TPS_DEV: '1',
        TPS_DB_HOST: api.host,
        TPS_AUTH_SECRET: secret,
        TPS_AUTH_BREACH_CHECK: 'off',
        ...(saml === 'on' ? { TPS_AUTH_SAML: 'on' } : {}),
        TPS_DB_APP_AUTH_PASSWORD: appAuth.password,
        TPS_CONSOLE_ORIGIN: CONSOLE,
        TPS_PORTAL_ORIGIN: 'https://apply.example.org',
      }),
      {
        database: connection,
        log: logger,
        sso: { lookupTxt: (name) => Promise.resolve(txt.get(name) ?? []) },
      },
    );
    const app = await buildApp({
      logger,
      checkDatabase: () => Promise.resolve(),
      inTenant: database.inTenant,
      auth,
      ...composeModules({ publicTenants: database.publicTenants, auth }),
    });
    return { app, auth };
  };
  on = await run('on');
  off = await run('off');
  [tenant, other] = await Promise.all([createTestTenant(), createTestTenant()]);
  [adminCookie, otherCookie] = await Promise.all([adminSession(tenant), adminSession(other)]);
  domain = `${testSlug()}.example`;
}, 60_000);

afterAll(async () => {
  for (const { app, auth } of [on, off]) {
    await app.close();
    await auth.close();
  }
  await database.close();
});

describe('setting up a SAML provider', { timeout: 60_000 }, () => {
  it('saves one, and answers what to register and when its certificate ends', async () => {
    const added = await inConsole(adminCookie, 'POST', '/console/sso/providers', settings);
    expect(added.statusCode).toBe(201);
    const body = added.json<{ id: string }>();
    providerId = body.id;
    expect(body).toMatchObject({
      kind: 'saml',
      entityId: IDP,
      ssoUrl: SSO_URL,
      certificates: [
        { pem: idp.certificate, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) as string },
      ],
      mfaContexts: [MFA_CONTEXT],
      sp: {
        entityId: entityIdFor(tenant.slug, providerId),
        acsUrl: `${entityIdFor(tenant.slug, providerId)}/acs`,
        signs: false,
      },
    });
    const listed = await inConsole(adminCookie, 'GET', '/console/sso/providers');
    expect(listed.json<{ saml: boolean }>().saml).toBe(true);
    await verifyDomain(adminCookie, providerId, domain);

    const theirs = await inConsole(otherCookie, 'POST', '/console/sso/providers', settings);
    otherProviderId = theirs.json<{ id: string }>().id;
    const elsewhere = await inConsole(otherCookie, 'GET', `/console/sso/providers/${providerId}`);
    expect(elsewhere.statusCode).toBe(404);
  });

  it('refuses a private address, a certificate it cannot use and a key that is not its pair', async () => {
    const fieldOf = async (change: object) => {
      const response = await inConsole(adminCookie, 'POST', '/console/sso/providers', {
        ...settings,
        ...change,
      });
      expect(response.statusCode).toBe(400);
      return response.json<{ errors: { field: string }[] }>().errors[0]?.field;
    };
    // The contract refuses an address that is a number; the server checks again.
    expect(await fieldOf({ ssoUrl: 'https://169.254.169.254/sso' })).toBe('body.ssoUrl');
    expect(await fieldOf({ ssoUrl: 'https://127.0.0.1/sso' })).toBe('body.ssoUrl');
    expect(await fieldOf({ certificates: [idp.certificate, signingKey(1024).certificate] })).toBe(
      'body.certificates.1',
    );
    expect(
      await fieldOf({ spSigning: { privateKey: ours.key, certificate: idp.certificate } }),
    ).toBe('body.spSigning.privateKey');
  });

  it('reads the metadata an administrator pastes, and saves nothing', async () => {
    const certificate = idp.certificate.replace(/-----[A-Z ]+-----|\s/g, '');
    const metadata =
      `<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${IDP}">` +
      '<IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><KeyDescriptor>' +
      `<KeyInfo xmlns="http://www.w3.org/2000/09/xmldsig#"><X509Data><X509Certificate>${certificate}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>` +
      `<SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${SSO_URL}"/></IDPSSODescriptor></EntityDescriptor>`;
    const url = '/console/sso/saml-metadata';
    const read = await inConsole(adminCookie, 'POST', url, { metadata });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      entityId: IDP,
      ssoUrl: SSO_URL,
      certificates: [{ pem: idp.certificate }],
    });
    const refused = await inConsole(adminCookie, 'POST', url, { metadata: 'not metadata' });
    expect(refused.json<{ errors: { field: string }[] }>().errors[0]?.field).toBe('body.metadata');
  });

  it('keeps, replaces and drops our signing key, and never answers it', async () => {
    const at = `/console/sso/providers/${providerId}`;
    const signing = { privateKey: ours.key, certificate: ours.certificate };
    const kept = await inConsole(adminCookie, 'PUT', at, { ...settings, spSigning: signing });
    expect(kept.json()).toMatchObject({ sp: { signs: true } });
    expect(kept.body).not.toContain('PRIVATE KEY');
    const [row] = await asMigratorIn(
      tenant.id,
      async (client) =>
        (
          await client.query<{ sp_private_key: Buffer }>(
            'SELECT sp_private_key FROM auth.sso_provider WHERE id = $1',
            [providerId],
          )
        ).rows,
    );
    expect(row?.sp_private_key.toString('utf8') ?? 'PRIVATE KEY').not.toContain('PRIVATE KEY');

    const { url } = await begin(`someone@${domain}`);
    const [query_ = '', signature = ''] = new URL(url).search.slice(1).split('&Signature=');
    expect(
      verify(
        'sha256',
        Buffer.from(query_),
        createPublicKey(ours.certificate),
        Buffer.from(decodeURIComponent(signature), 'base64'),
      ),
    ).toBe(true);

    // Left out, it stays; null stops the signing.
    const same = await inConsole(adminCookie, 'PUT', at, settings);
    expect(same.json()).toMatchObject({ sp: { signs: true } });
    const dropped = await inConsole(adminCookie, 'PUT', at, { ...settings, spSigning: null });
    expect(dropped.json()).toMatchObject({ sp: { signs: false } });
    expect((await begin(`someone@${domain}`)).url).not.toContain('Signature=');
  });

  it('never turns one kind of provider into the other', async () => {
    const response = await inConsole(adminCookie, 'PUT', `/console/sso/providers/${providerId}`, {
      kind: 'oidc',
      name: 'Now OIDC',
      issuer: 'https://login.example.org',
      clientId: 'c',
      mfa: { amr: [], acr: [] },
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('signing in through a SAML provider', { timeout: 60_000 }, () => {
  it('signs a member in from the answer to our own request, then asks for local MFA', async () => {
    const email = `ada@${domain}`;
    const userId = await member(email);
    const begun = await begin(email);
    expect(begun.url.startsWith(`${SSO_URL}?SAMLRequest=`)).toBe(true);
    expect(begun.xml).toContain(
      `<saml:Issuer>${entityIdFor(tenant.slug, providerId)}</saml:Issuer>`,
    );
    expect(begun.xml).not.toContain('ForceAuthn');

    const checked = await post(answer(parts(begun.requestId, 'saml-ada', email)), begun.relayState);
    // The check alone signs nobody in: that waits for the browser that started.
    expect(checked.statusCode).toBe(303);
    expect(where(checked)).toMatch(
      new RegExp(
        `^${CONSOLE}/api/auth/tenants/${tenant.slug}/sso/saml/complete\\?handle=[\\w-]{43}$`,
      ),
    );
    expect(checked.headers['set-cookie']).toBeUndefined();
    expect(await mfaStates(userId)).toEqual([]);

    const done = await follow(checked, begun.cookie);
    expect(where(done)).toBe(`${CONSOLE}/${tenant.slug}/sign-in/sso`);
    expect(sessionOf(done)).toBeDefined();
    expect(await mfaStates(userId)).toEqual(['enrol']);
  });

  it('completes MFA only for the way of signing in the settings name', async () => {
    const email = `grace@${domain}`;
    const userId = await member(email);
    await signIn('saml-grace', email, { context: MFA_CONTEXT });
    // Found again by the name the provider gives, even with a new address.
    await signIn('saml-grace', `hopper@${domain}`);
    expect(await mfaStates(userId)).toEqual(['complete', 'enrol']);
  });

  it('makes an account for someone invited, and for nobody else', async () => {
    const invited = `invited@${domain}`;
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.invitation', {
        tenant_id: tenant.id,
        email: invited,
        roles: ['reviewer'],
        token_hash: hashToken(newToken()),
      }),
    );
    expect(where(await signIn('saml-invited', invited))).toMatch(/\/sign-in\/sso$/);
    const stranger = `stranger@${domain}`;
    expect(where(await signIn('saml-stranger', stranger))).toMatch(/reason=not_invited$/);
    expect(await query('SELECT 1 FROM auth."user" WHERE email = $1', [stranger])).toEqual([]);
  });

  it('refuses an address outside the verified domains, or none', async () => {
    const email = `linus@${domain}`;
    await member(email);
    const asked = await begin(email);
    const foreign = await post(
      answer(parts(asked.requestId, 'saml-linus', 'linus@elsewhere.example')),
      asked.relayState,
    );
    expect(where(await follow(foreign, asked.cookie))).toMatch(/reason=foreign_domain$/);
    const begun = await begin(email);
    const nameless = await post(
      answer({ ...parts(begun.requestId, 'saml-linus', email), email: undefined }),
      begun.relayState,
    );
    expect(where(nameless)).toMatch(/reason=email_missing$/);
  });

  it('refuses an answer nobody asked for, and says so', async () => {
    const xml = answer(parts(undefined, 'saml-ada', `ada@${domain}`));
    for (const relayState of [undefined, '', 'https://console.example.org/northfield/grants']) {
      const response = await post(xml, relayState);
      expect(where(response)).toBe(
        `${CONSOLE}/${tenant.slug}/sign-in/sso/failed?reason=not_started_here`,
      );
    }
    // One that borrows a request another browser really made still fails its own check.
    const begun = await begin(`ada@${domain}`);
    expect(where(await post(xml, begun.relayState))).toMatch(/reason=token_refused$/);
    expect(await lastReason()).toBe('sso_saml_in_response_to_mismatch');
  });

  it('answers each request once, whatever the answer was', async () => {
    const email = `alan@${domain}`;
    await member(email);
    const begun = await begin(email);
    const xml = answer(parts(begun.requestId, 'saml-alan', email));
    expect(where(await post(xml, begun.relayState))).toContain('/complete?');
    expect(where(await post(xml, begun.relayState))).toMatch(/reason=not_started_here$/);
  });

  it('refuses an assertion already used, and an unsigned or forged one', async () => {
    const email = `ada@${domain}`;
    const begun = await begin(email);
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'auth.saml_replay', {
        tenant_id: tenant.id,
        provider_id: providerId,
        assertion_id: '_used',
        expires_at: new Date(Date.now() + 60_000),
      }),
    );
    const replayed = await post(
      answer({ ...parts(begun.requestId, 'saml-ada', email), assertionId: '_used' }),
      begun.relayState,
    );
    expect(where(replayed)).toMatch(/reason=token_refused$/);
    expect(await lastReason()).toBe('sso_saml_replayed');

    const again = await begin(email);
    const plain = responseXml(parts(again.requestId, 'saml-ada', email));
    expect(where(await post(plain, again.relayState))).toMatch(/reason=token_refused$/);
    expect(await lastReason()).toBe('sso_saml_unsigned');

    const third = await begin(email);
    const forged = signed(
      responseXml(parts(third.requestId, 'saml-ada', email)),
      'Assertion',
      ours,
      { keyInfo: ours.certificate },
    );
    expect(where(await post(forged, third.relayState))).toMatch(/reason=token_refused$/);
    expect(await lastReason()).toBe('sso_saml_signature_invalid');
  });

  it('forgets used assertions once they could no longer be used', async () => {
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO auth.saml_replay (tenant_id, provider_id, assertion_id, created_at, expires_at)
         VALUES ($1, $2, '_old', now() - interval '1 hour', now() - interval '1 minute')`,
        [tenant.id, providerId],
      ),
    );
    await signIn('saml-ada', `ada@${domain}`);
    const kept = await asMigratorIn(
      tenant.id,
      async (client) =>
        (
          await client.query<{ assertion_id: string }>(
            'SELECT assertion_id FROM auth.saml_replay WHERE tenant_id = $1',
            [tenant.id],
          )
        ).rows,
    );
    expect(kept.map((row) => row.assertion_id)).not.toContain('_old');
    expect(kept.length).toBeGreaterThan(1);
  });

  it('refuses an answer sent to another funder or provider', async () => {
    const email = `ada@${domain}`;
    const begun = await begin(email);
    const theirs = await post(
      answer({
        ...parts(begun.requestId, 'saml-ada', email),
        audience: entityIdFor(other.slug, otherProviderId),
        acsUrl: `${entityIdFor(other.slug, otherProviderId)}/acs`,
      }),
      begun.relayState,
      { slug: other.slug, id: otherProviderId },
    );
    expect(where(theirs)).toBe(`${CONSOLE}/${other.slug}/sign-in/sso/failed?reason=refused`);

    const again = await begin(email);
    const elsewhere = await post(
      answer(parts(again.requestId, 'saml-ada', email)),
      again.relayState,
      { id: otherProviderId },
    );
    expect(where(elsewhere)).toMatch(/reason=refused$/);
    // One meant for another funder's provider, posted at ours.
    const third = await begin(email);
    const audience = await post(
      answer({
        ...parts(third.requestId, 'saml-ada', email),
        audience: entityIdFor(other.slug, otherProviderId),
      }),
      third.relayState,
    );
    expect(where(audience)).toMatch(/reason=token_refused$/);
  });
});

describe('finishing in the browser that started', { timeout: 60_000 }, () => {
  async function checkedAnswer(email: string, before: () => void = () => undefined) {
    const begun = await begin(email);
    const xml = answer(parts(begun.requestId, 'saml-ada', email));
    before();
    const checked = await post(xml, begun.relayState);
    expect(where(checked)).toContain('/complete?');
    return { begun, checked };
  }

  it('refuses a handle in another browser, and still takes it in the right one', async () => {
    const { begun, checked } = await checkedAnswer(`ada@${domain}`);
    for (const cookie of ['', `${BROWSER_COOKIE}=${newToken()}`]) {
      const elsewhere = await follow(checked, cookie);
      expect(where(elsewhere)).toMatch(/reason=expired$/);
      expect(sessionOf(elsewhere)).toBeUndefined();
    }
    expect(where(await follow(checked, begun.cookie))).toMatch(/\/sign-in\/sso$/);
    // And only once.
    expect(where(await follow(checked, begun.cookie))).toMatch(/reason=expired$/);
  });

  it('refuses a handle after two minutes, or at another funder', async () => {
    expect(HANDLE_SECONDS).toBe(120);
    const then = Date.now() - (HANDLE_SECONDS - 1) * 1000;
    const { begun, checked } = await checkedAnswer(`ada@${domain}`, () => {
      vi.spyOn(Date, 'now').mockReturnValue(then);
    });
    vi.restoreAllMocks();
    await delay(1_500);
    expect(where(await follow(checked, begun.cookie))).toMatch(/reason=expired$/);
    expect(await lastReason()).toBe('sso_saml_handle_expired');

    const next = await checkedAnswer(`ada@${domain}`);
    const moved = await on.app.inject({
      method: 'GET',
      url: where(next.checked).replace(CONSOLE, '').replace(tenant.slug, other.slug),
      headers: { host: 'console.example.org', cookie: next.begun.cookie },
    });
    expect(where(moved)).toMatch(/reason=refused$/);
  });
});

describe('confirming it is you through a SAML provider', { timeout: 60_000 }, () => {
  it('makes the provider ask again, and refuses a sign-in more than five minutes old', async () => {
    const email = `margaret@${domain}`;
    const userId = await member(email);
    const cookie = sessionOf(await signIn('saml-margaret', email, { context: MFA_CONTEXT })) ?? '';
    const stepUp = async (signedInAgo: number, subject = 'saml-margaret') => {
      const begun = readStart(await inConsole(cookie, 'POST', '/auth/sso/step-up', {}));
      expect(begun.xml).toContain('ForceAuthn="true"');
      const checked = await post(
        answer({ ...parts(begun.requestId, subject, email), signedInAgo }),
        begun.relayState,
      );
      return where(checked).includes('/complete?') ? follow(checked, begun.cookie) : checked;
    };
    expect(where(await stepUp(3600))).toMatch(/reason=token_refused$/);
    expect(await lastReason()).toBe('sso_saml_auth_time_stale');
    expect(where(await stepUp(5, 'saml-ada'))).toMatch(/reason=not_you$/);

    const done = await stepUp(5);
    expect(where(done)).toBe(`${CONSOLE}/${tenant.slug}/sign-in/sso/confirmed`);
    expect(sessionOf(done)).toBeDefined();
    expect(sessionOf(done)).not.toBe(cookie);
    const live = await query(
      'SELECT 1 FROM auth.session WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
    expect(live).toHaveLength(1);
  });
});

describe('what the ACS route lets in', { timeout: 60_000 }, () => {
  it('takes a form from any site, and nothing else from one', async () => {
    const xml = answer(parts(undefined, 'saml-ada', `ada@${domain}`));
    for (const origin of ['https://idp.example', 'null']) {
      expect((await post(xml, 'x'.repeat(43), { headers: { origin } })).statusCode).toBe(303);
    }
    const json = await on.app.inject({
      method: 'POST',
      url: `/api/auth/tenants/${tenant.slug}/sso/saml/${providerId}/acs`,
      headers: { host: 'console.example.org', origin: 'https://idp.example' },
      payload: { SAMLResponse: posted(xml), RelayState: 'x'.repeat(43) },
    });
    expect(json.statusCode).toBe(403);
    // No other route takes a form from another site, nor this one on the portal's host.
    for (const [url, host] of [
      [`/api/auth/tenants/${tenant.slug}/sso/start`, 'console.example.org'],
      ['/api/auth/sign-out', 'console.example.org'],
      [`/api/auth/tenants/${tenant.slug}/sso/saml/${providerId}/acs`, 'apply.example.org'],
    ] as const) {
      const response = await on.app.inject({
        method: 'POST',
        url,
        headers: { host, origin: 'https://idp.example', 'content-type': FORM },
        payload: 'email=ada%40example.org',
      });
      expect(response.statusCode).toBe(403);
    }
    // From our own origin a form is still not JSON.
    const own = await on.app.inject({
      method: 'POST',
      url: `/api/auth/tenants/${tenant.slug}/sso/start`,
      headers: { host: 'console.example.org', origin: CONSOLE, 'content-type': FORM },
      payload: 'email=ada%40example.org',
    });
    expect(own.statusCode).toBe(415);
  });

  it('refuses a field sent twice, one it does not know, and a body too large', async () => {
    const send = (payload: string) =>
      on.app.inject({
        method: 'POST',
        url: `/api/auth/tenants/${tenant.slug}/sso/saml/${providerId}/acs`,
        headers: { host: 'console.example.org', 'content-type': FORM },
        payload,
      });
    expect((await send('SAMLResponse=AAAA&SAMLResponse=BBBB&RelayState=x')).statusCode).toBe(400);
    expect((await send('SAMLResponse=AAAA&RelayState=x&tenant=other')).statusCode).toBe(400);
    expect((await send(`SAMLResponse=${'A'.repeat(500_000)}`)).statusCode).toBe(413);
  });
});

describe('with SAML switched off', { timeout: 60_000 }, () => {
  it('refuses a new provider, starts nothing and answers nothing at one already saved', async () => {
    const added = await inConsole(adminCookie, 'POST', '/console/sso/providers', settings, off.app);
    expect(added.statusCode).toBe(400);
    expect(added.json<{ errors: { field: string }[] }>().errors[0]?.field).toBe('body.kind');
    const listed = await inConsole(
      adminCookie,
      'GET',
      '/console/sso/providers',
      undefined,
      off.app,
    );
    expect(listed.json()).toMatchObject({ saml: false, providers: [{ id: providerId }] });

    const email = `ada@${domain}`;
    expect((await start(email, off.app)).json()).toEqual({ url: null });
    const begun = await begin(email);
    const xml = answer(parts(begun.requestId, 'saml-ada', email));
    expect((await post(xml, begun.relayState, { app: off.app })).statusCode).toBe(403);
    const complete = await off.app.inject({
      method: 'GET',
      url: `/api/auth/tenants/${tenant.slug}/sso/saml/complete?handle=${'x'.repeat(43)}`,
      headers: { host: 'console.example.org', cookie: begun.cookie },
    });
    expect(complete.statusCode).toBe(404);
  });

  it('still lets an administrator remove one', async () => {
    const gone = await inConsole(
      otherCookie,
      'DELETE',
      `/console/sso/providers/${otherProviderId}`,
      undefined,
      off.app,
    );
    expect(gone.statusCode).toBe(204);
  });
});
