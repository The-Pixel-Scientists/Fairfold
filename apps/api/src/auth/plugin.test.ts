// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The auth plugin in the built app, with no database: requests here carry no
// session cookie, so nothing connects. Hosts, origins, bodies (raw uploads
// too), the one-click unsubscribe exemption, CORS, and the rule that no
// Better Auth endpoint answers.

import { connect } from 'node:net';

import { issueClientToken } from '@pixel-scientists/connect/contracts';
import {
  archiveList,
  createList,
  findByExternalReference,
  updateList,
} from '@pixel-scientists/crm/contracts';
import { createDatabase } from '@pixel-scientists/db';
import { defineRoute } from '@pixel-scientists/domain/api';
import { authRoutes } from '@pixel-scientists/domain/auth';
import { listFeedbackTemplates, publicFormRoutes } from '@pixel-scientists/forms/contracts';
import { attachmentRoutes } from '@pixel-scientists/grants/contracts';
import { confirmUnsubscribe } from '@pixel-scientists/party/contracts';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { captureLogs } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { ConfigError, Secret } from '../config.ts';
import { createLogger } from '../logger.ts';
import { ApiError } from '../problems.ts';
import type { AgentEndpoint } from '../modules/types.ts';
import { route, type Route } from '../routes/register.ts';
import { createBetterAuth } from './better-auth.ts';
import { newToken } from './cookies.ts';
import { createAuth, loadAuthSettings, type Auth } from './index.ts';

const CONSOLE = 'https://console.example.org';
const PORTAL = 'https://apply.example.org';

const env = {
  TPS_AUTH_SECRET: newToken(),
  TPS_DB_APP_AUTH_PASSWORD: 'a-long-enough-password',
  TPS_CONSOLE_ORIGIN: CONSOLE,
  TPS_PORTAL_ORIGIN: PORTAL,
};

/** A database that is never reached. */
const database = {
  host: '127.0.0.1',
  port: 9,
  database: 'tps_unused',
  password: new Secret('x'.repeat(16)),
};

const opened: { app: FastifyInstance; auth: Auth }[] = [];

/** Why the guard or a route refused the last request, from its log line. */
const reason = (logs: ReturnType<typeof captureLogs>) =>
  logs.lines().findLast((line) => line.msg === 'The request was refused')?.reason;

/** Better Auth as createAuth() configures it, for its endpoints and options only. */
const betterAuth = () =>
  createBetterAuth(
    loadAuthSettings(env),
    createDatabase<unknown>({
      ...database,
      role: 'app_auth',
      password: database.password.reveal(),
      applicationName: 'tps-unused',
    }),
  );

/** A path, and the variants a lenient router might also match. */
const variants = (path: string) => [
  path,
  `${path}/`,
  path.toUpperCase(),
  path.replace('/', '//'),
  path.replace(/[a-z]/, (letter) => `%${letter.charCodeAt(0).toString(16)}`),
];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const { app, auth } of opened.splice(0)) {
    await app.close();
    await auth.close();
  }
});

async function start(
  options: {
    trustProxy?: string[];
    settings?: Record<string, string>;
    routes?: Route[];
    agents?: AgentEndpoint;
  } = {},
) {
  const logs = captureLogs();
  const logger = createLogger({ level: 'info', destination: logs.stream });
  const auth = createAuth(loadAuthSettings(options.settings ?? env), { database, log: logger });
  const app = await buildApp({
    logger,
    checkDatabase: () => Promise.resolve(),
    auth,
    ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
    ...(options.agents === undefined ? {} : { agents: options.agents }),
    ...(options.routes === undefined
      ? {}
      : { routes: options.routes, resolvers: { own_application: () => Promise.resolve(true) } }),
  });
  opened.push({ app, auth });
  return { app, auth, logs };
}

const signOut = (
  headers: Record<string, string>,
  extra: { remoteAddress?: string; payload?: string; url?: string } = {},
) => ({ method: 'POST', url: '/api/auth/sign-out', headers, ...extra }) as const;

