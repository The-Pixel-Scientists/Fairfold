// SPDX-License-Identifier: AGPL-3.0-or-later
//
// ctx.files.send() (ADR 0047, ADR 0030): a clean file of the caller's tenant.
// The row is read under row-level security, so another tenant's file is a
// missing one, and so is a file that is not clean. Up to 10 MiB the bytes are
// read whole and must match the row's SHA-256 before anything is sent; a
// larger file is checked as it streams (ADR 0065).
// If clamd's signatures are newer than the file's last scan, the bytes are
// scanned again first: a clean result is recorded, a match withholds the
// file, and a scanner that cannot answer is a 503 that sends nothing. A job's
// output (migration 0118) is sent only when the caller asks for one, and an
// upload only when it does not, so neither route can send the other's file.
// The demo's documents are made here, not read from storage (example.ts).

import { createHash, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';

import { idSchema } from '@pixel-scientists/domain';
import {
  fileTypes,
  jobOutputTypes,
  MAX_FILE_BYTES,
  needsRescan,
  scannerOffMessages,
  type FileType,
  type JobOutputType,
} from '@pixel-scientists/domain/files';

import { ApiError } from '../../problems.ts';
import type { Verdict } from './clamd.ts';
import { exampleBytes } from './example.ts';
import {
  allowScanTime,
  copyObject,
  inspect,
  verified,
  type Expected,
  type ScanStream,
} from './large.ts';
import type { Slots } from './slots.ts';
import { readAll, type Storage } from './storage.ts';
import type { FileReply, FileRequest, FileTables } from './types.ts';
import { notFound, withhold } from './withhold.ts';

/** RFC 5987 `attr-char`: what may stay as it is in `filename*`. */
const encodeValue = (name: string): string =>
  encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * `attachment` with the name as RFC 6266 `filename*`, and an ASCII fallback
 * for old clients that drops quotes, backslashes and control characters and
 * replaces anything else outside printable ASCII.
 */
export function contentDisposition(name: string): string {
  const fallback = name.replace(/["\\\p{Cc}]/gu, '').replace(/[^\x20-\x7e]/gu, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeValue(name)}`;
}

export interface SendDependencies {
  /** The read key: `clean/` objects. */
  readonly storage: Storage;
  /** The scanner key: writes the `withheld/` copy. */
  readonly scanner: Storage;
  readonly scan: (bytes: Uint8Array) => Promise<Verdict>;
  /** clamd's signature version, kept for a minute, or null if it cannot say. */
  readonly version: () => Promise<number | null>;
  readonly slots: Slots;
  /** Whether the operator runs no scanner (ADR 0094). */
  readonly scannerOff?: boolean;
  /** clamd for a file too large to hold (ADR 0065). */
  readonly scanStream: ScanStream;
}

/** Whether the bytes hash to the stored SHA-256. */
const sameHash = (bytes: Uint8Array, hash: Buffer): boolean =>
  timingSafeEqual(createHash('sha256').update(bytes).digest(), hash);

const unavailable = (reason: string): ApiError =>
  new ApiError(503, undefined, { reason, headers: { 'retry-after': '5' } });

export function sendStoredFile(
  deps: SendDependencies,
  request: FileRequest,
  fileId: string,
  options: { readonly audit: boolean },
): Promise<FileReply> {
  return sendFile(deps, request, fileId, { ...options, types: fileTypes, output: false });
}

/** A job's output, never an upload: the caller has checked it was made for the member. */
export function sendJobOutput(
  deps: SendDependencies,
  request: FileRequest,
  fileId: string,
): Promise<FileReply<JobOutputType>> {
  return sendFile(deps, request, fileId, { audit: true, types: jobOutputTypes, output: true });
}

/** A stored object: checked, scanned again, copied and read, however large it is. */
interface StoredObject {
  readonly scan: () => Promise<Verdict>;
  /** Writes the withheld/ copy. */
  readonly copy: (key: string) => Promise<void>;
  readonly body: () => Promise<Readable>;
}

/** Up to 10 MiB: read whole, and matched to its hash before anything else happens. */
async function wholeObject(
  deps: SendDependencies,
  key: string,
  expected: Expected,
): Promise<StoredObject> {
  const object = await deps.storage.get(key);
  if (object === null) throw notFound('object_missing');
  const bytes = await readAll(object, expected.bytes);
  if (bytes === null || !sameHash(bytes, expected.sha256)) throw notFound('object_changed');
  return {
    scan: () => deps.scan(bytes),
    copy: (to) => deps.scanner.put(to, bytes),
    body: () => Promise.resolve(Readable.from(bytes)),
  };
}

/**
 * Over 10 MiB (ADR 0065): never held whole. A rescan reads it through once,
 * against its hash. What is sent is checked as it goes, with the last piece
 * kept back until the rest has matched, so a changed object never arrives whole.
 */
function largeObject(deps: SendDependencies, key: string, expected: Expected): StoredObject {
  const open = async () => {
    const object = await deps.storage.get(key);
    if (object === null) throw notFound('object_missing');
    return object;
  };
  return {
    async scan() {
      const found = await inspect(await open(), deps.scanStream, expected.bytes);
      if (found.verdict === 'clean' && !found.sha256.equals(expected.sha256)) {
        throw notFound('object_changed');
      }
      return found.verdict;
    },
    copy: (to) => copyObject(deps.storage, key, deps.scanner, to, expected),
    body: async () => Readable.from(verified(await open(), expected), { objectMode: false }),
  };
}

interface CleanRow {
  readonly key: string;
  readonly hash: Buffer;
  readonly bytes: number;
  readonly version: number | null;
}

/**
 * A stored file's bytes, scanned again first if that is due, or null when the
 * scan withheld it. With no scanner (ADR 0094), a job's output goes as the job
 * wrote it, and a file somebody uploaded is not sent at all.
 */
async function checkedBody(
  deps: SendDependencies,
  request: FileRequest,
  fileId: string,
  { key, hash, bytes, version: lastVersion }: CleanRow,
  output: boolean,
): Promise<Readable | null> {
  if (deps.scannerOff === true && !output) {
    throw new ApiError(503, scannerOffMessages.download, { reason: 'scanner_off' });
  }
  const large = bytes > MAX_FILE_BYTES;
  const stored = large
    ? largeObject(deps, key, { bytes, sha256: hash })
    : await wholeObject(deps, key, { bytes, sha256: hash });
  if (deps.scannerOff === true) return stored.body();

  const version = await deps.version();
  if (version === null) throw unavailable('scanner_unavailable');
  if (needsRescan(lastVersion, version)) {
    if (large) await allowScanTime(request.tx);
    const verdict = await deps.slots.run(() => stored.scan());
    if (verdict === 'error') throw unavailable('scanner_unavailable');
    if (verdict === 'infected') {
      await withhold(request, { id: fileId, key, hash, copy: stored.copy, version });
      // Answered after the commit, so the withheld state and its event are kept.
      request.afterCommit(() => Promise.reject(notFound('file_withheld')));
      return null;
    }
    await request.tx
      .$extendTables<FileTables>()
      .updateTable('app.file')
      .set({ scan_version: version, updated_by: request.membershipId })
      .where('id', '=', fileId)
      .where('scan_state', '=', 'clean')
      .where((eb) => eb.or([eb('scan_version', 'is', null), eb('scan_version', '<', version)]))
      .execute();
  }
  return stored.body();
}

async function sendFile<T extends FileType | JobOutputType>(
  deps: SendDependencies,
  request: FileRequest,
  fileId: string,
  options: { readonly audit: boolean; readonly types: readonly T[]; readonly output: boolean },
): Promise<FileReply<T>> {
  if (!idSchema.safeParse(fileId).success) throw notFound('file_not_found');
  const { output, types } = options;
  const row = await request.tx
    .$extendTables<FileTables>()
    .selectFrom('app.file')
    .select(['name', 'content_type', 'size_bytes', 'storage_key', 'sha256', 'scan_version'])
    .where('id', '=', fileId)
    .where('scan_state', '=', 'clean')
    .where('erased_at', 'is', null)
    .where('job_output', '=', output)
    .executeTakeFirst();
  const type = types.find((candidate) => candidate === row?.content_type);
  if (row === undefined || row.storage_key === null || row.sha256 === null || type === undefined) {
    throw notFound('file_not_found');
  }

  const { storage_key: key, sha256: hash, scan_version: version } = row;
  const example = exampleBytes({ name: row.name, sha256: hash });
  // Opened before the audit event, so a missing object is a 404 and not a read.
  const body =
    example === null
      ? await checkedBody(
          deps,
          request,
          fileId,
          { key, hash, bytes: Number(row.size_bytes), version },
          output,
        )
      : Readable.from(example);
  if (body === null) return undefined as never;
  if (options.audit) {
    await request.audit.read({ action: 'platform.file.downloaded', entityId: fileId });
  }
  return {
    type,
    body,
    headers: {
      'content-disposition': contentDisposition(row.name),
      'content-length': row.size_bytes,
      'x-content-type-options': 'nosniff',
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    },
  };
}
