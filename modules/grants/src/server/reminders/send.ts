// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending one reminder for the worker's reminder send job (ADR 0009, ADR
// 0020). The job holds an outbox row's id, and everything else is read here,
// in the job's own tenant transaction. This locks the row; leaves one already
// dealt with alone; checks again that grants and the round's setting are
// still on and that the draft is still open, the review still overdue or the
// progress report still not sent;
// reads the recipient's address through the party contract, never keeping it;
// fills the row's template; sends; and marks the row sent, skipped or failed
// with a code, never a message. A connection that fails or times out is left
// for the job to try again, and the row stays waiting. Delivery is at least
// once: a crash between the mail server accepting an email and the commit
// sends it again on the retry. Nothing here changes an application, an
// assignment or a decision (architecture rule 9).

import { funderFormats } from '@pixel-scientists/db';
import { contactDetails, organisationName, personIdForUser } from '@pixel-scientists/party/server';
import { formatDay } from '@pixel-scientists/domain/platform';

import {
  closingTimeWords,
  effectiveClosingTime,
  type ReminderKind,
  type ReminderReason,
} from '../../contracts/index.ts';
import { sendRecorded, TRANSIENT, type RecordedMail } from '../messages/outgoing.ts';
import { applicationsLink } from '../portal-link.ts';
import type { Tx } from '../programme/tables.ts';
import { escalationDue, openDue, reportDue, reviewDue, zonedDate } from './due.ts';
import { renderReminder, type ReminderValues } from './render.ts';
import { reminderDb, type ReminderDb } from './tables.ts';

export interface ReminderSendDependencies extends RecordedMail {
  /** The console's address, which a reminder to staff links to; null where the worker is not told it. */
  readonly consoleAddress?: string | null | undefined;
}

export interface ReminderSendJob {
  readonly reminderEmailId: string;
  readonly requestId: string;
  readonly now: Date;
}

/**
 * `done`: the row is sent, skipped, failed for good, or was already dealt with. `retry`: the mail
 * server could not be reached, so the job should be tried again. `missing`: no such row here.
 */
export type ReminderSendOutcome = 'done' | 'retry' | 'missing';

interface Row {
  readonly kind: ReminderKind;
  readonly occurrence: number;
  readonly application_id: string | null;
  readonly assignment_id: string | null;
  readonly progress_report_id: string | null;
  readonly recipient_person_id: string | null;
  readonly subject: string;
  readonly body: string;
}

type Ready =
  | { readonly skip: ReminderReason }
  | {
      readonly values: ReminderValues;
      readonly recipient: string;
      readonly about?: ReportAbout | undefined;
    };

/** The report a grantee's reminder is about, whose conversation keeps it (ADR 0096). */
interface ReportAbout {
  readonly applicationId: string;
  readonly personId: string;
  readonly report: { readonly id: string; readonly title: string };
}

/** What a kind of reminder needs filled in; a grantee's about a report also names it. */
interface Facts {
  readonly values: Record<string, string>;
  readonly about?: ReportAbout;
}

async function draftValues(
  tx: Tx,
  db: ReminderDb,
  row: Row,
  now: Date,
  portalOrigin: string,
): Promise<{ skip: ReminderReason } | { values: Record<string, string> }> {
  const app = await db
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .select([
      'a.status',
      'a.round_id',
      'a.organisation_id',
      'r.title as round_title',
      'r.closes_at',
      'r.timezone',
      'p.title as programme_title',
    ])
    .where('a.id', '=', row.application_id ?? '')
    .executeTakeFirst();
  if (app === undefined || app.status !== 'draft') return { skip: 'not_needed' };

  const setting = await db
    .selectFrom('grants.reminder_setting')
    .select(['draft_enabled', 'draft_days_before_1', 'draft_days_before_2', 'draft_days_before_3'])
    .where('round_id', '=', app.round_id)
    .executeTakeFirst();
  const days = [
    setting?.draft_days_before_1,
    setting?.draft_days_before_2,
    setting?.draft_days_before_3,
  ];
  if (setting?.draft_enabled !== true || !days.includes(row.occurrence)) {
    return { skip: 'switched_off' };
  }

  const extensions = await db
    .selectFrom('grants.adjustment')
    .select(['round_id', 'organisation_id', 'application_id', 'closes_at', 'revoked_at'])
    .where('kind', '=', 'deadline_extension')
    .where('round_id', '=', app.round_id)
    .where('organisation_id', '=', app.organisation_id)
    .execute();
  const closes = effectiveClosingTime(
    {
      roundId: app.round_id,
      organisationId: app.organisation_id,
      id: row.application_id,
      roundClosesAt: app.closes_at,
    },
    extensions.map((e) => ({
      roundId: e.round_id,
      organisationId: e.organisation_id,
      applicationId: e.application_id,
      kind: 'deadline_extension',
      closesAt: e.closes_at,
      revoked: e.revoked_at !== null,
    })),
    now,
  );
  if (closes <= now) return { skip: 'closed' };
  return {
    values: {
      organisation_name:
        app.organisation_id === null
          ? ''
          : ((await organisationName(tx, app.organisation_id)) ?? ''),
      programme_title: app.programme_title,
      round_title: app.round_title,
      portal_link: await applicationsLink(tx, portalOrigin),
      closing_time: closingTimeWords(closes, app.timezone, await funderFormats(tx)),
    },
  };
}

