// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The portal's side of a rights request (#398, ADR 0070). The platform has
// checked the session, the permission, that privacy is on and, for sending,
// that the person has just confirmed their sign-in. The subject is always
// the caller's own person, never an id they sent, and every read here is of
// a request their own membership sent: anyone else's is not found.

import {
  calendarDateIn,
  rightsRequestClock,
  type PortalRequest,
  type PortalRequestInput,
  type PortalRequestList,
  type RequestMessageInput,
} from '../../contracts/index.ts';
import {
  isDuplicate,
  isRefusedByState,
  iso,
  privacyDb,
  refusals,
  type PortalContext,
  type PrivacyDependencies,
  type Tx,
} from '../context.ts';
import { clockHandlers } from '../requests/clock.ts';
import type { RequestParams } from '../requests/handlers.ts';
import { requestFiles, type FileParams } from '../requests/files.ts';
import { addMessage, readMessages } from '../requests/messages.ts';
import { tellManagers } from '../requests/notices.ts';
import {
  clockEnv,
  clockOf,
  readEventRows,
  readRequestRow,
  selectRequests,
  SENT_ONCE,
  toClockEvent,
  toRightsRequest,
  type RequestRow,
} from '../requests/read.ts';
import { readPortalSetting } from './setting.ts';

export interface PortalArgs<I> {
  readonly tx: Tx;
  readonly context: PortalContext;
  readonly input: I;
}

/** The most of the person's own requests the list shows, newest first. */
const LIST = 100;
const TABLE = 'privacy.rights_request';

