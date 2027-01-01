// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Attaching a file to a draft's file question (ADR 0047). The checks run in
// the ADR's order: the applicant's own draft in a round taking applications;
// a file question that is shown for the answers; the question's file count
// and the application's total size; then the file service checks the name,
// type and scan. The application row is locked only after the scan, so
// autosave is not held up, and the counts are made again under the lock, so
// two uploads at once cannot pass a limit together.
//
// A file of more than 10 MiB is sent in parts (ADR 0065). The same checks run
// before the first part and again when the scanned file is attached.

import {
  fileRefusalMessages,
  MAX_FILE_BYTES,
  uploadRefusalMessages,
  type FileRefusal,
  type FileView,
  type UploadPlan,
  type UploadRefusal,
} from '@pixel-scientists/domain/files';
import { visibleFields, type FileField } from '@pixel-scientists/domain/forms';

import {
  attachmentMessages,
  MAX_ATTACHMENT_BYTES,
  type AttachmentView,
} from '../../contracts/index.ts';
import type { ApplicationDependencies } from '../applications/context.ts';
import { keepSubmitted, noteChanged } from '../applications/kept.ts';
import { lockOwn, openForAnswers, type LockedApplication } from '../applications/lock.ts';
import { answersWithFiles } from '../applications/read.ts';
import { closing, notTaking } from '../applications/stopped.ts';
import { applicationsDb } from '../applications/tables.ts';
import type { Tx } from '../programme/tables.ts';
import type { AttachmentArgs } from './context.ts';
import { readAttachments } from './read.ts';

export const refusals = {
  notDraft: 'This application has been submitted, so its files can no longer change.',
  closed: 'This round has closed, so files can no longer be added.',
  notFileQuestion: 'This is not a question you can add files to.',
} as const;

type OnQuestion = { applicationId: string; fieldId: string };

/** What an upload in parts is for: the platform attaches it here and nowhere else. */
export const attachmentTarget = ({ applicationId, fieldId }: OnQuestion): string =>
  `grants.application:${applicationId}:${fieldId}`;

const refusalWords = (refusal: FileRefusal | UploadRefusal): string =>
  refusal in fileRefusalMessages
    ? fileRefusalMessages[refusal as FileRefusal]
    : uploadRefusalMessages[refusal as UploadRefusal];

export function uploadHandlers(deps: ApplicationDependencies) {
  const refuseField = (fieldId: string, message: string): Error =>
    deps.refuse(400, message, [{ field: fieldId, message }]);

  /** The file question, which must be shown for the application's answers as they are now. */
  async function fileQuestion(
    tx: Tx,
    application: LockedApplication,
    fieldId: string,
  ): Promise<FileField> {
    const answers = await answersWithFiles(tx, application.id, application.answers);
    const field = visibleFields(application.definition, answers).find(
      (candidate): candidate is FileField => candidate.type === 'file' && candidate.id === fieldId,
    );
    if (field === undefined) throw refuseField(fieldId, refusals.notFileQuestion);
    return field;
  }

  /** Refuses a file that would take the question past its count, or the application past its total. */
  async function checkRoom(
    tx: Tx,
    application: LockedApplication,
    field: FileField,
    bytes: number,
  ): Promise<void> {
    if (!openForAnswers(application)) throw deps.refuse(409, refusals.notDraft);
    const linked = await readAttachments(tx, application.id);
    if (linked.filter((file) => file.fieldId === field.id).length >= field.maxFiles) {
      throw refuseField(field.id, fileRefusalMessages.too_many);
    }
    const total = linked.reduce((sum, file) => sum + file.bytes, 0);
    if (total + bytes > MAX_ATTACHMENT_BYTES) {
      throw refuseField(field.id, attachmentMessages.applicationFull);
    }
  }

  /** The question, once the caller's application can take a file of `bytes` there. */
  async function roomOn(
    tx: Tx,
    userId: string,
    { applicationId, fieldId }: OnQuestion,
    bytes: number,
  ): Promise<FileField> {
    const draft = await lockOwn(tx, deps, userId, applicationId, false);
    if (!openForAnswers(draft)) throw deps.refuse(409, refusals.notDraft);
    // Sent back for changes, the application was sent in time: the round's closing does not apply.
    if (draft.status === 'draft') {
      const round = await closing(tx, draft);
      const shut = await notTaking(tx, round);
      if (shut !== null) throw deps.refuse(409, shut);
      if (round.closed && round.late_policy === 'refuse') throw deps.refuse(409, refusals.closed);
    }
    const field = await fileQuestion(tx, draft, fieldId);
    await checkRoom(tx, draft, field, bytes);
    return field;
  }

  /** Links a file the service has passed, its limits checked again under the lock. */
  async function attach(
    { tx, context }: Pick<AttachmentArgs<never>, 'tx' | 'context'>,
    { applicationId, fieldId }: OnQuestion,
    result: { readonly file: FileView } | { readonly refusal: FileRefusal | UploadRefusal },
  ): Promise<AttachmentView> {
    if ('refusal' in result) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = refusalWords(result.refusal);
      context.afterCommit(() => Promise.reject(refuseField(fieldId, message)));
      return undefined as never;
    }

    const locked = await lockOwn(tx, deps, context.session.userId, applicationId);
    await checkRoom(tx, locked, await fileQuestion(tx, locked, fieldId), result.file.bytes);
    if (locked.inRevision) {
      await keepSubmitted(tx, locked);
      await noteChanged(tx, applicationId, [fieldId]);
    }
    await applicationsDb(tx)
      .insertInto('grants.application_file')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        file_id: result.file.id,
        field_id: fieldId,
        created_by: context.membership.id,
      }))
      .execute();
    return { ...result.file, fieldId };
  }

  async function uploadAttachment({
    tx,
    context,
    input,
  }: AttachmentArgs<{
    params: OnQuestion;
    body: { name: string; bytes: Uint8Array };
  }>): Promise<AttachmentView> {
    const { name, bytes } = input.body;
    const field = await roomOn(tx, context.session.userId, input.params, bytes.length);
    const result = await context.files.store({
      name,
      bytes,
      allowedTypes: field.allowedTypes,
      maxBytes: Math.min(field.maxBytes, MAX_FILE_BYTES),
    });
    return attach({ tx, context }, input.params, result);
  }

  async function beginAttachmentUpload({
    tx,
    context,
    input,
  }: AttachmentArgs<{
    params: OnQuestion;
    body: { name: string; bytes: number };
  }>): Promise<UploadPlan> {
    const { name, bytes } = input.body;
    const field = await roomOn(tx, context.session.userId, input.params, bytes);
    const begun = await context.files.uploads.begin({
      name,
      bytes,
      allowedTypes: field.allowedTypes,
      maxBytes: field.maxBytes,
      target: attachmentTarget(input.params),
    });
    if ('refusal' in begun) throw refuseField(field.id, refusalWords(begun.refusal));
    return begun.plan;
  }

  async function attachUpload({
    tx,
    context,
    input,
  }: AttachmentArgs<{ params: OnQuestion & { uploadId: string } }>): Promise<AttachmentView> {
    const { uploadId, ...question } = input.params;
    // Its size was counted when it began, and is counted again with the file in hand.
    const field = await roomOn(tx, context.session.userId, question, 0);
    const result = await context.files.uploads.take({
      uploadId,
      target: attachmentTarget(question),
      allowedTypes: field.allowedTypes,
      maxBytes: field.maxBytes,
    });
    return attach({ tx, context }, question, result);
  }

  return { uploadAttachment, beginAttachmentUpload, attachUpload };
}
