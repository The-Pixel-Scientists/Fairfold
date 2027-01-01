// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a vacancy stands: asking for it to be approved, the decision, and
// advertising, closing and cancelling it. Nobody approves what they asked
// for, which the approval engine holds. Finishing the shortlisting fixes
// its scores and tells the panel who the candidates are.

import type {
  DecideVacancy,
  FinishSift,
  PeopleAuditAction,
  Vacancy,
  VacancyStatus,
  VacancyStatusInput,
} from '../contracts/index.ts';
import {
  peopleRefusals,
  shortOfScores,
  VACANCY_STEP,
  VACANCY_WORKFLOW,
} from '../contracts/index.ts';
import {
  helpers,
  peopleDb,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { readCriteria } from './scores.ts';
import { readRules } from './settings.ts';
import { moving, tooFewScores } from './moves.ts';
import {
  takesApplications,
  vacancyHandlers,
  type VacancyParams,
  type VacancyRow,
} from './vacancies.ts';

export function vacancyStatusHandlers(deps: PeopleDependencies) {
  const { refuse, field, now } = helpers(deps);
  const { notApplied, leftToOthers } = moving(deps);
  const { held, toVacancy } = vacancyHandlers(deps);

  async function setStatus(
    tx: Tx,
    context: PeopleContext,
    row: VacancyRow,
    status: VacancyStatus,
    action: PeopleAuditAction,
    more: {
      readonly approval_request_id?: string;
      readonly opened_at?: Date;
      readonly closed_at?: Date | null;
      readonly sift_finished_at?: null;
    } = {},
  ): Promise<void> {
    await peopleDb(tx)
      .updateTable('people.vacancy')
      .set({ ...more, status, updated_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action,
      entityId: row.id,
      changes: { 'people.vacancy.status': { before: row.status, after: status } },
    });
  }

  async function askVacancyApproval({ tx, context, input }: Args<VacancyParams>): Promise<Vacancy> {
    const row = await held(tx, input.params.vacancyId);
    const rules = await readRules(tx);
    if (row.status !== 'draft' || rules?.needs_approval !== true) throw refuse('vacancyChanged');
    if (row.business_case === '') throw refuse('needsCase');
    const requestId = await context.workflow.request({
      definitionKey: VACANCY_WORKFLOW,
      stepId: VACANCY_STEP,
    });
    await setStatus(tx, context, row, 'asked', 'people.vacancy.asked', {
      approval_request_id: requestId,
    });
    return toVacancy(tx, context, row.id);
  }

  async function takeBackVacancyApproval({
    tx,
    context,
    input,
  }: Args<VacancyParams>): Promise<Vacancy> {
    const row = await held(tx, input.params.vacancyId);
    if (row.status !== 'asked' || row.approval_request_id === null) throw refuse('vacancyChanged');
    await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
    await setStatus(tx, context, row, 'draft', 'people.vacancy.taken_back');
    return toVacancy(tx, context, row.id);
  }

  async function decideVacancy({
    tx,
    context,
    input,
  }: Args<VacancyParams & { body: DecideVacancy }>): Promise<Vacancy> {
    const row = await held(tx, input.params.vacancyId);
    if (row.status !== 'asked' || row.approval_request_id === null) throw refuse('vacancyChanged');
    const decided = await context.workflow.decide(
      row.approval_request_id,
      input.body.outcome === 'approve'
        ? { outcome: 'approve' }
        : { outcome: 'reject', reasonCode: 'other' },
    );
    if (decided.status === 'approved') {
      await setStatus(tx, context, row, 'approved', 'people.vacancy.approved');
    }
    if (decided.status === 'rejected') {
      await setStatus(tx, context, row, 'draft', 'people.vacancy.refused');
    }
    return toVacancy(tx, context, row.id);
  }

  /** What stands in the way of advertising a job, thrown where it is first found. */
  async function readyToOpen(tx: Tx, row: VacancyRow): Promise<void> {
    if (row.status === 'draft' && (await readRules(tx))?.needs_approval !== false) {
      throw refuse('needsApproval');
    }
    if (row.summary === '') throw refuse('notReady');
    const criteria = (await readCriteria(tx, [row.id])).get(row.id) ?? [];
    if (!criteria.some((criterion) => criterion.at_sift)) throw refuse('noCriteria');
    if (row.closes_at !== null && row.closes_at <= now()) throw refuse('closesPast');
    if (row.form_id !== null && !(await deps.forms.takes(tx, row.form_id))) {
      throw refuse('formNotOpen');
    }
  }

  async function setVacancyStatus({
    tx,
    context,
    input,
  }: Args<VacancyParams & { body: VacancyStatusInput }>): Promise<Vacancy> {
    const { status, goAhead } = input.body;
    const row = await held(tx, input.params.vacancyId);
    if (row.status === 'cancelled') throw refuse('vacancyCancelled');
    if (row.status === status) throw refuse('vacancyChanged');
    await leftToOthers(tx, context, row.id);
    if (status === 'open') {
      if (row.status === 'asked') throw refuse('beingApproved');
      await readyToOpen(tx, row);
      const again = row.sift_finished_at !== null;
      await setStatus(tx, context, row, 'open', 'people.vacancy.opened', {
        opened_at: row.opened_at ?? now(),
        closed_at: null,
        // New candidates have to be shortlisted as fairly as the first ones were.
        ...(again ? { sift_finished_at: null } : {}),
      });
      if (again) {
        await context.audit.record({
          action: 'people.vacancy.sift_reopened',
          entityId: row.id,
        });
      }
    } else if (status === 'closed') {
      if (row.status !== 'open') throw refuse('vacancyChanged');
      await setStatus(tx, context, row, 'closed', 'people.vacancy.closed', { closed_at: now() });
    } else {
      const waiting = await peopleDb(tx)
        .selectFrom('people.candidate')
        .select('id')
        .where('vacancy_id', '=', row.id)
        .where('ended_at', 'is', null)
        .limit(1)
        .executeTakeFirst();
      if (waiting !== undefined && !goAhead) throw field('goAhead', 'notSettled');
      if (row.status === 'asked' && row.approval_request_id !== null) {
        await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
      }
      await setStatus(tx, context, row, 'cancelled', 'people.vacancy.cancelled', {
        closed_at: row.closed_at ?? now(),
      });
    }
    return toVacancy(tx, context, row.id);
  }

  async function finishVacancySift({
    tx,
    context,
    input,
  }: Args<VacancyParams & { body: FinishSift }>): Promise<Vacancy> {
    const row = await held(tx, input.params.vacancyId);
    if (takesApplications(row, now())) throw refuse('siftOpen');
    if (row.opened_at === null || row.status === 'cancelled') throw refuse('noSift');
    if (row.sift_finished_at !== null) throw refuse('siftOver');
    await notApplied(tx, context, [{ vacancy_id: row.id }]);
    const candidates = await peopleDb(tx)
      .selectFrom('people.candidate as c')
      .innerJoin('people.stage as s', 's.id', 'c.stage_id')
      .select(['c.id', 'c.vacancy_id', 's.kind'])
      .where('c.vacancy_id', '=', row.id)
      .execute();
    if (candidates.length === 0) throw refuse('noSift');
    const sifting = candidates.flatMap(({ id, vacancy_id, kind }) =>
      kind === 'sift' ? [{ id, vacancy_id }] : [],
    );
    const short = input.body.goAhead ? 0 : (await tooFewScores(tx, sifting)).length;
    if (short > 0) {
      throw deps.refuse(400, peopleRefusals.notScored, [
        { field: 'body.goAhead', message: shortOfScores(short, sifting.length) },
      ]);
    }
    await peopleDb(tx)
      .updateTable('people.vacancy')
      .set({ sift_finished_at: now(), updated_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({ action: 'people.vacancy.sift_finished', entityId: row.id });
    return toVacancy(tx, context, row.id);
  }

  return {
    askVacancyApproval,
    takeBackVacancyApproval,
    decideVacancy,
    setVacancyStatus,
    finishVacancySift,
  };
}
