// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The spread of scores (ADR 0004), for staff. Only submitted reviews count,
// and only on submissions still submitted: a withdrawn one has no spread.
// A conflicted assignment is no reviewer, so it counts toward nothing.

import { getReviewerWorkload as workloadRoute } from '../../contracts/index.ts';
import type { ScoreSpread, SpreadRow, SubmissionScores } from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { readCriteria, readQuestions } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import type { AssessmentArgs, AssessmentDependencies } from './context.ts';
import { namesOf } from './names.ts';
import { assessmentDb } from './tables.ts';
import { shown, spreadOf, weightedTotal } from './totals.ts';
import { withheldFrom } from './withheld.ts';
import { reviewerWorkload } from './workload.ts';

const getReviewerWorkloadQuery = workloadRoute.query;

/** The weighted total, in unrounded hundredths, of each given assignment's scores. */
async function totalsOf(tx: Tx, assignmentIds: readonly string[]): Promise<Map<string, number>> {
  if (assignmentIds.length === 0) return new Map();
  const rows = await assessmentDb(tx)
    .selectFrom('grants.score as s')
    .innerJoin('grants.rubric_criterion as c', 'c.id', 's.criterion_id')
    .select(['s.assignment_id', 's.score', 'c.weight'])
    .where('s.assignment_id', 'in', assignmentIds)
    .execute();
  const byAssignment = new Map<string, { weight: number; score: number }[]>();
  for (const { assignment_id, ...scored } of rows) {
    byAssignment.set(assignment_id, [...(byAssignment.get(assignment_id) ?? []), scored]);
  }
  return new Map([...byAssignment].map(([id, scores]) => [id, weightedTotal(scores)]));
}

