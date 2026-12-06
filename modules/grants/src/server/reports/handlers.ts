// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports an award owes and the overdue ladder (v0.3.0), matched
// with their contracts in apps/api/src/modules.ts. A report's text and the
// reason it was sent back are messages on the application's thread (ADR
// 0030), written as the messages routes write them, so the report row holds
// ids, dates and its state only. Sending one back queues the email that
// tells the applicant a message is waiting (ADR 0033). Every change locks
// the application's row, so two changes to its reports run one after the
// other. The audit records the report id, never its text.

import { organisationSummaries, personIdForUser } from '@pixel-scientists/party/server';

import type {
  ApplicantReport,
  ApplicantReportList,
  Ladder,
  LadderQuery,
  LadderStep,
  Report,
  ReportInput,
  ReportList,
  ReportReturn,
  ReportState,
  ReportSubmission,
} from '../../contracts/index.ts';
import {
  ladderStep,
  ladderSteps,
  MAX_REPORTS,
  reportMessages,
  reportReturnSchema,
  reportSubmissionSchema,
} from '../../contracts/index.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { queueNotification } from '../messages/send.ts';
import { ensureThread, threadOf } from '../messages/thread.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Tx } from '../programme/tables.ts';
import { reportDb } from './tables.ts';

type Submission = { params: { submissionId: string } };
type SubmissionReport = { params: { submissionId: string; reportId: string } };
type Mine = { params: { applicationId: string } };
type MineReport = { params: { applicationId: string; reportId: string } };

type Row = {
  id: string;
  application_id: string;
  title: string;
  due_on: string;
  state: ReportState;
  submitted_at: Date | null;
  submitted_message_id: string | null;
  reviewed_at: Date | null;
  reminders: number;
  reminded_at: Date | null;
  due_soon_days: number;
  escalate_after_days: number;
};

/** The ladder of the round a report's award came through. */
const ladderOf = (row: { due_soon_days: number; escalate_after_days: number }) => ({
  dueSoonDays: row.due_soon_days,
  escalateAfterDays: row.escalate_after_days,
});

const DAY = 24 * 60 * 60 * 1000;

/** Whole days from `from` to `to`, both `YYYY-MM-DD`. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

async function today(tx: Tx): Promise<string> {
  const { day } = await reportDb(tx)
    .selectNoFrom((eb) =>
      eb
        .fn<string>('to_char', [
          eb.fn('timezone', [eb.val('UTC'), eb.fn('now', [])]),
          eb.val('YYYY-MM-DD'),
        ])
        .as('day'),
    )
    .executeTakeFirstOrThrow();
  return day;
}

function selectRows(tx: Tx) {
  return reportDb(tx)
    .selectFrom('grants.progress_report as p')
    .innerJoin('grants.application as a', 'a.id', 'p.application_id')
    .innerJoin('grants.round as o', 'o.id', 'a.round_id')
    .select((eb) => [
      'p.id',
      'p.application_id',
      'p.title',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
      'p.state',
      'p.submitted_at',
      'p.submitted_message_id',
      'p.reviewed_at',
      'p.reminders',
      'p.reminded_at',
      'o.report_due_soon_days as due_soon_days',
      'o.report_escalate_after_days as escalate_after_days',
    ]);
}

const longDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2027-06-30` as "30 June 2027". */
const dateWords = (date: string) => longDate.format(new Date(`${date}T00:00:00Z`));

function applicantView(row: Row, day: string): ApplicantReport {
  return {
    id: row.id,
    title: row.title,
    dueOn: row.due_on,
    state: row.state,
    step: ladderStep(row.state, daysBetween(row.due_on, day), ladderOf(row)),
    submittedAt: row.submitted_at?.toISOString() ?? null,
  };
}

