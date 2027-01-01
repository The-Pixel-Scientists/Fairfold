// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading decisions as the staff contracts answer them (ADR 0004). Nothing
// here is for an applicant: they see a decision only once it is released,
// through the application routes.

import { currencyOf, type Money } from '@pixel-scientists/domain/platform';

import { applicantNames } from '../applicants.ts';
import type { Decision, DecisionList, DecisionRow } from '../../contracts/index.ts';
import { answersChangedAt } from '../applications/kept.ts';
import { withdrawnOffers } from '../award/status.ts';
import { adjustedMeans } from '../assessment/patterns.ts';
import { meanOf, shown, weightedTotal } from '../assessment/totals.ts';
import { withheldFrom } from '../assessment/withheld.ts';
import { amountsAsked, askedFor } from '../finance/asked.ts';
import { readRound } from '../programme/read.ts';
import type { Tx } from '../programme/tables.ts';
import { sameNumbers } from '../submissions/connected.ts';
import {
  authorityAsker,
  boardDecisionsOf,
  describeStanding,
  requestStatuses,
} from './authority.ts';
import type { AwardWorkflow, DecisionDependencies } from './context.ts';
import { nothingSaid, readReasons, saidOf, type Said } from './reasons.ts';
import { variedAwards } from '../export/awards.ts';
import { decisionsDb } from './tables.ts';

export const money = (amountMinor: string, currency: string | null): Money => ({
  amountMinor: Number(amountMinor),
  currency: currencyOf(currency ?? 'GBP'),
});

interface DecisionColumns {
  readonly outcome: Decision['outcome'];
  readonly amount_minor: string | null;
  readonly currency: string | null;
  readonly recorded_at: Date;
  readonly released_at: Date | null;
  readonly updated_at: Date;
  /** What its payments add up to; null with none. */
  readonly scheduled: string | null;
  readonly round_currency: string;
  /** The award as the last variation left it; null where none was applied. */
  readonly now: string | null;
}

/** What the payments come to where the award no longer covers them (#1072): a variation settles its own. */
const overScheduled = (row: DecisionColumns): Pick<Decision, 'overScheduled'> =>
  row.released_at === null && Number(row.scheduled ?? 0) > Number(row.amount_minor ?? 0)
    ? { overScheduled: money(row.scheduled ?? '0', row.round_currency) }
    : {};

/** When a decision was last changed, or what is said with it was. */
export const lastChanged = (row: Date, { changedAt }: Said): string =>
  (changedAt !== undefined && changedAt > row ? changedAt : row).toISOString();

export const toDecision = (row: DecisionColumns, said: Said): Decision => ({
  outcome: row.outcome,
  amount: row.amount_minor === null ? null : money(row.amount_minor, row.currency),
  recordedAt: row.recorded_at.toISOString(),
  releasedAt: row.released_at?.toISOString() ?? null,
  ...overScheduled(row),
  ...(row.now === null || row.now === row.amount_minor
    ? {}
    : { amountNow: money(row.now, row.currency) }),
  reasons: [...said.reasons],
  feedback: said.feedback,
  ...(said.correctedAt === undefined ? {} : { feedbackChangedAt: said.correctedAt.toISOString() }),
  updatedAt: lastChanged(row.updated_at, said),
});

/** The decision on a submission, which has one. */
export async function readDecision(tx: Tx, submissionId: string): Promise<Decision> {
  const row = await decisionsDb(tx)
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select((eb) => [
      'r.currency as round_currency',
      'd.id',
      'd.outcome',
      'd.amount_minor',
      'd.currency',
      'd.recorded_at',
      'd.released_at',
      'd.updated_at',
      eb
        .selectFrom('grants.payment as p')
        .select(({ fn }) => fn.sum<string | null>('p.amount_minor').as('scheduled'))
        .whereRef('p.application_id', '=', 'd.application_id')
        .as('scheduled'),
    ])
    .where('d.application_id', '=', submissionId)
    .executeTakeFirstOrThrow();
  const now = (await variedAwards(tx, [submissionId])).get(submissionId)?.amountMinor ?? null;
  return toDecision({ ...row, now }, (await saidOf(tx, [row.id])).get(row.id) ?? nothingSaid);
}

interface Reviewed {
  readonly mean: number;
  readonly reviews: number;
  /** Those submitted before the applicant changed their answers. */
  readonly beforeChange: number;
  /** The same as it stood when the decision was recorded, where others have come in since. */
  readonly whenDecided?: { readonly mean: number | undefined; readonly reviews: number };
}

