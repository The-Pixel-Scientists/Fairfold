// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The client. It gets and renews its own access token, sends a key with every
// change, and tries again when trying again is safe: every change carries a
// key, so the API makes it once however often it arrives.

import { ApiError, ConnectionError, type Problem } from './errors.ts';
import { keyedRoutes } from './generated/api.ts';
import type { Answer, Args, CallOptions, Method, PagedPath, PathFor } from './routes.ts';

export interface ClientOptions {
  /** The console's own address, such as `https://console.example.org`. */
  readonly origin: string;
  readonly clientId: string;
  /** Keep it on your server. An administrator makes it in Integrations and can replace it there. */
  readonly clientSecret: string;
  /** How many times to try again after the first. 4 unless you say. */
  readonly retries?: number;
  /** The longest to wait before trying again, in seconds. 120 unless you say. A longer `Retry-After` is an error at once. */
  readonly longestWait?: number;
  /** How long one attempt may take, in seconds. 30 unless you say. */
  readonly timeout?: number;
  /** Stands in for `fetch`, such as one that goes through your proxy. */
  readonly fetch?: typeof fetch;
}

export interface Client {
  /** Read something. */
  get<P extends PathFor<'GET'>>(path: P, ...args: Args<'GET', P>): Promise<Answer<'GET', P>>;
  /** Add something, or look something up. */
  post<P extends PathFor<'POST'>>(path: P, ...args: Args<'POST', P>): Promise<Answer<'POST', P>>;
  /** Replace a record's details. */
  put<P extends PathFor<'PUT'>>(path: P, ...args: Args<'PUT', P>): Promise<Answer<'PUT', P>>;
  /** Change part of a record. */
  patch<P extends PathFor<'PATCH'>>(
    path: P,
    ...args: Args<'PATCH', P>
  ): Promise<Answer<'PATCH', P>>;
  /** Every page of a list, each as it arrives. */
  pages<P extends PagedPath>(path: P, ...args: Args<'GET', P>): AsyncGenerator<Answer<'GET', P>>;
}

/** What a call carries once its types have been checked. */
interface Sent extends CallOptions {
  readonly params?: Readonly<Record<string, unknown>> | undefined;
  readonly query?: Readonly<Record<string, unknown>> | undefined;
  readonly body?: unknown;
}

/** A token is replaced this long before it runs out, so that none runs out on its way. */
const RENEW_EARLY_MS = 60_000;
const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)$/;

function apiBase(origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK.test(url.hostname))) {
    throw new TypeError(
      'The origin must start with https://, or the client secret would be sent in the clear.',
    );
  }
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '') {
    throw new TypeError(
      'The origin is an address with no path, such as https://console.example.org.',
    );
  }
  return `${url.origin}/api`;
}

/** The path with its parameters in place. A value can never add a segment or climb out of one. */
function filled(path: string, params: Sent['params']): string {
  return path.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params?.[name];
    if (typeof value !== 'string' || /^\.{0,2}$/.test(value)) {
      throw new TypeError(`${path} needs ${name}.`);
    }
    return encodeURIComponent(value);
  });
}

function search(query: Sent['query']): string {
  const found = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) found.append(name, String(one));
  }
  const text = found.toString();
  return text === '' ? '' : `?${text}`;
}

/** `Retry-After` in seconds, whether it came as seconds or as a date. */
function retryAfter(headers: Headers): number | undefined {
  const value = headers.get('retry-after')?.trim();
  if (value === undefined || value === '') return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

async function problemOf(response: Response): Promise<Problem> {
  try {
    const problem: unknown = await response.json();
    return typeof problem === 'object' && problem !== null ? problem : {};
  } catch {
    // A proxy in the way answers in its own words, which say nothing about the request.
    return {};
  }
}

/** The result of some work, unless the caller stops waiting for it first. */
function orAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work;
  return new Promise((resolve, reject) => {
    const stop = () => {
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    void work.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', stop);
    });
  });
}