export function reportHandlers(deps: MessageDependencies) {
  async function staffApplication(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    return application;
  }

  /** The caller's own submitted application and their person, or no record. */
  async function own(args: NoteArgs<Mine>, lock = false) {
    const { tx, context, input } = args;
    const personId = await personIdForUser(tx, context.session.userId);
    const application =
      personId === null
        ? undefined
        : await submittedApplication(tx, input.params.applicationId, {
            applicantPersonId: personId,
            lock,
          });
    if (application === undefined || personId === null) throw deps.notFound();
    return { application, personId };
  }

  async function rowsOf(tx: Tx, applicationId: string): Promise<Row[]> {
    return selectRows(tx)
      .where('p.application_id', '=', applicationId)
      .orderBy('p.due_on')
      .orderBy('p.created_at')
      .execute();
  }

  async function rowOf(tx: Tx, applicationId: string, reportId: string): Promise<Row> {
    const row = await selectRows(tx)
      .where('p.application_id', '=', applicationId)
      .where('p.id', '=', reportId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** The text each sent report went with, from the application's thread. */
  async function bodies(tx: Tx, applicationId: string): Promise<Map<string, string>> {
    const threadId = await threadOf(tx, applicationId);
    if (threadId === undefined) return new Map();
    const thread = await deps.notes.readThread(tx, threadId);
    return new Map(thread.messages.map((message) => [message.id, message.body]));
  }

  function staffView(row: Row, day: string, texts: Map<string, string>): Report {
    return {
      ...applicantView(row, day),
      daysLate: daysBetween(row.due_on, day),
      body:
        row.submitted_message_id === null ? null : (texts.get(row.submitted_message_id) ?? null),
      reviewedAt: row.reviewed_at?.toISOString() ?? null,
      reminders: row.reminders,
      remindedAt: row.reminded_at?.toISOString() ?? null,
    };
  }

  /** One report as staff see it, its text read from the thread. */
  async function oneReport(tx: Tx, applicationId: string, reportId: string): Promise<Report> {
    return staffView(
      await rowOf(tx, applicationId, reportId),
      await today(tx),
      await bodies(tx, applicationId),
    );
  }

  /** Writes a message on the application's thread and records it, as the messages routes do. */
  async function writeMessage(
    args: NoteArgs<unknown>,
    applicationId: string,
    message: { side: 'applicant' | 'staff'; body: string; authorId: string },
  ): Promise<string> {
    const { tx, context } = args;
    const threadId = await ensureThread(tx, deps.notes, applicationId);
    const id = await deps.notes.addMessage(tx, { threadId, ...message });
    await context.audit.record({
      action: 'grants.application.message_sent',
      entityId: applicationId,
      changes: { 'app.message.id': { after: id }, 'app.message.side': { after: message.side } },
    });
    return id;
  }

  async function listReports(args: NoteArgs<Submission>): Promise<ReportList> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId);
    const rows = await rowsOf(tx, application.id);
    const sent = rows.some((row) => row.submitted_message_id !== null);
    // A sent report's text is the applicant's message, so reading it is a read of their messages.
    if (sent) {
      await context.audit.read({
        action: 'grants.application.messages_viewed',
        entityId: application.id,
      });
    }
    const day = await today(tx);
    const texts = sent ? await bodies(tx, application.id) : new Map<string, string>();
    return { reports: rows.map((row) => staffView(row, day, texts)) };
  }

  async function scheduleReport(
    args: NoteArgs<Submission & { body: ReportInput }>,
  ): Promise<Report> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId, true);
    const db = reportDb(tx);
    const decision = await db
      .selectFrom('grants.decision')
      .select('outcome')
      .where('application_id', '=', application.id)
      .executeTakeFirst();
    if (decision?.outcome !== 'accepted') throw deps.refuse(409, reportMessages.notAwarded);
    const { count } = await db
      .selectFrom('grants.progress_report')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('application_id', '=', application.id)
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_REPORTS) throw deps.refuse(409, reportMessages.tooMany);
    const { id } = await db
      .insertInto('grants.progress_report')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        title: input.body.title.trim(),
        due_on: input.body.dueOn,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.progress_report_scheduled',
      entityId: application.id,
      changes: { 'grants.progress_report.id': { after: id } },
    });
    return oneReport(tx, application.id, id);
  }

  async function removeReport(args: NoteArgs<SubmissionReport>): Promise<undefined> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId, true);
    const row = await rowOf(tx, application.id, input.params.reportId);
    if (row.state !== 'due') throw deps.refuse(409, reportMessages.alreadySent);
    await reportDb(tx).deleteFrom('grants.progress_report').where('id', '=', row.id).execute();
    await context.audit.record({
      action: 'grants.application.progress_report_removed',
      entityId: application.id,
      changes: { 'grants.progress_report.id': { before: row.id } },
    });
  }

  /** A sent report, locked with its application, or a 409 when it is not waiting for review. */
  async function sentReport(tx: Tx, submissionId: string, reportId: string) {
    const application = await staffApplication(tx, submissionId, true);
    const row = await rowOf(tx, application.id, reportId);
    if (row.state !== 'submitted') throw deps.refuse(409, reportMessages.notSent);
    return { application, row };
  }

  async function review(
    args: NoteArgs<SubmissionReport>,
    applicationId: string,
    reportId: string,
    state: 'accepted' | 'returned',
  ) {
    const { tx, context } = args;
    await reportDb(tx)
      .updateTable('grants.progress_report')
      .set((eb) => ({
        state,
        reviewed_at: eb.fn<Date>('now', []),
        reviewed_by: context.membership.id,
      }))
      .where('id', '=', reportId)
      .execute();
    await context.audit.record({
      action:
        state === 'accepted'
          ? 'grants.application.progress_report_accepted'
          : 'grants.application.progress_report_returned',
      entityId: applicationId,
      changes: { 'grants.progress_report.state': { before: 'submitted', after: state } },
    });
  }

  async function acceptReport(args: NoteArgs<SubmissionReport>): Promise<Report> {
    const { tx, input } = args;
    const { application, row } = await sentReport(
      tx,
      input.params.submissionId,
      input.params.reportId,
    );
    await review(args, application.id, row.id, 'accepted');
    return oneReport(tx, application.id, row.id);
  }

  async function returnReport(
    args: NoteArgs<SubmissionReport & { body: ReportReturn }>,
  ): Promise<Report> {
    const { tx, context, input } = args;
    const { application, row } = await sentReport(
      tx,
      input.params.submissionId,
      input.params.reportId,
    );
    const { reason } = reportReturnSchema.parse(input.body);
    const messageId = await writeMessage(args, application.id, {
      side: 'staff',
      body: `We have sent back your progress report, ${row.title}, for you to change and send again.\n\n${reason}`,
      authorId: context.membership.id,
    });
    await queueNotification(tx, deps, context, {
      messageId,
      applicationId: application.id,
      recipientPersonId: application.applicantPersonId,
    });
    await review(args, application.id, row.id, 'returned');
    return oneReport(tx, application.id, row.id);
  }

  async function remindReport(args: NoteArgs<SubmissionReport>): Promise<Report> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId, true);
    const row = await rowOf(tx, application.id, input.params.reportId);
    if (row.state !== 'due' && row.state !== 'returned') {
      throw deps.refuse(409, reportMessages.nothingToChase);
    }
    const day = await today(tx);
    const due = dateWords(row.due_on);
    const when = daysBetween(row.due_on, day) > 0 ? `was due on ${due}` : `is due on ${due}`;
    const messageId = await writeMessage(args, application.id, {
      side: 'staff',
      body: `A reminder about your progress report, ${row.title}: it ${when}. Write and send it from Progress reports on your application in the portal.`,
      authorId: context.membership.id,
    });
    await queueNotification(tx, deps, context, {
      messageId,
      applicationId: application.id,
      recipientPersonId: application.applicantPersonId,
    });
    await reportDb(tx)
      .updateTable('grants.progress_report')
      .set((eb) => ({
        reminders: eb('reminders', '+', 1),
        reminded_at: eb.fn<Date>('now', []),
      }))
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.progress_report_reminded',
      entityId: application.id,
      changes: {
        'grants.progress_report.reminders': { before: row.reminders, after: row.reminders + 1 },
      },
    });
    return oneReport(tx, application.id, row.id);
  }

  async function getLadder({ tx, input }: NoteArgs<{ query: LadderQuery }>): Promise<Ladder> {
    const rows = await reportDb(tx)
      .selectFrom('grants.progress_report as r')
      .innerJoin('grants.application as a', 'a.id', 'r.application_id')
      .innerJoin('grants.round as o', 'o.id', 'a.round_id')
      .select((eb) => [
        'r.id',
        'r.application_id',
        'r.title',
        eb.cast<string>('r.due_on', 'text').as('due_on'),
        'r.state',
        'r.reminders',
        'r.reminded_at',
        'a.organisation_id',
        'o.report_due_soon_days as due_soon_days',
        'o.report_escalate_after_days as escalate_after_days',
      ])
      .where('r.state', '<>', 'accepted')
      .orderBy('r.due_on')
      .orderBy('r.created_at')
      .execute();
    const day = await today(tx);
    const entries = rows.map((row) => {
      const daysLate = daysBetween(row.due_on, day);
      return { row, daysLate, step: ladderStep(row.state, daysLate, ladderOf(row)) };
    });
    const counts = Object.fromEntries(Object.keys(ladderSteps).map((step) => [step, 0])) as Record<
      LadderStep,
      number
    >;
    for (const entry of entries) counts[entry.step] += 1;
    const shown = entries.filter(
      (entry) => input.query.step === undefined || entry.step === input.query.step,
    );
    const names = new Map(
      (
        await organisationSummaries(tx, [...new Set(shown.map(({ row }) => row.organisation_id))])
      ).map(({ id, name }) => [id, name]),
    );
    return {
      reports: shown.map(({ row, daysLate, step }) => ({
        id: row.id,
        submissionId: row.application_id,
        organisation: { id: row.organisation_id, name: names.get(row.organisation_id) ?? '' },
        title: row.title,
        dueOn: row.due_on,
        state: row.state,
        step,
        daysLate,
        reminders: row.reminders,
        remindedAt: row.reminded_at?.toISOString() ?? null,
      })),
      counts,
    };
  }

  async function listApplicantReports(args: NoteArgs<Mine>): Promise<ApplicantReportList> {
    const { application } = await own(args);
    const day = await today(args.tx);
    const rows = await rowsOf(args.tx, application.id);
    return { reports: rows.map((row) => applicantView(row, day)) };
  }

  async function submitReport(
    args: NoteArgs<MineReport & { body: ReportSubmission }>,
  ): Promise<ApplicantReport> {
    const { tx, context, input } = args;
    const { application, personId } = await own(args, true);
    const row = await rowOf(tx, application.id, input.params.reportId);
    if (row.state !== 'due' && row.state !== 'returned') {
      throw deps.refuse(409, reportMessages.notOpen);
    }
    const { body } = reportSubmissionSchema.parse(input.body);
    const messageId = await writeMessage(args, application.id, {
      side: 'applicant',
      body: `Progress report: ${row.title}\n\n${body}`,
      authorId: personId,
    });
    await reportDb(tx)
      .updateTable('grants.progress_report')
      .set((eb) => ({
        state: 'submitted',
        submitted_at: eb.fn<Date>('now', []),
        submitted_message_id: messageId,
        reviewed_at: null,
        reviewed_by: null,
      }))
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.progress_report_submitted',
      entityId: application.id,
      changes: {
        'grants.progress_report.id': { after: row.id },
        'grants.progress_report.state': { before: row.state, after: 'submitted' },
      },
    });
    return applicantView(await rowOf(tx, application.id, row.id), await today(tx));
  }

  return {
    listReports,
    scheduleReport,
    removeReport,
    acceptReport,
    returnReport,
    remindReport,
    getLadder,
    listApplicantReports,
    submitReport,
  };
}
