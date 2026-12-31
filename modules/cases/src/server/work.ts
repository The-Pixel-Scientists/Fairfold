// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Work on a case: notes, the plan, appointments, concerns, assessments and
// documents. Nothing is added to a case that has ended. A note is never
// changed: a correction is another note that points at it. Each change is
// audited on the case, by which columns changed and never by what they say.

import { funderToday } from '@pixel-scientists/db';
import { cleanAnswers, validateAnswers, type FormDefinition } from '@pixel-scientists/domain/forms';

import {
  caseMessages,
  caseRefusals,
  isLive,
  type ActionInput,
  type AppointmentInput,
  type Assessment,
  type AssessmentSaveInput,
  type AssessmentStartInput,
  type Case,
  type CaseAuditAction,
  type CaseListName,
  type CaseNote,
  type CaseState,
  type DocumentInput,
  type FlagEndInput,
  type FlagInput,
  type GoalInput,
  type NoteInput,
} from '../contracts/index.ts';
import type { accessHandlers } from './access.ts';
import {
  casesDb,
  changesOf,
  tenantId,
  type Args,
  type CaseContext,
  type CaseDependencies,
  type OfCase,
  type Tx,
} from './context.ts';
import type { readHandlers } from './read.ts';
import { offered, readLists } from './settings.ts';

