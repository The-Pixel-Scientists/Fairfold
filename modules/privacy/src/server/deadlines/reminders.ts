// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Emails about the dates Data Protection keeps, other than a rights
// request's (migration 0469). The regulator must be told of a breach within
// 72 hours where people are at risk, and an impact assessment and a legal
// hold each have a day to be looked at again. A breach is news at once to
// everybody else who may manage them. The morning scan that reminds of
// requests writes the rest: one row for each member, date and kind, so a
// repeat scan adds nothing, and a review whose day moves is reminded of anew.
//
// The scan runs once a day, so a breach is reminded of when it has 36 hours
// left or less: nobody has less than 12 hours' notice of a clock that ran
// past a morning. A member who may no longer open the record is sent nothing.
//
// An email says what is due and when, and links to the record. It never says
// what happened, whose records are held or why. An impact assessment is about
// a kind of work, so its title is there.

import { funderFormats } from '@pixel-scientists/db';
import { formatDay, momentWords, type FormatCountry } from '@pixel-scientists/domain/platform';

import { BREACH_NOTICE_HOURS, calendarDateIn } from '../../contracts/index.ts';
import { iso, privacyDb, type PrivacyContext, type Tx } from '../context.ts';

/** Reminded of on the morning when no more than this many hours are left. */
export const BREACH_REMIND_HOURS = 36;
/** How many days before its review an impact assessment is reminded of. */
export const DPIA_REMIND_DAYS = 14;
/** How many days before its review a legal hold is reminded of. */
export const HOLD_REMIND_DAYS = 7;

export type DeadlineSubject = 'breach' | 'dpia' | 'hold';
export type DeadlineReminderKind = 'recorded' | 'due_soon' | 'overdue';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const columns = { breach: 'breach_id', dpia: 'dpia_id', hold: 'hold_id' } as const;

/** When a breach's 72 hours are up. */
const deadlineOf = (becameAwareAt: Date): Date =>
  new Date(becameAwareAt.getTime() + BREACH_NOTICE_HOURS * HOUR);

/** Which reminder a breach needs whose 72 hours end at `deadline`, if any. */
export function breachReminderKind(now: Date, deadline: Date): 'due_soon' | 'overdue' | null {
  const left = deadline.getTime() - now.getTime();
  if (left < 0) return 'overdue';
  return left <= BREACH_REMIND_HOURS * HOUR ? 'due_soon' : null;
}

/** `date` moved by `days`, both `YYYY-MM-DD`. */
const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

interface Reminder {
  readonly subject: DeadlineSubject;
  readonly id: string;
  readonly kind: DeadlineReminderKind;
  readonly dueOn: string;
}

/** Rows go in this many at a time, and a scan stops once it has written as many of one kind; the rest wait for the next morning. */
const SCAN_LIMIT = 1_000;

/** Writes a row for each reminder and recipient that has none yet, and answers the new ones' ids. */
async function write(
  tx: Tx,
  reminders: readonly Reminder[],
  recipients: readonly string[],
): Promise<string[]> {
  const values = reminders.flatMap(({ subject, id, kind, dueOn }) =>
    recipients.map((membershipId) => ({
      [columns[subject]]: id,
      kind,
      due_on: dueOn,
      recipient_membership_id: membershipId,
    })),
  );
  const ids: string[] = [];
  // Only new rows count towards the limit, or old ones still open would use it up every morning.
  for (let from = 0; from < values.length && ids.length < SCAN_LIMIT; from += SCAN_LIMIT) {
    const rows = await privacyDb(tx)
      .insertInto('privacy.deadline_reminder')
      .values((eb) =>
        values.slice(from, from + SCAN_LIMIT).map((value) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...value,
        })),
      )
      .onConflict((oc) => oc.constraint('deadline_reminder_once').doNothing())
      .returning('id')
      .execute();
    ids.push(...rows.map(({ id }) => id));
  }
  return ids;
}

