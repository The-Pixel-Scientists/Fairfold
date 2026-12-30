// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The daily load of open grants data (ADR 0009, ADR 0086). apps/api defines
// the platform queue `atlas.open_grants_refresh` and passes in, for each
// source, a client pinned to its host. Sources are read one at a time. A
// file is read as it arrives and its grants stored in batches, each in a
// transaction of its own, so nothing is held idle while the file comes down.
// Only the last step shows the new grants, in place of the old ones. A
// source's failure is recorded against it as a code, leaves the last good
// copy in place and does not stop the sources after it. A failure of the
// database is no fault of the source's: it fails the job, which runs again.
// Nothing from a file or an address reaches a log.

import type { LeftOutReason, LoadFailure } from '../contracts/index.ts';
import { atlasDb, type Tx } from './context.ts';
import { grantRow, type GrantRow } from './grant-row.ts';
import { csvReader, jsonReader, UnreadableFile } from './read-file.ts';
import type { GrantsSource } from './sources.ts';
import { MAX_WORKBOOK_BYTES, workbookGrants } from './xlsx.ts';
import {
  addOpenGrants,
  finishOpenLoad,
  lastEtag,
  recordOpenCheck,
  setOpenSources,
  startOpenLoad,
} from './load-store.ts';

/** Room for the whole UK set, which is near 2 GB as JSON, to grow. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
/** Covers the download and storing it, which go on together. */
export const TIMEOUT_MS = 60 * 60 * 1000;
const BATCH = 1000;

export type Fetcher = typeof fetch;

/** A running SHA-256, which the browser's own library cannot do in pieces. */
export interface RunningHash {
  update(bytes: Uint8Array): unknown;
  digest(): Uint8Array;
}

/** Runs `work` in a new transaction, committed when it returns. */
export type InTransaction = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;

export interface RefreshDependencies {
  readonly sources: readonly GrantsSource[];
  /** The client pinned to one source's host. */
  readonly fetcherFor: (url: URL) => Fetcher;
  readonly hash: () => RunningHash;
  readonly limits?: { readonly bytes: number; readonly ms: number };
}

export interface RefreshOutcome {
  readonly source: string;
  readonly outcome: 'loaded' | 'unchanged' | LoadFailure;
}

class LoadFailed extends Error {
  readonly reason: LoadFailure;
  constructor(reason: LoadFailure) {
    super(reason);
    this.name = 'LoadFailed';
    this.reason = reason;
  }
}

/** The database failed, or another run has taken the load over. `cause` is what it said. */
class StoreFailed extends Error {
  constructor(cause: unknown) {
    super('The grants could not be stored.', { cause });
    this.name = 'StoreFailed';
  }
}

/** A value the tables refuse: PostgreSQL's data and constraint errors. */
const REFUSED = /^2[23][0-9A-Z]{3}$/;

/** Runs a step in the database, telling a value it refuses from a database that failed. */
const storing =
  (inTransaction: InTransaction): InTransaction =>
  async (work) => {
    try {
      return await inTransaction(work);
    } catch (error) {
      const { code } = error as { code?: unknown };
      if (typeof code === 'string' && REFUSED.test(code)) throw new LoadFailed('unreadable');
      throw new StoreFailed(error);
    }
  };

/** What each format is asked for as. */
const ACCEPT = {
  json: 'application/json',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** What a server may call each format. A web page, which an outage often answers with, is none of them. */
const TYPES = {
  json: /^\s*(application\/([\w.+-]*\+)?json|text\/plain|application\/octet-stream|text\/json)\b/i,
  xlsx: /^\s*application\/(vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.ms-excel|octet-stream|zip|x-zip-compressed)\b/i,
  csv: /^\s*(text\/csv|text\/plain|application\/(csv|octet-stream|vnd\.ms-excel))\b/i,
};

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;

/** The answer to a GET, following redirects only on the source's own host. */
async function open(
  source: GrantsSource,
  fetcher: Fetcher,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> {
  let url = source.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetcher(url, { method: 'GET', headers, redirect: 'manual', signal });
    if (!REDIRECTS.has(response.status)) return response;
    await response.body?.cancel();
    const next = URL.parse(response.headers.get('location') ?? '', url);
    if (next?.protocol !== 'https:' || next.host !== source.url.host) break;
    url = next;
  }
  throw new LoadFailed('refused');
}

async function* pieces(
  response: Response,
  hash: RunningHash,
  maxBytes: number,
): AsyncGenerator<Uint8Array> {
  let size = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new LoadFailed('too_large');
    hash.update(chunk);
    yield chunk;
  }
}

