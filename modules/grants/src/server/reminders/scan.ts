// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reminder scan for one tenant (ADR 0009, ADR 0020), run by the worker in
// that tenant's transaction. It finds the drafts, reviews and late progress
// reports whose reminders have fallen due under each round's setting and
// writes one outbox row for each, then queues the send job for it in the
// same transaction. The unique index on subject, kind and occurrence makes a
// repeated scan, or a job delivered twice, add nothing. For a report whose due
// date moved, and for a draft, it counts the date too, so one late again, or
// given longer to apply, is reminded again. Reminders only
// remind (rule 9): this reads applications, assignments, adjustments and
// reports and writes the outbox alone. A report moves up the ladder by
// itself, since its step is worked out from its due date whenever it is read.

import { peopleByUserIds } from '@pixel-scientists/party/server';

import {
  effectiveClosingTime,
  type AdjustmentTiming,
  type ReminderKind,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import {
  draftDue,
  escalationDue,
  latestDate,
  openDue,
  plan,
  reportDue,
  reviewDue,
  zonedDate,
} from './due.ts';
import { reminderDb, type ReminderDb } from './tables.ts';

/** The database's clock, which closing times are compared with. */
export async function databaseNow(tx: Tx): Promise<Date> {
  const { now } = await tx
    .selectNoFrom((eb) => eb.fn<Date>('now', []).as('now'))
    .executeTakeFirstOrThrow();
  return now;
}

/** Queues the job that sends one outbox row's reminder, in the same transaction. */
export type QueueReminder = (tx: Tx, reminderEmailId: string) => Promise<void>;

interface Subject {
  readonly kind: ReminderKind;
  readonly id: string;
  readonly recipientPersonId: string | null;
  readonly templateVersionId: string;
  /** For a report whose due date moved, the date it moved to, and for a draft the date it closes: each may be reminded about. */
  readonly movedTo?: string | null;
}

/** Writes the row for each occurrence not yet written: the one to send, and the earlier ones superseded. */
async function record(
  db: ReminderDb,
  tx: Tx,
  queue: QueueReminder,
  subject: Subject,
  chosen: { readonly send: number | null; readonly superseded: readonly number[] },
): Promise<number> {
  let queued = 0;
  const occurrences = [...chosen.superseded, ...(chosen.send === null ? [] : [chosen.send])];
  for (const occurrence of occurrences) {
    const row = await db
      .insertInto('grants.reminder_email')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        kind: subject.kind,
        application_id: subject.kind === 'draft_closing' ? subject.id : null,
        assignment_id: subject.kind === 'review_overdue' ? subject.id : null,
        progress_report_id:
          subject.kind === 'report_overdue' ||
          subject.kind === 'report_escalated' ||
          subject.kind === 'report_open'
            ? subject.id
            : null,
        recipient_person_id: subject.recipientPersonId,
        template_version_id: subject.templateVersionId,
        occurrence,
        moved_to: subject.movedTo ?? null,
      }))
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (row === undefined) continue;
    if (occurrence === chosen.send) {
      await queue(tx, row.id);
      queued++;
    } else {
      await db
        .updateTable('grants.reminder_email')
        .set({ status: 'skipped', outcome_code: 'superseded' })
        .where('id', '=', row.id)
        .execute();
    }
  }
  return queued;
}

/** Writes and queues every reminder due at `now`; answers how many sends it queued. */
export async function scanReminders(tx: Tx, now: Date, queue: QueueReminder): Promise<number> {
  const db = reminderDb(tx);
  // A module that is off keeps its data and sends nothing (ADR 0024).
  const grants = await db
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'grants')
    .executeTakeFirst();
  if (grants?.enabled !== true) return 0;

  const settings = await loadSettings(db);
  return (
    (await scanDrafts(tx, db, now, queue, settings)) +
    (await scanReviews(tx, db, now, queue, settings)) +
    (await scanReports(tx, db, now, queue, settings)) +
    (await scanOpenings(tx, db, now, queue, settings))
  );
}

const loadSettings = (db: ReminderDb) =>
  db
    .selectFrom('grants.reminder_setting')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb('draft_enabled', '=', true),
        eb('review_enabled', '=', true),
        eb('report_enabled', '=', true),
        eb('escalation_enabled', '=', true),
        eb('open_enabled', '=', true),
      ]),
    )
    .orderBy('id')
    .execute();

type Settings = Awaited<ReturnType<typeof loadSettings>>;

