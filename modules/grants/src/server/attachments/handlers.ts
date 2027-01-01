// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The attachment routes (ADR 0047, ADR 0004), matched with their contracts in
// apps/api/src/modules.ts. The applicant's routes name their own application
// in every query, and the staff routes read submitted and withdrawn
// applications only, so any other id, another tenant's included, reads as a
// missing one. Removing a link leaves the file for the retention sweep, but a
// file taken off while the application is back for changes keeps its link,
// marked removed, so staff can still open what it replaced (migration 0610). The
// applicant's own reads and removals are not audited; each staff download is,
// by the file service.

import type { AttachmentList } from '../../contracts/index.ts';
import type { ApplicationDependencies } from '../applications/context.ts';
import { keepSubmitted, noteChanged } from '../applications/kept.ts';
import { lockOwn, openForAnswers } from '../applications/lock.ts';
import { ownApplication } from '../applications/read.ts';
import { applicationsDb } from '../applications/tables.ts';
import { readUnsent } from '../applications/unsent.ts';
import type { AttachmentArgs } from './context.ts';
import { readAttachments, readStaffAttachments } from './read.ts';
import { refusals, uploadHandlers } from './upload.ts';

type OnApplication<P = object> = AttachmentArgs<{ params: { applicationId: string } & P }>;
type OnSubmission<P = object> = AttachmentArgs<{ params: { submissionId: string } & P }>;

export function attachmentHandlers(deps: ApplicationDependencies) {
  async function listAttachments({ tx, context, input }: OnApplication): Promise<AttachmentList> {
    const { applicationId } = input.params;
    await lockOwn(tx, deps, context.session.userId, applicationId, false);
    return { attachments: await readAttachments(tx, applicationId) };
  }

  async function removeAttachment({
    tx,
    context,
    input,
  }: OnApplication<{ fileId: string }>): Promise<undefined> {
    const { applicationId, fileId } = input.params;
    const application = await lockOwn(tx, deps, context.session.userId, applicationId);
    if (!openForAnswers(application)) throw deps.refuse(409, refusals.notDraft);
    if (application.inRevision) await keepSubmitted(tx, application);
    const db = applicationsDb(tx);
    const removed = await (
      application.inRevision
        ? db
            .updateTable('grants.application_file')
            .set((eb) => ({ removed_at: eb.fn<Date>('now', []) }))
            .where('application_id', '=', applicationId)
            .where('file_id', '=', fileId)
            .where('removed_at', 'is', null)
            .returning('field_id')
        : db
            .deleteFrom('grants.application_file')
            .where('application_id', '=', applicationId)
            .where('file_id', '=', fileId)
            .returning('field_id')
    ).executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    if (application.inRevision) await noteChanged(tx, applicationId, [removed.field_id]);
    return undefined;
  }

  async function downloadAttachment({ tx, context, input }: OnApplication<{ fileId: string }>) {
    const { applicationId, fileId } = input.params;
    await lockOwn(tx, deps, context.session.userId, applicationId, false);
    const attachments = await readAttachments(tx, applicationId);
    if (!attachments.some((attachment) => attachment.id === fileId)) {
      // One they had added and not sent when the request for changes was taken back.
      const application = await ownApplication(tx, deps, context.session.userId, applicationId);
      const unsent = await readUnsent(tx, application);
      if (!unsent?.files.some((file) => file.id === fileId)) throw deps.notFound();
    }
    return context.files.send(fileId, { audit: false });
  }

  async function listSubmissionAttachments({ tx, input }: OnSubmission): Promise<AttachmentList> {
    const attachments = await readStaffAttachments(tx, input.params.submissionId);
    if (attachments === undefined) throw deps.notFound();
    return { attachments };
  }

  async function downloadSubmissionAttachment({
    tx,
    context,
    input,
  }: OnSubmission<{ fileId: string }>) {
    const { submissionId, fileId } = input.params;
    const attachments = await readStaffAttachments(tx, submissionId, true);
    if (!attachments?.some((attachment) => attachment.id === fileId)) throw deps.notFound();
    return context.files.send(fileId, { audit: true });
  }

  return {
    ...uploadHandlers(deps),
    listAttachments,
    removeAttachment,
    downloadAttachment,
    listSubmissionAttachments,
    downloadSubmissionAttachment,
  };
}
