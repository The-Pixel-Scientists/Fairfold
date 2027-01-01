// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What changed in a member's development record between a reviewer sending it
// back with a question and the member sending it again, and what in it is
// worth a second look. A reviewer reads this beside the question. Nothing
// here decides anything.

import { formatDay } from '@pixel-scientists/domain/platform';

import type { ReviewMember } from '../contracts/index.ts';
import { formatAmount } from '../contracts/index.ts';
import { iso, membershipDb, unique, type Tx } from './context.ts';
import type { Year } from './development-reads.ts';
import { readLists } from './settings.ts';

type Change = Readonly<{ before?: unknown; after?: unknown }>;

interface AuditEventRow {
  action: string;
  actor_id: string | null;
  entity_id: string;
  occurred_at: Date;
  changes: Readonly<Record<string, Change>>;
}

/** An activity as it was or is, as far as is known. */
interface Entry {
  readonly kind: string | null;
  readonly doneOn: string | null;
  readonly amount: number | null;
}

const KIND = 'membership.activity.kind_id';
const DAY = 'membership.activity.done_on';
const AMOUNT = 'membership.activity.amount';

/** What the audit log keeps of an activity: figures, and never what the member wrote. */
export function activityChanges(before: Entry | null, after: Entry | null) {
  const changed = (was: string | number | null, is: string | number | null) =>
    was === is ? undefined : { before: was, after: is };
  return Object.fromEntries(
    Object.entries({
      [KIND]: changed(before?.kind ?? null, after?.kind ?? null),
      [DAY]: changed(before?.doneOn ?? null, after?.doneOn ?? null),
      [AMOUNT]: changed(before?.amount ?? null, after?.amount ?? null),
    }).filter(
      (entry): entry is [string, { before: Entry[keyof Entry]; after: Entry[keyof Entry] }] =>
        entry[1] !== undefined,
    ),
  );
}

/** The day of the activity a file is with, so a change to a year's evidence can be found. */
export const evidenceChange = (doneOn: string, added: boolean) => ({
  [DAY]: added ? { before: null, after: doneOn } : { before: doneOn, after: null },
});

const activitiesOf = (tx: Tx) =>
  membershipDb(tx)
    .selectFrom('membership.activity')
    .select((eb) => [
      'id',
      'member_id',
      'kind_id',
      'title',
      'amount',
      eb.cast<string>('done_on', 'text').as('done_on'),
    ]);

const inYear = (day: string | null, year: Year): boolean =>
  day === null || (day >= year.startsOn && day <= year.endsOn);

/** More of a day than there is, and the same thing logged again, in words. */
export async function pointedOutIn(
  tx: Tx,
  memberIds: readonly string[],
  year: Year,
  unit: string,
): Promise<ReadonlyMap<string, string[]>> {
  const found = new Map<string, string[]>();
  if (memberIds.length === 0) return found;
  const rows = await activitiesOf(tx)
    .where('member_id', 'in', unique(memberIds))
    .where('done_on', '>=', year.startsOn)
    .where('done_on', '<=', year.endsOn)
    .orderBy('done_on')
    .orderBy('id')
    .execute();
  const days = new Map<string, { member: string; day: string; amount: number }>();
  const same = new Map<string, { member: string; title: string; day: string; times: number }>();
  for (const row of rows) {
    const onDay = `${row.member_id} ${row.done_on}`;
    days.set(onDay, {
      member: row.member_id,
      day: row.done_on,
      amount: (days.get(onDay)?.amount ?? 0) + Number(row.amount),
    });
    const title = row.title.trim();
    const key = JSON.stringify([onDay, row.kind_id, title.toLowerCase(), Number(row.amount)]);
    same.set(key, {
      member: row.member_id,
      title,
      day: row.done_on,
      times: (same.get(key)?.times ?? 0) + 1,
    });
  }
  const say = (member: string, words: string) => {
    found.set(member, [...(found.get(member) ?? []), words]);
  };
  // An organisation may count points or credits, which a day does not limit.
  if (/^hours?$/i.test(unit.trim())) {
    for (const { member, day, amount } of days.values()) {
      if (amount > 24) say(member, `${formatAmount(amount, unit)} logged for ${formatDay(day)}`);
    }
  }
  for (const { member, title, day, times } of same.values()) {
    if (times > 1) {
      say(
        member,
        `${title === '' ? 'The same entry' : `“${title}”`} logged ${String(times)} times for ${formatDay(day)}`,
      );
    }
  }
  return found;
}