/** The mean weighted total, in unrounded hundredths, and the count of each application's submitted reviews in the round. */
async function reviewsOf(tx: Tx, roundId: string): Promise<ReadonlyMap<string, Reviewed>> {
  const rows = await decisionsDb(tx)
    .selectFrom('grants.assignment as a')
    .innerJoin('grants.score as s', 's.assignment_id', 'a.id')
    .innerJoin('grants.rubric_criterion as c', 'c.id', 's.criterion_id')
    .leftJoin('grants.decision as d', 'd.application_id', 'a.application_id')
    .select([
      'a.application_id',
      'a.id as assignment_id',
      'a.submitted_at',
      'd.recorded_at',
      's.score',
      'c.weight',
    ])
    .where('a.round_id', '=', roundId)
    .where('a.status', '=', 'submitted')
    .execute();
  type Scores = { weight: number; score: number }[];
  const totals = new Map<string, Map<string, Scores>>();
  const changedAt = await answersChangedAt(tx, [...new Set(rows.map((row) => row.application_id))]);
  const before = new Map<string, Set<string>>();
  const late = new Set<string>();
  for (const { application_id, assignment_id, submitted_at, recorded_at, ...scored } of rows) {
    if (submitted_at !== null && recorded_at !== null && submitted_at > recorded_at) {
      late.add(assignment_id);
    }
    const changed = changedAt.get(application_id);
    if (submitted_at !== null && changed !== undefined && changed > submitted_at) {
      before.set(application_id, (before.get(application_id) ?? new Set()).add(assignment_id));
    }
    const reviews = totals.get(application_id) ?? new Map<string, Scores>();
    reviews.set(assignment_id, [...(reviews.get(assignment_id) ?? []), scored]);
    totals.set(application_id, reviews);
  }
  return new Map(
    [...totals].map(([applicationId, reviews]) => {
      const inTime = [...reviews].filter(([id]) => !late.has(id)).map(([, scores]) => scores);
      return [
        applicationId,
        {
          mean: meanOf([...reviews.values()].map(weightedTotal)) ?? 0,
          reviews: reviews.size,
          beforeChange: before.get(applicationId)?.size ?? 0,
          ...(inTime.length === reviews.size
            ? {}
            : {
                whenDecided: {
                  mean: meanOf(inTime.map(weightedTotal)) ?? undefined,
                  reviews: inTime.length,
                },
              }),
        },
      ];
    }),
  );
}

/**
 * The round's submitted submissions, highest mean score first, with their
 * decisions and emails, and each unreleased award's standing with the
 * delegated authority (#334).
 */
