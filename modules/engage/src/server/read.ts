// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What several engage handlers read: a mailing's row, and its deliveries
// counted by state.

import type { ConsentPurpose } from '@pixel-scientists/party/contracts';

import type {
  Audience,
  DeliveryCounts,
  DeliveryState,
  Mailing,
  MailingState,
  MailingSummary,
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
  'state',
  'queued_at',
  'completed_at',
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
  readonly state: string;
  readonly queued_at: Date | null;
  readonly completed_at: Date | null;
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
    state: row.state as MailingState,
    deliveries: deliveries ?? noDeliveries(),
    queuedAt: row.queued_at === null ? null : iso(row.queued_at),
    completedAt: row.completed_at === null ? null : iso(row.completed_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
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
  return { ...toSummary(row, counts), body: row.body, outcomes };
}
