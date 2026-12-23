// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's half of a file sent in parts (ADR 0065), in the tenant's job
// transaction as app_worker. A finished upload is streamed from quarantine/
// to clamd, which finds its hash, size and type in the same pass. A file that
// passed, and is what its name says, is copied to clean/ with every byte
// checked against the scan, and only then marked clean. Anything else is
// refused with its reason. Either way the quarantined copy goes.
//
// A scanner or a store that cannot answer fails the job, so it runs again;
// a file is refused only for what is in it. giveUpUploads() ends what nobody
// finished or attached within a day.

import type { Transaction } from '@pixel-scientists/db';
import {
  fileNameMatchesType,
  MAX_LARGE_FILE_BYTES,
  type UploadRefusal,
} from '@pixel-scientists/domain/files';

import { recordAudit, type JobActor } from '../../audit/writer.ts';
import { SafeError } from '../../serialize-error.ts';
import { allowScanTime, copyObject, inspect, type Inspection, type ScanStream } from './large.ts';
import {
  cleanKey,
  dropUpload,
  quarantineKey,
  type Storage,
  type UploadStorage,
} from './storage.ts';
import type { WorkerFileTables } from './sweep.ts';

type WorkerUploadTables = WorkerFileTables & {
  'app.file': WorkerFileTables['app.file'] & { name: string };
  'app.file_upload': {
    tenant_id: string;
    id: string;
    storage_upload_id: string;
    finished_at: Date | null;
    refusal: string | null;
    created_at: Date;
  };
};

export interface UploadScanDependencies {
  readonly uploads: UploadStorage;
  /** The write key: puts the scanned copy under clean/. */
  readonly restore: Pick<Storage, 'putStream'>;
  readonly scanStream: ScanStream;
  /** clamd's signature version, which may be a minute old, or null if it cannot say. */
  readonly version: () => Promise<number | null>;
  /** The same, always asked of clamd itself. */
  readonly versionNow: () => Promise<number | null>;
}

/** Why a scanned file is not taken, or null when it is. What clamd found comes before what the file is. */
export function refusalOf(
  { verdict, type, bytes }: Pick<Inspection, 'verdict' | 'type' | 'bytes'>,
  file: { readonly name: string; readonly bytes: number },
): UploadRefusal | null {
  if (verdict === 'infected') return 'infected';
  if (verdict === 'error' || bytes !== file.bytes) return 'not_checked';
  if (type === null) return 'type_not_allowed';
  return fileNameMatchesType(file.name, type) ? null : 'wrong_extension';
}

export async function scanUpload(
  trx: Transaction<unknown>,
  deps: UploadScanDependencies,
  tenant: string,
  fileId: string,
  actor: JobActor,
): Promise<void> {
  const db = trx.$extendTables<WorkerUploadTables>();
  const waiting = () =>
    db
      .selectFrom('app.file as f')
      .innerJoin('app.file_upload as u', 'u.id', 'f.id')
      .select(['f.name', 'f.size_bytes', 'f.content_type'])
      .where('f.id', '=', fileId)
      .where('f.scan_state', '=', 'pending')
      .where('u.finished_at', 'is not', null)
      .where('u.refusal', 'is', null);
  const file = await waiting().executeTakeFirst();
  // Cancelled, or judged by an earlier run of this job.
  if (file === undefined) return;
  await allowScanTime(trx);

  // Read before the scan, so a newer database that arrives meanwhile is scanned again at download.
  const version = await deps.version();
  if (version === null) throw new SafeError('The virus scanner did not answer.');
  const key = quarantineKey(tenant, fileId);
  const object = await deps.uploads.get(key);
  const bytes = Number(file.size_bytes);
  const found =
    object === null ? null : await inspect(object, deps.scanStream, MAX_LARGE_FILE_BYTES);
  // An error may be the file's, such as a password, or a scanner that went away: ask which.
  if (found?.verdict === 'error' && (await deps.versionNow()) === null) {
    throw new SafeError('The virus scanner did not answer.');
  }
  const refusal = found === null ? 'not_checked' : refusalOf(found, { name: file.name, bytes });

  if (refusal === null && found !== null) {
    await copyObject(deps.uploads, key, deps.restore, cleanKey(tenant, fileId), found);
  }

  // Locked only now, so the person can cancel while the scan runs.
  if ((await waiting().forUpdate().executeTakeFirst()) === undefined) return;
  const state = refusal === null ? 'clean' : refusal === 'infected' ? 'infected' : 'error';
  await db
    .updateTable('app.file')
    .set(
      refusal === null && found !== null
        ? {
            scan_state: 'clean',
            sha256: found.sha256,
            storage_key: cleanKey(tenant, fileId),
            scan_version: version,
          }
        : { scan_state: state },
    )
    .where('id', '=', fileId)
    .execute();
  if (refusal !== null) {
    await db.updateTable('app.file_upload').set({ refusal }).where('id', '=', fileId).execute();
  }
  await recordAudit(trx, actor, {
    action: refusal === null ? 'platform.file.uploaded' : 'platform.file.refused',
    entityId: fileId,
    changes: {
      'app.file.content_type': { after: file.content_type },
      'app.file.size_bytes': { after: bytes },
      'app.file.scan_state': { after: state },
    },
  });
  await deps.uploads.delete(key);
}

/** The most uploads one run ends; the rest wait for the next. */
const GIVE_UP_LIMIT = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Ends uploads over a day old that nobody finished, or finished and never
 * attached, and returns how many. An unfinished one is refused as abandoned
 * and its parts dropped. A clean one nothing links loses its row, if the
 * database agrees on its age; the sweep then finds its object has none.
 */
export async function giveUpUploads(
  trx: Transaction<unknown>,
  deps: {
    readonly uploads: Pick<UploadStorage, 'abort' | 'delete'>;
    readonly drop: (id: string) => Promise<boolean>;
  },
  tenant: string,
  now: () => number = Date.now,
): Promise<number> {
  const db = trx.$extendTables<WorkerUploadTables>();
  const due = await db
    .selectFrom('app.file_upload as u')
    .innerJoin('app.file as f', 'f.id', 'u.id')
    .select(['u.id', 'u.storage_upload_id', 'u.finished_at', 'f.scan_state'])
    .where('u.created_at', '<', new Date(now() - DAY_MS))
    .where('f.scan_state', 'in', ['pending', 'clean'])
    .where('f.linked_at', 'is', null)
    .orderBy('u.created_at')
    .limit(GIVE_UP_LIMIT)
    .forUpdate()
    .execute();
  let ended = 0;
  for (const upload of due) {
    const id = upload.id;
    if (upload.scan_state === 'clean') {
      if (await deps.drop(id)) ended++;
      continue;
    }
    const key = quarantineKey(tenant, id);
    await dropUpload(deps.uploads, key, upload);
    await db.updateTable('app.file').set({ scan_state: 'error' }).where('id', '=', id).execute();
    await db
      .updateTable('app.file_upload')
      .set({ refusal: 'abandoned' })
      .where('id', '=', id)
      .execute();
    ended++;
  }
  return ended;
}