export async function readDecisionList(
  tx: Tx,
  roundId: string,
  /** Who is reading: a score is left out where it is kept from them. */
  membershipId: string,
  authority: {
    readonly workflow: AwardWorkflow;
    readonly deps: Pick<DecisionDependencies, 'boardDecisions'>;
  },
): Promise<DecisionList | undefined> {
  const round = await readRound(tx, roundId);
  if (round === undefined) return undefined;

  const rows = await decisionsDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
    .leftJoin('grants.decision as d', 'd.application_id', 'a.id')
    .leftJoin('grants.decision_email as e', 'e.decision_id', 'd.id')
    // In the same query as the outcome: read apart, one could be older than the time shown for both.
    .leftJoin('grants.decision_feedback as f', 'f.decision_id', 'd.id')
    .select((eb) => [
      'a.id',
      // The applicant: the organisation, or the person for an individual's application (#209).
      eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
      's.id as stage_id',
      's.name as stage_name',
      'd.id as decision_id',
      'd.outcome',
      'd.amount_minor',
      'd.currency',
      'd.recorded_at',
      'd.recorded_by',
      'd.released_at',
      'd.updated_at',
      'd.approval_request_id',
      'd.board_decision_id',
      'e.status as email_status',
      'f.reasons',
      'f.feedback',
      'f.updated_at as said_at',
      eb
        .selectFrom('grants.feedback_correction as c')
        .select(({ fn }) => fn.max('c.corrected_at').as('at'))
        .whereRef('c.decision_id', '=', 'd.id')
        .as('corrected_at'),
      eb
        .selectFrom('grants.payment as p')
        .select(({ fn }) => fn.sum<string | null>('p.amount_minor').as('scheduled'))
        .whereRef('p.application_id', '=', 'a.id')
        .as('scheduled'),
      eb
        .selectFrom('grants.assignment as o')
        .select(({ fn }) => fn.countAll<string>().as('open'))
        .whereRef('o.application_id', '=', 'a.id')
        .where('o.status', '=', 'assigned')
        .as('open_reviews'),
    ])
    .where('a.round_id', '=', roundId)
    .where('a.status', '=', 'submitted')
    .execute();
  const reviews = await reviewsOf(tx, roundId);
  const asks = await amountsAsked(
    tx,
    rows.map((row) => row.id),
  );
  const shared = await sameNumbers(
    tx,
    roundId,
    rows.map((row) => row.organisation_id),
  );
  const kept = await withheldFrom(tx, membershipId);
  const adjusted = await adjustedMeans(tx, roundId);
  const names = new Map(
    [
      ...(await applicantNames(
        tx,
        rows.map((row) => row.organisation_id),
      )),
    ].map(([id, name]) => [id, { id, name }]),
  );

  const awards = rows.flatMap((row) =>
    row.outcome === 'accepted' &&
    row.released_at === null &&
    row.amount_minor !== null &&
    row.recorded_by !== null
      ? [{ ...row, amount_minor: row.amount_minor, recorded_by: row.recorded_by }]
      : [],
  );
  const requests = await requestStatuses(
    tx,
    awards.map((row) => row.approval_request_id),
  );
  const boardDecisions = await boardDecisionsOf(
    authority.deps,
    tx,
    awards.map((row) => row.board_decision_id),
  );
  const ask = authorityAsker(authority.workflow);
  const standings = new Map<string, DecisionRow['authority']>();
  for (const award of awards) {
    standings.set(
      award.id,
      await describeStanding(
        authority.workflow,
        await ask(Number(award.amount_minor), award.currency),
        award,
        award.approval_request_id === null ? undefined : requests.get(award.approval_request_id),
        boardDecisions,
      ),
    );
  }

  // Each award as it stands now, so that the total agrees with every other page (#1080).
  const acceptedIds = rows.filter((row) => row.outcome === 'accepted').map((row) => row.id);
  const varied = await variedAwards(tx, acceptedIds);
  const takenBack = await withdrawnOffers(tx, acceptedIds);
  let awarded = 0;
  let unsentEmails = 0;
  /** What the list is ordered by: the mean in use before it is rounded, so that a hair's difference counts. */
  const order = new Map<string, number>();
  const moneyOf = (amountMinor: number | null) =>
    amountMinor === null ? null : { amountMinor, currency: round.budget.currency };
  const points = (mean: number | undefined) => (mean === undefined ? null : shown(mean));
  const submissions = rows.flatMap((row): DecisionRow[] => {
    const organisation = names.get(row.organisation_id);
    if (organisation === undefined) return [];
    const decision =
      row.outcome === null ||
      row.recorded_at === null ||
      row.updated_at === null ||
      row.decision_id === null
        ? null
        : toDecision(
            {
              ...row,
              outcome: row.outcome,
              recorded_at: row.recorded_at,
              updated_at: row.updated_at,
              now: varied.get(row.id)?.amountMinor ?? null,
              round_currency: round.budget.currency,
            },
            row.reasons === null || row.feedback === null || row.said_at === null
              ? nothingSaid
              : {
                  reasons: row.reasons,
                  feedback: row.feedback,
                  changedAt: row.said_at,
                  correctedAt: row.corrected_at ?? undefined,
                },
          );
    if (!takenBack.has(row.id)) {
      awarded += Number(varied.get(row.id)?.amountMinor ?? row.amount_minor ?? 0);
    }
    if (row.email_status === 'pending' || row.email_status === 'failed') unsentEmails++;
    const asked = asks.get(row.id);
    const scored = reviews.get(row.id);
    const withheld = scored === undefined ? undefined : kept.any(row.id);
    const mean = withheld === undefined ? scored?.mean : undefined;
    const adjustedMean = withheld === undefined ? adjusted.means.get(row.id) : undefined;
    const inUse = adjustedMean ?? mean;
    if (inUse !== undefined) order.set(row.id, inUse);
    return [
      {
        submissionId: row.id,
        organisation,
        stage: { id: row.stage_id, name: row.stage_name },
        meanScore: points(mean),
        ...(adjusted.enough ? { adjustedScore: points(adjustedMean) } : {}),
        ...(withheld === undefined ? {} : { withheld }),
        reviews: scored?.reviews ?? 0,
        ...(scored === undefined || scored.beforeChange === 0
          ? {}
          : { reviewsBeforeChange: scored.beforeChange }),
        // One still open when the decision was released has closed.
        ...(Number(row.open_reviews) === 0 || row.released_at !== null
          ? {}
          : { reviewsOpen: Number(row.open_reviews) }),
        ...(scored?.whenDecided === undefined || withheld !== undefined
          ? {}
          : {
              whenDecided: {
                meanScore: points(scored.whenDecided.mean),
                reviews: scored.whenDecided.reviews,
              },
            }),
        amountAsked: moneyOf(asked === undefined ? null : askedFor(asked)),
        budget: moneyOf(asked?.budget ?? null),
        ...(shared.has(row.organisation_id) ? { sameNumber: shared.get(row.organisation_id) } : {}),
        decision,
        ...(takenBack.has(row.id) ? { offerWithdrawn: true as const } : {}),
        email: row.email_status,
        authority: standings.get(row.id) ?? null,
      },
    ];
  });
  const by = ({ submissionId }: DecisionRow) => order.get(submissionId);
  submissions.sort(
    (a, b) =>
      Number(by(a) === undefined) - Number(by(b) === undefined) ||
      (by(b) ?? 0) - (by(a) ?? 0) ||
      a.organisation.name.localeCompare(b.organisation.name) ||
      a.submissionId.localeCompare(b.submissionId),
  );
  return {
    round: {
      id: round.id,
      title: round.title,
      budget: round.budget,
      awardMinimum: round.awardMinimum,
      awardMaximum: round.awardMaximum,
    },
    submissions,
    ...(adjusted.adjusting
      ? {
          adjustedScores: adjusted.enough
            ? adjusted.inPart
              ? ('in_part' as const)
              : ('in_use' as const)
            : adjusted.tooMany
              ? ('too_many' as const)
              : ('too_few' as const),
        }
      : {}),
    awarded: { amountMinor: awarded, currency: round.budget.currency },
    unsentEmails,
    reasons: [...(await readReasons(tx)).reasons],
  };
}
