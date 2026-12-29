// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asks to change a grant as they are read: with what each proposes, the
// message it was asked in and the change it led to.

import type {
  AskedIn,
  BudgetMove,
  ChangeMade,
  VariationRequest,
  VariationRequestKind,
  VariationRequestState,
} from '../../contracts/index.ts';
import type { NotesPlatform } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { fullName, peopleByMembership } from '../submissions/read.ts';
import { changeKinds } from './kinds.ts';
import { requestDb } from './tables.ts';

/** Staff see every ask. The grantee sees the ones made on the form, and neither what it led to nor where. */
export type AskReader =
  { readonly side: 'staff' } | { readonly side: 'applicant'; readonly membershipId: string };

/**
 * The words of a message after its first paragraph: the ask or reply as written, without the
 * line that says what it is about. An erased message reads as empty.
 */
const ownWords = (body: string | undefined) => {
  if (body === undefined) return '';
  const at = body.indexOf('\n\n');
  return at === -1 ? '' : body.slice(at + 2);
};

export async function readAsks(
  tx: Tx,
  notes: Pick<NotesPlatform, 'readBodies'>,
  applicationId: string,
  reader: AskReader,
  /** Only the asks made in these messages. */
  messageIds?: readonly string[],
): Promise<VariationRequest[]> {
  if (messageIds?.length === 0) return [];
  let query = requestDb(tx)
    .selectFrom('grants.variation_request as r')
    .innerJoin('app.message as m', 'm.id', 'r.message_id')
    .leftJoin('grants.progress_report as p', 'p.id', 'r.progress_report_id')
    .leftJoin('grants.variation as v', 'v.id', 'r.variation_id')
    .leftJoin('app.approval_request as q', 'q.id', 'v.approval_request_id')
    .select((eb) => [
      'r.id',
      'r.kind',
      'r.state',
      'r.logged',
      'r.message_id',
      'm.thread_id',
      'r.reply_message_id',
      'r.progress_report_id',
      'p.title as report_title',
      eb.cast<string | null>('r.proposed_due_on', 'text').as('proposed_due_on'),
      eb.cast<string | null>('r.proposed_end_on', 'text').as('proposed_end_on'),
      'r.proposed_award_minor',
      'r.moves',
      'r.summary',
      'r.requested_by',
      'r.requested_at',
      'r.decided_at',
      'r.variation_id',
      'r.report_date_change_id',
      'r.made',
      'v.status as variation_status',
      'q.status as approval_status',
    ])
    .where('r.application_id', '=', applicationId)
    // One taken back was written down by mistake, so nobody asked for it.
    .where((eb) => eb.not(eb.and([eb('r.logged', '=', true), eb('r.state', '=', 'withdrawn')])));
  if (reader.side === 'applicant') query = query.where('r.logged', '=', false);
  if (messageIds !== undefined) query = query.where('r.message_id', 'in', messageIds);
  const rows = await query.orderBy('r.requested_at', 'desc').orderBy('r.id').execute();
  const bodies = await notes.readBodies(
    tx,
    rows.flatMap((row) => [
      ...(row.logged ? [] : [row.message_id]),
      ...(row.reply_message_id === null ? [] : [row.reply_message_id]),
    ]),
  );
  const people = await peopleByMembership(
    tx,
    rows.map((row) => row.requested_by),
  );
  const { label } = await changeKinds(tx);
  const staff = reader.side === 'staff';
  return rows.map((row) => {
    const reply = row.reply_message_id === null ? null : bodies.get(row.reply_message_id);
    const kind = row.kind as VariationRequestKind;
    return {
      id: row.id,
      kind,
      label: label(kind),
      state: row.state as VariationRequestState,
      logged: row.logged,
      details: row.logged ? (row.summary ?? '') : ownWords(bodies.get(row.message_id)),
      report:
        row.progress_report_id === null
          ? null
          : { id: row.progress_report_id, title: row.report_title ?? '' },
      proposedDueOn: row.proposed_due_on,
      proposedEndOn: row.proposed_end_on,
      proposedAwardMinor:
        row.proposed_award_minor === null ? null : Number(row.proposed_award_minor),
      moves: (row.moves ?? []) as unknown as BudgetMove[],
      by:
        reader.side === 'applicant' && row.requested_by === reader.membershipId
          ? null
          : fullName(people.get(row.requested_by)),
      requestedAt: new Date(row.requested_at).toISOString(),
      // A logged ask is answered in the member's own words alone, with no line before them.
      reply: reply === null ? null : row.logged ? (reply ?? '') : ownWords(reply),
      decidedAt: row.decided_at === null ? null : new Date(row.decided_at).toISOString(),
      variationId: staff ? row.variation_id : null,
      change: staff ? changeOf(row) : null,
      askedIn: staff ? { conversationId: row.thread_id, messageId: row.message_id } : null,
    };
  });
}

function changeOf(row: {
  readonly variation_status: string | null;
  readonly approval_status: string | null;
  readonly report_date_change_id: string | null;
  readonly made: boolean;
}): ChangeMade | null {
  if (row.report_date_change_id !== null) return { kind: 'report_date', state: 'made' };
  if (row.made) return { kind: 'budget', state: 'made' };
  if (row.variation_status === null) return null;
  const refused =
    row.variation_status === 'cancelled' ||
    row.approval_status === 'rejected' ||
    row.approval_status === 'withdrawn';
  return {
    kind: 'variation',
    state: row.variation_status === 'applied' ? 'made' : refused ? 'refused' : 'waiting',
  };
}

/** Where each of these changes was asked for, by the id of the variation or report move; one nobody linked is left out. */
export async function askedInBy(
  tx: Tx,
  column: 'variation_id' | 'report_date_change_id',
  ids: readonly string[],
): Promise<ReadonlyMap<string, AskedIn>> {
  if (ids.length === 0) return new Map();
  const rows = await requestDb(tx)
    .selectFrom('grants.variation_request as r')
    .innerJoin('app.message as m', 'm.id', 'r.message_id')
    .select([`r.${column} as change_id`, 'r.message_id', 'm.thread_id'])
    .where(`r.${column}`, 'in', ids)
    .orderBy('r.requested_at')
    .orderBy('r.id')
    .execute();
  return new Map(
    rows.map((row) => [
      row.change_id as string,
      { conversationId: row.thread_id, messageId: row.message_id },
    ]),
  );
}

/** The grant's reports not sent yet, whose due date can still move, the soonest first. */
export async function openReports(tx: Tx, applicationId: string) {
  const rows = await requestDb(tx)
    .selectFrom('grants.progress_report')
    .select((eb) => ['id', 'title', eb.cast<string>('due_on', 'text').as('due_on')])
    .where('application_id', '=', applicationId)
    .where('state', 'in', ['due', 'returned'])
    .orderBy('due_on')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ id: row.id, title: row.title, dueOn: row.due_on }));
}
