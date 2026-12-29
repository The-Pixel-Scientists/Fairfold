// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What came attached to an email, for the jobs that read one (ADR 0062,
// ADR 0096) and the routes that take one a member dropped (ADR 0110): each is
// scanned and stored as an upload is, and every one is listed, with the
// reason where it was not kept.

import type { Transaction } from '@pixel-scientists/db';
import type { RunningJob } from '@pixel-scientists/db/jobs';
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';

import { recordAudit } from '../../audit/writer.ts';
import type { FileService, RequestFiles } from '../../platform/files/index.ts';
import { ApiError } from '../../problems.ts';
import { jobActor } from '../../worker/job-actor.ts';
import type { ParsedMessage } from './mime.ts';

/** Attachments stored from one email; the rest are listed as too many. */
const MAX_STORED = 20;

/** An attachment as its email's list of files names it: stored, or refused. */
export interface ListedAttachment {
  readonly position: number;
  readonly name: string;
  readonly file_id: string | null;
  readonly refusal: string | null;
}

/** One line of plain text the database's text checks take: no control or format characters, trimmed. */
export function plainLine(value: string, max: number): string {
  // Cut first, so a very long value costs no more than the most that could be kept of it.
  const line = value
    .slice(0, max * 8)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  // Code points, as the database's length checks count them.
  return Array.from(line).slice(0, max).join('').trim();
}

/** The file service as a job uses it, for the member each file counts as the upload of. */
export const jobFiles = (
  trx: Transaction<unknown>,
  job: RunningJob<unknown>,
  service: FileService,
  tenant: string,
  member: string,
): Pick<RequestFiles, 'store'> =>
  service({
    tx: trx,
    tenant,
    membershipId: member,
    audit: {
      record: (event) => recordAudit(trx, jobActor(job), event),
      read: (event) => recordAudit(trx, jobActor(job), event),
    },
    afterCommit: () => undefined,
  });

/**
 * Stores each attachment as an upload is stored, scanned first, and lists every one. The email's
 * own list of files links each, by its trigger. A scanner that is away or busy fails the whole of
 * it, so the email is filed later with its attachments, not now without them.
 */
export async function storeAttachments(
  /** Null when no file can count as anybody's upload: none is kept, and each is listed. */
  files: Pick<RequestFiles, 'store'> | null,
  parsed: Pick<ParsedMessage, 'attachments'>,
  /**
   * The most bytes to keep of them all together: the size of the file they came in, where they can
   * come to more, as two attachments of an Outlook file may name the same bytes of it.
   */
  most = Number.POSITIVE_INFINITY,
): Promise<ListedAttachment[]> {
  const rows: ListedAttachment[] = [];
  let left = most;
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
    if (attachment.bytes.length > left) {
      rows.push({ ...listed, file_id: null, refusal: 'too_large' });
      continue;
    }
    left -= attachment.bytes.length;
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
    rows.push({ ...listed, file_id: stored.file.id, refusal: null });
  }
  return rows;
}
