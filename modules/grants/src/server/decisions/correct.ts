// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Correcting the feedback on a released decision (ADR 0115, migration 0587).
// What it said before is kept with who changed it, when and why, and the
// database refuses a change with no such record. The outcome, the amount and
// the reasons stay as they were released, and nobody is emailed.

import { partiesGone } from '@pixel-scientists/party/server';

import type {
  Decision,
  FeedbackCorrectionInput,
  FeedbackCorrections,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import type { DecisionArgs, DecisionDependencies } from './context.ts';
import { readDecision } from './read.ts';
import { nothingSaid, saidOf } from './reasons.ts';
import { decisionsDb } from './tables.ts';

const refusals = {
  unreleased: 'This decision has not been released, so change it with Change decision.',
  same: 'This is what the feedback says already. Change it first.',
  erased: 'This applicant’s details have been erased, so no feedback can be written about them.',
} as const;

type OfSubmission = { params: { submissionId: string } };

export function correctionHandlers(deps: Pick<DecisionDependencies, 'refuse' | 'notFound'>) {
  async function correctFeedback({
    tx,
    context,
    input,
  }: DecisionArgs<OfSubmission & { body: FeedbackCorrectionInput }>): Promise<Decision> {
    const { submissionId } = input.params;
    const { feedback, why } = input.body;
    const db = decisionsDb(tx);
    // The application, as recording a decision does: a released decision cannot be locked itself.
    await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', submissionId)
      .forUpdate()
      .execute();
    const decision = await db
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .select(['d.id', 'd.released_at', 'a.applicant_person_id'])
      .where('d.application_id', '=', submissionId)
      .executeTakeFirst();
    if (decision === undefined) throw deps.notFound();
    if (decision.released_at === null) throw deps.refuse(409, refusals.unreleased);
    if ((await partiesGone(tx, [decision.applicant_person_id])).size > 0) {
      throw deps.refuse(409, refusals.erased);
    }
    const said = (await saidOf(tx, [decision.id])).get(decision.id);
    if ((said ?? nothingSaid).feedback === feedback) {
      throw deps.refuse(400, refusals.same, [{ field: 'body.feedback', message: refusals.same }]);
    }
    const actor = context.membership.id;
    const own = { decision_id: decision.id } as const;
    // First, since it takes the words as they stand and lets them change.
    await db
      .insertInto('grants.feedback_correction')
      .values((eb) => ({
        ...own,
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        why,
        corrected_by: actor,
      }))
      .execute();
    // One or the other: an upsert would ask the database to check an insert that is not made.
    await (
      said === undefined
        ? db.insertInto('grants.decision_feedback').values((eb) => ({
            ...own,
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            reasons: [],
            feedback,
            created_by: actor,
            updated_by: actor,
          }))
        : db
            .updateTable('grants.decision_feedback')
            .set({ feedback, updated_by: actor })
            .where('decision_id', '=', decision.id)
    ).execute();
    await context.audit.record({
      action: 'grants.decision.feedback_corrected',
      entityId: decision.id,
      changes: { 'grants.decision_feedback.feedback': {} },
    });
    return readDecision(tx, submissionId);
  }

  async function listFeedbackCorrections({
    tx,
    input,
  }: DecisionArgs<OfSubmission>): Promise<FeedbackCorrections> {
    const db = decisionsDb(tx);
    const decision = await db
      .selectFrom('grants.decision')
      .select('id')
      .where('application_id', '=', input.params.submissionId)
      .executeTakeFirst();
    if (decision === undefined) throw deps.notFound();
    const rows = await db
      .selectFrom('grants.feedback_correction')
      .select(['id', 'corrected_at', 'corrected_by', 'why', 'feedback_before'])
      .where('decision_id', '=', decision.id)
      .orderBy('corrected_at', 'desc')
      .execute();
    const names = await namesOf(
      tx,
      rows.map((row) => row.corrected_by),
    );
    return {
      corrections: rows.map((row) => ({
        id: row.id,
        correctedAt: row.corrected_at.toISOString(),
        correctedBy: names.get(row.corrected_by) ?? null,
        why: row.why,
        before: row.feedback_before,
      })),
    };
  }

  return { correctFeedback, listFeedbackCorrections };
}
