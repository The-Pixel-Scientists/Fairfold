// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The request limits as Fastify hooks (S11-36). Every request is counted per
// client address in an onRequest hook, before anything else reads it; a
// signed-in request is also counted per user, right after readSession() has
// found the session. Both come before the body is parsed or validated.
//
//   /health, /health/ready   probe        per address
//   /openapi.json            openapi      per address
//   a funder's look          public_look  per address (name, theme.css, logo)
//   routes with no sign-in   public       per address (/public/*)
//   everything else          general_ip   per address, then general_session
//   the console search       search       per user, after general_session
//
// A refusal is a 429 with Retry-After, and nothing else happens. A refused key
// is remembered in memory until its window ends, so a client that keeps
// sending costs no further counter call. Each key is also counted in memory,
// requests whose counter call failed included, and at most two counter calls
// per group (an IPv4 address, an IPv6 /48, a user) and four in all run at
// once, the rest waiting a few seconds in memory, so many keys together cannot
// fill the connection pool and turn everyone away. Memory is bounded: a full map drops
// its least recently used idle entry, and with none idle the request gets a
// 503. If the counters cannot be reached the request gets a
// 503, never a free pass, except /health, which never depends on the database:
// it waits for the counters only a moment.

import type { FastifyInstance, FastifyRequest } from 'fastify';

import type { Secret } from '../config.ts';
import type { SessionRead } from '../context.ts';
import { ApiError } from '../problems.ts';
import { readsPublicLook } from '../public/caching.ts';
import { recordRateLimitHit } from '../telemetry/index.ts';
import { clientGroup, clientNetwork, keyHash } from './client-key.ts';
import { LIMITS, type LimitName } from './definitions.ts';
import { securityEventLogger, type SecurityEventDetails } from './security-events.ts';
import type { CounterStore } from './store.ts';

export { counterStore, type CounterStore } from './store.ts';
export { loadLimitSettings, type LimitSettings } from './settings.ts';

export interface LimitOptions {
  readonly store: CounterStore;
  /** The key that hashes the counters' keys. */
  readonly key: Secret;
  /** The clock for remembered refusals, in milliseconds. For tests. */
  readonly now?: () => number;
}

/** How long /health waits for the counters before it answers without them. */
const HEALTH_WAIT_MS = 200;
/** Most keys, and most groups, held in memory at once; past it the least recently used idle one makes room. */
const MAX_KEYS = 10_000;
/** Store calls in progress at once for one group (an IPv4 address, an IPv6 /48, a user), so one client cannot fill the connection pool. */
const CALLS_PER_KEY = 2;
/** Store calls in progress at once in all, under the counter pool's four connections. */
const CALLS_IN_ALL = 4;
/** How long a request waits for each of its turns before it is told that the counters cannot be reached. */
const TURN_WAIT_MS = 5_000;

/** What this instance knows of one key in its current window. */
interface Local {
  /** The window's end in milliseconds: the store's once it has answered, else from the clock. */
  end: number;
  /** Requests seen in this window, including those whose store call failed. */
  count: number;
  /** Which window this is, so a late answer from an earlier one is not applied. */
  window: number;
  /** Whether `end` is the store's, and not this instance's own guess. */
  answered: boolean;
}

/** The requests waiting for a turn, first come first served. */
type Turns = Set<() => void>;

/** The store calls in progress for one group, and the requests waiting for a turn. */
interface Group {
  active: number;
  readonly waiting: Turns;
}

/** Waits for a turn, up to TURN_WAIT_MS. */
async function turn(turns: Turns): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const take = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      turns.delete(take);
      reject(new Error('The counters were busy for too long.'));
    }, TURN_WAIT_MS);
    turns.add(take);
  });
}

/** Gives a turn that has ended to whoever has waited longest, if anybody is waiting. */
function passOn(turns: Turns): boolean {
  const [next] = turns;
  if (next === undefined) return false;
  turns.delete(next);
  next();
  return true;
}

type ReadSession = (request: FastifyRequest) => Promise<SessionRead>;

function audienceOf(request: FastifyRequest): unknown {
  const config = request.routeOptions.config as { contract?: { audience?: unknown } } | undefined;
  return config?.contract?.audience;
}

/** Routes with a limit of their own on top of the general one, by the permission they need. */
const ROUTE_LIMITS: Readonly<Record<string, LimitName>> = { 'platform.search.use': 'search' };

function routeLimit(request: FastifyRequest): LimitName | undefined {
  const config = request.routeOptions.config as { contract?: { permission?: unknown } } | undefined;
  const permission = config?.contract?.permission;
  return typeof permission === 'string' ? ROUTE_LIMITS[permission] : undefined;
}

function addressLimit(request: FastifyRequest): LimitName {
  const url = request.routeOptions.url;
  if (url === '/health' || url === '/health/ready') return 'probe';
  if (url === '/openapi.json') return 'openapi';
  if (readsPublicLook(request)) return 'public_look';
  return audienceOf(request) === 'public' ? 'public' : 'general_ip';
}

/**
 * Adds the per-address hook to `server` and returns how to count signed-in
 * requests: it wraps readSession(), which the routes call once per request.
 */
