// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports an award owes and the overdue ladder (v0.3.0), matched
// with their contracts in apps/api/src/modules.ts. A report asks the form
// copied from its round when it was scheduled (migration 0231); the
// grantee's answers are kept on the report, saved as a draft as they go,
// and sending it leaves a message on the application's thread (ADR 0030)
// saying so. Reports sent before 0231 were their message's text. The reason
// one was sent back is a message, and queues the email that tells the
// applicant a message is waiting (ADR 0033). Accepting a report meets the
// conditions of the award that wait for it. Every change locks the
// application's row, so two changes to its reports run one after the other.
// The audit records the report id, never its answers; draft saves are the
// grantee's own unsent work and are not audited, as an application's are not.

import { funderFormats } from '@pixel-scientists/db';
import {
  asksForFigures,
  cleanAnswers,
  measuredAnswers,
  projectAnswers,
  validateAnswers,
  type Answers,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { formatDay, messages } from '@pixel-scientists/domain/platform';
import { personIdForUser } from '@pixel-scientists/party/server';

import { requireMaySubmit } from '../colleagues/standing.ts';
import { applicantNames } from '../applicants.ts';
import type {
  ApplicantReport,
  ApplicantReportDetail,
  ApplicantReportList,
  ConfigDiff,
  Ladder,
  LadderQuery,
  LadderStep,
  Report,
  ReportInput,
  ReportList,
  ReportAnswers,
  ReportDraftSaved,
  ReportForm,
  ReportFormInput,
  ReportPeriod,
  ReportReturn,
  ReportState,
  ReturnNote,
} from '../../contracts/index.ts';
import {
  defaultReportForm,
  ladderStep,
  storedReportForm,
  asReportForm,
  ladderSteps,
  MAX_REPORTS,
  reportFormInputSchema,
  reportMessages,
  reportReturnSchema,
  storedReturnNotesSchema,
} from '../../contracts/index.ts';
import { saveFormAnswers } from '../award/fields.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { queueNotification } from '../messages/send.ts';
import { ensureThread, threadOf } from '../messages/thread.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import { recordConfig } from '../programme/change.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import { readRound } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import { reportDb } from './tables.ts';

type Submission = { params: { submissionId: string } };
type SubmissionReport = { params: { submissionId: string; reportId: string } };
type Mine = { params: { applicationId: string } };
type MineReport = { params: { applicationId: string; reportId: string } };
type RoundParams = { params: { roundId: string } };

type Row = {
  id: string;
  application_id: string;
  title: string;
  due_on: string;
  covers_from: string | null;
  covers_to: string | null;
  /** The last day before it that another report of the award covers or is due, if any. */
  previous_end: string | null;
  awarded_on: string | null;
  programme_id: string;
  state: ReportState;
  submitted_at: Date | null;
  submitted_message_id: string | null;
  reviewed_at: Date | null;
  reminders: number;
  reminded_at: Date | null;
  definition: FormDefinition | null;
  answers: Answers;
  answers_saved_at: Date | null;
  return_notes: unknown;
  due_soon_days: number;
  escalate_after_days: number;
};

/** The form a report asks: the one it was scheduled with, or the default for a report from before 0231. */
const definitionOf = (row: Pick<Row, 'definition'>): FormDefinition =>
  storedReportForm(row.definition) ?? defaultReportForm;

/** `date` moved by `days`, both `YYYY-MM-DD`. */
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The day a report opens for writing: its round's due-soon days before it is due. */
const opensOn = (row: Pick<Row, 'due_on' | 'due_soon_days'>) =>
  addDays(row.due_on, -row.due_soon_days);

/**
 * The period a report covers: the one staff set, or, where its form asks for
 * figures, from the day after the report before it (or the day the award was
 * released) to the day it is due.
 */
function coversOf(row: Row): ReportPeriod | null {
  if (row.covers_from !== null && row.covers_to !== null) {
    return { from: row.covers_from, to: row.covers_to };
  }
  if (!asksForFigures(definitionOf(row))) return null;
  const to = row.due_on;
  const from = row.previous_end === null ? (row.awarded_on ?? to) : addDays(row.previous_end, 1);
  return { from: from < to ? from : to, to };
}

/** Whether the grantee can write and send a report on `day`: open and not sent, or sent back. */
const writable = (row: Pick<Row, 'state' | 'due_on' | 'due_soon_days'>, day: string) =>
  row.state === 'returned' || (row.state === 'due' && day >= opensOn(row));

/** A short account of a report form for the round's history: its questions, or the default. */
function formSummary(definition: FormDefinition | null): string | null {
  if (definition === null) return null;
  const labels = definition.sections.flatMap((section) =>
    section.fields.flatMap((field) => (field.type === 'content' ? [] : [field.label])),
  );
  const text = `${String(labels.length)} ${labels.length === 1 ? 'question' : 'questions'}: ${labels.join('; ')}`;
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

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
      eb.cast<string | null>('p.covers_from', 'text').as('covers_from'),
      eb.cast<string | null>('p.covers_to', 'text').as('covers_to'),
      eb
        .selectFrom('grants.progress_report as q')
        .select((q) =>
          q
            .cast<string>(q.fn.max(q.fn.coalesce('q.covers_to', 'q.due_on')), 'text')
            .as('previous_end'),
        )
        .whereRef('q.application_id', '=', 'p.application_id')
        .whereRef('q.due_on', '<', 'p.due_on')
        .as('previous_end'),
      eb
        .selectFrom('grants.decision as d')
        .select((d) =>
          d
            .fn<string>('to_char', [
              d.fn('timezone', [d.val('UTC'), 'd.released_at']),
              d.val('YYYY-MM-DD'),
            ])
            .as('awarded_on'),
        )
        .whereRef('d.application_id', '=', 'p.application_id')
        .as('awarded_on'),
      'o.programme_id',
      'p.state',
      'p.submitted_at',
      'p.submitted_message_id',
      'p.reviewed_at',
      'p.reminders',
      'p.reminded_at',
      'p.definition',
      'p.answers',
      'p.answers_saved_at',
      'p.return_notes',
      'o.report_due_soon_days as due_soon_days',
      'o.report_escalate_after_days as escalate_after_days',
    ]);
}

