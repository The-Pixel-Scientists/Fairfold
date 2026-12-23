// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files too large to hold whole (ADR 0065), read as they stream: scanned and
// identified in one pass, copied from one key to another with the copy's
// bytes checked as they go by, and sent to a person with the last piece held
// back until every byte before it has matched the hash.

import { createHash } from 'node:crypto';

import { allowLongWaits, type Transaction } from '@pixel-scientists/db';
import {
  SNIFF_WINDOW_BYTES,
  sniffLargeFileType,
  type FileType,
} from '@pixel-scientists/domain/files';

import { SafeError } from '../../serialize-error.ts';
import type { Verdict } from './clamd.ts';
import type { Storage, StreamedContent } from './storage.ts';

/** How long one large file may take to stream to clamd and be scanned: 5 seconds after clamd's own MaxScanTime. */
export const LARGE_SCAN_TIMEOUT_MS = 115_000;

/** A scan, and then a copy, each with no word to the database in between. */
const LONGEST_SILENCE_MS = 300_000;

/** Gives this transaction, and no other, the time a large file's scan and copy take. */
export const allowScanTime = <DB>(trx: Transaction<DB>): Promise<void> =>
  allowLongWaits(trx, LONGEST_SILENCE_MS);

export type ScanStream = (content: AsyncIterable<Uint8Array>) => Promise<Verdict>;

export interface Inspection {
  readonly verdict: Verdict;
  /** What the bytes are; null for nothing an attachment may be. */
  readonly type: FileType | null;
  readonly bytes: number;
  readonly sha256: Buffer;
}

/** The last bytes of a stream, up to a window, without keeping more than twice that. */
function lastBytes(window: number) {
  let chunks: Uint8Array[] = [];
  let held = 0;
  const trimmed = (): Buffer => Buffer.concat(chunks).subarray(-window);
  return {
    add(chunk: Uint8Array) {
      chunks.push(chunk);
      held += chunk.length;
      if (held > 2 * window) {
        // Copied, so the larger buffer it was cut from is let go.
        chunks = [Buffer.from(trimmed())];
        held = window;
      }
    },
    take: trimmed,
  };
}

/**
 * Scans an object in one pass, and finds its size, hash and type on the way.
 * More than `max` bytes ends the stream, which makes the verdict an error.
 * An object that cannot be read to its end rejects: that says nothing of what is in it.
 */
export async function inspect(
  object: AsyncIterable<Uint8Array>,
  scan: ScanStream,
  max: number,
): Promise<Inspection> {
  const hash = createHash('sha256');
  const start: Uint8Array[] = [];
  const end = lastBytes(SNIFF_WINDOW_BYTES);
  let bytes = 0;
  let broken: unknown;
  async function* source(): AsyncGenerator<Uint8Array> {
    try {
      yield* object;
    } catch (error) {
      broken = error;
      throw error;
    }
  }
  async function* watched(): AsyncGenerator<Uint8Array> {
    for await (const chunk of source()) {
      if (bytes < SNIFF_WINDOW_BYTES) start.push(chunk);
      bytes += chunk.length;
      if (bytes > max) throw new SafeError('An object is larger than its row says.');
      hash.update(chunk);
      end.add(chunk);
      yield chunk;
    }
  }
  const verdict = await scan(watched());
  if (verdict === 'error' && broken !== undefined) {
    throw new SafeError('Storage stopped part-way through a file.', { cause: broken });
  }
  const type = sniffLargeFileType(
    Buffer.concat(start).subarray(0, SNIFF_WINDOW_BYTES),
    end.take(),
    bytes,
  );
  return { verdict, type, bytes, sha256: hash.digest() };
}

/** What a stored object must turn out to be. */
export interface Expected {
  readonly bytes: number;
  readonly sha256: Buffer;
}

const CHANGED = 'An object changed after it was scanned.';

/**
 * An object's bytes with the last piece held back until the whole has matched
 * its hash and size. If it does not match, the stream fails with bytes still
 * to come, so whoever reads it never has a complete file.
 */
export async function* verified(
  object: AsyncIterable<Uint8Array>,
  expected: Expected,
): AsyncGenerator<Uint8Array> {
  const hash = createHash('sha256');
  let bytes = 0;
  let held: Uint8Array | undefined;
  for await (const chunk of object) {
    if (chunk.length === 0) continue;
    bytes += chunk.length;
    if (bytes > expected.bytes) throw new SafeError(CHANGED);
    hash.update(chunk);
    if (held !== undefined) yield held;
    held = chunk;
  }
  if (bytes !== expected.bytes || !hash.digest().equals(expected.sha256)) {
    throw new SafeError(CHANGED);
  }
  if (held !== undefined) yield held;
}

/** Copies an object, failing unless the bytes written are exactly the bytes scanned. */
export async function copyObject(
  from: Pick<Storage, 'get'>,
  fromKey: string,
  to: Pick<Storage, 'putStream'>,
  toKey: string,
  expected: Expected,
): Promise<void> {
  const object = await from.get(fromKey);
  if (object === null) throw new SafeError('An object to copy is missing.');
  const content: StreamedContent = {
    ...expected,
    body: ReadableStream.from<Uint8Array>(verified(object, expected)),
  };
  await to.putStream(toKey, content);
}
