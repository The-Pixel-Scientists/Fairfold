// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What came attached to an email, for the jobs that read one (ADR 0062,
// ADR 0096): each is scanned and stored as an upload is, and every one is
// listed, with the reason where it was not kept. It runs as app_mail_log.

import type { Transaction } from '@pixel-scientists/db';
import type { RunningJob } from '@pixel-scientists/db/jobs';
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';

import { recordAudit } from '../../audit/writer.ts';
import type { FileService } from '../../platform/files/index.ts';
import { ApiError } from '../../problems.ts';
import { jobActor } from '../../worker/job-actor.ts';
import type { ParsedMessage } from './mime.ts';

/** Attachments stored from one email; the rest are listed as too many. */
const MAX_STORED = 20;

type Tables = { 'app.file': { id: string; linked_at: Date | null } };

/** An attachment as its email's list of files names it: stored, or refused. */
export interface ListedAttachment {
  readonly position: number;
  readonly name: string;
  readonly file_id: string | null;
  readonly refusal: string | null;
}

/** One line of plain text the database's text checks take: no control or format characters, trimmed. */
export function plainLine(value: string, max: number): string {
  const line = value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  // Code points, as the database's length checks count them.
  return Array.from(line).slice(0, max).join('').trim();
}

/** Stores each attachment as an upload is stored, scanned first, and lists every one. */
export async function storeAttachments(
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  service: FileService,
  tenant: string,
  /** The member whose upload each file counts as. With none, no file is kept and each is listed. */
  member: string | null,
  parsed: Pick<ParsedMessage, 'attachments'>,
): Promise<ListedAttachment[]> {
  const db = trx.$extendTables<Tables>();
  const files =
    member === null
      ? null
      : service({
          tx: trx,
          tenant,
          membershipId: member,
          audit: {
            record: (event) => recordAudit(trx, jobActor(job), event),
            read: (event) => recordAudit(trx, jobActor(job), event),
          },
          afterCommit: () => undefined,
        });
  const rows: ListedAttachment[] = [];
  for (const [position, attachment] of parsed.attachments.entries()) {
    const name = plainLine(attachment.name, 255) || `attachment-${position + 1}`;
    const listed = { position, name };
    if (position >= MAX_STORED) {
      rows.push({ ...listed, file_id: null, refusal: 'too_many' });
      continue;
    }
    if (files === null) {
      rows.push({ ...listed, file_id: null, refusal: 'not_checked' });
      continue;
    }
    let stored;
    try {
      stored = await files.store({
        name,
        bytes: attachment.bytes,
        allowedTypes: fileTypes,
        maxBytes: MAX_FILE_BYTES,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        // With no scanner (ADR 0094) the email is still filed, and lists what came with it.
        const refusal = error.reason === 'scanner_off' ? 'not_checked' : 'bad_file_name';
        rows.push({ ...listed, file_id: null, refusal });
        continue;
      }
      throw error;
    }
    if ('refusal' in stored) {
      // A busy scanner is a scan that did not happen.
      const refusal = stored.refusal === 'scanner_busy' ? 'not_checked' : stored.refusal;
      rows.push({ ...listed, file_id: null, refusal });
      continue;
    }
    await db
      .updateTable('app.file')
      .set({ linked_at: new Date() })
      .where('id', '=', stored.file.id)
      .execute();
    rows.push({ ...listed, file_id: stored.file.id, refusal: null });
  }
  return rows;
}
