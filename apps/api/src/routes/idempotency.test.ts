// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Idempotent routes without a database: the request hash, what start-up
// refuses, the key check before the transaction, the OpenAPI document, and a
// walk over every route the API registers.

import { clientChange, defineRoute } from '@pixel-scientists/domain/api';
import { submitPublicResponse } from '@pixel-scientists/forms/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import type { InTenant } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { requestHash } from './idempotency.ts';
import { route } from './register.ts';

vi.setConfig({ testTimeout: 15_000 });

const body = z.strictObject({ name: z.string() });
const member = {
  method: 'POST',
  path: '/console/widgets',
  audience: 'console',
  module: 'platform',
  permission: 'platform.settings.manage',
  scope: 'tenant',
  summary: 'Create a widget',
  body,
  responses: { 201: z.strictObject({ id: z.uuid() }) },
} as const;
const idempotent = defineRoute({ ...member, idempotent: true });
const plain = defineRoute({ ...member, responses: { 200: z.strictObject({ id: z.uuid() }) } });

const created = () => Promise.resolve({ id: crypto.randomUUID() });
const quiet = { logger: createLogger({ level: 'silent' }), checkDatabase: () => Promise.resolve() };
const hash = (input: { params?: unknown; query?: unknown; body?: unknown }, id = 'POST /x') =>
  requestHash(id, { params: input.params, query: input.query, body: input.body }).toString('hex');

describe('the request hash', () => {
  it('ignores member order and takes every level, the route and the path', () => {
    const a = hash({ body: { a: 1, b: { c: 2, d: [1, { e: 3, f: 4 }] } } });
    expect(hash({ body: { b: { d: [1, { f: 4, e: 3 }], c: 2 }, a: 1 } })).toBe(a);
    expect(hash({ body: { a: 1, b: { c: 2, d: [1, { e: 3, f: 5 }] } } })).not.toBe(a);
    expect(hash({ body: { a: 1 } }, 'POST /y')).not.toBe(hash({ body: { a: 1 } }));
    expect(hash({ params: { id: '1' } })).not.toBe(hash({ params: { id: '2' } }));
  });

  it('digests bytes, and reads a missing part as null', () => {
    const bytes = (value: string) => ({ name: 'f', bytes: Buffer.from(value) });
    expect(hash({ body: bytes('one') })).toBe(hash({ body: bytes('one') }));
    expect(hash({ body: bytes('one') })).not.toBe(hash({ body: bytes('two') }));
    expect(hash({})).toBe(hash({ params: null, query: undefined, body: null }));
  });
});

describe('start-up', () => {
  it('stops for an idempotent route without a replay reader', async () => {
    await expect(
      buildApp({ ...quiet, routes: [route(idempotent, created as never)] }),
    ).rejects.toThrow(/replay reader/);
  });

  it('stops for a replay reader on a route that is not idempotent', async () => {
    const withReader = route(plain, created as never, { replay: created });
    await expect(buildApp({ ...quiet, routes: [withReader] })).rejects.toThrow(/replay reader/);
  });

  const publicPost = defineRoute({
    method: 'POST',
    path: '/public/things',
    audience: 'public',
    module: 'platform',
    permission: null,
    scope: null,
    summary: 'Create',
    idempotent: true,
    body,
    responses: { 201: z.strictObject({ id: z.uuid() }) },
  });

  it('stops for an idempotent public route other than the anonymous response route', async () => {
    await expect(
      buildApp({ ...quiet, routes: [route(publicPost, created as never)] }),
    ).rejects.toThrow(/Only a console or portal route can be idempotent/);
  });

  it('stops for a replay reader on a public route', async () => {
    const withReader = { ...route(submitPublicResponse, created as never), replay: created };
    await expect(buildApp({ ...quiet, routes: [withReader] })).rejects.toThrow(
      /Only a console or portal route has a replay reader/,
    );
  });

  it('gives the anonymous response route its key and the client network, and refuses a request with no key', async () => {
    const seen = vi.fn(created);
    const key = crypto.randomUUID();
    const app = await buildApp({
      ...quiet,
      routes: [route(submitPublicResponse, seen as never)],
    });
    const send = (headers: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: `/api/public/tenants/acme/forms/${crypto.randomUUID()}/responses`,
        headers,
        payload: {
          formVersionId: crypto.randomUUID(),
          respondentToken: `${'A'.repeat(42)}A`,
          proof: null,
          answers: {},
        },
        remoteAddress: '203.0.113.9',
      });

    expect((await send({})).statusCode).toBe(400);
    expect(seen).not.toHaveBeenCalled();
    await send({ 'idempotency-key': key });
    expect(seen).toHaveBeenCalledWith(
      expect.objectContaining({ client: '203.0.113.9', idempotencyKey: key }),
    );
    await app.close();
  });
});

describe('an idempotent route', () => {
  const stand = testAuth();
  const as = () =>
    stand.as({
      app: 'console',
      session: testSession({ app: 'console', tenant: crypto.randomUUID() }),
    });

  async function start(inTenant: InTenant) {
    return buildApp({
      ...quiet,
      inTenant,
      auth: stand.module,
      routes: [route(idempotent, created, { replay: created })],
    });
  }

  it('refuses a missing key after the member check, before the handler’s transaction', async () => {
    const inTenant = vi.fn();
    const app = await start(inTenant);
    const response = await app.inject({
      method: 'POST',
      url: '/api/console/widgets',
      headers: as(),
      payload: { name: 'a' },
    });
    expect(response.statusCode).toBe(400);
    expect(inTenant).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('documents the key header and the two problem statuses', async () => {
    const app = await start(vi.fn());
    const document = (await app.inject({ url: '/openapi.json' })).json<{
      paths: Record<
        string,
        {
          post: {
            parameters: { name: string; in: string; required: boolean }[];
            responses: object;
          };
        }
      >;
    }>();
    const post = document.paths['/console/widgets']?.post;
    expect(post?.parameters).toContainEqual(
      expect.objectContaining({ name: 'idempotency-key', in: 'header', required: true }),
    );
    expect(Object.keys(post?.responses ?? {})).toContain('409');
    await app.close();
  });
});

describe('every registered route', () => {
  const { routes } = composeModules({ publicTenants: {} as never });

  it('that creates with a POST is idempotent and has a replay reader', () => {
    const creates = routes.filter(
      ({ contract }) => contract.method === 'POST' && Object.hasOwn(contract.responses, 201),
    );
    expect(creates.length).toBeGreaterThan(0);
    for (const { contract, replay } of creates) {
      expect(contract, contract.path).toMatchObject({ idempotent: true });
      expect(replay, contract.path).toBeTypeOf('function');
    }
  });

  it('has a replay reader exactly when it is idempotent, or a change an API client may make', () => {
    for (const { contract, replay } of routes) {
      const flagged = (contract as { idempotent?: true }).idempotent === true;
      expect(replay !== undefined, `${contract.method} ${contract.path}`).toBe(
        flagged || clientChange(contract),
      );
    }
  });
});
