// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Equality monitoring for candidates (ADR 0032, ADR 0077), as Grants does it
// for applicants: after they apply, under their own consent, apart from the
// application, and answered once. Withdrawing deletes the answers. Nothing
// here is ever read for staff. What an organisation learns is counts in
// Reporting, over every job of a year that has ended, under the same rule
// that holds back a small group.

import { projectedAnswers } from '@pixel-scientists/domain/api';
import {
  cleanAnswers,
  monitoringQuestions,
  validateAnswers,
  type Answers,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { messages } from '@pixel-scientists/domain/platform';

import type { EqualityAnswer, EqualityInput, EqualityQuestions } from '../contracts/index.ts';
import {
  helpers,
  iso,
  peopleDb,
  tenant,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { ownCandidate } from './own.ts';
import { readRules } from './settings.ts';
import { readVacancies } from './vacancies.ts';

/** The privacy notice every organisation shows until its own is served, the same one Grants shows. */
export const PRIVACY_NOTICE_VERSION = '1.0';

export interface MonitoringParams {
  readonly params: { readonly candidateId: string };
}

/** The platform's own questions for the ids, as one form. An id that has left the set is not asked. */
function asForm(ids: readonly string[]): FormDefinition | null {
  const fields = ids.flatMap((id) => monitoringQuestions.get(id) ?? []);
  return fields.length === 0
    ? null
    : {
        sections: [{ id: 's_monitoring', title: 'Equality monitoring', conditions: [], fields }],
      };
}

const column = (name: string) => `people.monitoring_response.${name}`;

export function monitoringHandlers(deps: PeopleDependencies) {
  const { refuse } = helpers(deps);
  const own = ownCandidate(deps);

  /** The questions asked now, or a 404 where the organisation asks none. */
  async function asked(tx: Tx): Promise<{ ids: string[]; definition: FormDefinition }> {
    const ids = ((await readRules(tx))?.monitoring_questions ?? []).filter((id) =>
      monitoringQuestions.has(id),
    );
    const definition = asForm(ids);
    if (definition === null) throw deps.notFound();
    return { ids, definition };
  }

  /** Until the shortlisting is over, so that an answer cannot be tied to what came of it. */
  async function isOpen(
    tx: Tx,
    row: { readonly vacancy_id: string; readonly ended_at: Date | null },
  ): Promise<boolean> {
    const vacancy = (await readVacancies(tx, [row.vacancy_id])).get(row.vacancy_id);
    return row.ended_at === null && vacancy?.sift_finished_at === null;
  }

  async function getEqualityQuestions({
    tx,
    context,
    input,
  }: Args<MonitoringParams>): Promise<EqualityQuestions> {
    const row = await own(tx, context, input.params.candidateId);
    const { definition } = await asked(tx);
    return {
      definition,
      privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
      open: await isOpen(tx, row),
    };
  }

  async function read(tx: Tx, candidateId: string): Promise<EqualityAnswer['response']> {
    const row = await peopleDb(tx)
      .selectFrom('people.monitoring_response')
      .select(['questions', 'answers', 'privacy_notice_version', 'consent_given_at'])
      .where('candidate_id', '=', candidateId)
      .executeTakeFirst();
    const definition = row === undefined ? null : asForm(row.questions);
    if (row === undefined || definition === null) return null;
    return {
      definition,
      answers: projectedAnswers(definition, row.answers as Answers, 'applicant'),
      privacyNoticeVersion: row.privacy_notice_version,
      consentGivenAt: iso(row.consent_given_at),
    };
  }

  async function getMyEqualityAnswers({
    tx,
    context,
    input,
  }: Args<MonitoringParams>): Promise<EqualityAnswer> {
    const { id } = await own(tx, context, input.params.candidateId);
    const response = await read(tx, id);
    if (response !== null) {
      await context.audit.read({ action: 'people.monitoring.read', entityId: id });
    }
    return { response };
  }

  async function saveMyEqualityAnswers({
    tx,
    context,
    input,
  }: Args<MonitoringParams & { body: EqualityInput }>): Promise<EqualityAnswer> {
    const { body } = input;
    const row = await own(tx, context, input.params.candidateId);
    const { ids, definition } = await asked(tx);
    if (body.questions.join() !== ids.join()) throw refuse('questionsChanged');
    if (body.privacyNoticeVersion !== PRIVACY_NOTICE_VERSION) throw refuse('privacyNotice');
    if (!(await isOpen(tx, row))) throw refuse('monitoringClosed');
    const cleaned = cleanAnswers(definition, body.answers);
    const problems = validateAnswers(definition, cleaned, 'submit');
    if (problems.length > 0) throw deps.refuse(400, messages.fixFields, problems);
    const saved = await peopleDb(tx)
      .insertInto('people.monitoring_response')
      .values((eb) => ({
        tenant_id: tenant(eb),
        vacancy_id: row.vacancy_id,
        candidate_id: row.id,
        questions: ids,
        answers: JSON.stringify(cleaned),
        privacy_notice_version: PRIVACY_NOTICE_VERSION,
      }))
      .onConflict((conflict) => conflict.doNothing())
      .returning('id')
      .executeTakeFirst();
    if (saved === undefined) throw refuse('monitoringAnswered');
    await record(context, 'people.monitoring.saved', row.id, {
      [column('id')]: { before: null, after: saved.id },
      [column('privacy_notice_version')]: { before: null, after: PRIVACY_NOTICE_VERSION },
    });
    return { response: await read(tx, row.id) };
  }

  /** The event names the candidate and says nothing of what was answered. */
  const record = (
    context: PeopleContext,
    action: 'people.monitoring.saved' | 'people.monitoring.withdrawn',
    entityId: string,
    changes: Record<string, { before: string | null; after: string | null }>,
  ) => context.audit.record({ action, entityId, changes });

  /** Withdrawing consent deletes the answers, whenever they are asked to. */
  async function withdrawMyEqualityAnswers({
    tx,
    context,
    input,
  }: Args<MonitoringParams>): Promise<undefined> {
    const { id } = await own(tx, context, input.params.candidateId);
    const removed = await peopleDb(tx)
      .deleteFrom('people.monitoring_response')
      .where('candidate_id', '=', id)
      .returning(['id', 'privacy_notice_version'])
      .executeTakeFirst();
    if (removed === undefined) throw deps.notFound();
    await record(context, 'people.monitoring.withdrawn', id, {
      [column('id')]: { before: removed.id, after: null },
      [column('privacy_notice_version')]: { before: removed.privacy_notice_version, after: null },
    });
    return undefined;
  }

  return {
    getEqualityQuestions,
    getMyEqualityAnswers,
    saveMyEqualityAnswers,
    withdrawMyEqualityAnswers,
  };
}
