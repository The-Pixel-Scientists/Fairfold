// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reviewer's routes (ADR 0004). Every one reaches an assignment of the
// caller's own that is not conflicted, on a submission still submitted, and
// anything else is a 404 as if it did not exist; the scope rule checks that
// and each handler checks it again in its own query. Answers are the
// reviewer's own, built here from the blind projection: no organisation,
// person, other reviewer, other score or decision is read for them.

import { projectedAnswers } from '@pixel-scientists/domain/api';

import type {
  Review,
  ReviewList,
  ReviewScores,
  ReviewStatus,
  ReviewSummary,
  ScoresInput,
} from '../../contracts/index.ts';
import { answersChangedAt, submittedAnswers } from '../applications/kept.ts';
import { definitionOf } from '../forms/read.ts';
import { readCriteria, readQuestions, reviewKindNames } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import { blindDefinition } from './blind.ts';
import type { AssessmentArgs, AssessmentDependencies } from './context.ts';
import { rubricMark } from './fingerprint.ts';
import {
  replyProblems,
  scoreProblems,
  scoringRefusals,
  writeReplies,
  writeScores,
} from './scoring.ts';
import { assessmentDb } from './tables.ts';

export const reviewRefusals = {
  submitted: 'You have submitted this review, so you cannot declare a conflict now.',
  decided:
    'The applicant has been told the decision, so this review is closed. Nothing more can be saved or submitted.',
  noQuestions: 'This application has no questions for reviewers to read, so it cannot be reviewed.',
  scores: 'Check the scores and try again.',
  rubric:
    'The criteria changed after you opened this review. Reload the page and check each score against what it says now.',
} as const;

const column = (name: string) => `grants.assignment.${name}`;

/**
 * When a review's scores were last saved (ADR 0089). The round is held
 * before the assignment, as the save holds them, and a rubric's change then
 * waits for it.
 */
export async function reviewScoresChange(
  tx: Tx,
  { assignmentId = '' }: Readonly<Record<string, string>>,
): Promise<Date | null> {
  const db = assessmentDb(tx);
  const found = await db
    .selectFrom('grants.assignment')
    .select('round_id')
    .where('id', '=', assignmentId)
    .executeTakeFirst();
  if (found === undefined) return null;
  await db
    .selectFrom('grants.round')
    .select('id')
    .where('id', '=', found.round_id)
    .forShare()
    .execute();
  const row = await db
    .selectFrom('grants.assignment')
    .select('updated_at')
    .where('id', '=', assignmentId)
    .forUpdate()
    .executeTakeFirst();
  return row?.updated_at ?? null;
}

type ReviewParams = { readonly params: { readonly assignmentId: string } };

