// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading an application's attachments: the clean files linked to its file
// questions, oldest first (ADR 0047). Staff see only those the projection
// gives staff, so a question's audiences and its visibility decide, as for
// answers.

import { fileTypes } from '@pixel-scientists/domain/files';
import { projectAnswers } from '@pixel-scientists/domain/forms';

import type { AttachmentView } from '../../contracts/index.ts';
import { keptAnswers, submittedAnswers, unsentAnswers } from '../applications/kept.ts';
import { applicationsDb } from '../applications/tables.ts';
import { definitionOf } from '../forms/read.ts';
import type { Tx } from '../programme/tables.ts';

/**
 * The application's attachments, and with `replaced` those taken off while it was back for changes.
 * Row-level security keeps the read inside the caller's tenant.
 */
export async function readAttachments(
  tx: Tx,
  applicationId: string,
  replaced = false,
): Promise<AttachmentView[]> {
  const rows = await applicationsDb(tx)
    .selectFrom('grants.application_file as l')
    .innerJoin('app.file as f', 'f.id', 'l.file_id')
    .select(['f.id', 'f.name', 'f.content_type', 'f.size_bytes', 'f.created_at', 'l.field_id'])
    .where('l.application_id', '=', applicationId)
    .$if(!replaced, (query) => query.where('l.removed_at', 'is', null))
    .orderBy('l.created_at')
    .orderBy('l.id')
    .execute();
  return rows.flatMap((row) => {
    const type = fileTypes.find((candidate) => candidate === row.content_type);
    return type === undefined
      ? []
      : [
          {
            id: row.id,
            name: row.name,
            type,
            bytes: Number(row.size_bytes),
            uploadedAt: row.created_at.toISOString(),
            fieldId: row.field_id,
          },
        ];
  });
}

/**
 * The files of a submitted or withdrawn application that staff may see, or
 * undefined where there is no such submission, a draft's id included. They
 * are those of the answers last sent, and with `replaced` those of every
 * version kept from before a change, and of changes never sent, too.
 */
export async function readStaffAttachments(
  tx: Tx,
  applicationId: string,
  replaced = false,
): Promise<AttachmentView[] | undefined> {
  const row = await applicationsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.form_version as f', 'f.id', 'a.form_version_id')
    .select(['a.answers', 'f.definition'])
    .where('a.id', '=', applicationId)
    .where('a.status', 'in', ['submitted', 'withdrawn'])
    .executeTakeFirst();
  const definition = definitionOf(row?.definition ?? null);
  if (row === undefined || definition === null) return undefined;

  const versions = [
    await submittedAnswers(tx, applicationId, row.answers),
    ...(replaced
      ? [
          ...(await keptAnswers(tx, applicationId)).values(),
          ...(await unsentAnswers(tx, applicationId)).values(),
        ]
      : []),
  ].map((answers) => projectAnswers(definition, answers, 'staff'));
  return (await readAttachments(tx, applicationId, true)).filter((attachment) =>
    versions.some((shown) => {
      const ids = shown[attachment.fieldId];
      return Array.isArray(ids) && ids.includes(attachment.id);
    }),
  );
}
