// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The records grants are rated from (ADR 0126), read in one query per table
// however many grants there are, and what the rules in contracts/ratings
// make of them. A day is always the funder's own, in its time zone. A report,
// a payment and a grant that is live are what the grants register says they
// are, so a rating never disagrees with the list it opens.

import { todayIn } from '@pixel-scientists/domain/platform';

import {
  checksOn,
  liveOn,
  ratingMessages,
  ratingRulesInputSchema,
  shippedRules,
  workedOut,
  type GrantRating,
  type Rating,
  type RatingFacts,
  type RatingRulesInput,
  type WorkDates,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { waitsAgain, type GrantsPayments, type SentPaymentState } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { ratingDb } from './tables.ts';

/** The organisation's rules, or what ships. */
export async function readRules(
  tx: Tx,
): Promise<{ readonly rules: RatingRulesInput; readonly updatedAt: string | null }> {
  const row = await ratingDb(tx)
    .selectFrom('grants.rating_setting')
    .select(['checks', 'measures', 'updated_at'])
    .executeTakeFirst();
  if (row === undefined) return { rules: shippedRules, updatedAt: null };
  // A check or a measure added since they were saved has what ships, until they are saved again.
  const saved = <T extends object>(shipped: T, stored: unknown): T =>
    Object.fromEntries(
      Object.entries({ ...shipped, ...(stored as Partial<T>) }).filter(([key]) => key in shipped),
    ) as T;
  return {
    rules: ratingRulesInputSchema.parse({
      checks: saved(shippedRules.checks, row.checks),
      measures: saved(shippedRules.measures, row.measures),
    }),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** A rating set by hand, with the days it counted from and to. */
export interface HandSet {
  readonly rating: Rating;
  readonly reason: string;
  readonly from: string;
  readonly until: string;
  /** The day staff ended it early. */
  readonly endedOn: string | null;
  readonly endedAt: string | null;
  readonly by: string | null;
  readonly at: string;
}

/** A grant's records, with every rating set by hand on it, newest first. */
export interface RatedGrant extends RatingFacts {
  readonly id: string;
  readonly programmeId: string;
  readonly byHand: readonly HandSet[];
}

function groupBy<T extends { application_id: string }>(
  rows: readonly T[],
): (applicationId: string) => readonly T[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(row.application_id);
    if (group === undefined) groups.set(row.application_id, [row]);
    else group.push(row);
  }
  return (applicationId) => groups.get(applicationId) ?? [];
}

/** When staff ended a rating, or nothing for one whose last day had gone by before they did. */
function endedEarly(endedAt: Date | null, until: string, dayOf: (instant: Date) => string) {
  if (endedAt === null || dayOf(endedAt) > until) return { endedOn: null, endedAt: null };
  return { endedOn: dayOf(endedAt), endedAt: endedAt.toISOString() };
}

type DayOf = (instant: Date) => string;

/** Which day an instant is where the funder is. */
async function funderDays(tx: Tx): Promise<DayOf> {
  const tenant = await ratingDb(tx).selectFrom('app.tenant').select('timezone').executeTakeFirst();
  return (instant) => todayIn(tenant?.timezone ?? 'Europe/London', instant);
}

/** Every grant released and agreed at some time, or those of them named. */
async function agreedGrants(
  tx: Tx,
  only: { readonly applicationIds?: readonly string[]; readonly programmeId?: string },
) {
  let grants = ratingDb(tx)
    .selectFrom('grants.decision as d')
    .innerJoin('grants.application as a', 'a.id', 'd.application_id')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .leftJoin('grants.agreement as g', 'g.application_id', 'a.id')
    .leftJoin('grants.closeout as c', 'c.application_id', 'a.id')
    .select(['a.id', 'r.programme_id', 'd.released_at', 'g.state', 'g.accepted_at', 'c.closed_at'])
    .where('d.outcome', '=', 'accepted')
    .where('d.amount_minor', 'is not', null)
    .where('d.released_at', 'is not', null)
    // An agreement nobody has accepted keeps a grant from being live.
    .where((eb) => eb.or([eb('g.state', 'is', null), eb('g.state', '=', 'accepted')]));
  if (only.applicationIds !== undefined) {
    if (only.applicationIds.length === 0) return [];
    grants = grants.where('a.id', 'in', [...new Set(only.applicationIds)]);
  }
  if (only.programmeId !== undefined) {
    grants = grants.where('r.programme_id', '=', only.programmeId);
  }
  return grants.execute();
}

/** The day a grant went live: released, and its agreement accepted if it has one. */
function liveFrom(
  grant: { readonly released_at: Date | null; readonly accepted_at: Date | null },
  dayOf: DayOf,
): string {
  const released = dayOf(grant.released_at ?? new Date(0));
  const accepted = grant.accepted_at === null ? released : dayOf(grant.accepted_at);
  return accepted > released ? accepted : released;
}

/** When each grant's work starts and ends, or its fellowship's, where that is recorded. */
async function ownDates(tx: Tx, ids: readonly string[]) {
  const dates = await ratingDb(tx)
    .selectFrom('grants.grant_dates')
    .select((eb) => [
      'application_id',
      eb.cast<string | null>('starts_on', 'text').as('starts_on'),
      eb.cast<string | null>('ends_on', 'text').as('ends_on'),
    ])
    .where('application_id', 'in', ids)
    .execute();
  const fellowships = await ratingDb(tx)
    .selectFrom('grants.fellowship')
    .select((eb) => [
      'application_id',
      eb.cast<string>('starts_on', 'text').as('starts_on'),
      eb.cast<string>('ends_on', 'text').as('ends_on'),
    ])
    .where('application_id', 'in', ids)
    .execute();
  return new Map([
    ...dates.map((row) => [row.application_id, row] as const),
    ...fellowships.map((row) => [row.application_id, row] as const),
  ]);
}

/** The days a grant's work runs, as its rating has them, for its spending chart to plan over. */
export async function workDates(tx: Tx, applicationId: string): Promise<WorkDates> {
  const own = (await ownDates(tx, [applicationId])).get(applicationId);
  const [grant] = await agreedGrants(tx, { applicationIds: [applicationId] });
  const from = grant === undefined ? null : liveFrom(grant, await funderDays(tx));
  return { startsOn: own?.starts_on ?? from, endsOn: own?.ends_on ?? null };
}

/** Every grant released and agreed at some time, or those of them named, with the records it is rated from. */
export async function readRatingFacts(
  tx: Tx,
  deps: { readonly payments?: GrantsPayments | undefined },
  only: { readonly applicationIds?: readonly string[]; readonly programmeId?: string } = {},
): Promise<RatedGrant[]> {
  const db = ratingDb(tx);
  const dayOf = await funderDays(tx);

  const rows = await agreedGrants(tx, only);
  if (rows.length === 0) return [];
  const ids = rows.map(({ id }) => id);

  // One after another: they share the request's one connection.
  const datesOf = await ownDates(tx, ids);
  const reports = await db
    .selectFrom('grants.progress_report')
    .select((eb) => [
      'application_id',
      'title',
      eb.cast<string>('due_on', 'text').as('due_on'),
      'state',
      'submitted_at',
      'first_submitted_at',
      'reviewed_at',
    ])
    .where('application_id', 'in', ids)
    .execute();
  const payments = await db
    .selectFrom('grants.payment')
    .select((eb) => [
      'id',
      'application_id',
      eb.cast<string>('due_on', 'text').as('due_on'),
      eb.cast<string | null>('paid_on', 'text').as('paid_on'),
      'requested_at',
    ])
    .where('application_id', 'in', ids)
    .execute();
  const conditions = await db
    .selectFrom('grants.award_condition')
    .select(['application_id', 'payment_id', 'decided_at'])
    .where('application_id', 'in', ids)
    .execute();
  const spending = await db
    .selectFrom('grants.spend_report')
    .select((eb) => [
      'application_id',
      eb.cast<string>('period_end', 'text').as('period_end'),
      'actual_minor',
      'created_at',
    ])
    .where('application_id', 'in', ids)
    .execute();
  // Only a grant that has reported spending needs its plan.
  const spenders = [...new Set(spending.map((row) => row.application_id))];
  const lines =
    spenders.length === 0
      ? []
      : await db
          .selectFrom('grants.budget_line')
          .select(['application_id', 'year', 'quarter', 'planned_minor', 'contracted_minor'])
          .where('application_id', 'in', spenders)
          .execute();
  const reviews = await db
    .selectFrom('grants.risk_review as v')
    .innerJoin('grants.risk as k', 'k.id', 'v.risk_id')
    .select([
      'k.application_id',
      'v.risk_id',
      'v.likelihood',
      'v.impact',
      'v.status',
      'v.created_at',
    ])
    .where('k.application_id', 'in', ids)
    .orderBy('v.created_at')
    .orderBy('v.id')
    .execute();
  const byHand = await db
    .selectFrom('grants.rating_by_hand')
    .select((eb) => [
      'application_id',
      'rating',
      'explanation',
      eb.cast<string>('until_on', 'text').as('until_on'),
      'created_at',
      'created_by',
      'ended_at',
    ])
    .where('application_id', 'in', ids)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const sent = payments.filter((row) => row.requested_at !== null).map(({ id }) => id);
  const states =
    sent.length === 0 || deps.payments === undefined
      ? new Map<string, SentPaymentState>()
      : await deps.payments.states(tx, sent);
  const backOn = new Map(
    [...states].flatMap(([id, state]) =>
      waitsAgain(state) ? [[id, state.cameBackOn] as const] : [],
    ),
  );
  const names = await namesOf(tx, [...new Set(byHand.map((row) => row.created_by))]);

  const reportsOf = groupBy(reports);
  const paymentsOf = groupBy(payments);
  const conditionsOf = groupBy(conditions);
  const spendingOf = groupBy(spending);
  const linesOf = groupBy(lines);
  const reviewsOf = groupBy(reviews);
  const byHandOf = groupBy(byHand);

  return rows.map((row): RatedGrant => {
    const from = liveFrom(row, dayOf);
    const own = datesOf.get(row.id);
    return {
      id: row.id,
      programmeId: row.programme_id,
      liveOn: from,
      startsOn: own?.starts_on ?? from,
      closedOn: row.closed_at === null ? null : dayOf(row.closed_at),
      endsOn: own?.ends_on ?? null,
      reports: reportsOf(row.id).map((report) => ({
        title: report.title,
        dueOn: report.due_on,
        // Sent back and sent again, it came in when it first did.
        sentOn:
          report.submitted_at === null
            ? null
            : dayOf(report.first_submitted_at ?? report.submitted_at),
        returnedOn:
          report.state === 'returned' && report.reviewed_at !== null
            ? dayOf(report.reviewed_at)
            : null,
      })),
      // One sent to Payments is paid once Payments says so, as on the payment schedule. One it
      // no longer has was cancelled there, so it is staff's again and as late as its date says.
      payments: paymentsOf(row.id).map((payment) => ({
        id: payment.id,
        returnedOn: backOn.get(payment.id) ?? null,
        dueOn: payment.due_on,
        sentOn:
          payment.requested_at === null || (deps.payments !== undefined && !states.has(payment.id))
            ? null
            : dayOf(payment.requested_at),
        paidOn:
          payment.requested_at === null
            ? payment.paid_on
            : (states.get(payment.id)?.paidOn ?? null),
      })),
      conditions: conditionsOf(row.id).map((condition) => ({
        paymentId: condition.payment_id,
        decidedOn: condition.decided_at === null ? null : dayOf(condition.decided_at),
      })),
      plan: linesOf(row.id).map((line) => ({
        year: line.year,
        quarter: line.quarter,
        committedMinor: Number(line.contracted_minor ?? line.planned_minor),
      })),
      spending: spendingOf(row.id).map((report) => ({
        upTo: report.period_end,
        reportedOn: dayOf(report.created_at),
        minor: Number(report.actual_minor),
      })),
      risks: reviewsOf(row.id).map((review) => ({
        on: dayOf(review.created_at),
        riskId: review.risk_id,
        score: review.likelihood * review.impact,
        open: review.status === 'open',
      })),
      byHand: byHandOf(row.id).map((set) => ({
        rating: set.rating,
        reason: set.explanation === '' ? ratingMessages.reasonErased : set.explanation,
        from: dayOf(set.created_at),
        until: set.until_on,
        ...endedEarly(set.ended_at, set.until_on, dayOf),
        by: names.get(set.created_by) ?? null,
        at: set.created_at.toISOString(),
      })),
    };
  });
}

/** The rating set by hand that counted at the end of a day, or none. */
const handSetOn = ({ byHand }: RatedGrant, day: string): HandSet | null =>
  byHand.find(
    ({ from, until, endedOn }) =>
      from <= day && until >= day && (endedOn === null || endedOn > day),
  ) ?? null;

/** A grant's rating as it stood at the end of a day, or null if it was not live then. */
export function ratingOn(
  grant: RatedGrant,
  { checks: rules }: Pick<RatingRulesInput, 'checks'>,
  day: string,
): GrantRating | null {
  if (!liveOn(grant, day)) return null;
  const checks = checksOn(grant, rules, day);
  const found = workedOut(checks);
  const set = handSetOn(grant, day);
  return {
    rating: set?.rating ?? found,
    workedOut: found,
    checks,
    byHand:
      set === null
        ? null
        : { rating: set.rating, reason: set.reason, until: set.until, by: set.by, at: set.at },
  };
}

/** Today's rating for each live grant among these, by its submission's id. */
export async function ratingsOf(
  tx: Tx,
  deps: { readonly payments?: GrantsPayments | undefined },
  today: string,
  applicationIds?: readonly string[],
): Promise<ReadonlyMap<string, GrantRating>> {
  const { rules } = await readRules(tx);
  const grants = await readRatingFacts(
    tx,
    deps,
    applicationIds === undefined ? {} : { applicationIds },
  );
  return new Map(
    grants.flatMap((grant) => {
      const rating = ratingOn(grant, rules, today);
      return rating === null ? [] : [[grant.id, rating] as const];
    }),
  );
}