/** The caller's reviewable assignments with their programme, round and stage. */
function reviewRows(tx: Tx, membershipId: string) {
  return assessmentDb(tx)
    .selectFrom('grants.assignment as a')
    .innerJoin('grants.application as ap', 'ap.id', 'a.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
    .leftJoin('grants.decision as d', (join) =>
      join.onRef('d.application_id', '=', 'ap.id').on('d.released_at', 'is not', null),
    )
    .select([
      'a.id',
      'a.application_id',
      'a.stage_id',
      'a.status',
      'a.created_at',
      'a.submitted_at',
      'a.updated_at',
      'd.released_at as decided_at',
      'p.id as programme_id',
      'p.title as programme_title',
      'r.id as round_id',
      'r.title as round_title',
      's.name as stage_name',
      's.review_kind',
      (eb) => eb.cast<string | null>('s.reviews_due_on', 'text').as('reviews_due_on'),
    ])
    .where('a.reviewer_membership_id', '=', membershipId)
    .where('a.status', '<>', 'conflicted')
    .where('ap.status', '=', 'submitted');
}

type ReviewRow = Awaited<ReturnType<ReturnType<typeof reviewRows>['execute']>>[number];

async function summaries(tx: Tx, rows: readonly ReviewRow[]): Promise<ReviewSummary[]> {
  if (rows.length === 0) return [];
  const db = assessmentDb(tx);
  const scored = await db
    .selectFrom('grants.score')
    .select(['assignment_id', (eb) => eb.fn.countAll<string>().as('scored')])
    .where(
      'assignment_id',
      'in',
      rows.map((row) => row.id),
    )
    .groupBy('assignment_id')
    .execute();
  const criteria = await readCriteria(tx, [...new Set(rows.map((row) => row.stage_id))]);
  const names = await reviewKindNames(tx);
  const scoredBy = new Map(scored.map((row) => [row.assignment_id, Number(row.scored)]));
  return rows.map((row) => ({
    id: row.id,
    applicationId: row.application_id,
    programme: { id: row.programme_id, title: row.programme_title },
    round: { id: row.round_id, title: row.round_title },
    stage: {
      id: row.stage_id,
      name: row.stage_name,
      reviewKind: row.review_kind,
      reviewKindName: names.get(row.review_kind) ?? null,
      reviewsDueOn: row.reviews_due_on,
    },
    // The query leaves out conflicted assignments.
    status: row.status as ReviewStatus,
    progress: { scored: scoredBy.get(row.id) ?? 0, total: criteria.get(row.stage_id)?.length ?? 0 },
    assignedAt: row.created_at.toISOString(),
    submittedAt: row.submitted_at?.toISOString() ?? null,
  }));
}

export function reviewHandlers(deps: AssessmentDependencies) {
  /** The caller's review, locked for the rest of the request when asked, or a 404. */
  async function findReview(tx: Tx, assignmentId: string, membershipId: string, lock = false) {
    const query = reviewRows(tx, membershipId).where('a.id', '=', assignmentId);
    const row = await (lock ? query.forUpdate('a') : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function summaryOf(tx: Tx, row: ReviewRow): Promise<ReviewSummary> {
    const [summary] = await summaries(tx, [row]);
    if (summary === undefined) throw deps.notFound();
    return summary;
  }

  async function listReviews({ tx, context }: AssessmentArgs<unknown>): Promise<ReviewList> {
    // One still open when the applicant was told the decision is no longer work for anyone.
    const rows = await reviewRows(tx, context.membership.id)
      .where((eb) => eb.or([eb('a.status', '=', 'submitted'), eb('d.id', 'is', null)]))
      .orderBy('a.created_at')
      .orderBy('a.id')
      .execute();
    return { reviews: await summaries(tx, rows) };
  }

  async function getReview({ tx, context, input }: AssessmentArgs<ReviewParams>): Promise<Review> {
    const row = await findReview(tx, input.params.assignmentId, context.membership.id);
    const application = await assessmentDb(tx)
      .selectFrom('grants.application as ap')
      .innerJoin('grants.form_version as f', 'f.id', 'ap.form_version_id')
      .select(['ap.answers', 'f.definition'])
      .where('ap.id', '=', row.application_id)
      .executeTakeFirst();
    const definition = definitionOf(application?.definition ?? null);
    if (application === undefined || definition === null) throw deps.notFound();
    const form = blindDefinition(definition);
    if (form === null) throw deps.refuse(409, reviewRefusals.noQuestions);

    const criteria = (await readCriteria(tx, [row.stage_id])).get(row.stage_id) ?? [];
    const saved = await assessmentDb(tx)
      .selectFrom('grants.score')
      .select(['criterion_id', 'score', 'comment', 'updated_at'])
      .where('assignment_id', '=', row.id)
      .execute();
    const questions = (await readQuestions(tx, [row.stage_id])).get(row.stage_id) ?? [];
    const answered = await assessmentDb(tx)
      .selectFrom('grants.review_answer')
      .select(['question_id', 'answer'])
      .where('assignment_id', '=', row.id)
      .execute();
    const changed = row.status === 'assigned' ? await changedSince(tx, row.id) : [];
    // A score saved and not submitted was given for the answers it was saved beside.
    const scoredAt =
      row.submitted_at ??
      saved.reduce<Date | null>(
        (first, { updated_at: at }) => (first === null || at < first ? at : first),
        null,
      );
    const answeredAt = (await answersChangedAt(tx, [row.application_id])).get(row.application_id);
    await context.audit.read({
      action: 'grants.application.viewed',
      entityId: row.application_id,
    });
    return {
      ...(await summaryOf(tx, row)),
      form: { definition: form },
      answers: projectedAnswers(
        definition,
        await submittedAnswers(tx, row.application_id, application.answers),
        'blind_reviewer',
      ),
      criteria,
      scores: criteria.flatMap((criterion) => {
        const score = saved.find((s) => s.criterion_id === criterion.id);
        return score === undefined
          ? []
          : [{ criterionId: criterion.id, score: score.score, comment: score.comment }];
      }),
      questions,
      rubric: rubricMark(criteria, questions),
      ...(row.status === 'assigned' && row.decided_at !== null ? { closed: true } : {}),
      ...(changed.length === 0 ? {} : { changedSince: changed }),
      ...(scoredAt !== null && answeredAt !== undefined && answeredAt > scoredAt
        ? { answersChangedAt: answeredAt.toISOString() }
        : {}),
      replies: questions.flatMap((question) => {
        const reply = answered.find((a) => a.question_id === question.id);
        return reply === undefined ? [] : [{ questionId: question.id, text: reply.answer }];
      }),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /**
   * Declares a conflict on the caller's assignment. The submission is locked
   * before the assignment, as assigning does, so no assignment is made for
   * this reviewer at another stage while the declaration is made.
   */
  async function declareConflict({
    tx,
    context,
    input,
  }: AssessmentArgs<ReviewParams>): Promise<undefined> {
    const { assignmentId } = input.params;
    const actor = context.membership.id;
    const db = assessmentDb(tx);
    const row = await findReview(tx, assignmentId, actor);
    await db
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', row.application_id)
      .forUpdate()
      .execute();
    const locked = await findReview(tx, assignmentId, actor, true);
    if (locked.status !== 'assigned') throw deps.refuse(409, reviewRefusals.submitted);

    // Draft scores, comments and answers of a reviewer who has withdrawn from the review are not kept.
    await db.deleteFrom('grants.score').where('assignment_id', '=', assignmentId).execute();
    await db.deleteFrom('grants.review_answer').where('assignment_id', '=', assignmentId).execute();
    await db
      .updateTable('grants.assignment')
      .set({ status: 'conflicted', updated_by: actor })
      .where('id', '=', assignmentId)
      .execute();
    await db
      .insertInto('grants.conflict_declaration')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        assignment_id: assignmentId,
        declared_by: actor,
      }))
      .execute();
    await context.audit.record({
      action: 'grants.assignment.conflict_declared',
      entityId: assignmentId,
      changes: { [column('status')]: { before: 'assigned', after: 'conflicted' } },
    });
    return undefined;
  }

  /** The caller's open review with the scores checked against its rubric, locked. */
  async function openReview(
    tx: Tx,
    { params, body }: { params: { assignmentId: string }; body: ScoresInput },
    actor: string,
    complete: boolean,
  ) {
    // A rubric's scoring stops changing at the first score saved (ADR 0128). Changing one holds the
    // round, so this waits for a change under way and then reads the rubric it left. The round
    // comes before the assignment, the order in which removing a stage takes them.
    const { round_id } = await findReview(tx, params.assignmentId, actor);
    await assessmentDb(tx)
      .selectFrom('grants.round')
      .select('id')
      .where('id', '=', round_id)
      .forShare()
      .execute();
    const row = await findReview(tx, params.assignmentId, actor, true);
    if (row.status !== 'assigned') throw deps.refuse(409, scoringRefusals.closed);
    if (row.decided_at !== null) throw deps.refuse(409, reviewRefusals.decided);
    const criteria = (await readCriteria(tx, [row.stage_id])).get(row.stage_id) ?? [];
    const questions = (await readQuestions(tx, [row.stage_id])).get(row.stage_id) ?? [];
    // Once this review has a score saved, only wording can have changed since it was opened. That
    // is said on submitting, and not on a save, which would keep back what they have typed.
    if (
      body.rubric !== undefined &&
      body.rubric !== rubricMark(criteria, questions) &&
      (complete || (body.scores.length > 0 && !(await hasScores(tx, row.id))))
    ) {
      throw deps.refuse(409, reviewRefusals.rubric);
    }
    // Answers left out of a submission are the ones already saved.
    const replies = body.replies ?? (await savedReplies(tx, row.id));
    const problems = [
      ...scoreProblems(criteria, body.scores, complete),
      ...replyProblems(questions, replies, complete),
    ];
    if (problems.length > 0) throw deps.refuse(400, reviewRefusals.scores, problems);
    return { row, criteria, questions, replies };
  }

  /** The criteria and questions edited since the review's score or answer on them was last given (#965). */
  async function changedSince(tx: Tx, assignmentId: string): Promise<string[]> {
    const db = assessmentDb(tx);
    const criteria = await db
      .selectFrom('grants.score as s')
      .innerJoin('grants.rubric_criterion as c', 'c.id', 's.criterion_id')
      .select('c.id')
      .where('s.assignment_id', '=', assignmentId)
      .whereRef('c.updated_at', '>', 's.updated_at')
      .execute();
    const questions = await db
      .selectFrom('grants.review_answer as a')
      .innerJoin('grants.review_question as q', 'q.id', 'a.question_id')
      .select('q.id')
      .where('a.assignment_id', '=', assignmentId)
      .whereRef('q.updated_at', '>', 'a.updated_at')
      .execute();
    return [...criteria, ...questions].map(({ id }) => id);
  }

  async function hasScores(tx: Tx, assignmentId: string): Promise<boolean> {
    const saved = await assessmentDb(tx)
      .selectFrom('grants.score')
      .select('id')
      .where('assignment_id', '=', assignmentId)
      .limit(1)
      .executeTakeFirst();
    return saved !== undefined;
  }

  async function savedReplies(tx: Tx, assignmentId: string) {
    const rows = await assessmentDb(tx)
      .selectFrom('grants.review_answer')
      .select(['question_id', 'answer'])
      .where('assignment_id', '=', assignmentId)
      .execute();
    return rows.map((row) => ({ questionId: row.question_id, text: row.answer }));
  }

  const savedScores = (criteria: readonly { id: string }[], scores: ScoresInput['scores']) =>
    criteria.flatMap(({ id }) => scores.filter((score) => score.criterionId === id));

  async function saveReviewScores({
    tx,
    context,
    input,
  }: AssessmentArgs<ReviewParams & { body: ScoresInput }>): Promise<ReviewScores> {
    const { row, criteria, questions, replies } = await openReview(
      tx,
      input,
      context.membership.id,
      false,
    );
    const assignment = { id: row.id, stage_id: row.stage_id };
    await writeScores(tx, assignment, context.membership.id, input.body.scores);
    if (input.body.replies !== undefined) {
      await writeReplies(tx, assignment, context.membership.id, input.body.replies);
    }
    // A score taken away leaves no row with a time, so the assignment says when they were last saved.
    const { updated_at: savedAt } = await assessmentDb(tx)
      .updateTable('grants.assignment')
      .set({ updated_by: context.membership.id })
      .where('id', '=', row.id)
      .returning('updated_at')
      .executeTakeFirstOrThrow();
    return {
      scores: savedScores(criteria, input.body.scores),
      replies: questions.flatMap(({ id }) =>
        replies.filter((reply) => reply.questionId === id && reply.text.trim() !== ''),
      ),
      rubric: rubricMark(criteria, questions),
      updatedAt: savedAt.toISOString(),
    };
  }

  async function submitReview({
    tx,
    context,
    input,
  }: AssessmentArgs<ReviewParams & { body: ScoresInput }>): Promise<ReviewSummary> {
    const actor = context.membership.id;
    const { row } = await openReview(tx, input, actor, true);
    const db = assessmentDb(tx);
    const assignment = { id: row.id, stage_id: row.stage_id };
    await writeScores(tx, assignment, actor, input.body.scores);
    if (input.body.replies !== undefined) {
      await writeReplies(tx, assignment, actor, input.body.replies);
    }
    await db
      .updateTable('grants.assignment')
      .set({ status: 'submitted', updated_by: actor })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.review.submitted',
      entityId: row.id,
      changes: { [column('status')]: { before: 'assigned', after: 'submitted' } },
    });
    return summaryOf(tx, await findReview(tx, row.id, actor));
  }

  return { listReviews, getReview, declareConflict, saveReviewScores, submitReview };
}