/** The status code of one request written to the listening app as raw HTTP. */
async function rawStatus(app: FastifyInstance, request: string): Promise<number> {
  if (!app.server.listening) await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === 'string') throw new Error('Not listening on TCP.');
  const response = await new Promise<string>((resolve, reject) => {
    const socket = connect(address.port, '127.0.0.1', () => socket.end(request));
    let text = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => (text += chunk));
    socket.on('end', () => {
      resolve(text);
    });
    socket.on('error', reject);
  });
  return Number(/^HTTP\/1\.1 (\d{3}) /.exec(response)?.[1]);
}

describe('hosts', () => {
  it('answers 404 to a host that is not configured, and still serves the probes', async () => {
    const { app } = await start();
    const unknown = await app.inject({
      url: '/api/auth/session',
      headers: { host: 'evil.example' },
    });
    expect(unknown.statusCode).toBe(404);
    for (const url of ['/health', '/health/ready']) {
      const probe = await app.inject({ url, headers: { host: 'evil.example' } });
      expect(probe.statusCode, url).toBe(200);
    }
    const document = await app.inject({ url: '/openapi.json', headers: { host: 'evil.example' } });
    expect(document.statusCode).not.toBe(404);
  });

  it('resolves a host however its case, trailing dot and port are written', async () => {
    const { app } = await start();
    for (const host of [
      'CONSOLE.example.org',
      'console.example.org.',
      'console.example.org:8443',
    ]) {
      const response = await app.inject(signOut({ host, origin: CONSOLE }));
      // Through the guard to the route, which wants a session.
      expect(response.statusCode, host).toBe(401);
    }
  });

  it('ignores X-Forwarded-Host from an address that is not a trusted proxy', async () => {
    const { app } = await start({ trustProxy: ['10.0.0.1'] });
    const spoofed = await app.inject(
      signOut({
        host: 'apply.example.org',
        'x-forwarded-host': 'console.example.org',
        origin: CONSOLE,
      }),
    );
    // Still the portal, so the console's origin is refused.
    expect(spoofed.statusCode).toBe(403);
  });

  it('believes X-Forwarded-Host from a trusted proxy', async () => {
    const { app } = await start({ trustProxy: ['127.0.0.1'] });
    const forwarded = await app.inject(
      signOut({
        host: 'internal:3000',
        'x-forwarded-host': 'console.example.org',
        origin: CONSOLE,
      }),
    );
    expect(forwarded.statusCode).toBe(401);
    const untrusted = await app.inject(
      signOut(
        { host: 'internal:3000', 'x-forwarded-host': 'console.example.org', origin: CONSOLE },
        { remoteAddress: '203.0.113.9' },
      ),
    );
    expect(untrusted.statusCode).toBe(404);
  });

  it('logs a warning at start-up when both apps share one host', async () => {
    const { logs } = await start({
      settings: {
        ...env,
        TPS_CONSOLE_ORIGIN: 'https://grants.example.org',
        TPS_PORTAL_ORIGIN: 'https://grants.example.org',
        TPS_CONSOLE_PATH_PREFIX: '/console',
      },
    });
    expect(logs.lines()).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        msg: expect.stringContaining('share one host') as unknown,
      }),
    );
  });
});

describe('request logs', () => {
  it('hold no cookie, token or client address', async () => {
    const { app, logs } = await start();
    const token = newToken();
    await app.inject({
      url: '/api/auth/session',
      headers: { host: 'console.example.org', cookie: `__Host-tps_portal_session=${token}` },
      remoteAddress: '203.0.113.9',
    });
    expect(logs.lines().length).toBeGreaterThan(0);
    for (const secret of [token, 'tps_portal_session', '203.0.113.9', env.TPS_AUTH_SECRET]) {
      expect(logs.text()).not.toContain(secret);
    }
  });
});