/** "one section" or "3 sections". */
const sectionsWords = (count: number) => (count === 1 ? 'one section' : `${count} sections`);

/** The notes it was last sent back with, each with its section's title; a section since gone is left out. */
function returnNotesOf(row: Pick<Row, 'definition' | 'return_notes'>): ReturnNote[] {
  const parsed = storedReturnNotesSchema.safeParse(row.return_notes);
  if (!parsed.success) return [];
  const titles = new Map(definitionOf(row).sections.map((section) => [section.id, section.title]));
  return parsed.data.flatMap(({ sectionId, note }) => {
    const section = titles.get(sectionId);
    return section === undefined ? [] : [{ sectionId, section, note }];
  });
}

function applicantView(row: Row, day: string): ApplicantReport {
  return {
    id: row.id,
    title: row.title,
    dueOn: row.due_on,
    state: row.state,
    step: ladderStep(row.state, daysBetween(row.due_on, day), ladderOf(row)),
    submittedAt: row.submitted_at?.toISOString() ?? null,
    covers: coversOf(row),
    opensOn: opensOn(row),
    writable: writable(row, day),
    returnNotes: returnNotesOf(row),
  };
}

function applicantDetail(row: Row, day: string): ApplicantReportDetail {
  return {
    ...applicantView(row, day),
    definition: definitionOf(row),
    answers: projectAnswers(
      definitionOf(row),
      row.answers,
      'applicant',
    ) as ApplicantReportDetail['answers'],
    savedAt: row.answers_saved_at?.toISOString() ?? null,
  };
}