async function wait(seconds: number, signal: AbortSignal | undefined): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, seconds * 1000);
  });
  try {
    await orAborted(elapsed, signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether an answer is worth asking for again. A 409 is only where the API
 * says when: the first request with this key is still running.
 */
const passing = (error: ApiError): boolean =>
  error.status === 429 ||
  error.status >= 500 ||
  (error.status === 409 && error.retryAfter !== undefined);

export function createClient(options: ClientOptions): Client {
  const { clientId, clientSecret, retries = 4, longestWait = 120, timeout = 30 } = options;
  const send = options.fetch ?? fetch;
  const base = apiBase(options.origin);
  let token: { readonly value: string; readonly until: number } | undefined;
  let renewing: Promise<string> | undefined;

  /** The body of the answer to one request, tried again while that may help. */
  async function attempt(
    route: string,
    url: string,
    init: () => Promise<RequestInit>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    for (let tries = 0; ; tries += 1) {
      let failure: ApiError | ConnectionError;
      const request = await init();
      try {
        const limit = AbortSignal.timeout(timeout * 1000);
        const response = await send(url, {
          ...request,
          // A redirect would carry the token somewhere else.
          redirect: 'error',
          signal: signal === undefined ? limit : AbortSignal.any([signal, limit]),
        });
        if (response.ok) {
          return response.status === 204 ? undefined : await response.json();
        }
        failure = new ApiError(
          route,
          response.status,
          await problemOf(response),
          retryAfter(response.headers),
        );
        if (!passing(failure)) throw failure;
      } catch (error) {
        if (error instanceof ApiError) throw error;
        signal?.throwIfAborted();
        failure = new ConnectionError(route, error);
      }
      const asked = failure instanceof ApiError ? failure.retryAfter : undefined;
      if (tries >= retries || (asked ?? 0) > longestWait) throw failure;
      // Half a second, then twice as long each time, less a random part so that clients do not all come back at once.
      const seconds = asked ?? Math.min(longestWait, 0.5 * 2 ** tries) * (0.5 + Math.random() / 2);
      await wait(seconds, signal);
    }
  }

  async function renew(): Promise<string> {
    const asked = Date.now();
    const answer = (await attempt('POST /public/oauth/token', `${base}/public/oauth/token`, () =>
      Promise.resolve({
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret,
        }).toString(),
      }),
    )) as { access_token: string; expires_in: number };
    token = {
      value: answer.access_token,
      until: asked + answer.expires_in * 1000 - RENEW_EARLY_MS,
    };
    return token.value;
  }

  /** The token in use, or a new one. Calls made at once wait for the same new one. */
  function currentToken(): Promise<string> {
    if (token !== undefined && Date.now() < token.until) return Promise.resolve(token.value);
    renewing ??= renew().finally(() => {
      renewing = undefined;
    });
    return renewing;
  }

  async function call(method: Method, path: string, sent: Sent = {}): Promise<unknown> {
    const route = `${method} ${path}`;
    const url = `${base}${filled(path, sent.params)}${search(sent.query)}`;
    const key = keyedRoutes.has(route) ? (sent.key ?? crypto.randomUUID()) : undefined;
    let used: string | undefined;
    const request = () =>
      attempt(
        route,
        url,
        async () => {
          used = undefined;
          used = await orAborted(currentToken(), sent.signal);
          return {
            method,
            headers: {
              accept: 'application/json',
              authorization: `Bearer ${used}`,
              ...(key === undefined ? {} : { 'idempotency-key': key }),
              ...(sent.body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(sent.body === undefined ? {} : { body: JSON.stringify(sent.body) }),
          };
        },
        sent.signal,
      );
    try {
      return await request();
    } catch (error) {
      // The token ran out early, or was withdrawn. One new one settles which.
      if (!(error instanceof ApiError) || error.status !== 401 || used === undefined) throw error;
      if (token?.value === used) token = undefined;
      return request();
    }
  }

  async function* pages(path: string, sent: Sent = {}): AsyncGenerator {
    let cursor = sent.query?.['cursor'];
    for (;;) {
      const page = (await call('GET', path, { ...sent, query: { ...sent.query, cursor } })) as {
        readonly nextCursor: string | null;
      };
      yield page;
      if (page.nextCursor === null) return;
      if (page.nextCursor === cursor) throw new Error(`GET ${path} answered the same page twice.`);
      cursor = page.nextCursor;
    }
  }

  return {
    get: (path, ...[sent]) => call('GET', path, sent),
    post: (path, ...[sent]) => call('POST', path, sent),
    put: (path, ...[sent]) => call('PUT', path, sent),
    patch: (path, ...[sent]) => call('PATCH', path, sent),
    pages: (path, ...[sent]) => pages(path, sent),
  } as Client;
}