describe('the request guard', () => {
  it('refuses a portal-origin POST to a console host, and one with no origin', async () => {
    const { app } = await start();
    const portal = await app.inject(signOut({ host: 'console.example.org', origin: PORTAL }));
    expect(portal.statusCode).toBe(403);
    const none = await app.inject(signOut({ host: 'console.example.org' }));
    expect(none.statusCode).toBe(403);
    const own = await app.inject(signOut({ host: 'apply.example.org', origin: PORTAL }));
    expect(own.statusCode).toBe(401);
  });

  it('guards a path the router decodes, however it is escaped', async () => {
    const { app } = await start();
    const foreign = { host: 'console.example.org', origin: 'https://evil.example' };
    for (const url of [
      '/%61pi/auth/sign-out',
      '/%61%70%69/auth/sign-out',
      '/api/auth/sign%2Dout',
    ]) {
      const refused = await app.inject(
        signOut({ ...foreign, 'content-type': 'text/plain' }, { url, payload: 'a=1' }),
      );
      expect(refused.statusCode, url).toBe(403);
      const unknown = await app.inject(signOut({ host: 'evil.example' }, { url }));
      expect(unknown.statusCode, url).toBe(404);
    }
  });

  it('guards an absolute-form request target', async () => {
    const { app } = await start();
    const request = (host: string) =>
      [
        'POST http://console.example.org/api/auth/sign-out HTTP/1.1',
        `Host: ${host}`,
        'Origin: https://evil.example',
        'Content-Type: text/plain',
        'Content-Length: 3',
        'Connection: close',
        '',
        'a=1',
      ].join('\r\n');
    expect(await rawStatus(app, request('console.example.org'))).toBe(403);
    expect(await rawStatus(app, request('evil.example'))).toBe(404);
  });

  it('guards an escaped path under the console prefix on a single host', async () => {
    const origin = 'https://grants.example.org';
    const { app } = await start({
      settings: {
        ...env,
        TPS_CONSOLE_ORIGIN: origin,
        TPS_PORTAL_ORIGIN: origin,
        TPS_CONSOLE_PATH_PREFIX: '/console',
      },
    });
    const url = '/console/%61pi/auth/sign-out';
    const foreign = await app.inject(
      signOut({ host: 'grants.example.org', origin: 'https://evil.example' }, { url }),
    );
    expect(foreign.statusCode).toBe(403);
  });

  it('refuses a body that is not JSON', async () => {
    const { app } = await start();
    const headers = { host: 'console.example.org', origin: CONSOLE };
    for (const type of [
      'text/plain',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=x',
    ]) {
      const response = await app.inject(
        signOut({ ...headers, 'content-type': type }, { payload: 'a=1' }),
      );
      expect(response.statusCode, type).toBe(415);
    }
    const untyped = await app.inject({ ...signOut(headers), payload: Buffer.from('{}') });
    expect(untyped.statusCode).toBe(415);
  });

  it('sends no CORS header, even to a preflight from another origin', async () => {
    const { app } = await start();
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/session',
      headers: {
        host: 'console.example.org',
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      },
    });
    expect(preflight.statusCode).toBe(403);
    expect(
      Object.keys(preflight.headers).filter((name) => name.startsWith('access-control-')),
    ).toEqual([]);
  });
});

