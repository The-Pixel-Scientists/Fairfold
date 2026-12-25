// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files handed to the person who sent a rights request from the portal
// (migration 0467, ADR 0070). Staff add one to an open request once they know
// who the person is, and may take it back at any time. The person sees and
// downloads it only while their identity check still stands and its days are
// not up. Each is scanned before it is stored (ADR 0047), so one that reaches
// the person has passed.

import { fileRefusalMessages, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';

import {
  calendarDateIn,
  MAX_REQUEST_FILES,
  REQUEST_FILE_DAYS,
  requestFileTypes,
  type RequestFile,
} from '../../contracts/index.ts';
import {
  failedCheck,
  isRefusedByState,
  iso,
  privacyDb,
  refusals,
  type Args,
  type PrivacyContext,
  type PrivacyDependencies,
  type Tx,
} from '../context.ts';
import type { RequestParams } from './handlers.ts';
import { tellSender } from './notices.ts';
import { clockEnv, readRequestRow, type RequestRow } from './read.ts';

export interface FileParams {
  readonly params: { readonly requestId: string; readonly fileId: string };
}

const DAY = 86_400_000;

/** Whether the person has been identified, or need not be: nothing is handed over before. */
export const identified = ({ identity_check }: Pick<RequestRow, 'identity_check'>): boolean =>
  identity_check === 'verified' || identity_check === 'not_needed';

/** When a file added at `added` is no longer there to download. */
const endOf = (added: Date): Date => new Date(added.getTime() + REQUEST_FILE_DAYS * DAY);

export function requestFiles(deps: PrivacyDependencies) {
  /** A request's files, the first added first, and none that is erased. */
  async function read(
    tx: Tx,
    context: PrivacyContext,
    requestId: string,
  ): Promise<readonly RequestFile[]> {
    const rows = await privacyDb(tx)
      .selectFrom('privacy.request_file as r')
      .innerJoin('app.file as f', 'f.id', 'r.file_id')
      .select(['f.id', 'f.name', 'f.content_type', 'f.size_bytes', 'r.created_at', 'r.opened_at'])
      .where('r.request_id', '=', requestId)
      .where('f.erased_at', 'is', null)
      .orderBy('r.created_at')
      .orderBy('f.id')
      .execute();
    if (rows.length === 0) return [];
    const zone = await deps.tenantTimeZone(tx, context.session.tenant);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.content_type as RequestFile['type'],
      bytes: Number(row.size_bytes),
      uploadedAt: iso(row.created_at),
      openedAt: row.opened_at === null ? null : iso(row.opened_at),
      // The last whole day before it ends.
      until: calendarDateIn(iso(new Date(endOf(row.created_at).getTime() - DAY)), zone),
    }));
  }

  /** What the person may download now. */
  async function forPerson(
    tx: Tx,
    context: PrivacyContext,
    request: RequestRow,
  ): Promise<readonly RequestFile[]> {
    if (!identified(request)) return [];
    const now = deps.now().getTime();
    return (await read(tx, context, request.id)).filter(
      ({ uploadedAt }) => endOf(new Date(uploadedAt)).getTime() > now,
    );
  }

  /** The link's id for one of the person's files, marked as opened the first time. */
  async function open(
    tx: Tx,
    context: PrivacyContext,
    request: RequestRow,
    fileId: string,
  ): Promise<void> {
    const file = (await forPerson(tx, context, request)).find(({ id }) => id === fileId);
    if (file === undefined) throw deps.notFound();
    const opened = await privacyDb(tx)
      .updateTable('privacy.request_file')
      .set((eb) => ({ opened_at: eb.fn<Date>('now', []) }))
      .where('request_id', '=', request.id)
      .where('file_id', '=', fileId)
      .where('opened_at', 'is', null)
      .returning('id')
      .executeTakeFirst();
    if (opened !== undefined) {
      await context.audit.record({ action: 'privacy.request_file.opened', entityId: opened.id });
    }
  }

  return { read, forPerson, open };
}

export function requestFileHandlers(deps: PrivacyDependencies) {
  const files = requestFiles(deps);

  async function find(tx: Tx, { requestId, fileId }: FileParams['params']): Promise<string> {
    const row = await privacyDb(tx)
      .selectFrom('privacy.request_file as r')
      .innerJoin('app.file as f', 'f.id', 'r.file_id')
      .select('r.id')
      .where('r.request_id', '=', requestId)
      .where('r.file_id', '=', fileId)
      .where('f.erased_at', 'is', null)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row.id;
  }

  async function listRequestFiles({ tx, context, input }: Args<RequestParams>) {
    const { requestId } = input.params;
    if ((await readRequestRow(tx, requestId)) === undefined) throw deps.notFound();
    return { files: [...(await files.read(tx, context, requestId))] };
  }

  async function addRequestFile({
    tx,
    context,
    input,
  }: Args<
    RequestParams & { readonly body: { readonly name: string; readonly bytes: Uint8Array } }
  >): Promise<RequestFile> {
    const { requestId } = input.params;
    // Locked, so the count of files holds and a closing request settles first.
    const row = await readRequestRow(tx, requestId, 'update');
    if (row === undefined) throw deps.notFound();
    if (row.sent_by === null) throw deps.refuse(409, refusals.fileNotFromPortal);
    if (row.clock_state === 'closed') throw deps.refuse(409, refusals.fileClosed);
    if (!identified(row)) throw deps.refuse(409, refusals.fileIdentity);
    if ((await files.read(tx, context, requestId)).length >= MAX_REQUEST_FILES) {
      throw deps.refuse(409, refusals.tooManyFiles);
    }
    const result = await context.files.store({
      name: input.body.name,
      bytes: input.body.bytes,
      allowedTypes: requestFileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in result) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[result.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    let id: string;
    try {
      ({ id } = await privacyDb(tx)
        .insertInto('privacy.request_file')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          request_id: requestId,
          file_id: result.file.id,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isRefusedByState(error)) throw deps.refuse(409, refusals.erased);
      if (failedCheck(error, 'request_file_takes')) throw deps.refuse(409, refusals.fileClosed);
      throw error;
    }
    await context.audit.record({ action: 'privacy.request_file.added', entityId: id });
    const { today } = await clockEnv(deps, tx, context);
    await tellSender(deps, tx, context, { requestId, sentBy: row.sent_by, today, kind: 'file' });
    return again({ tx, context, input: { params: { requestId, fileId: result.file.id } } });
  }

  async function downloadRequestFile({ tx, context, input }: Args<FileParams>) {
    await find(tx, input.params);
    return context.files.send(input.params.fileId, { audit: true });
  }

  async function removeRequestFile({ tx, context, input }: Args<FileParams>): Promise<undefined> {
    const id = await find(tx, input.params);
    // Recorded first: whose request it was is read from the row.
    await context.audit.record({ action: 'privacy.request_file.removed', entityId: id });
    await privacyDb(tx).deleteFrom('privacy.request_file').where('id', '=', id).execute();
    return undefined;
  }

  /** A file already added, for an upload sent again with the same key. */
  async function again({ tx, context, input }: Args<FileParams>): Promise<RequestFile> {
    const file = (await files.read(tx, context, input.params.requestId)).find(
      ({ id }) => id === input.params.fileId,
    );
    if (file === undefined) throw deps.notFound();
    return file;
  }

  return {
    listRequestFiles,
    addRequestFile,
    downloadRequestFile,
    removeRequestFile,
    readRequestFileAgain: again,
  };
}
