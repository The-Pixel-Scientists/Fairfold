// SPDX-License-Identifier: AGPL-3.0-or-later

import { enteredDay, messages, restatedDay } from '@pixel-scientists/domain/platform';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { createLogger } from './logger.ts';
import { dayFields, strayDays } from './request-days.ts';
import { createServer } from './server.ts';

// Building the server loads Fastify, which is slow on a cold start.
vi.setConfig({ testTimeout: 15_000 });

const day = z.iso.date();

interface Node {
  readonly on: string;
  readonly children: readonly Node[];
}
const node: z.ZodType<Node> = z.strictObject({
  on: day,
  get children() {
    return z.array(node);
  },
});

describe('dayFields', () => {
  it('names each field that holds a day or a moment, however it is wrapped', () => {
    const schema = z.strictObject({
      title: z.string(),
      dueOn: day,
      endsOn: day.nullable().optional(),
      opensAt: z.iso.datetime({ offset: true }).default('2026-01-01T00:00:00Z'),
      bounded: enteredDay(),
      eitherOn: z.union([day, z.literal('')]),
      dates: z.array(day).max(5),
      count: z.int(),
    });
    expect([...dayFields(schema)].sort()).toEqual([
      'bounded',
      'dates',
      'dueOn',
      'eitherOn',
      'endsOn',
      'opensAt',
    ]);
  });

  it('finds them inside lists, choices, records and a schema that holds itself', () => {
    const schema = z.strictObject({
      steps: z.array(z.strictObject({ doneOn: day.nullable(), note: z.string() })),
      change: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('time'), newEndsOn: day }),
        z.strictObject({ kind: z.literal('money'), amountMinor: z.int() }),
      ]),
      byName: z.record(z.string(), z.strictObject({ seenOn: day })),
      tree: node,
      both: z.strictObject({ fromOn: day }).and(z.object({ toOn: day.optional() })),
    });
    expect([...dayFields(schema)].sort()).toEqual([
      'doneOn',
      'fromOn',
      'newEndsOn',
      'on',
      'seenOn',
      'toOn',
    ]);
  });

  it('leaves out a day that restates what is stored, which its handler checks', () => {
    const row = z.strictObject({
      dueOn: restatedDay(),
      paidOn: restatedDay().nullable(),
      heldOn: day,
    });
    expect([...dayFields(z.strictObject({ payments: z.array(row) }))]).toEqual(['heldOn']);
  });

  it('names nothing in a schema with no day, or in what is no schema', () => {
    expect(dayFields(z.strictObject({ title: z.string(), year: z.int() })).size).toBe(0);
    expect(dayFields(undefined).size).toBe(0);
    expect(dayFields({ type: 'object' }).size).toBe(0);
  });
});

describe('strayDays', () => {
  const names = new Set(['dueOn', 'opensAt', 'dates']);

  it('finds a year typed short and the year 0, and says where', () => {
    expect(
      strayDays(
        {
          dueOn: '0026-03-31',
          opensAt: '0000-01-01T09:00:00Z',
          dates: ['2026-01-01', '0226-01-01'],
          steps: [{ dueOn: '2026-05-01' }, { dueOn: '0999-12-31' }],
        },
        names,
      ),
    ).toEqual([
      { path: ['dueOn'], format: 'date' },
      { path: ['opensAt'], format: 'datetime' },
      { path: ['dates', '1'], format: 'date' },
      { path: ['steps', '1', 'dueOn'], format: 'date' },
    ]);
  });

  it('takes a day long ago, one far off, and anything that is not under those names', () => {
    expect(
      strayDays(
        {
          dueOn: '1000-01-01',
          opensAt: '2999-12-31T23:59:59+01:00',
          dates: [],
          title: '0026-03-31',
          note: { text: '0026-03-31' },
          count: 26,
          missing: null,
        },
        names,
      ),
    ).toEqual([]);
    expect(strayDays('0026-03-31', names)).toEqual([]);
    expect(strayDays(Buffer.from('0026-03-31'), names)).toEqual([]);
  });

  it('holds a filter to the first day the database can read', () => {
    const filter = new Set(['from', 'to']);
    expect(strayDays({ from: '0001-01-01', to: '9999-12-31' }, filter, '0001-01-01')).toEqual([]);
    expect(strayDays({ from: '0000-12-31' }, filter, '0001-01-01')).toEqual([
      { path: ['from'], format: 'date' },
    ]);
  });

  it('stops at twenty', () => {
    const dates = Array.from({ length: 50 }, () => '0026-03-31');
    expect(strayDays({ dates }, names)).toHaveLength(20);
  });
});

describe('a route with a date in its contract', () => {
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  function start(): FastifyInstance {
    const server = createServer(createLogger({ level: 'silent' }));
    app = server;
    const routes = server.withTypeProvider<ZodTypeProvider>();
    routes.post(
      '/things',
      {
        schema: {
          body: z.strictObject({
            title: z.string().min(1),
            dueOn: day,
            steps: z.array(z.strictObject({ doneOn: day.nullable() })).default([]),
          }),
        },
      },
      (request) => ({ kept: request.body.dueOn }),
    );
    routes.get(
      '/things',
      { schema: { querystring: z.strictObject({ from: day.optional(), to: day.optional() }) } },
      (request) => ({ from: request.query.from ?? null }),
    );
    return server;
  }

  it('refuses a day in the year 26 at its own field, and keeps one in this century', async () => {
    const server = start();
    const kept = await server.inject({
      method: 'POST',
      url: '/things',
      payload: { title: 'Synthetic', dueOn: '2026-03-31' },
    });
    expect([kept.statusCode, kept.json()]).toEqual([200, { kept: '2026-03-31' }]);
    for (const dueOn of ['1887-06-21', '2999-12-31']) {
      const far = await server.inject({
        method: 'POST',
        url: '/things',
        payload: { title: 'Synthetic', dueOn },
      });
      expect(far.statusCode, dueOn).toBe(200);
    }

    const refused = await server.inject({
      method: 'POST',
      url: '/things',
      payload: {
        title: 'Synthetic',
        dueOn: '0026-03-31',
        steps: [{ doneOn: null }, { doneOn: '0000-01-01' }],
      },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({
      detail: messages.fixFields,
      errors: [
        { field: 'body.dueOn', message: messages.enterValidDate },
        { field: 'body.steps.1.doneOn', message: messages.enterValidDate },
      ],
    });
    // What was sent is never said back.
    expect(refused.body).not.toContain('0026');
  });

  it("leaves the schema's own refusal as it was", async () => {
    const refused = await start().inject({
      method: 'POST',
      url: '/things',
      payload: { title: '', dueOn: '0026-03-31' },
    });
    expect(refused.statusCode).toBe(400);
    expect(
      refused.json<{ errors: { field: string }[] }>().errors.map(({ field }) => field),
    ).toEqual(['body.title']);
  });

  it('refuses the year 0 in a filter, which the database cannot read', async () => {
    const server = start();
    const refused = await server.inject({ method: 'GET', url: '/things?from=0000-01-01' });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({
      errors: [{ field: 'query.from', message: messages.enterValidDate }],
    });
    // "From the beginning" and "for ever" are how a program often says no limit.
    const taken = await server.inject({
      method: 'GET',
      url: '/things?from=0001-01-01&to=2999-12-31',
    });
    expect([taken.statusCode, taken.json()]).toEqual([200, { from: '0001-01-01' }]);
  });
});