export function portalHandlers(deps: PrivacyDependencies) {
  const { closeRightsRequest } = clockHandlers(deps);
  const files = requestFiles(deps);

  /** The caller's own request, or not found. */
  async function ownRequest(
    { tx, context, input }: PortalArgs<RequestParams>,
    lock: 'update' | null = null,
  ): Promise<RequestRow> {
    const row = await readRequestRow(tx, input.params.requestId, lock);
    if (row === undefined || row.sent_by !== context.membership.id) throw deps.notFound();
    return row;
  }

  async function read(args: PortalArgs<RequestParams>): Promise<PortalRequest> {
    const { tx, context } = args;
    const row = await ownRequest(args);
    const request = await toRightsRequest(tx, row, await clockEnv(deps, tx, context));
    return {
      id: request.id,
      kind: request.kind,
      receivedOn: request.receivedOn,
      summary: request.summary,
      identityCheck: request.identityCheck,
      clock: request.clock,
      clockEvents: request.clockEvents.map((event) => ({
        kind: event.kind,
        on: event.on,
        reason: event.reason,
        ...(event.kind === 'extended' ? { months: event.months } : {}),
      })),
      messages: (await readMessages(tx, row.id)).map(({ id, side, body, sentAt }) => ({
        id,
        side,
        body,
        sentAt,
      })),
      files: [...(await files.forPerson(tx, context, row))],
    };
  }

  async function listPortalRequests({
    tx,
    context,
  }: PortalArgs<unknown>): Promise<PortalRequestList> {
    const rows = await selectRequests(privacyDb(tx))
      .where('r.sent_by', '=', context.membership.id)
      .orderBy('r.received_at', 'desc')
      .orderBy('r.id')
      .limit(LIST)
      .execute();
    const env = await clockEnv(deps, tx, context);
    const events = await readEventRows(
      tx,
      rows.map((row) => row.id),
    );
    return {
      setting: await readPortalSetting(tx),
      requests: rows.map((row) => ({
        id: row.id,
        kind: row.kind as PortalRequest['kind'],
        receivedOn: row.received_on,
        clock: clockOf(
          row,
          events
            .filter((event) => event.request_id === row.id)
            .map((event) => toClockEvent(event, env.zone)),
          env,
        ),
      })),
    };
  }

  async function sendPortalRequest({
    tx,
    context,
    input,
  }: PortalArgs<{ body: PortalRequestInput }>): Promise<PortalRequest> {
    const { kind, summary } = input.body;
    const setting = await readPortalSetting(tx);
    if (!setting.takesRequests) throw deps.refuse(409, refusals.portalOff);
    const env = await clockEnv(deps, tx, context);
    const receivedAt = iso(env.now);
    const receivedOn = calendarDateIn(receivedAt, env.zone);
    const clock = rightsRequestClock({
      receivedOn,
      events: [],
      nonWorkingDates: env.nonWorkingDates,
      today: env.today,
    });
    if (!clock.ok) throw new Error('A request received now has no due date.');
    const personId = await deps.ownPerson(tx, context);
    const actor = context.membership.id;
    // They confirmed their sign-in to get here. Where the funder checks as well, that is still to do.
    const identityCheck = setting.staffCheck ? 'not_started' : 'verified';

    let id: string;
    try {
      ({ id } = await privacyDb(tx)
        .insertInto(TABLE)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          kind,
          subject_person_id: personId,
          received_at: receivedAt,
          received_on: receivedOn,
          channel: 'portal',
          sent_by: actor,
          summary,
          identity_check: identityCheck,
          due_on: clock.dueOn,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isDuplicate(error, SENT_ONCE)) throw deps.refuse(409, refusals.alreadyAsked);
      if (isRefusedByState(error)) throw deps.refuse(409, refusals.erased);
      throw error;
    }
    await context.audit.record({
      action: 'privacy.rights_request.sent',
      entityId: id,
      changes: {
        [`${TABLE}.kind`]: { after: kind },
        [`${TABLE}.identity_check`]: { after: identityCheck },
        [`${TABLE}.received_on`]: { after: receivedOn },
        [`${TABLE}.due_on`]: { after: clock.dueOn },
      },
    });
    await tellManagers(deps, tx, context, { requestId: id, kind: 'received', today: env.today });
    return read({ tx, context, input: { params: { requestId: id } } });
  }

  async function writePortalMessage(
    args: PortalArgs<RequestParams & { body: RequestMessageInput }>,
  ): Promise<PortalRequest> {
    const { tx, context, input } = args;
    const row = await ownRequest(args, 'update');
    if (row.clock_state === 'closed') throw deps.refuse(409, refusals.requestClosed);
    await addMessage(deps, tx, context, {
      requestId: row.id,
      side: 'person',
      body: input.body.body,
    });
    const { today } = await clockEnv(deps, tx, context);
    await tellManagers(deps, tx, context, { requestId: row.id, kind: 'message', today });
    return read(args);
  }

  async function withdrawPortalRequest(args: PortalArgs<RequestParams>): Promise<PortalRequest> {
    const { tx, context, input } = args;
    const row = await ownRequest(args, 'update');
    if (row.clock_state === 'closed') throw deps.refuse(409, refusals.requestClosed);
    const { today } = await clockEnv(deps, tx, context);
    // Its audit event is the closing, with the reason.
    await closeRightsRequest({
      tx,
      context,
      input: { params: input.params, body: { on: today, reason: 'withdrawn' } },
    });
    await tellManagers(deps, tx, context, { requestId: row.id, kind: 'message', today });
    return read(args);
  }

  /** Asked before a download, so the person confirms it is them on the page and not in place of the file. */
  async function openPortalRequestFile(args: PortalArgs<FileParams>): Promise<undefined> {
    const { tx, context, input } = args;
    await files.open(tx, context, await ownRequest(args), input.params.fileId);
    return undefined;
  }

  async function downloadPortalRequestFile(args: PortalArgs<FileParams>) {
    const { tx, context, input } = args;
    await files.open(tx, context, await ownRequest(args), input.params.fileId);
    return context.files.send(input.params.fileId, { audit: true });
  }

  /** A replayed send answers with the request it made. */
  const replaySentRequest = ({
    tx,
    context,
    id,
  }: PortalArgs<unknown> & { readonly id: string | null }) =>
    id === null
      ? Promise.reject(deps.notFound())
      : read({ tx, context, input: { params: { requestId: id } } });

  /** A replayed message or withdrawal answers with the request as it reads now. */
  const replayPortalRequest = (args: PortalArgs<RequestParams>) => read(args);

  return {
    listPortalRequests,
    sendPortalRequest,
    getPortalRequest: read,
    writePortalMessage,
    withdrawPortalRequest,
    openPortalRequestFile,
    downloadPortalRequestFile,
    replaySentRequest,
    replayPortalRequest,
  };
}
