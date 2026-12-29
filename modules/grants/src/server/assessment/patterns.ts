// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a round's scores compare, and each one allowing for how its reviewer
// marks (ADR 0129). The arithmetic is in even-out.ts; this reads the scores
// it works on. The adjustment is worked out on every read from the reviews
// submitted at the time, and nothing is written.

import type { Criterion, ScorePatterns, StagePatterns } from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { readCriteria } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import type { AssessmentArgs, AssessmentDependencies } from './context.ts';
import {
  evenOut,
  FEWEST_ASSESSORS,
  FEWEST_SHARED,
  type Evened,
  type GivenTotal,
} from './even-out.ts';
import { reviewerRefs } from './names.ts';
import { assessmentDb } from './tables.ts';
import { weightedTotal } from './totals.ts';
import { openReviewsOf } from './withheld.ts';

interface StageScores {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly adjusting: boolean;
  readonly assignments: readonly {
    readonly id: string;
    readonly application: string;
    readonly applicant: string;
    readonly assessor: string;
    readonly submitted: boolean;
  }[];
  /** Submitted reviews with their weighted totals, in hundredths. */
  readonly given: readonly GivenTotal[];
  /** Each submitted review's scores by criterion. */
  readonly scores: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly evened: Evened;
}

/** The round's stages with an assignment that is not conflicted, in order, with their submitted scores. */
async function stageScores(tx: Tx, roundId: string): Promise<StageScores[]> {
  const db = assessmentDb(tx);
  const rows = await db
    .selectFrom('grants.assignment as a')
    .innerJoin('grants.application as p', 'p.id', 'a.application_id')
    .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
    .select((eb) => [
      'a.id',
      'a.application_id',
      'a.reviewer_membership_id',
      'a.status',
      // The applicant: the organisation, or the person for an individual's application (#209).
      eb.fn.coalesce('p.organisation_id', 'p.applicant_person_id').as('applicant_id'),
      's.id as stage_id',
      's.name as stage_name',
      's.position',
      's.adjust_scores',
    ])
    .where('a.round_id', '=', roundId)
    .where('a.status', '<>', 'conflicted')
    .where('p.status', '=', 'submitted')
    .orderBy('s.position')
    .orderBy('a.id')
    .execute();
  const submitted = rows.filter((row) => row.status === 'submitted').map((row) => row.id);
  const saved =
    submitted.length === 0
      ? []
      : await db
          .selectFrom('grants.score as s')
          .innerJoin('grants.rubric_criterion as c', 'c.id', 's.criterion_id')
          .select(['s.assignment_id', 's.criterion_id', 's.score', 'c.weight'])
          .where('s.assignment_id', 'in', submitted)
          .execute();
  const byReview = new Map<string, typeof saved>();
  for (const row of saved) {
    const list = byReview.get(row.assignment_id);
    if (list === undefined) byReview.set(row.assignment_id, [row]);
    else list.push(row);
  }

  const byStage = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byStage.get(row.stage_id);
    if (list === undefined) byStage.set(row.stage_id, [row]);
    else list.push(row);
  }
  return [...byStage].flatMap(([id, here]) => {
    const [first] = here;
    if (first === undefined) return [];
    const given = here.flatMap((row): GivenTotal[] => {
      const scores = byReview.get(row.id);
      return scores === undefined
        ? []
        : [
            {
              id: row.id,
              assessor: row.reviewer_membership_id,
              application: row.application_id,
              total: weightedTotal(scores),
            },
          ];
    });
    return [
      {
        id,
        name: first.stage_name,
        position: first.position,
        adjusting: first.adjust_scores,
        assignments: here.map((row) => ({
          id: row.id,
          application: row.application_id,
          applicant: row.applicant_id,
          assessor: row.reviewer_membership_id,
          submitted: row.status === 'submitted',
        })),
        given,
        scores: new Map(
          given.map((review) => [
            review.id,
            new Map((byReview.get(review.id) ?? []).map((row) => [row.criterion_id, row.score])),
          ]),
        ),
        evened: evenOut(given),
      },
    ];
  });
}

const meanOf = (values: readonly number[]): number | null =>
  values.length === 0
    ? null
    : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

const points = (hundredths: number | null): number | null =>
  hundredths === null ? null : hundredths / 100;

/** What each assessor's totals have taken from them, in hundredths, for those with enough to go on. */
const adjustmentsIn = ({ evened }: StageScores): ReadonlyMap<string, number> =>
  new Map(
    evened.assessors.flatMap(({ assessor, adjustment }) =>
      adjustment === null ? [] : [[assessor, adjustment] as const],
    ),
  );

export interface AdjustedMeans {
  /** Whether any stage of the round uses adjusted scores. */
  readonly adjusting: boolean;
  /** Whether one that does has enough scores for them. */
  readonly enough: boolean;
  /**
   * Each application's mean over its submitted reviews in the round, with
   * those at a stage that uses adjusted scores adjusted and the rest as
   * given. Empty unless `enough`.
   */
  readonly means: ReadonlyMap<string, number>;
}