describe('the embed host', () => {
  const EMBED = 'https://funder-forms.example.net';
  const FORM = '/api/public/tenants/northfield/forms/0b8f3a52-6c1d-4e7a-9f20-3d5c8e1b7a64';
  const host = 'funder-forms.example.net';
  const settings = { ...env, TPS_EMBED_ORIGIN: EMBED };
  // Refusing with a code of its own shows a request got past the guard.
  const reached = () => Promise.reject(new ApiError(404, undefined, { reason: 'reached' }));
  const routes = [
    route(publicFormRoutes.getPublicForm, reached),
    route(publicFormRoutes.submitPublicResponse, reached),
    route(listFeedbackTemplates, reached),
  ];

  it("reads a tenant's public routes, and nothing else, whatever cookie comes with it", async () => {
    const { app, logs } = await start({ settings, routes });
    await app.inject({ url: FORM, headers: { host } });
    expect(reason(logs)).toBe('reached');

    const cookie = `__Host-tps_console_session=${newToken()}`;
    for (const url of ['/api/auth/session', '/api/console/form-templates']) {
      const refused = await app.inject({ url, headers: { host, cookie } });
      expect(refused.statusCode, url).toBe(404);
      expect(reason(logs), url).toBe('unknown_host');
    }
  });

  it('takes a response from its own pages only, as JSON', async () => {
    const { app, logs } = await start({ settings, routes });
    const send = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: `${FORM}/responses`,
        headers: { host, 'content-type': 'application/json', ...headers },
        payload: '{}',
      });
    for (const origin of [undefined, PORTAL, CONSOLE, 'https://www.funder.example']) {
      const refused = await send(origin === undefined ? {} : { origin });
      expect(refused.statusCode, origin).toBe(403);
      expect(reason(logs), origin).toBe('origin');
    }
    expect((await send({ origin: EMBED, 'content-type': 'text/plain' })).statusCode).toBe(415);
    expect((await send({ origin: EMBED })).statusCode).toBe(400);
  });

  it('is a host like any other that is not configured when it is not set', async () => {
    const { app, logs } = await start({ routes });
    expect((await app.inject({ url: FORM, headers: { host } })).statusCode).toBe(404);
    expect(reason(logs)).toBe('unknown_host');
  });
});

describe('a raw upload', () => {
  const refuse = () =>
    Promise.reject(new Error('No upload reaches its handler without a session.'));
  const upload = route(attachmentRoutes.uploadAttachment, refuse, { replay: refuse });
  const url =
    '/api/portal/applications/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/fields/f_accounts/files';
  const send = (headers: Record<string, string>, to = url) =>
    ({
      method: 'POST',
      url: to,
      headers: { host: 'apply.example.org', 'file-name': 'accounts.pdf', ...headers },
      payload: Buffer.from('%PDF-1.7'),
    }) as const;
  const octets = { 'content-type': 'application/octet-stream' };

  it('reaches its route from its own origin, which then wants a session', async () => {
    const { app } = await start({ routes: [upload] });
    const response = await app.inject(send({ ...octets, origin: PORTAL }));
    expect(response.statusCode).toBe(401);
  });

  it('is still refused from another origin, or with none', async () => {
    const { app, logs } = await start({ routes: [upload] });
    for (const origin of [CONSOLE, 'https://evil.example', undefined]) {
      const response = await app.inject(
        send({ ...octets, ...(origin === undefined ? {} : { origin }) }),
      );
      expect(response.statusCode, origin).toBe(403);
      expect(reason(logs), origin).toBe('origin');
    }
  });

  it('is refused in any other content type', async () => {
    const { app, logs } = await start({ routes: [upload] });
    for (const type of [
      'text/plain',
      'application/x-octet-stream',
      'multipart/form-data; boundary=x',
    ]) {
      const response = await app.inject(send({ 'content-type': type, origin: PORTAL }));
      expect(response.statusCode, type).toBe(415);
      expect(reason(logs), type).toBe('not_json');
    }
  });

  it('is refused as application/octet-stream on any other route', async () => {
    const { app, logs } = await start({ routes: [upload] });
    for (const [to, host, origin] of [
      ['/api/auth/sign-out', 'apply.example.org', PORTAL],
      ['/api/auth/sign-out', 'console.example.org', CONSOLE],
      ['/api/portal/no-such-route', 'apply.example.org', PORTAL],
    ] as const) {
      const response = await app.inject(send({ ...octets, host, origin }, to));
      expect(response.statusCode, to).toBe(415);
      expect(reason(logs), to).toBe('not_json');
    }
  });
});