async function scanDrafts(
  tx: Tx,
  db: ReminderDb,
  now: Date,
  queue: QueueReminder,
  settings: Settings,
): Promise<number> {
  const drafting = settings.filter((s) => s.draft_enabled && s.draft_template_version_id !== null);
  if (drafting.length === 0) return 0;
  const rounds = drafting.map((s) => s.round_id);
  const applications = await db
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select([
      'a.id',
      'a.round_id',
      'a.organisation_id',
      'a.applicant_person_id',
      'r.closes_at',
      'r.timezone',
    ])
    .where('a.status', '=', 'draft')
    .where('a.round_id', 'in', rounds)
    // An erased applicant's draft stays a draft, but nothing is sent to them, and the outbox refuses their id.
    .where((eb) =>
      eb.not(
        eb.fn<boolean>('party.is_erased', [
          eb.fn('app.current_tenant_id', []),
          eb.ref('a.applicant_person_id'),
        ]),
      ),
    )
    .orderBy('a.id')
    .execute();
  const extensions = await db
    .selectFrom('grants.adjustment')
    .select(['round_id', 'organisation_id', 'application_id', 'closes_at', 'revoked_at'])
    .where('kind', '=', 'deadline_extension')
    .where('round_id', 'in', rounds)
    .execute();
  const timing: AdjustmentTiming[] = extensions.map((e) => ({
    roundId: e.round_id,
    organisationId: e.organisation_id,
    applicationId: e.application_id,
    kind: 'deadline_extension',
    closesAt: e.closes_at,
    revoked: e.revoked_at !== null,
  }));

  let queued = 0;
  for (const app of applications) {
    const setting = drafting.find((s) => s.round_id === app.round_id);
    if (setting === undefined || setting.draft_template_version_id === null) continue;
    const closes = effectiveClosingTime(
      {
        roundId: app.round_id,
        organisationId: app.organisation_id,
        id: app.id,
        roundClosesAt: app.closes_at,
      },
      timing,
      now,
    );
    if (closes <= now) continue;
    const days = [
      setting.draft_days_before_1,
      setting.draft_days_before_2,
      setting.draft_days_before_3,
    ].filter((d) => d !== null);
    const closesOn = zonedDate(closes, app.timezone);
    const chosen = plan(draftDue(closes, days, app.timezone), now);
    // A reminder about this deadline, or one that has since been brought forward, is not repeated.
    const told = new Set(
      (chosen.send === null
        ? []
        : await db
            .selectFrom('grants.reminder_email')
            .select('occurrence')
            .where('kind', '=', 'draft_closing')
            .where('application_id', '=', app.id)
            .where('moved_to', '>=', closesOn)
            .execute()
      ).map(({ occurrence }) => occurrence),
    );
    queued += await record(
      db,
      tx,
      queue,
      {
        kind: 'draft_closing',
        id: app.id,
        recipientPersonId: app.applicant_person_id,
        templateVersionId: setting.draft_template_version_id,
        movedTo: closesOn,
      },
      {
        send: chosen.send === null || told.has(chosen.send) ? null : chosen.send,
        superseded: chosen.superseded.filter((occurrence) => !told.has(occurrence)),
      },
    );
  }
  return queued;
}

async function scanReviews(
  tx: Tx,
  db: ReminderDb,
  now: Date,
  queue: QueueReminder,
  settings: Settings,
): Promise<number> {
  const reviewing = settings.filter(
    (s) => s.review_enabled && s.review_template_version_id !== null,
  );
  if (reviewing.length === 0) return 0;
  const assignments = await db
    .selectFrom('grants.assignment as a')
    .innerJoin('app.membership as m', 'm.id', 'a.reviewer_membership_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.application as p', 'p.id', 'a.application_id')
    .leftJoin('grants.decision as d', (join) =>
      join.onRef('d.application_id', '=', 'p.id').on('d.released_at', 'is not', null),
    )
    .select([
      'a.id',
      'a.round_id',
      'a.created_at',
      'r.timezone',
      'm.user_id',
      'm.status as member_status',
    ])
    .where('a.status', '=', 'assigned')
    // Once the applicant withdraws, or is told the decision, there is nothing left to review.
    .where('p.status', '=', 'submitted')
    .where('d.id', 'is', null)
    .where(
      'a.round_id',
      'in',
      reviewing.map((s) => s.round_id),
    )
    .orderBy('a.id')
    .execute();
  // A reviewer who is no longer an active member gets a row with no recipient, skipped when sent.
  const people = await peopleByUserIds(
    tx,
    assignments.filter((a) => a.member_status === 'active').map((a) => a.user_id),
  );

  let queued = 0;
  for (const assignment of assignments) {
    const setting = reviewing.find((s) => s.round_id === assignment.round_id);
    if (setting === undefined || setting.review_template_version_id === null) continue;
    queued += await record(
      db,
      tx,
      queue,
      {
        kind: 'review_overdue',
        id: assignment.id,
        recipientPersonId:
          assignment.member_status === 'active'
            ? (people.get(assignment.user_id)?.personId ?? null)
            : null,
        templateVersionId: setting.review_template_version_id,
      },
      plan(
        reviewDue(
          assignment.created_at,
          setting.review_overdue_after_days,
          setting.review_repeat_every_days,
          assignment.timezone,
        ),
        now,
      ),
    );
  }
  return queued;
}