/** For each part in a review that was sent back and has come in again: what was asked, and what changed. */
export async function sentBackOf(
  tx: Tx,
  parts: readonly Readonly<{ id: string; answer: string }>[],
  { since, year, unit }: Readonly<{ since: Date; year: Year; unit: string }>,
): Promise<ReadonlyMap<string, NonNullable<ReviewMember['sentBack']>>> {
  const found = new Map<string, NonNullable<ReviewMember['sentBack']>>();
  if (parts.length === 0) return found;
  const db = membershipDb(tx).$extendTables<{ 'app.audit_event': AuditEventRow }>();
  const steps = await db
    .selectFrom('app.audit_event')
    .select(['action', 'actor_id', 'entity_id', 'occurred_at', 'changes'])
    .where('occurred_at', '>=', since)
    .where('action', 'in', ['membership.review_member.decided', 'membership.review_member.sent'])
    .where(
      'entity_id',
      'in',
      parts.map(({ id }) => id),
    )
    .orderBy('occurred_at')
    .execute();
  const kinds = new Map((await readLists(tx)).map((item) => [item.id, item.name]));
  for (const { id, answer } of parts) {
    const own = steps.filter((step) => step.entity_id === id);
    const back = own.findLast(
      (step) => step.changes['membership.review_member.status']?.after === 'returned',
    );
    // Only the member can send it, so whoever did is whose changes to look for.
    const sender = own.findLast((step) => step.action === 'membership.review_member.sent');
    if (back === undefined || typeof sender?.actor_id !== 'string') continue;
    const events = await db
      .selectFrom('app.audit_event')
      .select(['action', 'entity_id', 'changes'])
      .where('actor_id', '=', sender.actor_id)
      .where('occurred_at', '>', back.occurred_at)
      .where('occurred_at', '<=', sender.occurred_at)
      .where('action', 'in', [
        'membership.activity.logged',
        'membership.activity.changed',
        'membership.activity.removed',
        'membership.evidence.added',
        'membership.evidence.removed',
      ])
      .orderBy('occurred_at')
      .execute();
    found.set(id, {
      at: iso(back.occurred_at),
      question: answer,
      changes: await inWords(tx, events, kinds, year, unit),
    });
  }
  return found;
}

type ActivityEvent = Pick<AuditEventRow, 'action' | 'entity_id' | 'changes'>;

/** What the changes come to, an entry at a time: one added and then removed again is not a change. */
async function inWords(
  tx: Tx,
  events: readonly ActivityEvent[],
  kinds: ReadonlyMap<string, string>,
  year: Year,
  unit: string,
): Promise<string[]> {
  const entries = Map.groupBy(
    events.filter(({ action }) => action.startsWith('membership.activity.')),
    (event) => event.entity_id,
  );
  const now = new Map(
    entries.size === 0
      ? []
      : (
          await activitiesOf(tx)
            .where('id', 'in', [...entries.keys()])
            .execute()
        ).map((row) => [
          row.id,
          {
            title: row.title,
            kind: kinds.get(row.kind_id) ?? null,
            doneOn: row.done_on,
            amount: Number(row.amount),
          },
        ]),
  );
  const say = ({ kind, doneOn, amount }: Entry, title = '') =>
    [
      ...(title === '' ? [] : [`“${title}”`]),
      ...(kind === null ? [] : [kind]),
      ...(doneOn === null ? [] : [formatDay(doneOn)]),
      ...(amount === null ? [] : [formatAmount(amount, unit)]),
    ].join(', ') || 'an entry';
  const lines: string[] = [];
  for (const [id, own] of entries) {
    const is = now.get(id);
    const added = own.some(({ action }) => action === 'membership.activity.logged');
    // What it said when it was sent back is the earliest value any change since replaced.
    const first = (field: string): unknown =>
      own.find(({ changes }) => changes[field] !== undefined)?.changes[field]?.before;
    const [kind, day, amount] = [first(KIND), first(DAY), first(AMOUNT)];
    const was: Entry = {
      kind: typeof kind === 'string' ? kind : (is?.kind ?? null),
      doneOn: typeof day === 'string' ? day : (is?.doneOn ?? null),
      amount: typeof amount === 'number' ? amount : (is?.amount ?? null),
    };
    if (is === undefined) {
      if (!added && inYear(was.doneOn, year)) lines.push(`Removed: ${say(was)}`);
    } else if (added) {
      if (inYear(is.doneOn, year)) lines.push(`Added: ${say(is, is.title)}`);
    } else if (inYear(was.doneOn, year) || inYear(is.doneOn, year)) {
      const [before, after] = [say(was), say(is)];
      lines.push(
        before === after
          ? `Edited: ${say(is, is.title)}`
          : `Changed: ${say(is, is.title)}. It was: ${before}`,
      );
    }
  }
  const files = (action: string) =>
    events.filter(({ action: did, changes }) => {
      const day = changes[DAY]?.before ?? changes[DAY]?.after ?? null;
      return did === action && inYear(typeof day === 'string' ? day : null, year);
    }).length;
  const [more, fewer] = [files('membership.evidence.added'), files('membership.evidence.removed')];
  if (more > 0) lines.push(`Files added as evidence: ${String(more)}`);
  if (fewer > 0) lines.push(`Files removed from evidence: ${String(fewer)}`);
  return lines;
}