export function registerLimits(server: FastifyInstance, options: LimitOptions) {
  const report = securityEventLogger();
  const now = options.now ?? Date.now;
  const keys = new Map<string, Local>();
  const groups = new Map<string, Group>();
  let inFlight = 0;
  const queued: Turns = new Set();

  /**
   * The map's entry for `id`, made the most recently used. A full map gives up
   * its least recently used idle entry; with none idle there is no entry, and
   * the caller refuses: a key is never left untracked.
   */
  function track<T>(map: Map<string, T>, id: string, make: () => T, idle: (found: T) => boolean) {
    let entry = map.get(id);
    if (entry !== undefined) map.delete(id);
    else {
      if (map.size >= MAX_KEYS) {
        for (const [other, found] of map) {
          if (idle(found)) {
            map.delete(other);
            break;
          }
        }
        if (map.size >= MAX_KEYS) return undefined;
      }
      entry = make();
    }
    map.set(id, entry);
    return entry;
  }

  /**
   * This instance's count of a key in the current window. The shared count can
   * never be lower than the one instance's own, so past `max` it refuses from
   * memory, whether or not the store ever answered.
   */
  function local(id: string, windowMs: number): Local | undefined {
    const time = now();
    const entry = track(
      keys,
      id,
      () => ({ end: 0, count: 0, window: 0, answered: false }),
      () => true,
    );
    if (entry !== undefined && entry.end <= time) {
      entry.end = (Math.floor(time / windowMs) + 1) * windowMs;
      entry.count = 0;
      entry.window++;
      entry.answered = false;
    }
    return entry;
  }

  /** One store call, after waiting for one of the key's turns. */
  async function call(entry: Group, limit: LimitName, key: Buffer) {
    const { bucket, windowSeconds } = LIMITS[limit];
    if (entry.active < CALLS_PER_KEY) entry.active++;
    else await turn(entry.waiting);
    try {
      if (inFlight < CALLS_IN_ALL) inFlight++;
      else await turn(queued);
      try {
        return await options.store.count(bucket, key, windowSeconds);
      } finally {
        if (!passOn(queued)) inFlight--;
      }
    } finally {
      if (!passOn(entry.waiting)) entry.active--;
    }
  }

  /** The counters' answer; /health gives up on them after HEALTH_WAIT_MS. */
  async function counted(request: FastifyRequest, entry: Group, limit: LimitName, key: Buffer) {
    const pending = call(entry, limit, key);
    if (request.routeOptions.url !== '/health') return pending;
    let timer: NodeJS.Timeout | undefined;
    const gaveUp = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('The counters did not answer in time.'));
      }, HEALTH_WAIT_MS);
    });
    try {
      return await Promise.race([pending, gaveUp]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function charge(
    request: FastifyRequest,
    limit: LimitName,
    subject: string,
    group: string,
    own?: { readonly max: number; readonly detail: string },
  ) {
    const { metric } = LIMITS[limit];
    // A limit an administrator set narrows the shipped one, never widens it.
    const max = Math.min(own?.max ?? LIMITS[limit].max, LIMITS[limit].max);
    const key = keyHash(options.key, limit, subject);
    const audience = audienceOf(request);
    const app: SecurityEventDetails['app'] =
      audience === 'console' || audience === 'portal' ? audience : 'none';
    const event = { limit, app, client: clientNetwork(request.ip), key };
    const id = key.toString('hex');

    function refuse(retryAfter: number): never {
      report(request, { ...event, code: 'rate_limit_reached' });
      recordRateLimitHit({ limit: metric, app });
      throw new ApiError(429, own?.detail, {
        reason: 'rate_limited',
        headers: { 'retry-after': String(retryAfter) },
      });
    }

    const windowMs = LIMITS[limit].windowSeconds * 1000;
    const entry = local(id, windowMs);
    const turns = track(
      groups,
      keyHash(options.key, limit, group).toString('hex'),
      (): Group => ({ active: 0, waiting: new Set() }),
      (found) => found.active === 0,
    );
    if (entry === undefined || turns === undefined) {
      report(request, { ...event, code: 'counter_store_unavailable' });
      if (request.routeOptions.url === '/health') return;
      throw new ApiError(503, undefined, { reason: 'limit_store_unavailable' });
    }
    entry.count++;
    const window = entry.window;
    if (entry.count > max) refuse(Math.max(1, Math.ceil((entry.end - now()) / 1000)));
    let result;
    try {
      result = await counted(request, turns, limit, key);
    } catch {
      report(request, { ...event, code: 'counter_store_unavailable' });
      if (request.routeOptions.url === '/health') return;
      throw new ApiError(503, undefined, { reason: 'limit_store_unavailable' });
    }
    // The store's window is the one that counts; the shared count may be ahead of ours.
    if (entry.window === window) {
      const end = now() + result.retryAfter * 1000;
      // The store tells the end in whole seconds, rounded up, so its next window
      // can start before ours ends. Its answer is then from that window, and the
      // count held here from the one before: kept, it would grow every minute.
      if (entry.answered && end - entry.end > windowMs / 2) {
        entry.count = 0;
        entry.window++;
      }
      entry.answered = true;
      entry.end = end;
      entry.count = Math.max(entry.count, result.count);
    }
    if (result.count > max) refuse(result.retryAfter);
  }

  server.addHook('onRequest', async (request) => {
    await charge(
      request,
      addressLimit(request),
      clientNetwork(request.ip),
      clientGroup(request.ip),
    );
  });

  return (read: ReadSession): ReadSession =>
    async (request) => {
      const found = await read(request);
      if (found.session !== null) {
        const user = `${found.session.app}:${found.session.userId}`;
        await charge(request, 'general_session', user, user);
        const { client } = found.session;
        if (client !== undefined) {
          const perMinute = client.requestsPerMinute;
          await charge(request, 'api_client', user, user, {
            max: perMinute,
            detail: `This API client may make ${String(perMinute)} requests a minute, the limit an administrator set for it. Wait a minute, or ask them to raise it.`,
          });
        }
        const own = routeLimit(request);
        if (own !== undefined) await charge(request, own, user, user);
      }
      return found;
    };
}