describe("an API client's token request", () => {
  const reached = vi.fn(() =>
    Promise.resolve({
      access_token: 'fct_synthetic',
      token_type: 'Bearer' as const,
      expires_in: 900,
    }),
  );
  const routes = [
    route(issueClientToken, reached),
    route(
      defineRoute({
        audience: 'public',
        module: 'connect',
        permission: null,
        scope: null,
        method: 'POST',
        path: '/public/oauth/other',
        summary: 'A public POST that is not the client token route',
        body: z.strictObject({ note: z.string().max(100) }),
        responses: { 200: z.object({ outcome: z.string() }) },
      }),
      () => Promise.resolve({ outcome: 'reached' }),
    ),
  ];
  const form = 'application/x-www-form-urlencoded';
  const payload = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: '3f2b8c1e-5a47-4d0b-9c36-7e1f0a2b4c5d',
    client_secret: 'fcs_synthetic',
  }).toString();
  const post = (headers: Record<string, string>, url = '/api/public/oauth/token') =>
    ({
      method: 'POST',
      url,
      headers: { host: 'console.example.org', 'content-type': form, ...headers },
      payload,
    }) as const;

  afterEach(() => {
    reached.mockClear();
  });

  it('lets a server post the OAuth form with no origin through to the route, on either host', async () => {
    const { app } = await start({ routes });
    for (const host of ['console.example.org', 'apply.example.org']) {
      const response = await app.inject(post({ host }));
      expect(response.statusCode, host).toBe(200);
    }
    expect(reached).toHaveBeenCalledTimes(2);
  });

  it('leaves the form to the contract, which takes each grant in its own strict form', async () => {
    const { app } = await start({ routes });
    for (const body of [
      payload.replace('client_credentials', 'password'),
      `${payload}&scope=all`,
      'grant_type=client_credentials',
      '',
    ]) {
      const response = await app.inject({ ...post({}), payload: body });
      expect(response.statusCode, body).toBe(400);
    }
    expect(reached).not.toHaveBeenCalled();
  });

  it('is refused from any origin, with no origin as anything but a urlencoded form, and on any other route', async () => {
    const { app, logs } = await start({ routes });
    for (const origin of ['https://evil.example', PORTAL, 'null', '']) {
      const response = await app.inject(post({ origin }));
      expect(response.statusCode, origin).toBe(403);
      expect(reason(logs), origin).toBe('origin');
    }
    for (const type of ['application/json', 'multipart/form-data; boundary=x', 'text/plain']) {
      const response = await app.inject(post({ 'content-type': type }));
      expect(response.statusCode, type).toBe(415);
      expect(response.json(), type).toMatchObject({
        detail:
          'Send the request as a form, with the content type application/x-www-form-urlencoded.',
      });
      expect(reason(logs), type).toBe('not_form');
    }
    const refused = [
      post({}, '/api/public/oauth/other'),
      post({}, '/api/public/oauth/token/again'),
      post({}, '/api/auth/sign-out'),
    ];
    for (const request of refused) {
      const response = await app.inject(request);
      expect(response.statusCode, request.url).toBe(403);
      expect(reason(logs), request.url).toBe('origin');
    }
    // From the console's own origin the usual rule holds: a body is JSON or nothing.
    const own = await app.inject(post({ origin: CONSOLE }));
    expect(own.statusCode).toBe(415);
    expect(reached).not.toHaveBeenCalled();
  });
});

describe('the agent endpoint', () => {
  // No token counts here, so a request that reaches the endpoint is answered 401.
  const agents: AgentEndpoint = {
    consoleBase: CONSOLE,
    readAccess: () => Promise.resolve(null),
    recordCall: () => Promise.resolve(),
    saveDraft: () => Promise.reject(new Error('No token counts, so nothing is drafted.')),
    propose: () => Promise.reject(new Error('No token counts, so nothing is proposed.')),
    tools: () => [],
  };
  const post = (headers: Record<string, string>) =>
    ({
      method: 'POST',
      url: '/api/mcp/northfield',
      headers: { host: 'console.example.org', 'content-type': 'application/json', ...headers },
      payload: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    }) as const;

  it('lets a program with no origin through to the endpoint, which asks for its token', async () => {
    const { app, logs } = await start({ agents });
    const response = await app.inject(post({ authorization: 'Bearer fca_synthetic' }));
    expect(response.statusCode).toBe(401);
    expect(reason(logs)).toBe('bad_agent_token');
    expect(response.headers['www-authenticate']).toBe(
      `Bearer resource_metadata="${CONSOLE}/api/mcp/northfield/.well-known/oauth-protected-resource"`,
    );
  });

  it('is refused from any origin, its own included, on the portal host, and as anything but JSON', async () => {
    const { app, logs } = await start({ agents });
    for (const origin of [CONSOLE, PORTAL, 'https://evil.example', 'null', '']) {
      const response = await app.inject(post({ origin }));
      expect(response.statusCode, origin).toBe(403);
      expect(reason(logs), origin).toBe('origin');
    }
    const portal = await app.inject(post({ host: 'apply.example.org' }));
    expect(portal.statusCode).toBe(403);
    expect(reason(logs)).toBe('origin');
    const form = await app.inject(post({ 'content-type': 'application/x-www-form-urlencoded' }));
    expect(form.statusCode).toBe(415);
  });
});