export function spreadHandlers(deps: AssessmentDependencies) {
  async function getScoreSpread({
    tx,
    context,
    input,
  }: AssessmentArgs<{ params: { roundId: string } }>): Promise<ScoreSpread> {
    const { roundId } = input.params;
    const db = assessmentDb(tx);
    const round = await db
      .selectFrom('grants.round')
      .select('id')
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();

    const assignments = await db
      .selectFrom('grants.assignment as a')
      .innerJoin('grants.application as p', 'p.id', 'a.application_id')
      .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
      .select([
        'a.id',
        'a.application_id',
        'a.status',
        // The applicant: the organisation, or the person for an individual's application (#209).
        (eb) => eb.fn.coalesce('p.organisation_id', 'p.applicant_person_id').as('organisation_id'),
        's.id as stage_id',
        's.name as stage_name',
        's.position',
      ])
      .where('a.round_id', '=', roundId)
      .where('p.status', '=', 'submitted')
      .execute();
    const totals = await totalsOf(
      tx,
      assignments.filter((row) => row.status === 'submitted').map((row) => row.id),
    );
    const organisations = new Map(
      [
        ...(await applicantNames(
          tx,
          assignments.map((row) => row.organisation_id),
        )),
      ].map(([id, name]) => [id, { id, name }]),
    );

    // One row for each submission at each stage that has an assignment.
    const groups = new Map<string, typeof assignments>();
    for (const row of assignments) {
      const key = `${row.application_id}:${row.stage_id}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    const name = (group: typeof assignments) =>
      organisations.get(group[0]?.organisation_id ?? '')?.name ?? '';
    const ordered = [...groups.values()].sort(
      (a, b) =>
        name(a).localeCompare(name(b)) ||
        (a[0]?.application_id ?? '').localeCompare(b[0]?.application_id ?? '') ||
        (a[0]?.position ?? 0) - (b[0]?.position ?? 0),
    );
    const kept = await withheldFrom(tx, context.membership.id);
    const rows: SpreadRow[] = [];
    for (const group of ordered) {
      const [first] = group;
      const organisation = organisations.get(first?.organisation_id ?? '');
      if (first === undefined || organisation === undefined) continue;
      const done = group.filter((row) => row.status === 'submitted');
      const withheld = kept.at(first.application_id, first.stage_id);
      rows.push({
        submissionId: first.application_id,
        organisation,
        stage: { id: first.stage_id, name: first.stage_name },
        assigned: group.filter((row) => row.status !== 'conflicted').length,
        submitted: done.length,
        ...spreadOf(withheld !== undefined ? [] : done.flatMap((row) => totals.get(row.id) ?? [])),
        ...(withheld === undefined ? {} : { withheld }),
      });
    }
    return { submissions: rows };
  }

  async function getSubmissionScores({
    tx,
    context,
    input,
  }: AssessmentArgs<{ params: { submissionId: string } }>): Promise<SubmissionScores> {
    const { submissionId } = input.params;
    const db = assessmentDb(tx);
    const submission = await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (submission === undefined) throw deps.notFound();

    const submitted = await db
      .selectFrom('grants.assignment as a')
      .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
      .select([
        'a.id',
        'a.reviewer_membership_id',
        'a.submitted_at',
        's.id as stage_id',
        's.name as stage_name',
        's.position',
      ])
      .where('a.application_id', '=', submissionId)
      .where('a.status', '=', 'submitted')
      .orderBy('s.position')
      .orderBy('a.submitted_at')
      .orderBy('a.id')
      .execute();
    const kept = await withheldFrom(tx, context.membership.id);
    const reviews = submitted.filter(
      (review) => kept.at(submissionId, review.stage_id) === undefined,
    );
    const withheld = [...new Set(submitted.map((review) => review.stage_id))].flatMap((stageId) => {
      const because = kept.at(submissionId, stageId);
      return because === undefined ? [] : [{ stageId, because }];
    });
    const ids = reviews.map((review) => review.id);
    const scores =
      ids.length === 0
        ? []
        : await db
            .selectFrom('grants.score')
            .select(['assignment_id', 'criterion_id', 'score', 'comment'])
            .where('assignment_id', 'in', ids)
            .execute();
    const answers =
      ids.length === 0
        ? []
        : await db
            .selectFrom('grants.review_answer')
            .select(['assignment_id', 'question_id', 'answer'])
            .where('assignment_id', 'in', ids)
            .execute();
    const totals = await totalsOf(tx, ids);
    const names = await namesOf(
      tx,
      reviews.map((review) => review.reviewer_membership_id),
    );
    const stageIds = [...new Set(reviews.map((review) => review.stage_id))];
    const criteria = await readCriteria(tx, stageIds);
    const questions = await readQuestions(tx, stageIds);

    return {
      ...(withheld.length === 0 ? {} : { withheld }),
      stages: stageIds.map((stageId) => {
        const stageCriteria = criteria.get(stageId) ?? [];
        const here = reviews.filter((review) => review.stage_id === stageId);
        return {
          stage: { id: stageId, name: here[0]?.stage_name ?? '' },
          criteria: stageCriteria,
          questions: questions.get(stageId) ?? [],
          range: spreadOf(here.flatMap((review) => totals.get(review.id) ?? [])).range,
          reviews: here.map((review) => ({
            assignmentId: review.id,
            reviewer: {
              membershipId: review.reviewer_membership_id,
              name: names.get(review.reviewer_membership_id) ?? null,
            },
            submittedAt: (review.submitted_at ?? new Date(0)).toISOString(),
            weightedTotal: shown(totals.get(review.id) ?? 0),
            scores: stageCriteria.flatMap((criterion) => {
              const saved = scores.find(
                (row) => row.assignment_id === review.id && row.criterion_id === criterion.id,
              );
              return saved === undefined
                ? []
                : [{ criterionId: criterion.id, score: saved.score, comment: saved.comment }];
            }),
            replies: (questions.get(stageId) ?? []).flatMap((question) => {
              const saved = answers.find(
                (row) => row.assignment_id === review.id && row.question_id === question.id,
              );
              return saved === undefined ? [] : [{ questionId: question.id, text: saved.answer }];
            }),
          })),
        };
      }),
    };
  }

  async function getReviewerWorkload({ tx, context, input }: AssessmentArgs<{ query: unknown }>) {
    const query = getReviewerWorkloadQuery.safeParse(input.query);
    if (!query.success) throw deps.notFound();
    return reviewerWorkload(tx, query.data, await withheldFrom(tx, context.membership.id));
  }

  return { getScoreSpread, getSubmissionScores, getReviewerWorkload };
}
