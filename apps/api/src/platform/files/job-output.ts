// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A job's output file (ADR 0047, ADR 0030, migration 0118), in the job's
// tenant transaction as app_worker: insight's publication preparation job
// stores the file it built. The row is a pending output (the database marks
// it a job's output from the role, as one of jobOutputTypes only), the bytes are
// scanned as an upload's are, and only a clean file is written to storage
// and recorded clean. Anything else throws, which the caller's savepoint
// undoes with the row, and no object is written. The caller links the file
// to its record. The error says what failed and never names the file.

import { createHash } from 'node:crypto';

import type { Transaction } from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import { fileNameSchema, MAX_FILE_BYTES, type JobOutputType } from '@pixel-scientists/domain/files';

import { SafeError } from '../../serialize-error.ts';
import type { Verdict } from './clamd.ts';
import { cleanKey, type Storage } from './storage.ts';

export interface JobOutputDependencies {
  /** The write key: `clean/` objects. */
  readonly storage: Pick<Storage, 'put'>;
  readonly scan: (bytes: Uint8Array) => Promise<Verdict>;
  /** Whether the operator runs no scanner, so the output is kept as the job wrote it (ADR 0094). */
  readonly scannerOff?: boolean;
  /** clamd's signature version, or null if it cannot say. */
  readonly version: () => Promise<number | null>;
}

export interface JobOutput {
  readonly name: string;
  readonly contentType: JobOutputType;
  readonly bytes: Uint8Array;
  /** The member whose request the job is doing. */
  readonly createdBy: string;
}

/** What a job holds of the file service to keep its output: the new file's id. */
export interface JobOutputs {
  store(tx: Transaction<unknown>, output: JobOutput): Promise<string>;
}

type Column<S, I = S> = { readonly __select__: S; readonly __insert__: I; readonly __update__: S };

/** app.file as app_worker may reach it for an output (migrations 0041 and 0118). */
type OutputTables = {
  'app.file': {
    tenant_id: string;
    id: Column<string, undefined>;
    name: string;
    content_type: string;
    size_bytes: Column<string, number>;
    created_by: string;
    sha256: Column<Buffer | null>;
    storage_key: Column<string | null>;
    scan_state: Column<string, undefined>;
    scan_version: Column<number | null>;
  };
};

export function jobOutputs(deps: JobOutputDependencies): JobOutputs {
  return {
    async store(tx, output) {
      const name = fileNameSchema.safeParse(output.name);
      if (
        !name.success ||
        !idSchema.safeParse(output.createdBy).success ||
        output.bytes.length > MAX_FILE_BYTES
      ) {
        throw new SafeError('The output is not a file that can be stored.');
      }

      const db = tx.$extendTables<OutputTables>();
      const { id, tenant_id } = await db
        .insertInto('app.file')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          name: name.data,
          content_type: output.contentType,
          size_bytes: output.bytes.length,
          created_by: output.createdBy,
        }))
        .returning(['id', 'tenant_id'])
        .executeTakeFirstOrThrow();

      // Read before the scan, so a newer database that arrives meanwhile is scanned again on read.
      const version = await deps.version();
      if (deps.scannerOff !== true && (await deps.scan(output.bytes)) !== 'clean') {
        throw new SafeError('The output was not scanned clean.');
      }
      const key = cleanKey(tenant_id, id);
      await deps.storage.put(key, output.bytes);
      await db
        .updateTable('app.file')
        .set({
          scan_state: 'clean',
          sha256: createHash('sha256').update(output.bytes).digest(),
          storage_key: key,
          scan_version: version,
        })
        .where('id', '=', id)
        .execute();
      return id;
    },
  };
}
