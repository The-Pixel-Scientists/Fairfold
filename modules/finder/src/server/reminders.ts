// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emailed reminders of a bid's deadline, and of each report a won bid owes
// (migration 0461). The overview lists both, but only to somebody who signs
// in, and a funder does not take a bid a day late. Each morning the worker's
// scan writes one row for the bid's owner for each date that has come within
// the organisation's days, or has just passed, and queues the send in the
// same transaction. A row's key is the bid, the report, the step, the day
// and the member, so a repeat scan adds nothing, and a date that moves is
// reminded of again. Where the owner no longer works on bids, the email goes
// to whoever runs the tool's settings, who can give the bid a new owner.

import { funderFormats } from '@pixel-scientists/db';
import { formatDay, type FormatCountry } from '@pixel-scientists/domain/platform';

import { addDays, finderDb, type Tx } from './context.ts';
import { readSettings } from './setup.ts';

export type ReminderStep = 'first' | 'again' | 'late';

/** How long after a date it is still worth an email. Older ones are on the overview. */
const LATE_DAYS = 7;
/** The most rows one scan writes; the rest wait for the next morning. */
const SCAN_LIMIT = 2_000;
const BATCH = 500;

/** The days in the settings, where null is no email. */
export interface ReminderDays {
  readonly remindDays: number | null;
  readonly remindAgainDays: number | null;
}

/** The one step a date is at today, or null where it needs no email. */
export function reminderStep(
  dueOn: string,
  today: string,
  { remindDays, remindAgainDays }: ReminderDays,
): ReminderStep | null {
  if (remindDays === null) return null;
  if (dueOn < today) return dueOn >= addDays(today, -LATE_DAYS) ? 'late' : null;
  if (remindAgainDays !== null && dueOn <= addDays(today, remindAgainDays)) return 'again';
  return dueOn <= addDays(today, remindDays) ? 'first' : null;
}

/** Who may be told about a bid: whoever works on bids, and whoever runs the settings. */
export interface Colleagues {
  readonly bidders: readonly string[];
  readonly stewards: readonly string[];
}

const told = ({ bidders, stewards }: Colleagues, ownerId: string): readonly string[] =>
  bidders.includes(ownerId) ? [ownerId] : stewards;

/** Bids being written with a deadline, and reports not sent on bids that were won, between two days. */
async function dates(tx: Tx, from: string, to: string) {
  const db = finderDb(tx);
  const bids = await db
    .selectFrom('finder.bid')
    .select((eb) => ['id', 'owner_id', eb.cast<string>('deadline_on', 'text').as('due_on')])
    .where('state', '=', 'preparing')
    .where((eb) => {
      const day = (value: string) => eb.cast<Date>(eb.val(value), 'date');
      return eb.between('deadline_on', day(from), day(to));
    })
    .execute();
  const reports = await db
    .selectFrom('finder.bid_report as p')
    .innerJoin('finder.bid as b', 'b.id', 'p.bid_id')
    .select((eb) => [
      'b.id',
      'p.id as report_id',
      'b.owner_id',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
    ])
    .where('b.state', '=', 'won')
    .where('p.sent_on', 'is', null)
    .where((eb) => {
      const day = (value: string) => eb.cast<Date>(eb.val(value), 'date');
      return eb.between('p.due_on', day(from), day(to));
    })
    .execute();
  return [...bids.map((bid) => ({ ...bid, report_id: null })), ...reports].sort((a, b) =>
    a.due_on.localeCompare(b.due_on),
  );
}

/**
 * The worker's scan in one tenant. `colleagues` are the active members who
 * hold each permission today. `queue` sends the job for one row in the same
 * transaction.
 */
export async function scanBidReminders(
  tx: Tx,
  input: { readonly today: string; readonly colleagues: Colleagues },
  queue: (tx: Tx, reminderId: string) => Promise<void>,
): Promise<number> {
  const { today, colleagues } = input;
  const settings = await readSettings(tx);
  if (settings.remindDays === null) return 0;
  const values = (await dates(tx, addDays(today, -LATE_DAYS), addDays(today, settings.remindDays)))
    .flatMap(({ id, report_id, owner_id, due_on }) => {
      const step = reminderStep(due_on, today, settings);
      if (step === null) return [];
      return told(colleagues, owner_id).map((recipient_membership_id) => ({
        bid_id: id,
        report_id,
        step,
        due_on,
        recipient_membership_id,
      }));
    })
    .slice(0, SCAN_LIMIT);
  let written = 0;
  for (let start = 0; start < values.length; start += BATCH) {
    const rows = await finderDb(tx)
      .insertInto('finder.reminder')
      .values((eb) =>
        values.slice(start, start + BATCH).map((value) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...value,
        })),
      )
      .onConflict((oc) => oc.constraint('reminder_once').doNothing())
      .returning('id')
      .execute();
    for (const { id } of rows) await queue(tx, id);
    written += rows.length;
  }
  return written;
}