/** The grants in a file of text as it arrives, or in a workbook once it has. */
async function* grantsIn(
  source: GrantsSource,
  response: Response,
  hash: RunningHash,
  maxBytes: number,
): AsyncGenerator<readonly unknown[]> {
  if (source.format === 'xlsx') {
    const held: Uint8Array[] = [];
    const most = Math.min(maxBytes, MAX_WORKBOOK_BYTES);
    for await (const chunk of pieces(response, hash, most)) held.push(chunk);
    yield* workbookGrants(Buffer.concat(held));
    return;
  }
  const reader = source.format === 'json' ? jsonReader() : csvReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for await (const chunk of pieces(response, hash, maxBytes)) {
    let text: string;
    try {
      text = decoder.decode(chunk, { stream: true });
    } catch {
      throw new LoadFailed('unreadable');
    }
    yield reader.push(text);
  }
  yield reader.end();
}

async function refreshOne(
  source: GrantsSource,
  deps: RefreshDependencies,
  inTransaction: InTransaction,
): Promise<'loaded' | 'unchanged' | 'too_few'> {
  const limits = deps.limits ?? { bytes: MAX_FILE_BYTES, ms: TIMEOUT_MS };
  const etag = await inTransaction((tx) => lastEtag(tx, source.key));
  const response = await open(
    source,
    deps.fetcherFor(source.url),
    {
      Accept: ACCEPT[source.format],
      ...(etag === null ? {} : { 'If-None-Match': etag }),
    },
    AbortSignal.timeout(limits.ms),
  );
  if (response.status === 304 && etag !== null) return 'unchanged';
  if (!response.ok) {
    await response.body?.cancel();
    throw new LoadFailed('unavailable');
  }
  if (!TYPES[source.format].test(response.headers.get('content-type') ?? '')) {
    await response.body?.cancel();
    throw new LoadFailed('refused');
  }

  const loadId = await inTransaction((tx) => startOpenLoad(tx, source.key));
  const hash = deps.hash();
  const leftOut: Partial<Record<LeftOutReason, number>> = {};
  let batch: GrantRow[] = [];
  const store = async () => {
    const rows = batch;
    batch = [];
    if (rows.length > 0) await inTransaction((tx) => addOpenGrants(tx, loadId, rows));
  };
  const take = async (grants: readonly unknown[]) => {
    for (const grant of grants) {
      const read = grantRow(grant, source.since);
      if (read.row === undefined) leftOut[read.leftOut] = (leftOut[read.leftOut] ?? 0) + 1;
      else batch.push(read.row);
      if (batch.length >= BATCH) await store();
    }
  };
  for await (const grants of grantsIn(source, response, hash, limits.bytes)) await take(grants);
  await store();
  const newEtag = response.headers.get('etag');
  return inTransaction((tx) =>
    finishOpenLoad(tx, loadId, {
      sha256: hash.digest(),
      etag: newEtag !== null && newEtag.length <= 200 && newEtag !== '' ? newEtag : null,
      leftOut,
    }),
  );
}

export function openGrantsRefresh(deps: RefreshDependencies) {
  return async (inTransaction: InTransaction): Promise<readonly RefreshOutcome[]> => {
    await inTransaction((tx) => setOpenSources(tx, deps.sources));
    const outcomes: RefreshOutcome[] = [];
    for (const source of deps.sources) {
      let outcome: RefreshOutcome['outcome'];
      try {
        outcome = await refreshOne(source, deps, storing(inTransaction));
      } catch (error) {
        if (error instanceof StoreFailed) throw error.cause;
        outcome =
          error instanceof LoadFailed
            ? error.reason
            : error instanceof UnreadableFile
              ? 'unreadable'
              : 'unavailable';
      }
      if (outcome !== 'loaded' && outcome !== 'too_few') {
        const failure = outcome === 'unchanged' ? null : outcome;
        await inTransaction((tx) => recordOpenCheck(tx, source.key, failure));
      }
      outcomes.push({ source: source.key, outcome });
    }
    return outcomes;
  };
}

/** Marks every source in use as checked and unchanged, for a demo's made-up ones. */
export async function keepOpenGrants(tx: Tx): Promise<void> {
  const sources = await atlasDb(tx)
    .selectFrom('atlas.source')
    .select('key')
    .where('withdrawn_at', 'is', null)
    .execute();
  for (const { key } of sources) await recordOpenCheck(tx, key, null);
}
