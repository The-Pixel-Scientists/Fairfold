// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The client against an API that answers from a script. The same client is
// run against the real one in
// apps/api/src/modules/connect-sdk.integration.test.ts. Every value is invented.

import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClient, type ClientOptions } from './client.ts';
import { ApiError, ConnectionError } from './errors.ts';

const ORIGIN = 'https://console.example.org';
const PERSON = '01a00000-0000-7000-8000-000000000001';
const SECRET = 'fcs_invented-secret';

interface Seen {
  readonly url: string;
  readonly init: RequestInit;
  readonly headers: Headers;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 ? null : JSON.stringify(body), { status, headers });

/** An API that gives out tokens, and answers everything else with each answer in turn. */
function api(
  answers: readonly (() => Response | Promise<Response>)[],
  options: Partial<ClientOptions> = {},
) {
  const calls: Seen[] = [];
  const tokens: Seen[] = [];
  const left = [...answers];
  const send = (url: string, init: RequestInit): Promise<Response> => {
    const seen = { url, init, headers: new Headers(init.headers) };
    if (url.endsWith('/public/oauth/token')) {
      tokens.push(seen);
      return Promise.resolve(
        json(200, { access_token: `fct_token-${String(tokens.length)}`, expires_in: 900 }),
      );
    }
    calls.push(seen);
    const next = left.shift();
    if (next === undefined) throw new Error('The script has run out of answers.');
    return Promise.resolve(next());
  };
  const client = createClient({
    origin: ORIGIN,
    clientId: 'client-1',
    clientSecret: SECRET,
    fetch: send as typeof fetch,
    ...options,
  });
  return { client, calls, tokens };
}

const page = (nextCursor: string | null) => () => json(200, { items: [], nextCursor });
const refused = (status: number, headers?: Record<string, string>) => () =>
  json(status, { title: 'Refused', detail: 'Not this time.', requestId: 'req-1' }, headers);

/** The error a promise ends in, with the clock run on until it does. */
async function failure(work: Promise<unknown>): Promise<unknown> {
  const ended = work.then(
    () => new Error('It did not fail.'),
    (error: unknown) => error,
  );
  await vi.runAllTimersAsync();
  return ended;
}

async function result<T>(work: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return work;
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00Z') });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('where it sends requests', () => {
  it.each([
    'http://console.example.org',
    'https://console.example.org/api',
    'https://someone@console.example.org',
    'ftp://localhost',
  ])('refuses the origin %s', (origin) => {
    expect(() => api([], { origin })).toThrow(TypeError);
  });

  it.each(['http://localhost:8080', 'http://console.localhost', 'http://127.0.0.1:3000'])(
    'allows %s, which never leaves the machine',
    (origin) => {
      expect(() => api([], { origin })).not.toThrow();
    },
  );

  it('fills in the path and leaves out a query that is not given', async () => {
    const { client, calls } = api([page(null), page(null)]);
    await client.get('/console/organisations', { query: { search: 'A & B', cursor: undefined } });
    await client.get('/console/people/{personId}', { params: { personId: 'a/../b?c' } });
    expect(calls.map(({ url }) => url)).toEqual([
      `${ORIGIN}/api/console/organisations?search=A+%26+B`,
      `${ORIGIN}/api/console/people/a%2F..%2Fb%3Fc`,
    ]);
  });

  it.each(['', '.', '..', undefined])('refuses %j in a path', async (personId) => {
    const { client, calls } = api([]);
    await expect(
      client.get('/console/people/{personId}', { params: { personId: personId as string } }),
    ).rejects.toThrow('needs personId');
    expect(calls).toEqual([]);
  });

  it('never follows a redirect, which would take the token with it', async () => {
    const { client, calls, tokens } = api([page(null)]);
    await client.get('/console/organisations');
    expect([...calls, ...tokens].map(({ init }) => init.redirect)).toEqual(['error', 'error']);
  });
});

describe('its access token', () => {
  it('is fetched once for calls made together, and used until a minute before it ends', async () => {
    const { client, calls, tokens } = api([page(null), page(null), page(null), page(null)]);
    await Promise.all([client.get('/console/organisations'), client.get('/console/crm/lists')]);
    vi.advanceTimersByTime(839_000);
    await client.get('/console/organisations');
    expect(tokens).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    await client.get('/console/organisations');
    expect(tokens).toHaveLength(2);
    expect(calls.at(-1)?.headers.get('authorization')).toBe('Bearer fct_token-2');
    expect(tokens[0]?.init.body).toBe(
      `grant_type=client_credentials&client_id=client-1&client_secret=${SECRET}`,
    );
  });

  it('is replaced once when the API refuses it', async () => {
    const { client, calls } = api([refused(401), page(null)]);
    await client.get('/console/organisations');
    expect(calls.map(({ headers }) => headers.get('authorization'))).toEqual([
      'Bearer fct_token-1',
      'Bearer fct_token-2',
    ]);
  });

  it('is not asked for again and again', async () => {
    const { client, calls } = api([refused(401), refused(401)]);
    expect(await failure(client.get('/console/organisations'))).toMatchObject({ status: 401 });
    expect(calls).toHaveLength(2);
  });

  it('says when the secret is wrong, without saying the secret', async () => {
    const { client } = api([], {
      fetch: () => Promise.resolve(refused(401)()),
    });
    const error = await failure(client.get('/console/organisations'));
    expect(error).toMatchObject({
      message: 'POST /public/oauth/token was answered 401: Not this time.',
    });
    expect(inspect(error)).not.toContain(SECRET);
  });
});

