// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The worker's morning scan of memberships whose term is coming to an end.
// It asks for the next term's subscription once the organisation's time to
// renew begins, and writes the reminders its settings name. It never lapses
// anyone, and never starts a term: a member of staff does the first, and a
// payment or a person does the second.
//
// Each reminder is written once for a term, and only the latest one due is
// sent, so a scan that was missed for a week, or a tool set up with old
// members in it, never sends several at once or one that is long out of date.

import { funderToday, type AuditChanges } from '@pixel-scientists/db';
import { addDays } from '@pixel-scientists/domain/platform';

import { chargeWords, recipientsOf } from './billing.ts';
import { membershipDb, tenant, type MembershipDependencies, type Tx } from './context.ts';
import { latestOf, memberRows, type MemberRow } from './rows.ts';
import { gradesById, readRules, type RulesRow } from './settings.ts';
import { nextStart, nextTermOf } from './terms.ts';

/** A reminder this many days past the day it was for is not sent. */
const STALE_DAYS = 7;

export interface ScanInput {
  readonly now: Date;
  readonly isContact: MembershipDependencies['isContact'];
  /** Sends the job for one notice in the same transaction. */
  readonly queue: (tx: Tx, noticeId: string) => Promise<void>;
  /** Records what the scan asked a member for, as the system. */
  readonly record: (
    tx: Tx,
    event: {
      readonly action: 'membership.charge.asked';
      readonly entityId: string;
      readonly changes: AuditChanges;
    },
  ) => Promise<void>;
}

/** Days from the end of a term that the organisation writes to members on, with what each is. */
export function reminderSteps(
  rules: Pick<RulesRow, 'renew_days' | 'remind_before' | 'remind_after'>,
): { readonly step: number; readonly kind: 'renewal' | 'reminder' }[] {
  const opens = -rules.renew_days;
  const steps = new Set([
    ...rules.remind_before.map((days) => (days === 0 ? 0 : -days)),
    ...rules.remind_after,
  ]);
  steps.delete(opens === 0 ? 0 : opens);
  return [
    { step: opens === 0 ? 0 : opens, kind: 'renewal' as const },
    ...[...steps].map((step) => ({ step, kind: 'reminder' as const })),
  ].sort((a, b) => a.step - b.step);
}

/** The reminder due for a term that ends on `endsOn`, or null for none worth sending today. */
export function reminderDue(
  steps: ReturnType<typeof reminderSteps>,
  endsOn: string,
  today: string,
): ReturnType<typeof reminderSteps>[number] | null {
  const reached = steps.filter(({ step }) => addDays(endsOn, step) <= today).at(-1);
  if (reached === undefined || addDays(endsOn, reached.step + STALE_DAYS) < today) return null;
  return reached;
}

export async function scanMemberships(tx: Tx, input: ScanInput): Promise<number> {
  const rules = await readRules(tx);
  if (rules === null) return 0;
  const db = membershipDb(tx);
  const today = await funderToday(tx, input.now);
  const steps = reminderSteps(rules);
  const furthest = Math.max(rules.renew_days, ...rules.remind_before);
  const longest = Math.max(rules.grace_days, ...rules.remind_after) + STALE_DAYS;
  const rows = await memberRows(tx)
    .where('m.status', '=', 'member')
    .where('last.ends_on', '<=', addDays(today, furthest))
    .where('last.ends_on', '>=', addDays(today, -longest))
    .orderBy('m.id')
    .execute();
  if (rows.length === 0) return 0;
  const grades = await gradesById(tx);
  const { asked, waiting } = await askedFor(tx, rows);

  /** Asks for the next term, once the time to renew has begun and before the time allowed runs out. */
  async function askForNext(row: MemberRow & { term_ends_on: string }): Promise<void> {
    const grade = grades.get(row.grade_id);
    if (rules === null || grade === undefined || grade.priceMinor === 0) return;
    if (addDays(row.term_ends_on, -rules.renew_days) > today) return;
    if (addDays(row.term_ends_on, rules.grace_days) < today) return;
    const { span, priceMinor } = nextTermOf(grade, latestOf(row), today, rules);
    const { startsOn } = span;
    if (asked.has(`${row.id}|${startsOn}`)) return;
    // Someone who came back is asked already, from another day than the one after their old term.
    if (waiting.has(row.id)) return;
    const made = await db
      .insertInto('membership.charge')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: row.id,
        kind: 'subscription',
        words: chargeWords.subscription(grade.name),
        amount_minor: priceMinor,
        currency: rules.currency,
        due_on: startsOn > today ? startsOn : addDays(today, rules.pay_days),
        grade_id: grade.id,
        covers_from: span.startsOn,
        covers_to: span.endsOn,
      }))
      .onConflict((oc) => oc.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (made === undefined) return;
    await input.record(tx, {
      action: 'membership.charge.asked',
      entityId: made.id,
      changes: { 'membership.charge.amount_minor': { before: null, after: priceMinor } },
    });
  }

  let written = 0;
  for (const row of rows) {
    if (row.term_ends_on === null || row.term_id === null) continue;
    await askForNext({ ...row, term_ends_on: row.term_ends_on });
    if (!rules.emails_members) continue;
    // Staff cancelled what this member was asked for, so somebody is dealing with it.
    const next = nextStart(latestOf(row), today, rules.grace_days);
    // A grade that costs nothing has nothing to ask for, and they still have to renew it.
    const free = grades.get(row.grade_id)?.priceMinor === 0;
    if (!free && asked.get(`${row.id}|${next}`) === 'cancelled') continue;
    const due = reminderDue(steps, row.term_ends_on, today);
    if (due === null) continue;
    for (const personId of await recipientsOf(tx, row, input.isContact)) {
      const notice = await db
        .insertInto('membership.notice')
        .values((eb) => ({
          tenant_id: tenant(eb),
          member_id: row.id,
          person_id: personId,
          kind: due.kind,
          term_id: row.term_id,
          step: due.step,
        }))
        .onConflict((oc) => oc.columns(['tenant_id', 'term_id', 'person_id', 'step']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (notice === undefined) continue;
      await input.queue(tx, notice.id);
      written += 1;
    }
  }
  return written;
}

/**
 * What became of each subscription asked for, by the member and the day it
 * covers from, and who has one to pay for a term that has not started.
 */
async function askedFor(
  tx: Tx,
  rows: readonly MemberRow[],
): Promise<{ readonly asked: ReadonlyMap<string, string>; readonly waiting: ReadonlySet<string> }> {
  const charges = await membershipDb(tx)
    .selectFrom('membership.charge')
    .select((eb) => [
      'member_id',
      'status',
      'term_id',
      eb.cast<string>('covers_from', 'text').as('from'),
    ])
    .where('kind', '=', 'subscription')
    .where(
      'member_id',
      'in',
      rows.map((row) => row.id),
    )
    // The latest last, so it is the one that counts.
    .orderBy('created_at')
    .execute();
  return {
    asked: new Map(charges.map((row) => [`${row.member_id}|${row.from}`, row.status])),
    waiting: new Set(
      charges
        .filter((row) => row.status === 'open' && row.term_id === null)
        .map((row) => row.member_id),
    ),
  };
}