describe("an API client's change", () => {
  // No token is read here, so a request that reaches its route is answered 401.
  const unreached = () => Promise.reject(new Error('No session, so nothing runs.'));
  const replay = { replay: unreached };
  const routes = [
    route(createList, unreached, replay),
    route(updateList, unreached, { ...replay, lastChange: unreached }),
    route(findByExternalReference, unreached),
    route(archiveList, unreached),
  ];
  const list = `/console/crm/lists/${'0'.repeat(8)}-0000-4000-8000-000000000001`;
  const change = (
    headers: Record<string, string> = {},
    url = '/console/crm/lists',
    method: 'POST' | 'PATCH' = 'POST',
  ) =>
    ({
      method,
      url: `/api${url}`,
      headers: {
        host: 'console.example.org',
        'content-type': 'application/json',
        authorization: 'Bearer fct_synthetic',
        ...headers,
      },
      payload: '{}',
    }) as const;

  it('goes through to a route open to clients, to make, change or look something up', async () => {
    const { app, logs } = await start({ routes });
    for (const request of [
      change(),
      change({}, list, 'PATCH'),
      change({}, '/console/crm/external-references/match'),
    ]) {
      expect((await app.inject(request)).statusCode, request.url).toBe(401);
      expect(reason(logs), request.url).not.toBe('origin');
    }
  });

  it('is refused from any page, with no token of ours, on the portal host, and on any other route', async () => {
    const { app, logs } = await start({ routes });
    for (const request of [
      change({ origin: PORTAL }),
      change({ origin: 'https://evil.example' }),
      change({ origin: 'null' }),
      change({ origin: '' }),
      change({ authorization: 'Bearer something-else' }),
      change({ authorization: 'Basic fct_synthetic' }),
      change({ authorization: '', cookie: `__Host-tps_console_session=${newToken()}` }),
      change({ host: 'apply.example.org' }),
      change({}, `${list}/archive`),
    ]) {
      expect((await app.inject(request)).statusCode, JSON.stringify(request)).toBe(403);
      expect(reason(logs), JSON.stringify(request)).toBe('origin');
    }
    const form = change({ 'content-type': 'application/x-www-form-urlencoded' });
    expect((await app.inject(form)).statusCode).toBe(415);
  });

  it('carries no weight from a cookie beside its token: the token alone says who calls', async () => {
    const { app } = await start({ routes });
    // A cookie that was read would be looked up, and there is no database here to answer.
    const both = change({ cookie: `__Host-tps_console_session=${newToken()}` });
    expect((await app.inject(both)).statusCode).toBe(401);
  });
});