/** Where staff open what a reminder is about, or how to find it where the address is not known. */
const consoleLink = (
  address: string | null | undefined,
  path: string,
  otherwise: string,
): string => (address === null || address === undefined ? otherwise : `${address}${path}`);

async function reviewValues(
  tx: Tx,
  db: ReminderDb,
  row: Row,
  now: Date,
  consoleAddress: string | null | undefined,
): Promise<{ skip: ReminderReason } | { values: Record<string, string> }> {
  const found = await db
    .selectFrom('grants.assignment as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .innerJoin('grants.application as s', 's.id', 'a.application_id')
    .innerJoin('app.membership as m', 'm.id', 'a.reviewer_membership_id')
    .leftJoin('grants.decision as d', (join) =>
      join.onRef('d.application_id', '=', 's.id').on('d.released_at', 'is not', null),
    )
    .select([
      'a.status',
      'd.released_at as decided_at',
      's.status as submission_status',
      'a.round_id',
      'a.created_at',
      'r.title as round_title',
      'r.timezone',
      'p.title as programme_title',
      'm.user_id',
      'm.status as member_status',
    ])
    .where('a.id', '=', row.assignment_id ?? '')
    .executeTakeFirst();
  if (
    found === undefined ||
    found.status !== 'assigned' ||
    found.submission_status !== 'submitted' ||
    found.decided_at !== null
  ) {
    return { skip: 'not_needed' };
  }

  const setting = await db
    .selectFrom('grants.reminder_setting')
    .select(['review_enabled', 'review_overdue_after_days', 'review_repeat_every_days'])
    .where('round_id', '=', found.round_id)
    .executeTakeFirst();
  if (setting?.review_enabled !== true) return { skip: 'switched_off' };
  const due = reviewDue(
    found.created_at,
    setting.review_overdue_after_days,
    setting.review_repeat_every_days,
    found.timezone,
  ).find(({ occurrence }) => occurrence === row.occurrence);
  if (due === undefined || due.dueAt > now) return { skip: 'not_needed' };

  // The reviewer's own person, never the sign-in address.
  if (
    found.member_status !== 'active' ||
    (await personIdForUser(tx, found.user_id)) !== row.recipient_person_id
  ) {
    return { skip: 'no_recipient' };
  }
  return {
    values: {
      programme_title: found.programme_title,
      round_title: found.round_title,
      console_link: consoleLink(
        consoleAddress,
        `/reviews/${row.assignment_id ?? ''}`,
        'Sign in to the console and choose My reviews.',
      ),
    },
  };
}

const DAY_MS = 86_400_000;

/** A report that has opened or is late, to its grantee, or, at escalation, to whoever asked for it. */
async function reportValues(
  tx: Tx,
  db: ReminderDb,
  row: Row,
  now: Date,
  { portalOrigin, consoleAddress }: ReminderSendDependencies,
): Promise<{ skip: ReminderReason } | Facts> {
  // A report removed since keeps its reminders, naming none.
  if (row.progress_report_id === null) return { skip: 'not_needed' };
  const found = await db
    .selectFrom('grants.progress_report as p')
    .innerJoin('grants.application as a', 'a.id', 'p.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as g', 'g.id', 'r.programme_id')
    .innerJoin('app.membership as m', 'm.id', 'p.created_by')
    .select((eb) => [
      'p.title',
      'p.state',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
      'a.round_id',
      'a.organisation_id',
      'a.applicant_person_id',
      'a.id as application_id',
      'r.title as round_title',
      'r.timezone',
      'r.report_due_soon_days',
      'r.report_escalate_after_days',
      'g.title as programme_title',
      'm.user_id',
      'm.status as member_status',
    ])
    .where('p.id', '=', row.progress_report_id)
    .executeTakeFirst();
  const opening = row.kind === 'report_open';
  // A report that was sent back has opened already.
  if (found === undefined || !(found.state === 'due' || (!opening && found.state === 'returned'))) {
    return { skip: 'not_needed' };
  }

  const setting = await db
    .selectFrom('grants.reminder_setting')
    .select(['report_enabled', 'report_repeat_every_days', 'escalation_enabled', 'open_enabled'])
    .where('round_id', '=', found.round_id)
    .executeTakeFirst();
  const grantee = row.kind === 'report_overdue' || opening;
  const on =
    setting === undefined
      ? false
      : opening
        ? setting.open_enabled
        : grantee
          ? setting.report_enabled
          : setting.escalation_enabled;
  if (setting === undefined || !on) return { skip: 'switched_off' };
  const due = (
    opening
      ? openDue(found.due_on, found.report_due_soon_days, found.timezone)
      : grantee
        ? reportDue(found.due_on, setting.report_repeat_every_days, found.timezone)
        : escalationDue(found.due_on, found.report_escalate_after_days, found.timezone)
  ).find(({ occurrence }) => occurrence === row.occurrence);
  if (due === undefined || due.dueAt > now) return { skip: 'not_needed' };

  // The grantee is the application's applicant; staff are told as their own person.
  const recipient = grantee
    ? found.applicant_person_id
    : found.member_status === 'active'
      ? await personIdForUser(tx, found.user_id)
      : null;
  if (recipient !== row.recipient_person_id) return { skip: 'no_recipient' };

  const late = Math.round(
    (Date.parse(`${zonedDate(now, found.timezone)}T00:00:00Z`) -
      Date.parse(`${found.due_on}T00:00:00Z`)) /
      DAY_MS,
  );
  const shared = {
    organisation_name:
      found.organisation_id === null
        ? ''
        : ((await organisationName(tx, found.organisation_id)) ?? ''),
    programme_title: found.programme_title,
    round_title: found.round_title,
    report_title: found.title,
    due_date: formatDay(found.due_on, undefined, await funderFormats(tx)),
  };
  if (!grantee) {
    return {
      values: {
        ...shared,
        days_late: late === 1 ? '1 day' : `${String(late)} days`,
        console_link: consoleLink(
          consoleAddress,
          `/submissions/${found.application_id}#reports`,
          'Sign in to the console and choose Progress reports.',
        ),
      },
    };
  }
  return {
    values: { ...shared, portal_link: await applicationsLink(tx, portalOrigin) },
    about: {
      applicationId: found.application_id,
      personId: found.applicant_person_id,
      report: { id: row.progress_report_id, title: found.title },
    },
  };
}

async function prepare(
  tx: Tx,
  db: ReminderDb,
  row: Row,
  deps: ReminderSendDependencies,
  now: Date,
): Promise<Ready> {
  const grants = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  if (grants?.enabled !== true) return { skip: 'switched_off' };

  const facts: { skip: ReminderReason } | Facts =
    row.kind === 'draft_closing'
      ? await draftValues(tx, db, row, now, deps.portalOrigin)
      : row.kind === 'review_overdue'
        ? await reviewValues(tx, db, row, now, deps.consoleAddress)
        : await reportValues(tx, db, row, now, deps);
  if ('skip' in facts) return facts;

  const contact =
    row.recipient_person_id === null ? null : await contactDetails(tx, row.recipient_person_id);
  if (contact === null || contact.email === '') {
    return { skip: 'no_recipient' };
  }
  return {
    recipient: contact.email,
    values: { ...facts.values, given_name: contact.givenName ?? 'there' },
    about: facts.about,
  };
}

export function sendReminder(deps: ReminderSendDependencies) {
  return async (tx: Tx, job: ReminderSendJob): Promise<ReminderSendOutcome> => {
    const db = reminderDb(tx);
    const row = await db
      .selectFrom('grants.reminder_email as e')
      .innerJoin('grants.email_template_version as t', 't.id', 'e.template_version_id')
      .select([
        'e.status',
        'e.kind',
        'e.occurrence',
        'e.application_id',
        'e.assignment_id',
        'e.progress_report_id',
        'e.recipient_person_id',
        't.subject',
        't.body',
      ])
      .where('e.id', '=', job.reminderEmailId)
      .forUpdate('e')
      .executeTakeFirst();
    if (row === undefined) return 'missing';
    if (row.status !== 'pending') return 'done';

    const finish = (status: 'sent' | 'skipped' | 'failed', code: ReminderReason | null) =>
      db
        .updateTable('grants.reminder_email')
        .set({ status, outcome_code: code })
        .where('id', '=', job.reminderEmailId)
        .execute();

    const ready = await prepare(tx, db, row, deps, job.now);
    if ('skip' in ready) {
      await finish('skipped', ready.skip);
      return 'done';
    }

    let email;
    try {
      email = renderReminder(row.kind, row, ready.values);
    } catch {
      await finish('failed', 'delivery_failed');
      return 'done';
    }
    const sending = {
      to: ready.recipient,
      subject: email.subject,
      text: email.body,
      requestId: job.requestId,
    };
    // A grantee's reminder about a report is a message in the report's conversation (ADR 0096).
    // The others go to staff, or are about a draft, which has no conversations.
    const { about } = ready;
    const sent =
      about === undefined
        ? await deps.sender.send(sending)
        : await sendRecorded(tx, deps, {
            ...sending,
            applicationId: about.applicationId,
            topic: { about: 'report', report: about.report },
            personId: about.personId,
          });
    if (!sent.sent && TRANSIENT.has(sent.code)) return 'retry';
    await (sent.sent ? finish('sent', null) : finish('failed', 'delivery_failed'));
    return 'done';
  };
}
