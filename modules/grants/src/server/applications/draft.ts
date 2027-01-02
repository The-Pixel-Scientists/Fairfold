// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What saving and checking a draft do, for the applicant's routes and for
// staff acting for the applicant on the alternative route: one set of rules,
// whoever is acting. The acting member is the session's.

import {
  checkEligibility,
  cleanAnswers,
  questionsOf,
  validateAnswers,
  type Answers,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { messages, type FieldProblem } from '@pixel-scientists/domain/platform';

import type { AnswersSaved, Eligibility, SaveAnswersInput } from '../../contracts/index.ts';
import type { ActingContext, ApplicationDependencies } from './context.ts';
import { changedFieldIds, keepSubmitted, noteChanged } from './kept.ts';
import { checkDraft, openForAnswers, refusals, type LockedApplication } from './lock.ts';
import { answersWithFiles } from './read.ts';
import { applicationsDb } from './tables.ts';
import type { Tx } from '../programme/tables.ts';

/** A problem for each answer to a file question, whose files only the server links. */
function fileProblems(definition: FormDefinition, answers: Answers): FieldProblem[] {
  return questionsOf(definition).flatMap((field) =>
    field.type === 'file' && Object.hasOwn(answers, field.id)
      ? [{ field: field.id, message: refusals.fileAnswer }]
      : [],
  );
}

/** Replaces a draft's answers with the cleaned answers, and returns them with the new version. */
export async function saveDraft(
  tx: Tx,
  deps: ApplicationDependencies,
  context: ActingContext,
  application: LockedApplication,
  body: SaveAnswersInput,
): Promise<{ saved: AnswersSaved; answers: Answers }> {
  checkDraft(deps, application, body.basedOn);
  const { definition } = application;
  const answers = cleanAnswers(definition, body.answers);
  const forbidden = fileProblems(definition, answers);
  const problems = forbidden.length > 0 ? forbidden : validateAnswers(definition, answers, 'draft');
  if (problems.length > 0) throw deps.refuse(400, messages.fixFields, problems);

  if (application.inRevision) {
    await keepSubmitted(tx, application);
    await noteChanged(tx, application.id, changedFieldIds(application.answers, answers));
  }
  const saved = await applicationsDb(tx)
    .updateTable('grants.application')
    .set((eb) => ({
      answers: JSON.stringify(answers),
      answers_version: eb('answers_version', '+', 1),
      updated_by: context.membership.id,
    }))
    .where('id', '=', application.id)
    .returning(['answers_version', 'updated_at'])
    .executeTakeFirstOrThrow();
  // The page stops an applicant itself, so the save is where the server first
  // hears of it. An answer changed until it fits is then there for staff to see (#1117).
  const stop = checkEligibility(definition, answers);
  if (application.status === 'draft' && stop.status === 'stopped') {
    const old = application.answers as Answers;
    const before = checkEligibility(definition, old);
    if (
      before.status !== 'stopped' ||
      before.fieldId !== stop.fieldId ||
      old[stop.fieldId] !== answers[stop.fieldId]
    ) {
      await recordCheck(tx, context, application, stop);
    }
  }
  return {
    saved: { answersVersion: saved.answers_version, updatedAt: saved.updated_at.toISOString() },
    answers,
  };
}

/** Records and audits one check of a draft's eligibility answers, and the question that stopped it. */
export async function recordCheck(
  tx: Tx,
  context: ActingContext,
  application: Pick<LockedApplication, 'id' | 'formVersionId'>,
  result: Exclude<Eligibility, { status: 'incomplete' }>,
): Promise<void> {
  const stoppingField = result.status === 'stopped' ? result.fieldId : null;
  await applicationsDb(tx)
    .insertInto('grants.eligibility_result')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      application_id: application.id,
      form_version_id: application.formVersionId,
      outcome: result.status,
      stopping_field_id: stoppingField,
      checked_by: context.membership.id,
    }))
    .execute();
  await context.audit.record({
    action: 'grants.application.eligibility_checked',
    entityId: application.id,
    changes: {
      'grants.eligibility_result.outcome': { before: null, after: result.status },
      'grants.eligibility_result.stopping_field_id': { before: null, after: stoppingField },
    },
  });
}

/** Checks a draft's saved answers, recording and auditing an eligible or stopped result. */
export async function checkDraftEligibility(
  tx: Tx,
  deps: ApplicationDependencies,
  context: ActingContext,
  application: LockedApplication,
): Promise<Eligibility> {
  if (!openForAnswers(application)) throw deps.refuse(409, refusals.notDraft);

  const answers = await answersWithFiles(tx, application.id, application.answers);
  const result = checkEligibility(application.definition, answers);
  if (result.status === 'incomplete') return result;

  const latest = await applicationsDb(tx)
    .selectFrom('grants.eligibility_result')
    .select('stopping_field_id')
    .where('application_id', '=', application.id)
    .orderBy('checked_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  // Saving the answer that stops them has recorded that already.
  if (result.status === 'stopped' && latest?.stopping_field_id === result.fieldId) return result;
  await recordCheck(tx, context, application, result);
  return result;
}