describe('a one-click unsubscribe', () => {
  const reached = vi.fn(() => Promise.resolve({ outcome: 'unsubscribed' as const }));
  const routes = [
    route(confirmUnsubscribe, reached),
    // The same contract one segment further down: the match is exact, never a prefix.
    route(defineRoute({ ...confirmUnsubscribe, path: '/public/unsubscribe/again' }), reached),
    route(
      defineRoute({
        audience: 'public',
        module: 'party',
        permission: null,
        scope: null,
        method: 'POST',
        path: '/public/unsubscribe-later',
        summary: 'A public POST that is not a one-click unsubscribe',
        query: confirmUnsubscribe.query,
        body: z.strictObject({ note: z.string().max(100) }),
        responses: confirmUnsubscribe.responses,
      }),
      reached,
    ),
  ];
  const token = 'a'.repeat(43);
  const url = `/api/public/unsubscribe?token=${token}`;
  const form = 'application/x-www-form-urlencoded';
  const multipart = 'multipart/form-data; boundary=x';
  const post = (
    headers: Record<string, string>,
    extra: { method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; url?: string } = {},
  ) =>
    ({
      method: 'POST',
      url,
      headers: { host: 'apply.example.org', 'content-type': form, ...headers },
      payload: 'List-Unsubscribe=One-Click',
      ...extra,
    }) as const;

  afterEach(() => {
    reached.mockClear();
  });

  it('lets a mail client post its form with no origin through to the route', async () => {
    const { app } = await start({ routes });
    for (const type of [form, `${form}; charset=utf-8`]) {
      const response = await app.inject(post({ 'content-type': type }));
      expect(response.statusCode, type).toBe(200);
    }
    expect(reached).toHaveBeenCalledTimes(2);
  });

  it('lets a mail client post it as multipart with no origin, which the route then parses', async () => {
    const { app } = await start({ routes });
    const response = await app.inject({
      ...post({ 'content-type': multipart }),
      payload: [
        '--x',
        'Content-Disposition: form-data; name="List-Unsubscribe"',
        '',
        'One-Click',
        '--x--',
        '',
      ].join('\r\n'),
    });
    expect(response.statusCode).toBe(200);
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it('leaves the body to the contract, which takes only List-Unsubscribe=One-Click', async () => {
    const { app } = await start({ routes });
    for (const payload of ['List-Unsubscribe=Other', 'List-Unsubscribe=One-Click&more=1', '']) {
      const response = await app.inject({ ...post({}), payload });
      expect(response.statusCode, payload).toBe(400);
    }
    expect(reached).not.toHaveBeenCalled();
  });

  it('is still refused from any origin but our own, which must send JSON', async () => {
    const { app, logs } = await start({ routes });
    for (const origin of ['https://evil.example', CONSOLE, 'null', '']) {
      const response = await app.inject(post({ origin }));
      expect(response.statusCode, origin).toBe(403);
      expect(reason(logs), origin).toBe('origin');
    }
    const own = await app.inject(post({ origin: PORTAL }));
    expect(own.statusCode).toBe(415);
    expect(reason(logs)).toBe('not_json');
    expect(reached).not.toHaveBeenCalled();
  });

  it('is refused with no origin on any other route, method, content type or host', async () => {
    const { app, logs } = await start({ routes });
    const refused = [
      post({}, { url: `/api/public/unsubscribe/again?token=${token}` }),
      post({}, { url: `/api/public/unsubscribe-later?token=${token}` }),
      post({}, { url: '/api/public/no-such-route' }),
      post({}, { url: '/api/auth/sign-out' }),
      ...(['PUT', 'PATCH', 'DELETE'] as const).map((method) => post({}, { method })),
      ...['application/json', 'text/plain'].map((type) => post({ 'content-type': type })),
      post({ 'content-type': multipart }, { url: `/api/public/unsubscribe/again?token=${token}` }),
      post({ 'content-type': multipart }, { url: `/api/public/unsubscribe-later?token=${token}` }),
      post({ 'content-type': multipart }, { url: '/api/public/no-such-route' }),
      post({ 'content-type': multipart, host: 'console.example.org' }),
      { ...post({}), headers: { host: 'apply.example.org' } },
      post({ host: 'console.example.org' }),
    ];
    for (const request of refused) {
      const response = await app.inject(request);
      const label = `${request.method} ${request.url} ${JSON.stringify(request.headers)}`;
      expect(response.statusCode, label).toBe(403);
      expect(reason(logs), label).toBe('origin');
    }
    expect(reached).not.toHaveBeenCalled();
  });
});

describe('Better Auth', () => {
  it('refuses to start while a variable it reads would override our settings', () => {
    for (const name of [
      'BETTER_AUTH_SECRET',
      'BETTER_AUTH_SECRETS',
      'AUTH_SECRET',
      'BETTER_AUTH_URL',
      'AUTH_URL',
      'BASE_URL',
      'NUXT_PUBLIC_AUTH_URL',
      'NEXT_PUBLIC_BETTER_AUTH_URL',
      'BETTER_AUTH_TRUSTED_ORIGINS',
      'BETTER_AUTH_TELEMETRY',
      'BETTER_AUTH_TELEMETRY_ENDPOINT',
      'BETTER_AUTH_TELEMETRY_ID',
    ]) {
      vi.stubEnv(
        name,
        name.includes('URL') || name.includes('ORIGIN') ? 'https://evil.example' : '1',
      );
      let problems: readonly string[] = [];
      try {
        const log = createLogger({ level: 'info', destination: captureLogs().stream });
        createAuth(loadAuthSettings(env), { database, log });
      } catch (error) {
        if (!(error instanceof ConfigError)) throw error;
        problems = error.problems;
      }
      expect(problems, name).toEqual([`Unset ${name}: the API configures Better Auth itself.`]);
      vi.unstubAllEnvs();
    }
  });

  it('is not handed to the rest of the API', async () => {
    const { auth } = await start();
    expect(auth).not.toHaveProperty('betterAuth');
  });

  it('answers on none of its endpoints, in any spelling; only our contract routes answer', async () => {
    const { app } = await start();
    const ours = new Set(Object.values(authRoutes).map((r) => `${r.method} /api${r.path}`));
    const answered: string[] = [];
    const walked: string[] = [];
    for (const endpoint of Object.values(betterAuth().api) as {
      path?: string;
      options?: { method?: string | string[] };
    }[]) {
      if (endpoint.path === undefined) continue;
      walked.push(endpoint.path);
      const path = endpoint.path.replaceAll(/:[a-z]+/gi, 'x');
      for (const method of [endpoint.options?.method ?? 'GET'].flat()) {
        if (ours.has(`${method} /api/auth${path}`)) continue;
        for (const url of variants(path).map((variant) => `/api/auth${variant}`)) {
          const response = await app.inject({
            method: method as 'GET' | 'POST',
            url,
            headers: {
              host: 'console.example.org',
              origin: CONSOLE,
              'content-type': 'application/json',
            },
            ...(method === 'GET' ? {} : { payload: '{}' }),
          });
          if (response.statusCode !== 404) {
            answered.push(`${method} ${url} ${String(response.statusCode)}`);
          }
        }
      }
    }
    expect(answered).toEqual([]);
    // Our own routes handle backup codes (ADR 0010): Better Auth's two answer
    // nothing, and its view-backup-codes is server-only, with no path at all.
    expect(walked).toEqual(
      expect.arrayContaining([
        '/two-factor/verify-backup-code',
        '/two-factor/generate-backup-codes',
      ]),
    );
    expect((betterAuth().api.viewBackupCodes as { path?: string }).path).toBeUndefined();
  });

  it('is configured to ADR 0010', () => {
    const { options } = betterAuth();
    expect(options).toMatchObject({
      basePath: '/api/auth',
      trustedOrigins: [CONSOLE, PORTAL],
      telemetry: { enabled: false },
      emailAndPassword: {
        enabled: true,
        disableSignUp: true,
        requireEmailVerification: true,
        autoSignIn: false,
      },
      emailVerification: { autoSignInAfterVerification: false },
      session: { cookieCache: { enabled: false } },
      account: { accountLinking: { enabled: false } },
      verification: { storeIdentifier: 'hashed' },
      advanced: { useSecureCookies: true, ipAddress: { ipAddressHeaders: ['x-tps-client-ip'] } },
    });
    expect(options.plugins.map((plugin) => plugin.id)).toEqual(['two-factor']);
  });
});