describe('trying again', () => {
  it('waits as long as Retry-After says, in seconds or as a date', async () => {
    const { client, calls } = api([
      refused(429, { 'retry-after': '7' }),
      refused(503, { 'retry-after': 'Tue, 22 Dec 2026 09:00:20 GMT' }),
      page(null),
    ]);
    const work = client.get('/console/organisations');
    await vi.advanceTimersByTimeAsync(6_900);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(12_900);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toHaveLength(3);
    await work;
  });

  it('gives up at once when told to wait longer than it may', async () => {
    const { client, calls } = api([refused(429, { 'retry-after': '3600' })]);
    expect(await failure(client.get('/console/organisations'))).toMatchObject({
      status: 429,
      retryAfter: 3600,
    });
    expect(calls).toHaveLength(1);
  });

  it('waits longer each time when told nothing, then gives up', async () => {
    const at: number[] = [];
    const { client } = api(
      Array.from({ length: 4 }, () => () => {
        at.push(Date.now());
        return refused(502)();
      }),
      { retries: 3 },
    );
    expect(await failure(client.get('/console/organisations'))).toMatchObject({ status: 502 });
    const waits = at.slice(1).map((time, index) => time - (at[index] ?? 0));
    expect(waits).toHaveLength(3);
    for (const [index, longest] of [500, 1000, 2000].entries()) {
      expect(waits[index]).toBeGreaterThanOrEqual(longest / 2);
      expect(waits[index]).toBeLessThanOrEqual(longest);
    }
  });

  it('sends a change again under the same key, and the next change under another', async () => {
    const lost = () => Promise.reject(new TypeError('The connection was lost.'));
    const created = () => json(201, { id: PERSON });
    const { client, calls } = api([
      lost,
      refused(409, { 'retry-after': '1' }),
      created,
      created,
      created,
    ]);
    const add = (key?: string) =>
      client.post('/console/crm/lists', {
        body: { name: 'Invented', description: '' },
        ...(key === undefined ? {} : { key }),
      });
    await result(add());
    await result(add());
    await result(add(PERSON));
    const keys = calls.map(({ headers }) => headers.get('idempotency-key'));
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys.slice(0, 3)).toEqual([keys[0], keys[0], keys[0]]);
    expect(keys[3]).not.toBe(keys[0]);
    expect(keys[4]).toBe(PERSON);
  });

  it('sends no key with a read or a lookup', async () => {
    const { client, calls } = api([page(null), () => json(200, {})]);
    await client.get('/console/organisations');
    await client.post('/console/crm/external-references/match', { body: {} as never });
    expect(calls.map(({ headers }) => headers.has('idempotency-key'))).toEqual([false, false]);
  });

  it.each([400, 403, 404, 409, 422])('does not try a %i again', async (status) => {
    const { client, calls } = api([refused(status)]);
    const error = await failure(client.get('/console/organisations'));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, problem: { requestId: 'req-1' } });
    expect(calls).toHaveLength(1);
  });

  it('says what stopped it when nothing answers', async () => {
    const cause = new TypeError('No route to host.');
    const { client } = api([() => Promise.reject(cause)], { retries: 0 });
    const error = await failure(client.get('/console/organisations'));
    expect(error).toBeInstanceOf(ConnectionError);
    expect(error).toMatchObject({ cause, message: 'GET /console/organisations was not answered' });
  });

  it('reads a refusal that is not JSON, as a proxy gives', async () => {
    const { client } = api([() => new Response('<h1>No</h1>', { status: 403 })]);
    expect(await failure(client.get('/console/organisations'))).toMatchObject({
      status: 403,
      problem: {},
    });
  });

  it('stops waiting when the caller stops it', async () => {
    const { client, calls } = api([refused(503, { 'retry-after': '60' })]);
    const stop = new AbortController();
    const work = client.get('/console/organisations', { signal: stop.signal });
    const ended = work.catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    stop.abort(new Error('Enough.'));
    expect(await ended).toMatchObject({ message: 'Enough.' });
    expect(vi.getTimerCount()).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it('sends nothing for a caller that has stopped already', async () => {
    const { client, calls } = api([]);
    const signal = AbortSignal.abort(new Error('Enough.'));
    await expect(client.get('/console/organisations', { signal })).rejects.toThrow('Enough.');
    expect(calls).toEqual([]);
  });
});

describe('a list, page by page', () => {
  it('follows each cursor to the end and keeps the rest of the query', async () => {
    const { client, calls } = api([page('one'), page('two'), page(null)]);
    const cursors: (string | null)[] = [];
    for await (const { nextCursor } of client.pages('/console/organisations', {
      query: { search: 'a' },
    })) {
      cursors.push(nextCursor);
    }
    expect(cursors).toEqual(['one', 'two', null]);
    expect(calls.map(({ url }) => new URL(url).search)).toEqual([
      '?search=a',
      '?search=a&cursor=one',
      '?search=a&cursor=two',
    ]);
  });

  it('fetches a page only when it is asked for', async () => {
    const { client, calls } = api([page('one')]);
    await client.pages('/console/organisations').next();
    expect(calls).toHaveLength(1);
  });

  it('stops rather than go round for ever', async () => {
    const { client } = api([page('one'), page('one')]);
    const pages = client.pages('/console/organisations');
    await pages.next();
    await pages.next();
    await expect(pages.next()).rejects.toThrow('the same page twice');
  });
});

it('answers nothing for a 204', async () => {
  const { client } = api([() => json(204, null)]);
  expect(await client.get('/console/organisations')).toBeUndefined();
});