async function scanReports(
  tx: Tx,
  db: ReminderDb,
  now: Date,
  queue: QueueReminder,
  settings: Settings,
): Promise<number> {
  const chasing = settings.filter(
    (s) =>
      (s.report_enabled && s.report_template_version_id !== null) ||
      (s.escalation_enabled && s.escalation_template_version_id !== null),
  );
  if (chasing.length === 0) return 0;
  // Reports not yet sent, or sent back, whose due date has passed.
  const reports = await db
    .selectFrom('grants.progress_report as p')
    .innerJoin('grants.application as a', 'a.id', 'p.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('app.membership as m', 'm.id', 'p.created_by')
    .select((eb) => [
      'p.id',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
      eb
        .exists(
          eb
            .selectFrom('grants.report_date_change as c')
            .select('c.report_id')
            .whereRef('c.report_id', '=', 'p.id'),
        )
        .as('moved'),
      'a.round_id',
      'a.applicant_person_id',
      'r.report_escalate_after_days',
      'r.timezone',
      'm.user_id',
      'm.status as member_status',
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn('app.current_tenant_id', []),
          eb.ref('a.applicant_person_id'),
        ])
        .as('applicant_erased'),
    ])
    .where('p.state', 'in', ['due', 'returned'])
    // Read up to the latest date anywhere; each round's own zone decides below.
    .where('p.due_on', '<', latestDate(now))
    .where(
      'a.round_id',
      'in',
      chasing.map((s) => s.round_id),
    )
    .orderBy('p.id')
    .execute();
  // Whoever asked for the report is told at escalation, while still an active member.
  const people = await peopleByUserIds(
    tx,
    reports.filter((r) => r.member_status === 'active').map((r) => r.user_id),
  );

  let queued = 0;
  for (const report of reports) {
    const setting = chasing.find((s) => s.round_id === report.round_id);
    if (setting === undefined) continue;
    if (
      setting.report_enabled &&
      setting.report_template_version_id !== null &&
      !report.applicant_erased
    ) {
      queued += await record(
        db,
        tx,
        queue,
        {
          kind: 'report_overdue',
          id: report.id,
          recipientPersonId: report.applicant_person_id,
          templateVersionId: setting.report_template_version_id,
          movedTo: report.moved ? report.due_on : null,
        },
        plan(reportDue(report.due_on, setting.report_repeat_every_days, report.timezone), now),
      );
    }
    if (setting.escalation_enabled && setting.escalation_template_version_id !== null) {
      queued += await record(
        db,
        tx,
        queue,
        {
          kind: 'report_escalated',
          id: report.id,
          recipientPersonId:
            report.member_status === 'active'
              ? (people.get(report.user_id)?.personId ?? null)
              : null,
          templateVersionId: setting.escalation_template_version_id,
          movedTo: report.moved ? report.due_on : null,
        },
        plan(escalationDue(report.due_on, report.report_escalate_after_days, report.timezone), now),
      );
    }
  }
  return queued;
}

/** The most days before its due date that a report can open (migration 0133). */
const MAX_DUE_SOON_DAYS = 365;

/**
 * Reports not yet sent that have opened for writing, each told to its
 * grantee once. A report already past its due date is left to the overdue
 * reminders, so nobody is told that a late report has just opened.
 */
async function scanOpenings(
  tx: Tx,
  db: ReminderDb,
  now: Date,
  queue: QueueReminder,
  settings: Settings,
): Promise<number> {
  const telling = settings.filter((s) => s.open_enabled && s.open_template_version_id !== null);
  if (telling.length === 0) return 0;
  const furthest = new Date(
    Date.parse(`${latestDate(now)}T00:00:00Z`) + MAX_DUE_SOON_DAYS * 86_400_000,
  )
    .toISOString()
    .slice(0, 10);
  const reports = await db
    .selectFrom('grants.progress_report as p')
    .innerJoin('grants.application as a', 'a.id', 'p.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select((eb) => [
      'p.id',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
      eb
        .exists(
          eb
            .selectFrom('grants.report_date_change as c')
            .select('c.report_id')
            .whereRef('c.report_id', '=', 'p.id'),
        )
        .as('moved'),
      'a.round_id',
      'a.applicant_person_id',
      'r.report_due_soon_days',
      'r.timezone',
    ])
    .where('p.state', '=', 'due')
    .where('p.due_on', '<=', furthest)
    .where(
      'a.round_id',
      'in',
      telling.map((s) => s.round_id),
    )
    .where((eb) =>
      eb.not(
        eb.fn<boolean>('party.is_erased', [
          eb.fn('app.current_tenant_id', []),
          eb.ref('a.applicant_person_id'),
        ]),
      ),
    )
    .orderBy('p.id')
    .execute();

  let queued = 0;
  for (const report of reports) {
    const setting = telling.find((s) => s.round_id === report.round_id);
    if (!setting?.open_template_version_id) continue;
    if (report.due_on < zonedDate(now, report.timezone)) continue;
    queued += await record(
      db,
      tx,
      queue,
      {
        kind: 'report_open',
        id: report.id,
        recipientPersonId: report.applicant_person_id,
        templateVersionId: setting.open_template_version_id,
        movedTo: report.moved ? report.due_on : null,
      },
      plan(openDue(report.due_on, report.report_due_soon_days, report.timezone), now),
    );
  }
  return queued;
}
