// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files an answer or a visit links (ADR 0030). The database links a file
// when its join row is added and releases it when the row goes; this checks
// first, so the caller is told which kind of file to choose rather than
// that a rule refused. A file is ready when it is in the caller's tenant,
// has passed its virus scan, is not erased and was never linked.

import { storedFileTypes, type FileView } from '@pixel-scientists/domain/files';

import type { AssureDb, Tx } from './context.ts';
import { assureDb } from './context.ts';

export const FILES_NOT_READY =
  'Choose files that have finished their virus check and are not used anywhere else.';

/** Whether every file is ready to link, locking them so none changes before the link. */
export async function filesReady(db: AssureDb, fileIds: readonly string[]): Promise<boolean> {
  if (fileIds.length === 0) return true;
  const ready = await db
    .selectFrom('app.file')
    .select('id')
    .where('id', 'in', [...fileIds])
    .where('scan_state', '=', 'clean')
    .where('linked_at', 'is', null)
    .where('erased_at', 'is', null)
    .forUpdate()
    .execute();
  return ready.length === new Set(fileIds).size;
}

type FileRow = {
  id: string;
  name: string;
  content_type: string;
  size_bytes: string;
  created_at: Date;
};

const isStoredType = (type: string): type is FileView['type'] =>
  (storedFileTypes as readonly string[]).includes(type);

const toView = (row: FileRow): FileView | null =>
  isStoredType(row.content_type)
    ? {
        id: row.id,
        name: row.name,
        type: row.content_type,
        bytes: Number(row.size_bytes),
        uploadedAt: row.created_at.toISOString(),
      }
    : null;

const viewColumns = ['id', 'name', 'content_type', 'size_bytes', 'created_at'] as const;

/** The files with these ids, as the console sees them, by id. An erased file is left out. */
export async function fileViews(
  db: AssureDb,
  fileIds: readonly string[],
): Promise<Map<string, FileView>> {
  if (fileIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('app.file')
    .select(viewColumns)
    .where('id', 'in', [...fileIds])
    .where('erased_at', 'is', null)
    .execute();
  return new Map(
    rows.flatMap((row) => {
      const view = toView(row);
      return view === null ? [] : [[row.id, view] as const];
    }),
  );
}

/**
 * A file the member uploaded for a visit or a checklist, as the upload
 * answered it, for a replay of the upload; null when it is not theirs, failed
 * its scan or is gone.
 */
export async function uploadedFile(
  tx: Tx,
  fileId: string,
  membershipId: string,
): Promise<FileView | null> {
  const row = await assureDb(tx)
    .selectFrom('app.file')
    .select(viewColumns)
    .where('id', '=', fileId)
    .where('created_by', '=', membershipId)
    .where('scan_state', '=', 'clean')
    .where('erased_at', 'is', null)
    .where('job_output', '=', false)
    .executeTakeFirst();
  return row === undefined ? null : toView(row);
}

/** Whether the file is one of the visit's evidence. */
export async function isVisitEvidence(tx: Tx, visitId: string, fileId: string): Promise<boolean> {
  const row = await assureDb(tx)
    .selectFrom('assure.visit_evidence')
    .select('id')
    .where('visit_id', '=', visitId)
    .where('file_id', '=', fileId)
    .executeTakeFirst();
  return row !== undefined;
}

/** Whether the file answers one of the application's questions on this checklist. */
export async function isChecklistFile(
  tx: Tx,
  key: { applicationId: string; checklistId: string },
  fileId: string,
): Promise<boolean> {
  const row = await assureDb(tx)
    .selectFrom('assure.checklist_response_file as f')
    .innerJoin('assure.checklist_response as r', 'r.id', 'f.response_id')
    .select('f.id')
    .where('r.application_id', '=', key.applicationId)
    .where('r.checklist_id', '=', key.checklistId)
    .where('f.file_id', '=', fileId)
    .executeTakeFirst();
  return row !== undefined;
}