export function workHandlers<Context extends CaseContext>(
  deps: CaseDependencies<Context>,
  read: ReturnType<typeof readHandlers<Context>>,
  access: ReturnType<typeof accessHandlers<Context>>,
) {
  const { notFound, refuse } = deps;

  /** A case that is still going, locked, for adding to. */
  async function live(tx: Tx, caseId: string) {
    const row = await access.changing(tx, caseId);
    if (!isLive(row.state as CaseState)) throw refuse(409, caseRefusals.notOpen);
    return row;
  }

  async function onList(tx: Tx, list: CaseListName, code: string, already?: string) {
    const { lists } = await readLists(tx);
    if (!offered(lists, list, code, already)) throw refuse(409, caseRefusals.listGone);
  }

  /** Someone who can open cases, or who was already chosen. */
  async function colleague(tx: Tx, memberId: string | null, already?: string | null) {
    if (memberId === null || memberId === already) return;
    if (!(await deps.membersWith(tx, 'cases.cases.read')).includes(memberId)) {
      throw refuse(409, caseRefusals.notMember);
    }
  }

  const record = (
    context: Context,
    action: CaseAuditAction,
    caseId: string,
    changes: ReturnType<typeof changesOf>,
  ) => context.audit.record({ action, entityId: caseId, changes });

  // ------------------------------------------------------------------ notes

  async function addCaseNote({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: NoteInput }>): Promise<CaseNote> {
    const { caseId } = input.params;
    const { body } = input;
    await live(tx, caseId);
    await onList(tx, 'contactKinds', body.kind);
    // A phone's clock may be a little fast.
    if (Date.parse(body.happenedAt) > Date.now() + 5 * 60_000) {
      throw refuse(400, caseRefusals.tooLate, [
        { field: 'body.happenedAt', message: caseMessages.inFuture },
      ]);
    }
    const db = casesDb(tx);
    if (body.correctsId !== null) {
      const first = await db
        .selectFrom('cases.contact')
        .select('id')
        .where('id', '=', body.correctsId)
        .where('case_id', '=', caseId)
        .executeTakeFirst();
      if (first === undefined) throw notFound();
    }
    const values = {
      kind: body.kind,
      happened_at: body.happenedAt,
      minutes: body.minutes,
      with_client: body.withClient,
      names_others: body.namesOthers,
      corrects_id: body.correctsId,
    };
    const { id } = await db
      .insertInto('cases.contact')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        body: body.body,
        ...values,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await record(context, 'cases.case.note_added', caseId, {
      'cases.contact.id': { after: id },
      ...changesOf('cases.contact', {}, values),
    });
    return read.readNote(tx, caseId, id);
  }

  // --------------------------------------------------------------- the plan

  const goalValues = (body: GoalInput, today: string, before?: string | null) => ({
    title: body.title,
    detail: body.detail,
    state: body.state,
    due_on: body.dueOn,
    ended_on: body.state === 'active' ? null : (before ?? today),
  });

  async function addCaseGoal({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: GoalInput }>): Promise<Case> {
    const { caseId } = input.params;
    await live(tx, caseId);
    const by = context.membership.id;
    const values = goalValues(input.body, await funderToday(tx));
    const db = casesDb(tx);
    const { id } = await db
      .insertInto('cases.goal')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        title: values.title,
        detail: values.detail,
        due_on: values.due_on,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    if (values.state !== 'active') {
      await db.updateTable('cases.goal').set(values).where('id', '=', id).execute();
    }
    await record(context, 'cases.case.goal_added', caseId, {
      'cases.goal.id': { after: id },
      ...changesOf('cases.goal', {}, values),
    });
    return read.readCase(tx, context, caseId);
  }

  async function updateCaseGoal({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { goalId: string }; body: GoalInput }>): Promise<Case> {
    const { caseId, goalId } = input.params;
    await live(tx, caseId);
    const db = casesDb(tx);
    const before = await db
      .selectFrom('cases.goal')
      .select((eb) => [
        'title',
        'detail',
        'state',
        eb.cast<string | null>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      ])
      .where('id', '=', goalId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (before === undefined) throw notFound();
    const values = goalValues(input.body, await funderToday(tx), before.ended_on);
    await db
      .updateTable('cases.goal')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', goalId)
      .execute();
    await record(context, 'cases.case.goal_updated', caseId, {
      'cases.goal.id': { after: goalId },
      ...changesOf('cases.goal', before, values),
    });
    return read.readCase(tx, context, caseId);
  }

  const actionValues = (body: ActionInput) => ({
    title: body.title,
    done_by: body.doneBy,
    membership_id: body.memberId,
    other_name: body.otherName,
    due_on: body.dueOn,
    done_on: body.doneOn,
  });

  async function checkDone(tx: Tx, doneOn: string | null) {
    if (doneOn !== null && doneOn > (await funderToday(tx))) {
      throw refuse(400, caseRefusals.tooLate, [
        { field: 'body.doneOn', message: caseRefusals.tooLate },
      ]);
    }
  }

  async function addCaseAction({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { goalId: string }; body: ActionInput }>): Promise<Case> {
    const { caseId, goalId } = input.params;
    await live(tx, caseId);
    await colleague(tx, input.body.memberId);
    await checkDone(tx, input.body.doneOn);
    const db = casesDb(tx);
    const goal = await db
      .selectFrom('cases.goal')
      .select('id')
      .where('id', '=', goalId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (goal === undefined) throw notFound();
    const by = context.membership.id;
    const { done_on: doneOn, ...values } = actionValues(input.body);
    const { id } = await db
      .insertInto('cases.action')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        goal_id: goalId,
        ...values,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    if (doneOn !== null) {
      await db.updateTable('cases.action').set({ done_on: doneOn }).where('id', '=', id).execute();
    }
    await record(context, 'cases.case.action_added', caseId, {
      'cases.action.id': { after: id },
      ...changesOf('cases.action', {}, { ...values, done_on: doneOn }),
    });
    return read.readCase(tx, context, caseId);
  }

  async function updateCaseAction({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { actionId: string }; body: ActionInput }>): Promise<Case> {
    const { caseId, actionId } = input.params;
    await live(tx, caseId);
    const db = casesDb(tx);
    const before = await db
      .selectFrom('cases.action')
      .select((eb) => [
        'title',
        'done_by',
        'membership_id',
        'other_name',
        eb.cast<string | null>('due_on', 'text').as('due_on'),
        eb.cast<string | null>('done_on', 'text').as('done_on'),
      ])
      .where('id', '=', actionId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (before === undefined) throw notFound();
    await colleague(tx, input.body.memberId, before.membership_id);
    await checkDone(tx, input.body.doneOn);
    const values = actionValues(input.body);
    await db
      .updateTable('cases.action')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', actionId)
      .execute();
    await record(context, 'cases.case.action_updated', caseId, {
      'cases.action.id': { after: actionId },
      ...changesOf('cases.action', before, values),
    });
    return read.readCase(tx, context, caseId);
  }

  // ----------------------------------------------------------- appointments

  const appointmentValues = (body: AppointmentInput) => ({
    kind: body.kind,
    starts_at: new Date(body.startsAt).toISOString(),
    minutes: body.minutes,
    place: body.place,
    membership_id: body.memberId,
    note: body.note,
    state: body.state,
  });

  /** Nobody has come, or failed to, before it was due to start. */
  function checkSettled(body: AppointmentInput) {
    const early = body.state === 'attended' || body.state === 'missed';
    if (early && Date.parse(body.startsAt) > Date.now()) {
      throw refuse(400, caseRefusals.notYet, [
        { field: 'body.state', message: caseRefusals.notYet },
      ]);
    }
  }

  async function addCaseAppointment({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: AppointmentInput }>): Promise<Case> {
    const { caseId } = input.params;
    await live(tx, caseId);
    await onList(tx, 'appointmentKinds', input.body.kind);
    await colleague(tx, input.body.memberId);
    checkSettled(input.body);
    const by = context.membership.id;
    const { state, ...values } = appointmentValues(input.body);
    const db = casesDb(tx);
    const { id } = await db
      .insertInto('cases.appointment')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        ...values,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    if (state !== 'booked') {
      await db.updateTable('cases.appointment').set({ state }).where('id', '=', id).execute();
    }
    await record(context, 'cases.case.appointment_added', caseId, {
      'cases.appointment.id': { after: id },
      ...changesOf('cases.appointment', {}, { ...values, state }),
    });
    return read.readCase(tx, context, caseId);
  }

  async function updateCaseAppointment({
    tx,
    context,
    input,
  }: Args<
    Context,
    { params: OfCase & { appointmentId: string }; body: AppointmentInput }
  >): Promise<Case> {
    const { caseId, appointmentId } = input.params;
    await live(tx, caseId);
    const db = casesDb(tx);
    const before = await db
      .selectFrom('cases.appointment')
      .select(['kind', 'starts_at', 'minutes', 'place', 'membership_id', 'note', 'state'])
      .where('id', '=', appointmentId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (before === undefined) throw notFound();
    await onList(tx, 'appointmentKinds', input.body.kind, before.kind);
    await colleague(tx, input.body.memberId, before.membership_id);
    checkSettled(input.body);
    const values = appointmentValues(input.body);
    await db
      .updateTable('cases.appointment')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', appointmentId)
      .execute();
    await record(context, 'cases.case.appointment_updated', caseId, {
      'cases.appointment.id': { after: appointmentId },
      ...changesOf(
        'cases.appointment',
        { ...before, starts_at: before.starts_at.toISOString() },
        values,
      ),
    });
    return read.readCase(tx, context, caseId);
  }

  // --------------------------------------------------------------- concerns

  const flagValues = (body: FlagInput) => ({
    kind: body.kind,
    level: body.level,
    detail: body.detail,
    review_on: body.reviewOn,
  });

  async function addCaseFlag({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: FlagInput }>): Promise<Case> {
    const { caseId } = input.params;
    await live(tx, caseId);
    await onList(tx, 'flagKinds', input.body.kind);
    const values = flagValues(input.body);
    const { id } = await casesDb(tx)
      .insertInto('cases.flag')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        ...values,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await record(context, 'cases.case.flag_added', caseId, {
      'cases.flag.id': { after: id },
      ...changesOf('cases.flag', {}, values),
    });
    return read.readCase(tx, context, caseId);
  }

  async function openFlag(tx: Tx, caseId: string, flagId: string) {
    // A concern can still be ended once the case has: it is about the person, not the work.
    await access.changing(tx, caseId);
    const flag = await casesDb(tx)
      .selectFrom('cases.flag')
      .select((eb) => [
        'kind',
        'level',
        'detail',
        eb.cast<string | null>('review_on', 'text').as('review_on'),
        eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      ])
      .where('id', '=', flagId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (flag === undefined) throw notFound();
    if (flag.ended_on !== null) throw refuse(409, caseRefusals.changed);
    return flag;
  }

  async function updateCaseFlag({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { flagId: string }; body: FlagInput }>): Promise<Case> {
    const { caseId, flagId } = input.params;
    const before = await openFlag(tx, caseId, flagId);
    await onList(tx, 'flagKinds', input.body.kind, before.kind);
    const values = flagValues(input.body);
    const changes = changesOf('cases.flag', before, values);
    if (Object.keys(changes).length === 0) return read.readCase(tx, context, caseId);
    const { kind, level, detail, review_on } = before;
    const db = casesDb(tx);
    // The audit log keeps none of these words, so what it said stays here, on the case.
    await db
      .insertInto('cases.earlier_flag')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        flag_id: flagId,
        kind,
        level,
        detail,
        review_on,
        created_by: context.membership.id,
      }))
      .execute();
    await db.updateTable('cases.flag').set(values).where('id', '=', flagId).execute();
    await record(context, 'cases.case.flag_updated', caseId, {
      'cases.flag.id': { after: flagId },
      ...changes,
    });
    return read.readCase(tx, context, caseId);
  }

  async function endCaseFlag({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { flagId: string }; body: FlagEndInput }>): Promise<Case> {
    const { caseId, flagId } = input.params;
    await openFlag(tx, caseId, flagId);
    const today = await funderToday(tx);
    await casesDb(tx)
      .updateTable('cases.flag')
      .set({ ended_on: today, ended_by: context.membership.id, end_note: input.body.note })
      .where('id', '=', flagId)
      .execute();
    await record(context, 'cases.case.flag_updated', caseId, {
      'cases.flag.id': { after: flagId },
      'cases.flag.ended_on': { before: null, after: today },
      'cases.flag.end_note': {},
    });
    return read.readCase(tx, context, caseId);
  }

  // ------------------------------------------------------------ assessments

  async function startCaseAssessment({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: AssessmentStartInput }>): Promise<Assessment> {
    const { caseId } = input.params;
    const { formId, doneOn } = input.body;
    await live(tx, caseId);
    await checkAssessed(tx, doneOn);
    const db = casesDb(tx);
    const version = await db
      .selectFrom('cases.assessment_version as v')
      .innerJoin('cases.assessment_form as f', 'f.id', 'v.form_id')
      .select('v.id')
      .where('f.id', '=', formId)
      .where('f.archived_at', 'is', null)
      .where('v.published_at', 'is not', null)
      .orderBy('v.version', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (version === undefined) throw refuse(409, caseRefusals.noVersion);
    const by = context.membership.id;
    const { id } = await db
      .insertInto('cases.assessment')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        version_id: version.id,
        answers: '{}',
        done_on: doneOn,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await record(context, 'cases.case.assessment_started', caseId, {
      'cases.assessment.id': { after: id },
      'cases.assessment.done_on': { after: doneOn },
    });
    return read.readAssessment(tx, caseId, id);
  }

  async function checkAssessed(tx: Tx, doneOn: string) {
    if (doneOn > (await funderToday(tx))) {
      throw refuse(400, caseRefusals.tooLate, [
        { field: 'body.doneOn', message: caseRefusals.tooLate },
      ]);
    }
  }

  async function saveCaseAssessment({
    tx,
    context,
    input,
  }: Args<
    Context,
    { params: OfCase & { assessmentId: string }; body: AssessmentSaveInput }
  >): Promise<Assessment> {
    const { caseId, assessmentId } = input.params;
    const { doneOn, finish } = input.body;
    await live(tx, caseId);
    const before = await read.readAssessment(tx, caseId, assessmentId);
    if (before.finishedAt !== null) throw refuse(409, caseRefusals.assessmentFinished);
    await checkAssessed(tx, doneOn);
    const definition: FormDefinition = before.definition;
    const answers = cleanAnswers(definition, input.body.answers);
    const problems = validateAnswers(definition, answers, finish ? 'submit' : 'draft');
    if (problems.length > 0) {
      throw refuse(
        400,
        caseRefusals.wrongAnswers,
        problems.map(({ field, message }) => ({ field: `body.answers.${field}`, message })),
      );
    }
    await casesDb(tx)
      .updateTable('cases.assessment')
      .set((eb) => ({
        answers: JSON.stringify(answers),
        done_on: doneOn,
        ...(finish ? { finished_at: eb.fn<Date>('now', []) } : {}),
        updated_by: context.membership.id,
      }))
      .where('id', '=', assessmentId)
      .execute();
    await record(
      context,
      finish ? 'cases.case.assessment_finished' : 'cases.case.assessment_saved',
      caseId,
      {
        'cases.assessment.id': { after: assessmentId },
        'cases.assessment.answers': {},
        ...(doneOn === before.doneOn
          ? {}
          : { 'cases.assessment.done_on': { before: before.doneOn, after: doneOn } }),
      },
    );
    return read.readAssessment(tx, caseId, assessmentId);
  }

  // -------------------------------------------------------------- documents

  /** Checked before an upload is read, so nothing is stored for a case that cannot take it. */
  const mayUpload = async (tx: Tx, caseId: string): Promise<void> => {
    await live(tx, caseId);
  };

  async function addCaseDocument({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: DocumentInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { fileId, title, kind } = input.body;
    await live(tx, caseId);
    await onList(tx, 'documentKinds', kind);
    const by = context.membership.id;
    if (!(await deps.fileReady(tx, fileId, by))) throw refuse(409, caseRefusals.fileNotReady);
    const { id } = await casesDb(tx)
      .insertInto('cases.document')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: caseId,
        file_id: fileId,
        title,
        kind,
        created_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await record(context, 'cases.case.document_added', caseId, {
      'cases.document.id': { after: id },
      'cases.document.kind': { after: kind },
      'cases.document.title': {},
    });
    return read.readCase(tx, context, caseId);
  }

  async function removeCaseDocument({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase & { documentId: string } }>): Promise<undefined> {
    const { caseId, documentId } = input.params;
    await access.changing(tx, caseId);
    const removed = await casesDb(tx)
      .deleteFrom('cases.document')
      .where('id', '=', documentId)
      .where('case_id', '=', caseId)
      .returning(['id', 'kind'])
      .executeTakeFirst();
    if (removed === undefined) throw notFound();
    await record(context, 'cases.case.document_removed', caseId, {
      'cases.document.id': { before: removed.id },
      'cases.document.kind': { before: removed.kind },
    });
    return undefined;
  }

  return {
    addCaseNote,
    addCaseGoal,
    updateCaseGoal,
    addCaseAction,
    updateCaseAction,
    addCaseAppointment,
    updateCaseAppointment,
    addCaseFlag,
    updateCaseFlag,
    endCaseFlag,
    startCaseAssessment,
    saveCaseAssessment,
    mayUpload,
    addCaseDocument,
    removeCaseDocument,
  };
}