/** The adjusted means the round's decisions are read with, by application. */
export async function adjustedMeans(tx: Tx, roundId: string): Promise<AdjustedMeans> {
  const chosen = await assessmentDb(tx)
    .selectFrom('grants.stage')
    .select('id')
    .where('round_id', '=', roundId)
    .where('adjust_scores', '=', true)
    .limit(1)
    .executeTakeFirst();
  if (chosen === undefined) return { adjusting: false, enough: false, means: new Map() };
  const stages = await stageScores(tx, roundId);
  const enough = stages.some((stage) => stage.adjusting && stage.evened.enough);
  if (!enough) return { adjusting: true, enough, means: new Map() };
  const totals = new Map<string, number[]>();
  for (const stage of stages) {
    const adjustments: ReadonlyMap<string, number> = stage.adjusting
      ? adjustmentsIn(stage)
      : new Map();
    for (const { application, assessor, total } of stage.given) {
      const list = totals.get(application) ?? [];
      list.push(total - (adjustments.get(assessor) ?? 0));
      totals.set(application, list);
    }
  }
  return {
    adjusting: true,
    enough,
    means: new Map([...totals].map(([id, list]) => [id, (meanOf(list) ?? 0) / 100])),
  };
}

/** The lowest and highest weighted total a rubric can give, on the same rounding as a review's. */
function scaleOf(criteria: readonly Criterion[]) {
  const end = (score: (criterion: Criterion) => number) =>
    weightedTotal(
      criteria.map((criterion) => ({ weight: criterion.weight, score: score(criterion) })),
    ) / 100;
  return { min: end(({ scaleMin }) => scaleMin), max: end(({ scaleMax }) => scaleMax) };
}

export function patternHandlers(deps: AssessmentDependencies) {
  async function getScorePatterns({
    tx,
    context,
    input,
  }: AssessmentArgs<{ params: { roundId: string } }>): Promise<ScorePatterns> {
    const { roundId } = input.params;
    const round = await assessmentDb(tx)
      .selectFrom('grants.round')
      .select('id')
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();

    const stages = await stageScores(tx, roundId);
    const open = await openReviewsOf(tx, context.membership.id);
    const criteria = await readCriteria(
      tx,
      stages.map((stage) => stage.id),
    );
    const names = await applicantNames(
      tx,
      stages.flatMap((stage) => stage.assignments.map(({ applicant }) => applicant)),
    );
    const refs = await reviewerRefs(tx, [
      ...new Set(stages.flatMap((stage) => stage.given.map(({ assessor }) => assessor))),
    ]);

    return {
      stages: stages.map((stage): StagePatterns => {
        const rubric = criteria.get(stage.id) ?? [];
        const adjustments = adjustmentsIn(stage);
        const patterns = new Map(stage.evened.assessors.map((item) => [item.assessor, item]));
        const applications = [
          ...new Map(stage.assignments.map((row) => [row.application, row.applicant])),
        ].flatMap(([application, applicant]) => {
          const name = names.get(applicant);
          if (name === undefined) return [];
          const here = stage.assignments.filter((row) => row.application === application);
          const withheld = open.at(application, stage.id);
          const given = withheld
            ? []
            : stage.given.filter((review) => review.application === application);
          const adjusted = given.map(
            ({ assessor, total }) => total - (adjustments.get(assessor) ?? 0),
          );
          return [
            {
              submissionId: application,
              organisation: { id: applicant, name },
              assigned: here.length,
              submitted: here.filter((row) => row.submitted).length,
              withheld,
              criteria: rubric.flatMap((criterion) => {
                const scores = given.flatMap(
                  (review) => stage.scores.get(review.id)?.get(criterion.id) ?? [],
                );
                return scores.length === 0
                  ? []
                  : [
                      {
                        criterionId: criterion.id,
                        mean: (meanOf(scores.map((score) => score * 100)) ?? 0) / 100,
                        lowest: Math.min(...scores),
                        highest: Math.max(...scores),
                      },
                    ];
              }),
              reviews: given.map(({ assessor, total }) => ({
                membershipId: assessor,
                total: total / 100,
                adjusted: adjustments.has(assessor)
                  ? (total - (adjustments.get(assessor) ?? 0)) / 100
                  : null,
              })),
              mean: points(meanOf(given.map(({ total }) => total))),
              adjustedMean: stage.evened.enough ? points(meanOf(adjusted)) : null,
            },
          ];
        });
        const hidden = applications.some(({ withheld }) => withheld);
        return {
          stage: { id: stage.id, name: stage.name },
          adjusting: stage.adjusting,
          enough: stage.evened.enough,
          needs: { reviewers: FEWEST_ASSESSORS, shared: FEWEST_SHARED },
          groups: stage.evened.groups,
          sameForAll: stage.evened.sameForAll,
          scale: scaleOf(rubric),
          criteria: rubric,
          reviewers: refs.flatMap((reviewer) => {
            const pattern = patterns.get(reviewer.membershipId);
            return pattern === undefined
              ? []
              : [
                  {
                    reviewer,
                    reviews: pattern.reviews,
                    shared: pattern.shared,
                    // With one shared review the difference would give away a score the reader is not to see yet.
                    difference: hidden ? null : points(pattern.gap),
                    adjustment: pattern.adjustment === null ? null : (0 - pattern.adjustment) / 100,
                  },
                ];
          }),
          applications: applications.sort(
            (a, b) =>
              a.organisation.name.localeCompare(b.organisation.name) ||
              a.submissionId.localeCompare(b.submissionId),
          ),
        };
      }),
    };
  }

  return { getScorePatterns };
}