/** The email, in the words of docs/CONTENT-STYLE.md. */
export function bidReminderEmail(input: {
  /** The bid's title. */
  readonly title: string;
  /** The funder, in the organisation's own name for it. */
  readonly funder: string;
  /** The report's name, or null where the date is the bid's own deadline. */
  readonly report: string | null;
  readonly dueOn: string;
  readonly late: boolean;
  /** Whether the reader runs the settings, and the bid's owner no longer works on bids. */
  readonly ownerGone: boolean;
  /** The organisation's way of writing dates. */
  readonly formats: FormatCountry;
  readonly givenName: string | null;
  /** The bid's page, or null where the console's address is not set. */
  readonly link: string | null;
}): { subject: string; text: string } {
  const { title, funder, report, late } = input;
  const day = formatDay(input.dueOn, undefined, input.formats);
  const [subject, first, next] =
    report === null
      ? [
          late ? `${title} was due on ${day}` : `${title} is due on ${day}`,
          late
            ? `The deadline for ${title}, your bid to ${funder}, was ${day}, and it is not marked as sent.`
            : `The deadline for ${title}, your bid to ${funder}, is ${day}.`,
          late
            ? 'If it went in on time, record the day it was sent. If not, give it a new deadline or drop it.'
            : 'Once it has gone in, record the day it was sent.',
        ]
      : [
          late ? `${report} was due on ${day}` : `${report} is due on ${day}`,
          `${report}, for ${title}, ${late ? 'was' : 'is'} due with ${funder} on ${day}${late ? ', and it is not marked as sent' : ''}.`,
          'Once it has gone in, record the day it was sent.',
        ];
  return {
    subject,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      first,
      '',
      next,
      '',
      input.link === null
        ? 'Sign in to Fairfold and open it from Bid Manager, under Bids.'
        : `Open it here: ${input.link}`,
      '',
      input.ownerGone
        ? 'You get this email because you look after Bid Manager and the bid’s owner no longer works on bids. Give it a new owner on its page.'
        : 'You get this email because you own the bid. How many days before is in Bid Manager’s settings.',
    ].join('\n'),
  };
}

/** What the send needs from the platform. */
export interface BidReminderDependencies {
  /** The member's own address and given name, if they are active and may still see bids. */
  readonly recipient: (
    tx: Tx,
    membershipId: string,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  /** Who works on bids, and who runs the settings, as roles stand now. */
  readonly colleagues: (tx: Tx) => Promise<Colleagues>;
  /** The console page of a bid, or null where the console's address is not set. */
  readonly bidLink: (tx: Tx, bidId: string) => Promise<string | null>;
  readonly send: (email: {
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly requestId: string;
  }) => Promise<{ readonly sent: true } | { readonly sent: false; readonly code: string }>;
  /** Mail server failures worth another try. */
  readonly transient: (code: string) => boolean;
}

/** `done` when the row is finished or was already; `retry` when the mail server could not be reached; `missing` for no such row. */
export type BidReminderOutcome = 'done' | 'retry' | 'missing';

type ReminderCode = 'done' | 'date_moved' | 'no_recipient' | 'delivery_failed';

/** One attempt at one row. A bid or report that has gone in, or has a new day or owner since the scan, sends nothing. */
export function sendBidReminder(deps: BidReminderDependencies) {
  return async (
    tx: Tx,
    job: { readonly reminderId: string; readonly requestId: string },
  ): Promise<BidReminderOutcome> => {
    const db = finderDb(tx);
    const row = await db
      .selectFrom('finder.reminder as m')
      .innerJoin('finder.bid as b', 'b.id', 'm.bid_id')
      .innerJoin('finder.funder as r', 'r.id', 'b.funder_id')
      .leftJoin('finder.bid_report as p', 'p.id', 'm.report_id')
      .select((eb) => [
        'm.status',
        'm.step',
        'm.report_id',
        'm.recipient_membership_id',
        eb.cast<string>('m.due_on', 'text').as('reminder_day'),
        'b.id as bid_id',
        'b.title',
        'b.state',
        'b.owner_id',
        'r.name as funder',
        'p.name as report',
        'p.sent_on as report_sent',
        eb.cast<string | null>('b.deadline_on', 'text').as('deadline_on'),
        eb.cast<string | null>('p.due_on', 'text').as('report_day'),
      ])
      .where('m.id', '=', job.reminderId)
      .forUpdate('m')
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';

    const finish = async (
      status: 'sent' | 'skipped' | 'failed',
      code: ReminderCode | null,
    ): Promise<'done'> => {
      await db
        .updateTable('finder.reminder')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reminderId)
        .execute();
      return 'done';
    };

    const ofReport = row.report_id !== null;
    const open = ofReport
      ? row.state === 'won' && row.report_sent === null
      : row.state === 'preparing';
    if (!open) return finish('skipped', 'done');
    if ((ofReport ? row.report_day : row.deadline_on) !== row.reminder_day) {
      return finish('skipped', 'date_moved');
    }
    const colleagues = await deps.colleagues(tx);
    const recipient = told(colleagues, row.owner_id).includes(row.recipient_membership_id)
      ? await deps.recipient(tx, row.recipient_membership_id)
      : null;
    if (recipient === null || recipient.email === '') return finish('skipped', 'no_recipient');
    const email = bidReminderEmail({
      title: row.title,
      funder: row.funder,
      report: row.report,
      dueOn: row.reminder_day,
      late: row.step === 'late',
      ownerGone: !colleagues.bidders.includes(row.owner_id),
      formats: await funderFormats(tx),
      givenName: recipient.givenName,
      link: await deps.bidLink(tx, row.bid_id),
    });
    const sent = await deps.send({ to: recipient.email, ...email, requestId: job.requestId });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    return sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed');
  };
}