/** Breaches the regulator may still need telling of: not told, and no assessment says there is no need. */
async function openBreaches(tx: Tx, now: Date, timeZone: string): Promise<Reminder[]> {
  const rows = await privacyDb(tx)
    .selectFrom('privacy.breach as b')
    .select((eb) => [
      'b.id',
      'b.became_aware_at',
      eb
        .selectFrom('privacy.breach_assessment as a')
        .select('a.notify_ico')
        .whereRef('a.breach_id', '=', 'b.id')
        .orderBy('a.created_at', 'desc')
        .orderBy('a.id', 'desc')
        .limit(1)
        .as('notify_ico'),
    ])
    .where('b.ico_notified_at', 'is', null)
    .orderBy('b.became_aware_at')
    .orderBy('b.id')
    .execute();
  return rows.flatMap((breach) => {
    const deadline = deadlineOf(breach.became_aware_at);
    const kind = breach.notify_ico === false ? null : breachReminderKind(now, deadline);
    return kind === null
      ? []
      : [
          {
            subject: 'breach' as const,
            id: breach.id,
            kind,
            dueOn: calendarDateIn(iso(deadline), timeZone),
          },
        ];
  });
}

async function reviews(
  tx: Tx,
  subject: 'dpia' | 'hold',
  today: string,
  ahead: number,
): Promise<Reminder[]> {
  const db = privacyDb(tx);
  const by = addDays(today, ahead);
  const rows =
    subject === 'dpia'
      ? await db
          .selectFrom('privacy.dpia')
          .select((eb) => ['id', eb.cast<string>('review_on', 'text').as('review_on')])
          .where('status', 'in', ['signed_off', 'review_due'])
          .where('review_on', '<=', by)
          .orderBy('review_on')
          .orderBy('id')
          .execute()
      : await db
          .selectFrom('privacy.legal_hold')
          .select((eb) => ['id', eb.cast<string>('review_on', 'text').as('review_on')])
          .where('lifted_at', 'is', null)
          .where('review_on', '<=', by)
          .orderBy('review_on')
          .orderBy('id')
          .execute();
  return rows.map(({ id, review_on: dueOn }) => ({
    subject,
    id,
    kind: dueOn < today ? ('overdue' as const) : ('due_soon' as const),
    dueOn,
  }));
}

/**
 * The worker's scan in one tenant. `recipients` are the active members who
 * may manage each kind of record, as the platform's roles say today. `queue`
 * sends the job for one row in the same transaction.
 */
export async function scanDeadlineReminders(
  tx: Tx,
  input: {
    readonly now: Date;
    readonly timeZone: string;
    readonly recipients: Readonly<Record<DeadlineSubject, readonly string[]>>;
  },
  queue: (tx: Tx, reminderId: string) => Promise<void>,
): Promise<number> {
  const { now, timeZone, recipients } = input;
  const today = calendarDateIn(iso(now), timeZone);
  const ids = [
    ...(await write(tx, await openBreaches(tx, now, timeZone), recipients.breach)),
    ...(await write(tx, await reviews(tx, 'dpia', today, DPIA_REMIND_DAYS), recipients.dpia)),
    ...(await write(tx, await reviews(tx, 'hold', today, HOLD_REMIND_DAYS), recipients.hold)),
  ];
  for (const id of ids) await queue(tx, id);
  return ids.length;
}

/** Tells everyone else who may manage breaches that one has been recorded. */
export async function tellOfBreach(
  deps: {
    readonly breachManagers: (tx: Tx) => Promise<readonly string[]>;
    readonly queueDeadlineReminder: (
      tx: Tx,
      context: PrivacyContext,
      reminderId: string,
    ) => Promise<void>;
  },
  tx: Tx,
  context: PrivacyContext,
  breach: { readonly id: string; readonly becameAwareAt: string; readonly timeZone: string },
): Promise<void> {
  const others = (await deps.breachManagers(tx)).filter((id) => id !== context.membership.id);
  const dueOn = calendarDateIn(iso(deadlineOf(new Date(breach.becameAwareAt))), breach.timeZone);
  const ids = await write(
    tx,
    [{ subject: 'breach', id: breach.id, kind: 'recorded', dueOn }],
    others,
  );
  for (const id of ids) await deps.queueDeadlineReminder(tx, context, id);
}

const WEEKDAY = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const;

const footers: Readonly<Record<DeadlineSubject, string>> = {
  breach:
    'You get this email because you may manage breaches in Data Protection. It does not say what happened: that stays in Fairfold.',
  dpia: 'You get this email because you may manage impact assessments in Data Protection.',
  hold: 'You get this email because you may manage legal holds in Data Protection. It does not say whose records are held: that stays in Fairfold.',
};

