// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a round's scores compare, and each one allowing for how its reviewer
// marks (ADR 0129). The arithmetic is in even-out.ts; this reads the scores
// it works on. The adjustment is worked out on every read from the reviews
// submitted at the time, and nothing is written.
//
// Reviews of an application whose scores are kept from the reader are left
// out before any sum is done. A reviewer's difference or adjustment would
// otherwise let the reader work back towards a score they are not to see.
//
// The decisions page is the exception (#899): it is the round's one list, so
// everyone reads it with the same adjustments. They come from how the reviews
// of an application differ from each other and never from how high they are,
// so a hidden application's level cannot reach them, and its row is blank.

import type { Criterion, ScorePatterns, StagePatterns } from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { readCriteria } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import type { AssessmentArgs, AssessmentDependencies } from './context.ts';
import {
  evenOut,
  FEWEST_ASSESSORS,
  FEWEST_SHARED,
  MOST_ASSESSORS,
  type AssessorPattern,
  type GivenTotal,
} from './even-out.ts';
import { reviewerRefs } from './names.ts';
import { assessmentDb } from './tables.ts';
import { meanOf, shown, spreadOf, weightedTotal } from './totals.ts';
import { withheldFrom, type WithheldScores } from './withheld.ts';

interface StageScores {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly adjusting: boolean;
  readonly updatedAt: string;
  readonly assignments: readonly {
    readonly id: string;
    readonly application: string;
    readonly applicant: string;
    readonly assessor: string;
    readonly submitted: boolean;
  }[];
  /** The submitted reviews not kept from the reader, with their weighted totals, in unrounded hundredths. */
  readonly given: readonly GivenTotal[];
  /** Each submitted review's scores by criterion. */
  readonly scores: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

/** The round's stages with an assignment that is not conflicted, in order, with their submitted scores but for any `kept` from the reader. */
async function stageScores(tx: Tx, roundId: string, kept?: WithheldScores): Promise<StageScores[]> {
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
      's.updated_at',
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
  const byReview = Map.groupBy(saved, (row) => row.assignment_id);
  const byStage = Map.groupBy(rows, (row) => row.stage_id);
  return [...byStage].flatMap(([id, here]) => {
    const [first] = here;
    if (first === undefined) return [];
    const given = here.flatMap((row): GivenTotal[] => {
      const scores = byReview.get(row.id);
      return scores === undefined || kept?.at(row.application_id, id) !== undefined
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
        updatedAt: first.updated_at.toISOString(),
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
      },
    ];
  });
}

/** Hundredths as the points shown. */
const points = (hundredths: number | null): number | null =>
  hundredths === null ? null : shown(hundredths);

/** Each mean's place from the highest, 1 first. Equal means share one, and no mean has none. */
function placesOf(means: readonly (number | null)[]): (number | null)[] {
  const ordered = means.filter((mean) => mean !== null).sort((a, b) => b - a);
  const places = new Map<number, number>();
  ordered.forEach((mean, index) => {
    if (!places.has(mean)) places.set(mean, index + 1);
  });
  return means.map((mean) => (mean === null ? null : (places.get(mean) ?? null)));
}

/** What each assessor's totals have taken from them, in hundredths, for those with enough to go on. */
const adjustmentsIn = (assessors: readonly AssessorPattern[]): ReadonlyMap<string, number> =>
  new Map(
    assessors.flatMap(({ assessor, adjustment }) =>
      adjustment === null ? [] : [[assessor, adjustment] as const],
    ),
  );

export interface AdjustedMeans {
  /** Whether any stage of the round uses adjusted scores. */
  readonly adjusting: boolean;
  /** Whether one that does has enough scores for them. */
  readonly enough: boolean;
  /** Whether another that does has scores and cannot use them, so its scores count as given. */
  readonly inPart: boolean;
  /** Whether none has because of too many reviewers. */
  readonly tooMany: boolean;
  /**
   * Each application's mean over its submitted reviews in the round, in
   * unrounded hundredths, with those at a stage that uses adjusted scores
   * adjusted and the rest as given. Empty unless `enough`.
   */
  readonly means: ReadonlyMap<string, number>;
}

/** The adjusted means the round's decisions are read with, by application: the same for every reader. */
export async function adjustedMeans(tx: Tx, roundId: string): Promise<AdjustedMeans> {
  const chosen = await assessmentDb(tx)
    .selectFrom('grants.stage')
    .select('id')
    .where('round_id', '=', roundId)
    .where('adjust_scores', '=', true)
    .limit(1)
    .executeTakeFirst();
  if (chosen === undefined) {
    return { adjusting: false, enough: false, inPart: false, tooMany: false, means: new Map() };
  }
  const stages = (await stageScores(tx, roundId)).map(({ adjusting, given }) => ({
    given,
    evened: adjusting && given.length > 0 ? evenOut(given) : undefined,
  }));
  const used = stages.flatMap(({ evened }) => evened ?? []);
  const enough = used.some((evened) => evened.enough);
  const inPart = enough && !used.every((evened) => evened.enough);
  const tooMany = !enough && used.some((evened) => evened.tooMany);
  if (!enough) return { adjusting: true, enough, inPart, tooMany, means: new Map() };
  const totals = new Map<string, number[]>();
  for (const { given, evened } of stages) {
    const adjustments = adjustmentsIn(evened?.assessors ?? []);
    for (const { application, assessor, total } of given) {
      const list = totals.get(application) ?? [];
      list.push(total - (adjustments.get(assessor) ?? 0));
      totals.set(application, list);
    }
  }
  return {
    adjusting: true,
    enough,
    inPart,
    tooMany,
    means: new Map([...totals].map(([id, list]) => [id, meanOf(list) ?? 0])),
  };
}

/** The lowest and highest weighted total a rubric can give, on the same rounding as a review's. */
function scaleOf(criteria: readonly Criterion[]) {
  const end = (score: (criterion: Criterion) => number) =>
    shown(
      weightedTotal(
        criteria.map((criterion) => ({ weight: criterion.weight, score: score(criterion) })),
      ),
    );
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

    const kept = await withheldFrom(tx, context.membership.id);
    const stages = await stageScores(tx, roundId, kept);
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
        const evened = evenOut(stage.given);
        const adjustments = adjustmentsIn(evened.assessors);
        const patterns = new Map(evened.assessors.map((item) => [item.assessor, item]));
        const assignmentsTo = Map.groupBy(stage.assignments, (row) => row.application);
        const reviewsOf = Map.groupBy(stage.given, (review) => review.application);
        const applications = [
          ...new Map(stage.assignments.map((row) => [row.application, row.applicant])),
        ].flatMap(([application, applicant]) => {
          const name = names.get(applicant);
          if (name === undefined) return [];
          const here = assignmentsTo.get(application) ?? [];
          const withheld = kept.at(application, stage.id);
          const given = reviewsOf.get(application) ?? [];
          const totals = given.map(({ total }) => total);
          const adjustedTotals = evened.enough
            ? given.map(({ assessor, total }) => total - (adjustments.get(assessor) ?? 0))
            : [];
          const exact = { mean: meanOf(totals), adjusted: meanOf(adjustedTotals) };
          return [
            {
              exact,
              row: {
                submissionId: application,
                organisation: { id: applicant, name },
                assigned: here.length,
                submitted: here.filter((row) => row.submitted).length,
                waitingFor: here.filter((row) => !row.submitted).map(({ assessor }) => assessor),
                ...(withheld === undefined ? {} : { withheld }),
                criteria: rubric.flatMap((criterion) => {
                  const scores = given.flatMap(
                    (review) => stage.scores.get(review.id)?.get(criterion.id) ?? [],
                  );
                  return scores.length === 0
                    ? []
                    : [
                        {
                          criterionId: criterion.id,
                          mean: points(meanOf(scores.map((score) => score * 100))) ?? 0,
                          lowest: Math.min(...scores),
                          highest: Math.max(...scores),
                        },
                      ];
                }),
                reviews: given.map(({ assessor, total }) => ({
                  membershipId: assessor,
                  total: shown(total),
                  adjusted: adjustments.has(assessor)
                    ? shown(total - (adjustments.get(assessor) ?? 0))
                    : null,
                })),
                mean: points(exact.mean),
                adjustedMean: points(exact.adjusted),
                range: spreadOf(totals).range,
                adjustedRange: spreadOf(adjustedTotals).range,
              },
            },
          ];
        });
        const places = placesOf(applications.map(({ exact }) => exact.mean));
        const adjustedPlaces = placesOf(applications.map(({ exact }) => exact.adjusted));
        return {
          stage: { id: stage.id, name: stage.name },
          adjusting: stage.adjusting,
          updatedAt: stage.updatedAt,
          enough: evened.enough,
          tooMany: evened.tooMany,
          needs: { reviewers: FEWEST_ASSESSORS, shared: FEWEST_SHARED, most: MOST_ASSESSORS },
          groups: evened.groups,
          sameForAll: evened.sameForAll,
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
                    difference: points(pattern.gap),
                    adjustment: pattern.adjustment === null ? null : (0 - pattern.adjustment) / 100,
                  },
                ];
          }),
          applications: applications
            .map(({ row }, index) => ({
              ...row,
              place: places[index] ?? null,
              adjustedPlace: adjustedPlaces[index] ?? null,
            }))
            .sort(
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
