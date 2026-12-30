// SPDX-License-Identifier: AGPL-3.0-or-later

import { messages } from '@pixel-scientists/domain/platform';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createLogger } from './logger.ts';
import { unkeepableText } from './request-text.ts';
import { createServer } from './server.ts';

// Building the server loads Fastify, which is slow on a cold start.
vi.setConfig({ testTimeout: 15_000 });

const NUL = String.fromCharCode(0);

describe('unkeepableText', () => {
  it('finds the null character in any text, at any depth, and says where', () => {
    expect(
      unkeepableText({
        title: `a${NUL}b`,
        note: 'plain',
        steps: [{ text: 'fine' }, { text: NUL }],
        answers: { f_one: [`x${NUL}`], [`f_${NUL}`]: 'named' },
        count: 0,
        none: null,
      }),
    ).toEqual([['title'], ['steps', '1', 'text'], ['answers', 'f_one', '0'], ['answers']]);
    expect(unkeepableText(NUL)).toEqual([[]]);
  });

  it('takes every other character, and what is not text', () => {
    expect(
      unkeepableText({ text: 'Tab\t, new line\n, café, 日本, \u{1F600}, \u0001', n: 1, b: true }),
    ).toEqual([]);
    expect(unkeepableText(Buffer.from([0, 0, 0]))).toEqual([]);
    expect(unkeepableText(undefined)).toEqual([]);
  });

  it('stops at twenty', () => {
    expect(unkeepableText(Array.from({ length: 50 }, () => NUL))).toHaveLength(20);
  });
});

describe('a route sent the null character', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function start(): { server: FastifyInstance; reached: () => number } {
    const server = createServer(createLogger({ level: 'silent' }));
    app = server;
    let reached = 0;
    const routes = server.withTypeProvider<ZodTypeProvider>();
    routes.get(
      '/things',
      { schema: { querystring: z.strictObject({ q: z.string().max(100).optional() }) } },
      () => ({ reached: (reached += 1) }),
    );
    routes.post(
      '/things/:name',
      {
        schema: {
          params: z.strictObject({ name: z.string() }),
          body: z.strictObject({ title: z.string(), tags: z.array(z.string()).default([]) }),
        },
      },
      () => ({ reached: (reached += 1) }),
    );
    return { server, reached: () => reached };
  }

  it('refuses it in a search, a body and a path, at the field, before the route runs', async () => {
    const { server, reached } = start();
    const search = await server.inject({ method: 'GET', url: '/things?q=%00' });
    expect(search.statusCode).toBe(400);
    expect(search.json()).toMatchObject({
      errors: [{ field: 'query.q', message: messages.notValid }],
    });

    const body = await server.inject({
      method: 'POST',
      url: '/things/one',
      payload: { title: `a${NUL}b`, tags: ['fine', NUL] },
    });
    expect(body.statusCode).toBe(400);
    expect(body.json()).toMatchObject({
      errors: [
        { field: 'body.title', message: messages.notValid },
        { field: 'body.tags.1', message: messages.notValid },
      ],
    });

    const path = await server.inject({
      method: 'POST',
      url: '/things/a%00b',
      payload: { title: 'Synthetic' },
    });
    expect(path.statusCode).toBe(400);
    expect(reached()).toBe(0);
  });

  it('leaves every other request alone', async () => {
    const { server, reached } = start();
    const search = await server.inject({ method: 'GET', url: '/things?q=caf%C3%A9%09' });
    expect(search.statusCode).toBe(200);
    const body = await server.inject({
      method: 'POST',
      url: '/things/one',
      payload: { title: 'Line one\nLine two', tags: ['\u0001'] },
    });
    expect(body.statusCode).toBe(200);
    expect(reached()).toBe(2);
  });
});