export function reportHandlers(
  deps: MessageDependencies & Pick<GrantsDependencies, 'recordConfig' | 'takeReportFigures'>,
) {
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
    // Answers show once sent; a report sent as text before 0231 has none, and its text is its message.
    const answered = row.state !== 'due' && Object.keys(row.answers).length > 0;
    const definition = definitionOf(row);
    return {
      ...applicantView(row, day),
      daysLate: daysBetween(row.due_on, day),
      body:
        answered || row.submitted_message_id === null
          ? null
          : (texts.get(row.submitted_message_id) ?? null),
      definition: answered ? definition : null,
      answers: (answered
        ? projectAnswers(definition, row.answers, 'staff')
        : {}) as Report['answers'],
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
    return {
      awarded: await isAwarded(tx, application.id),
      reports: rows.map((row) => staffView(row, day, texts)),
    };
  }

  /** Whether the application's decision is an award, which is what owes reports. */
  async function isAwarded(tx: Tx, applicationId: string): Promise<boolean> {
    const decision = await reportDb(tx)
      .selectFrom('grants.decision')
      .select('outcome')
      .where('application_id', '=', applicationId)
      .executeTakeFirst();
    return decision?.outcome === 'accepted';
  }

  async function scheduleReport(
    args: NoteArgs<Submission & { body: ReportInput }>,
  ): Promise<Report> {
    const { tx, context, input } = args;
    const application = await staffApplication(tx, input.params.submissionId, true);
    const db = reportDb(tx);
    if (!(await isAwarded(tx, application.id))) throw deps.refuse(409, reportMessages.notAwarded);
    const { count } = await db
      .selectFrom('grants.progress_report')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('application_id', '=', application.id)
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_REPORTS) throw deps.refuse(409, reportMessages.tooMany);
    // The report keeps the round's form as it is now, so a later change to it changes no report owed.
    const round = await db
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as o', 'o.id', 'a.round_id')
      .select('o.report_form')
      .where('a.id', '=', application.id)
      .executeTakeFirstOrThrow();
    const { id } = await db
      .insertInto('grants.progress_report')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: application.id,
        title: input.body.title.trim(),
        due_on: input.body.dueOn,
        covers_from: input.body.covers?.from ?? null,
        covers_to: input.body.covers?.to ?? null,
        definition: JSON.stringify(storedReportForm(round.report_form) ?? defaultReportForm),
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
    const held = await reportDb(tx)
      .selectFrom('grants.award_condition')
      .select('id')
      .where('report_id', '=', row.id)
      .executeTakeFirst();
    if (held !== undefined) throw deps.refuse(409, reportMessages.heldByCondition);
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
    await meetConditions(args, application.id, row.id);
    return oneReport(tx, application.id, row.id);
  }

  /** Meets each open condition of the award that waits for this report, so the payment it holds can go. */
  async function meetConditions(args: NoteArgs<unknown>, applicationId: string, reportId: string) {
    const { tx, context } = args;
    const met = await reportDb(tx)
      .updateTable('grants.award_condition')
      .set((eb) => ({
        state: 'met',
        decided_at: eb.fn<Date>('now', []),
        decided_by: context.membership.id,
      }))
      .where('application_id', '=', applicationId)
      .where('report_id', '=', reportId)
      .where('state', '=', 'open')
      .returning('id')
      .execute();
    for (const { id } of met) {
      await context.audit.record({
        action: 'grants.application.condition_decided',
        entityId: applicationId,
        changes: {
          'grants.award_condition.id': { after: id },
          'grants.award_condition.state': { before: 'open', after: 'met' },
        },
      });
    }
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
    const { reason, sections } = reportReturnSchema.parse(input.body);
    const titles = new Map(
      definitionOf(row).sections.map((section) => [section.id, section.title]),
    );
    if (sections.some(({ sectionId }) => !titles.has(sectionId))) {
      throw deps.refuse(400, reportMessages.unknownSection);
    }
    const perSection =
      sections.length === 0
        ? ''
        : `\n\nThere ${sections.length === 1 ? 'is a note' : 'are notes'} on ${sectionsWords(sections.length)} of the report, shown beside ${sections.length === 1 ? 'it' : 'each'} when you open the report in the portal.`;
    const messageId = await writeMessage(args, application.id, {
      side: 'staff',
      body: `We have sent back your progress report, ${row.title}, for you to change and send again.\n\n${reason}${perSection}`,
      authorId: context.membership.id,
    });
    await queueNotification(tx, deps, context, {
      messageId,
      applicationId: application.id,
      recipientPersonId: application.applicantPersonId,
    });
    await review(args, application.id, row.id, 'returned');
    await reportDb(tx)
      .updateTable('grants.progress_report')
      .set({ return_notes: JSON.stringify(sections) })
      .where('id', '=', row.id)
      .execute();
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
    const due = formatDay(row.due_on, undefined, await funderFormats(tx));
    const when = daysBetween(row.due_on, day) > 0 ? `was due on ${due}` : `is due on ${due}`;
    const messageId = await writeMessage(args, application.id, {
      side: 'staff',
      body: `A reminder about your progress report, ${row.title}: it ${when}. Write and send it from Progress reports on your grant in the portal.`,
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
        // The grantee: the organisation, or the person for an individual's grant (#209).
        eb.fn
          .coalesce('a.organisation_id', 'a.applicant_person_id')
          .$notNull()
          .as('organisation_id'),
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
    const names = await applicantNames(
      tx,
      shown.map(({ row }) => row.organisation_id),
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

  async function getApplicantReport(args: NoteArgs<MineReport>): Promise<ApplicantReportDetail> {
    const { application } = await own(args);
    const row = await rowOf(args.tx, application.id, args.input.params.reportId);
    return applicantDetail(row, await today(args.tx));
  }

  /** The caller's report, locked with its application, when they can write it now; otherwise a 409 that says why. */
  async function openReport(args: NoteArgs<MineReport>) {
    const { application, personId } = await own(args, true);
    const row = await rowOf(args.tx, application.id, args.input.params.reportId);
    if (!writable(row, await today(args.tx))) {
      throw deps.refuse(
        409,
        row.state === 'due' ? reportMessages.notYetOpen : reportMessages.notOpen,
      );
    }
    return { application, personId, row };
  }

  /** The answers as sent, tidied as an application's are, or a 400 naming each problem. */
  function checked(row: Row, given: Answers, mode: 'draft' | 'submit'): Answers {
    const definition = definitionOf(row);
    const answers = cleanAnswers(definition, given);
    const problems = validateAnswers(definition, answers, mode);
    if (problems.length > 0) throw deps.refuse(400, messages.fixFields, problems);
    return answers;
  }

  async function saveReportDraft(
    args: NoteArgs<MineReport & { body: ReportAnswers }>,
  ): Promise<ReportDraftSaved> {
    const { row } = await openReport(args);
    const answers = checked(row, args.input.body.answers, 'draft');
    const { answers_saved_at } = await reportDb(args.tx)
      .updateTable('grants.progress_report')
      .set((eb) => ({
        answers: JSON.stringify(answers),
        answers_saved_at: eb.fn<Date>('now', []),
      }))
      .where('id', '=', row.id)
      .returning('answers_saved_at')
      .executeTakeFirstOrThrow();
    return { savedAt: (answers_saved_at ?? new Date()).toISOString() };
  }

  async function submitReport(
    args: NoteArgs<MineReport & { body: ReportAnswers }>,
  ): Promise<ApplicantReport> {
    const { tx, context } = args;
    const { application, personId, row } = await openReport(args);
    await requireMaySubmit(tx, deps, application.id, context.session.userId);
    const answers = checked(row, args.input.body.answers, 'submit');
    const messageId = await writeMessage(args, application.id, {
      side: 'applicant',
      body: `Progress report sent: ${row.title}. The funder reads it under Progress reports.`,
      authorId: personId,
    });
    await reportDb(tx)
      .updateTable('grants.progress_report')
      .set((eb) => ({
        state: 'submitted',
        submitted_at: eb.fn<Date>('now', []),
        submitted_message_id: messageId,
        answers: JSON.stringify(answers),
        answers_saved_at: eb.fn<Date>('now', []),
        reviewed_at: null,
        reviewed_by: null,
      }))
      .where('id', '=', row.id)
      .execute();
    // Answers to questions that ask for an indicator go to the funder's outcomes, for a person to accept.
    const covers = coversOf(row);
    if (covers !== null && asksForFigures(definitionOf(row))) {
      await deps.takeReportFigures?.(tx, context, {
        applicationId: application.id,
        programmeId: row.programme_id,
        reportId: row.id,
        covers,
        figures: measuredAnswers(definitionOf(row), answers),
      });
    }
    // Answers to questions that are the funder's own fields go to the grant and its holders.
    await saveFormAnswers(tx, context, {
      definition: definitionOf(row),
      answers,
      applicationId: application.id,
      // The person's own fields are the applicant's, whoever on the grant sends the report.
      personId: application.applicantPersonId,
    });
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

  async function roundForm(tx: Tx, roundId: string, lock = false) {
    if ((await readRound(tx, roundId, lock)) === undefined) throw deps.notFound();
    const { report_form } = await reportDb(tx)
      .selectFrom('grants.round')
      .select('report_form')
      .where('id', '=', roundId)
      .executeTakeFirstOrThrow();
    return storedReportForm(report_form);
  }

  async function getReportForm({ tx, input }: NoteArgs<RoundParams>): Promise<ReportForm> {
    return {
      definition: await roundForm(tx, input.params.roundId),
      defaultDefinition: defaultReportForm,
    };
  }

  async function saveReportForm(
    args: NoteArgs<RoundParams & { body: ReportFormInput }>,
  ): Promise<ReportForm> {
    const { tx, context, input } = args;
    const { roundId } = input.params;
    const before = await roundForm(tx, roundId, true);
    const parsed = reportFormInputSchema.parse(input.body).definition;
    const definition = parsed === null ? null : asReportForm(parsed);
    if (JSON.stringify(before) !== JSON.stringify(definition)) {
      await reportDb(tx)
        .updateTable('grants.round')
        .set({ report_form: definition === null ? null : JSON.stringify(definition) })
        .where('id', '=', roundId)
        .execute();
      const diff: ConfigDiff = [
        { path: 'reportForm', from: formSummary(before), to: formSummary(definition) },
      ];
      await recordConfig(deps, tx, context, 'grants.round', roundId, diff);
      await context.audit.record({
        action: 'grants.round.report_form_changed',
        entityId: roundId,
        changes: {
          'grants.round.report_form': { before: before !== null, after: definition !== null },
        },
      });
    }
    return { definition, defaultDefinition: defaultReportForm };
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
    getApplicantReport,
    saveReportDraft,
    submitReport,
    getReportForm,
    saveReportForm,
  };
}
