// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Evidence files for a result, from the console. Staff upload a file first:
// the file service checks its name, size and type, scans it and stores only
// a clean one, unlinked (ADR 0047). Recording or correcting the result then
// links it by id, and the database marks it linked (ADR 0030), so a file
// can be added to a result that is not saved yet. A download reads only a
// file that is evidence for that result, and records the read.

import { fileRefusalMessages, fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import type { FileView } from '@pixel-scientists/domain/files';

import { impactDb, iso, type Args, type ImpactDependencies, type Tx } from './context.ts';

export interface ResultEvidenceParams {
  readonly params: { readonly resultId: string; readonly fileId: string };
}

export function evidenceHandlers(deps: ImpactDependencies) {
  async function uploadResultEvidence({
    context,
    input,
  }: Args<{ body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const stored = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in stored) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[stored.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    return stored.file;
  }

  async function downloadResultEvidence({ tx, context, input }: Args<ResultEvidenceParams>) {
    const { resultId, fileId } = input.params;
    const linked = await impactDb(tx)
      .selectFrom('impact.result_evidence')
      .select('id')
      .where('result_id', '=', resultId)
      .where('file_id', '=', fileId)
      .executeTakeFirst();
    if (linked === undefined) throw deps.notFound();
    return context.files.send(fileId, { audit: true });
  }

  /** The file a replayed upload stored, while it is still clean and kept. */
  async function replayResultEvidence(tx: Tx, fileId: string): Promise<FileView | undefined> {
    const row = await impactDb(tx)
      .selectFrom('app.file')
      .select(['id', 'name', 'content_type', 'size_bytes', 'created_at'])
      .where('id', '=', fileId)
      .where('scan_state', '=', 'clean')
      .where('erased_at', 'is', null)
      .executeTakeFirst();
    const type = fileTypes.find((candidate) => candidate === row?.content_type);
    if (row === undefined || type === undefined) return undefined;
    return {
      id: row.id,
      name: row.name,
      type,
      bytes: Number(row.size_bytes),
      uploadedAt: iso(row.created_at),
    };
  }

  return { uploadResultEvidence, downloadResultEvidence, replayResultEvidence };
}
