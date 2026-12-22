// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files behind a profile's documents (ADR 0030). The database links a
// file when its version is added; this checks first, so the caller is told
// what to do rather than that a rule refused. A file is ready when it is in
// the caller's tenant, has passed its virus scan, is not erased and was
// never linked.

import { storedFileTypes, type FileView } from '@pixel-scientists/domain/files';

import { passportDb, type Tx } from './context.ts';

/** Whether the file is ready to link, locking it so nothing changes before the link. */
export async function fileReady(tx: Tx, fileId: string, membershipId: string): Promise<boolean> {
  const found = await passportDb(tx)
    .selectFrom('app.file')
    .select('id')
    .where('id', '=', fileId)
    .where('created_by', '=', membershipId)
    .where('scan_state', '=', 'clean')
    .where('linked_at', 'is', null)
    .where('erased_at', 'is', null)
    .where('job_output', '=', false)
    .forUpdate()
    .executeTakeFirst();
  return found !== undefined;
}

const columns = ['id', 'name', 'content_type', 'size_bytes', 'created_at'] as const;

const isStoredType = (type: string): type is FileView['type'] =>
  (storedFileTypes as readonly string[]).includes(type);

/** Files as the console sees them, by id. An erased file is left out. */
export async function fileViews(
  tx: Tx,
  fileIds: readonly string[],
): Promise<ReadonlyMap<string, FileView>> {
  if (fileIds.length === 0) return new Map();
  const rows = await passportDb(tx)
    .selectFrom('app.file')
    .select(columns)
    .where('id', 'in', [...fileIds])
    .where('erased_at', 'is', null)
    .execute();
  return new Map(
    rows.flatMap((row) =>
      isStoredType(row.content_type)
        ? [
            [
              row.id,
              {
                id: row.id,
                name: row.name,
                type: row.content_type,
                bytes: Number(row.size_bytes),
                uploadedAt: row.created_at.toISOString(),
              },
            ] as const,
          ]
        : [],
    ),
  );
}

/** A file the member uploaded, for a replay of the upload; null when it is not theirs, failed its scan or is gone. */
export async function uploadedProfileFile(
  tx: Tx,
  fileId: string,
  membershipId: string,
): Promise<FileView | null> {
  const row = await passportDb(tx)
    .selectFrom('app.file')
    .select('id')
    .where('id', '=', fileId)
    .where('created_by', '=', membershipId)
    .where('scan_state', '=', 'clean')
    .where('job_output', '=', false)
    .executeTakeFirst();
  return row === undefined ? null : ((await fileViews(tx, [fileId])).get(fileId) ?? null);
}
