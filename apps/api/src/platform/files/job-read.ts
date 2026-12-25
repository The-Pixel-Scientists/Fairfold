// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A clean file for a job (ADR 0047, ADR 0030), in the job's tenant
// transaction as app_worker: crm's import parse job reads the upload it was
// queued for. Only a file the scanner marked clean is returned: the row is
// read under row-level security, so another tenant's file is a missing one,
// and so is a file that is pending, withheld, infected or erased. The bytes
// are read whole (10 MiB at most) and must match the row's SHA-256. If
// clamd's signatures are newer than the file's last scan, the bytes are
// scanned again first, and anything but a clean answer is a missing file.
// The job records nothing and withholds nothing: the staff download and the
// withheld recheck do that. Nothing here names the file or says why it is
// missing.

import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import type { Transaction } from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import { needsRescan } from '@pixel-scientists/domain/files';

import type { Verdict } from './clamd.ts';
import { exampleBytes } from './example.ts';
import { readAll, type Storage } from './storage.ts';
import type { WorkerFileTables } from './sweep.ts';

export interface JobFileDependencies {
  /** The read key: `clean/` objects. */
  readonly storage: Pick<Storage, 'get'>;
  readonly scan: (bytes: Uint8Array) => Promise<Verdict>;
  /** clamd's signature version, or null if it cannot say. */
  readonly version: () => Promise<number | null>;
}

/** What a job holds of the file service: the bytes of a clean file, or null. */
export interface JobFiles {
  open(tx: Transaction<unknown>, fileId: string): Promise<AsyncIterable<Uint8Array> | null>;
}

export function jobFiles(deps: JobFileDependencies): JobFiles {
  return {
    async open(tx, fileId) {
      if (!idSchema.safeParse(fileId).success) return null;
      const row = await tx
        .$extendTables<WorkerFileTables>()
        .selectFrom('app.file')
        .select(['name', 'size_bytes', 'sha256', 'storage_key', 'scan_version'])
        .where('id', '=', fileId)
        .where('scan_state', '=', 'clean')
        .where('erased_at', 'is', null)
        .executeTakeFirst();
      if (row === undefined || row.storage_key === null || row.sha256 === null) return null;

      const example = exampleBytes({ name: row.name, sha256: row.sha256 });
      if (example !== null) return Readable.from(example);

      const object = await deps.storage.get(row.storage_key);
      if (object === null) return null;
      const bytes = await readAll(object, Number(row.size_bytes));
      if (bytes === null || !createHash('sha256').update(bytes).digest().equals(row.sha256)) {
        return null;
      }

      const version = await deps.version();
      if (version === null) return null;
      if (needsRescan(row.scan_version, version) && (await deps.scan(bytes)) !== 'clean') {
        return null;
      }
      return Readable.from(bytes);
    },
  };
}