const pages: Readonly<Record<DeadlineSubject, string>> = {
  breach: 'Breaches',
  dpia: 'DPIAs',
  hold: 'Legal holds',
};

/** The email, in the words of docs/CONTENT-STYLE.md. */
export function deadlineReminderEmail(input: {
  readonly subject: DeadlineSubject;
  readonly kind: DeadlineReminderKind;
  readonly dueOn: string;
  /** When a breach's 72 hours end, for a breach. */
  readonly deadline: Date | null;
  /** Whether they had ended already when the email was written. */
  readonly late: boolean;
  readonly timeZone: string;
  /** An impact assessment's title, for one. */
  readonly title: string | null;
  readonly givenName: string | null;
  /** What the organisation calls its data protection regulator, to follow “the”. */
  readonly regulator: string;
  /** The record's page, or null where the console's address is not set. */
  readonly link: string | null;
  /** The country its dates are written for: the funder's. */
  readonly formats?: FormatCountry;
}): { subject: string; text: string } {
  const day = formatDay(input.dueOn, WEEKDAY, input.formats);
  const { subject, lead } = words();
  return {
    subject,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      lead,
      '',
      input.link === null
        ? `Sign in to Fairfold and open it from Data Protection, under ${pages[input.subject]}.`
        : `Open it here: ${input.link}`,
      '',
      footers[input.subject],
    ].join('\n'),
  };

  function words(): { subject: string; lead: string } {
    if (input.subject === 'breach') {
      const time =
        input.deadline === null
          ? ''
          : `${momentWords(input.deadline, input.timeZone, input.formats).time} on `;
      const until = `${time}${day}`;
      const todo = `Assess it if nobody has. Then record that you told the ${input.regulator}, or that there was no need to.`;
      if (input.kind === 'recorded') {
        return {
          subject: 'A personal data breach has been recorded',
          lead: input.late
            ? `Somebody has recorded a personal data breach. If it is a risk to people, the ${input.regulator} had to be told within 72 hours, by ${until}. Tell them now if they need to know, and say why it is late.`
            : `Somebody has recorded a personal data breach. If it is a risk to people, the ${input.regulator} must be told within 72 hours, by ${until}.`,
        };
      }
      return input.kind === 'due_soon'
        ? {
            subject: `Data breach: tell the ${input.regulator} by ${until}`,
            lead: `The 72 hours to tell the ${input.regulator} about a personal data breach end at ${until}, and nobody has recorded telling them. ${todo}`,
          }
        : {
            subject: 'Data breach: the 72 hours have passed',
            lead: `The 72 hours to tell the ${input.regulator} about a personal data breach ended at ${until}, and nobody has recorded telling them. If they need to know, tell them now and say why it is late. ${todo}`,
          };
    }
    const what =
      input.subject === 'dpia'
        ? `The impact assessment “${input.title ?? 'Untitled'}”`
        : 'A legal hold';
    const about = input.subject === 'dpia' ? 'Impact assessment' : 'Legal hold';
    const act =
      input.subject === 'dpia'
        ? 'Check that it still describes the work and its risks, then sign it off again.'
        : 'Decide whether the records still have to be kept. If they do, set a new date. If not, lift the hold.';
    return input.kind === 'overdue'
      ? {
          subject: `${about} review overdue since ${day}`,
          lead: `${what} was due for review on ${day}. ${act}`,
        }
      : {
          subject: `${about} due for review on ${day}`,
          lead: `${what} is due for review on ${day}. ${act}`,
        };
  }
}

