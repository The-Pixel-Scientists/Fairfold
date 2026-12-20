// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What several engage handlers read: a mailing's row, its deliveries
// counted by state, and what people did after it reached them.

import type { ConsentPurpose } from '@pixel-scientists/party/contracts';
import { partyMailingReactions } from '@pixel-scientists/party/server';

import {
  BOUNCE_WINDOW_DAYS,
  UNSUBSCRIBE_WINDOW_DAYS,
  type Audience,
  type DeliveryCounts,
  type DeliveryState,
  type Mailing,
  type MailingState,
  type MailingSummary,
} from '../contracts/index.ts';
import { engageDb, iso, type Tx } from './context.ts';

export const mailingColumns = [
  'id',
  'name',
  'subject',
  'body',
  'audience_kind',
  'audience_id',
  'purpose',
  'form_id',
  'state',
  'queued_at',
  'send_after',
  'completed_at',
  'retries',
  'created_at',
  'updated_at',
] as const;

export interface MailingRow {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly body: string;
  readonly audience_kind: string | null;
  readonly audience_id: string | null;
  readonly purpose: string | null;
  readonly form_id: string | null;
  readonly state: string;
  readonly queued_at: Date | null;
  readonly send_after: Date | null;
  readonly completed_at: Date | null;
  readonly retries: number;
  readonly created_at: Date;
  readonly updated_at: Date;
}

/** The mailing's own row, locked for the rest of the request when asked. */
export async function readMailingRow(
  tx: Tx,
  mailingId: string,
  lock = false,
): Promise<MailingRow | undefined> {
  const query = engageDb(tx)
    .selectFrom('engage.mailing')
    .select(mailingColumns)
    .where('id', '=', mailingId);
  return lock ? query.forUpdate().executeTakeFirst() : query.executeTakeFirst();
}

/** The audience as the contract has it, from the row's two columns. */
export function audienceOf(
  row: Pick<MailingRow, 'audience_kind' | 'audience_id'>,
): Audience | null {
  if (row.audience_kind === 'everyone') return { kind: 'everyone' };
  if (row.audience_id === null) return null;
  return row.audience_kind === 'list' || row.audience_kind === 'segment'
    ? { kind: row.audience_kind, id: row.audience_id }
    : null;
}

const noDeliveries = () =>
  ({ pending: 0, sent: 0, skipped: 0, failed: 0 }) satisfies DeliveryCounts;

/** Each mailing's deliveries counted by state; a mailing with none is left out. */
export async function countDeliveries(
  tx: Tx,
  mailingIds: readonly string[],
): Promise<ReadonlyMap<string, DeliveryCounts>> {
  const counts = new Map<string, DeliveryCounts>();
  if (mailingIds.length === 0) return counts;
  const rows = await engageDb(tx)
    .selectFrom('engage.delivery')
    .select((eb) => ['mailing_id', 'state', eb.fn.countAll<string>().as('deliveries')])
    .where('mailing_id', 'in', [...mailingIds])
    .groupBy(['mailing_id', 'state'])
    .execute();
  for (const row of rows) {
    const found = counts.get(row.mailing_id) ?? noDeliveries();
    counts.set(row.mailing_id, { ...found, [row.state as DeliveryState]: Number(row.deliveries) });
  }
  return counts;
}

export function toSummary(row: MailingRow, deliveries?: DeliveryCounts): MailingSummary {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    audience: audienceOf(row),
    purpose: row.purpose as ConsentPurpose | null,
    formId: row.form_id,
    state: row.state as MailingState,
    deliveries: deliveries ?? noDeliveries(),
    queuedAt: row.queued_at === null ? null : iso(row.queued_at),
    sendAfter: row.send_after === null ? null : iso(row.send_after),
    completedAt: row.completed_at === null ? null : iso(row.completed_at),
    retries: row.retries,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** Unsubscribes and bounces after the mailing went out, through party's own server (ADR 0016). */
async function reactionsTo(tx: Tx, row: MailingRow, sent: number) {
  if (sent === 0 || row.purpose === null) return { unsubscribed: 0, bounced: 0 };
  const sends = await engageDb(tx)
    .selectFrom('engage.delivery')
    .select(['person_id', 'attempted_at'])
    .where('mailing_id', '=', row.id)
    .where('state', '=', 'sent')
    .execute();
  return partyMailingReactions(tx, {
    purpose: row.purpose,
    sends: sends.flatMap((send) =>
      send.attempted_at === null ? [] : [{ personId: send.person_id, at: send.attempted_at }],
    ),
    unsubscribeDays: UNSUBSCRIBE_WINDOW_DAYS,
    bounceDays: BOUNCE_WINDOW_DAYS,
  });
}

/** A mailing with its message, and its deliveries counted by how each ended and why. */
export async function toMailing(tx: Tx, row: MailingRow): Promise<Mailing> {
  const rows = await engageDb(tx)
    .selectFrom('engage.delivery')
    .select((eb) => ['state', 'code', eb.fn.countAll<string>().as('deliveries')])
    .where('mailing_id', '=', row.id)
    .groupBy(['state', 'code'])
    .execute();
  const counts = noDeliveries();
  const outcomes = rows.map((found) => {
    const state = found.state as DeliveryState;
    const people = Number(found.deliveries);
    counts[state] += people;
    return { state, code: found.code, people };
  });
  outcomes.sort(
    (a, b) =>
      b.people - a.people ||
      a.state.localeCompare(b.state) ||
      (a.code ?? '').localeCompare(b.code ?? ''),
  );
  return {
    ...toSummary(row, counts),
    body: row.body,
    outcomes,
    reactions: await reactionsTo(tx, row, counts.sent),
  };
}