/** What the send needs from the platform. */
export interface DeadlineReminderDependencies {
  /** The member's own address and given name, if they are active and may still manage that kind of record. */
  readonly recipient: (
    tx: Tx,
    membershipId: string,
    subject: DeadlineSubject,
  ) => Promise<{ readonly email: string; readonly givenName: string | null } | null>;
  /** The console page of a record, or null where the console's address is not set. */
  readonly link: (tx: Tx, subject: DeadlineSubject, id: string) => Promise<string | null>;
  readonly timeZone: (tx: Tx) => Promise<string>;
  /** What the organisation calls its data protection regulator. */
  readonly regulator: (tx: Tx) => Promise<string>;
  readonly now: () => Date;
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
export type DeadlineReminderOutcome = 'done' | 'retry' | 'missing';

/** One attempt at one row. A record that has been dealt with since the scan, or given a new day, sends nothing. */
export function sendDeadlineReminder(deps: DeadlineReminderDependencies) {
  return async (
    tx: Tx,
    job: { readonly reminderId: string; readonly requestId: string },
  ): Promise<DeadlineReminderOutcome> => {
    const db = privacyDb(tx);
    const row = await db
      .selectFrom('privacy.deadline_reminder')
      .select((eb) => [
        'breach_id',
        'dpia_id',
        'hold_id',
        'kind',
        'status',
        'recipient_membership_id',
        eb.cast<string>('due_on', 'text').as('due_on'),
      ])
      .where('id', '=', job.reminderId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';

    const finish = async (
      status: 'sent' | 'skipped' | 'failed',
      code: 'done' | 'date_moved' | 'no_recipient' | 'delivery_failed' | null,
    ): Promise<DeadlineReminderOutcome> => {
      await db
        .updateTable('privacy.deadline_reminder')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reminderId)
        .execute();
      return 'done';
    };

    const kind = row.kind as DeadlineReminderKind;
    const about = await subjectOf(tx, row);
    if (about.done && kind !== 'recorded') return finish('skipped', 'done');
    if (about.reviewOn !== null && about.reviewOn !== row.due_on) {
      return finish('skipped', 'date_moved');
    }
    const recipient = await deps.recipient(tx, row.recipient_membership_id, about.subject);
    if (recipient === null || recipient.email === '') return finish('skipped', 'no_recipient');
    const sent = await deps.send({
      to: recipient.email,
      requestId: job.requestId,
      ...deadlineReminderEmail({
        subject: about.subject,
        kind,
        dueOn: row.due_on,
        deadline: about.deadline,
        late: about.deadline !== null && about.deadline < deps.now(),
        timeZone: await deps.timeZone(tx),
        title: about.title,
        givenName: recipient.givenName,
        regulator: await deps.regulator(tx),
        link: await deps.link(tx, about.subject, about.id),
        formats: await funderFormats(tx),
      }),
    });
    if (!sent.sent && deps.transient(sent.code)) return 'retry';
    return sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed');
  };
}

/** The record a row is about, as it stands now. The row goes with its record, so it is always there. */
async function subjectOf(
  tx: Tx,
  row: { breach_id: string | null; dpia_id: string | null; hold_id: string | null },
): Promise<{
  subject: DeadlineSubject;
  id: string;
  done: boolean;
  /** The day it is to be reviewed, for all but a breach, whose clock never moves. */
  reviewOn: string | null;
  deadline: Date | null;
  title: string | null;
}> {
  const db = privacyDb(tx);
  if (row.breach_id !== null) {
    const breach = await db
      .selectFrom('privacy.breach')
      .select(['became_aware_at', 'ico_notified_at'])
      .where('id', '=', row.breach_id)
      .executeTakeFirstOrThrow();
    const latest = await db
      .selectFrom('privacy.breach_assessment')
      .select('notify_ico')
      .where('breach_id', '=', row.breach_id)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();
    return {
      subject: 'breach',
      id: row.breach_id,
      done: breach.ico_notified_at !== null || latest?.notify_ico === false,
      reviewOn: null,
      deadline: deadlineOf(breach.became_aware_at),
      title: null,
    };
  }
  if (row.dpia_id !== null) {
    const dpia = await db
      .selectFrom('privacy.dpia')
      .select((eb) => ['title', eb.cast<string | null>('review_on', 'text').as('review_on')])
      .where('id', '=', row.dpia_id)
      .executeTakeFirstOrThrow();
    return {
      subject: 'dpia',
      id: row.dpia_id,
      // Reopened for a change, it has no review date until it is signed off again.
      done: dpia.review_on === null,
      reviewOn: dpia.review_on,
      deadline: null,
      title: dpia.title,
    };
  }
  const id = row.hold_id ?? '';
  const hold = await db
    .selectFrom('privacy.legal_hold')
    .select((eb) => ['lifted_at', eb.cast<string>('review_on', 'text').as('review_on')])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  return {
    subject: 'hold',
    id,
    done: hold.lifted_at !== null,
    reviewOn: hold.review_on,
    deadline: null,
    title: null,
  };
}
