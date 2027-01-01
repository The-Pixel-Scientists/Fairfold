// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Round and programme dashboards (#178), matched with their contracts in
// apps/api/src/modules.ts. Each reads a fixed number of queries whatever the
// round or programme holds: counts and sums are worked out in the database
// where they can be, and the rest from one read of each table's few columns.
// Paid follows the payment schedule's own rule, as the register does: an
// instalment sent to Payments is paid once Payments says so. A round's
// dashboard is in the round's own currency; a programme's, whose rounds may
// be in several, is in the funder's base currency at today's rate (#354).

import { funderDays } from '@pixel-scientists/db';
import { currencyOf } from '@pixel-scientists/domain/platform';

import { asksEligibility } from '../../contracts/index.ts';
import type { ProgrammeDashboard, RoundDashboard } from '../../contracts/index.ts';
import { withdrawnOffers } from '../award/status.ts';
import { baseConverter } from '../currency.ts';
import { publishedDefinitions } from '../forms/read.ts';
import { amountsAsked, askedFor, budgetDiffers } from './asked.ts';
import { decisionTimes, type DecisionTiming } from './decision-times.ts';
import type { Args, GrantsDependencies, SentPaymentState } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { yearName, yearOfDay, yearStartMonth } from './years.ts';

type DashboardTables = {
  'grants.programme': { id: string; title: string };
  'grants.round': {
    id: string;
    title: string;
    programme_id: string;
    opens_at: Date;
    closes_at: Date;
    timezone: string;
    budget_minor: string;
    currency: string;
  };
  'grants.stage': { id: string; round_id: string; name: string; position: number };
  'grants.application': {
    id: string;
    round_id: string;
    status: string;
    stage_id: string | null;
    submitted_at: Date | null;
  };
  'grants.stage_transition': { application_id: string; round_id: string; to_stage_id: string };
  'grants.eligibility_result': { application_id: string; outcome: string; checked_at: Date };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    recorded_at: Date;
    released_at: Date | null;
  };
  'grants.variation': {
    application_id: string;
    award_after_minor: string;
    status: string;
    settled_at: Date | null;
  };
  'grants.application_country': { application_id: string; country_code: string };
  'grants.payment': {
    id: string;
    application_id: string;
    amount_minor: string;
    paid_on: string | null;
    requested_at: Date | null;
  };
};

const dashboardDb = (tx: Tx) => tx.$extendTables<DashboardTables>();

const DAY = 24 * 60 * 60 * 1000;

/** Every `YYYY-MM-DD` from `first` to `last`, both included, at most `limit` of them. */
export function daysFrom(first: string, last: string, limit = 400): string[] {
  const days: string[] = [];
  for (
    let at = Date.parse(`${first}T00:00:00Z`);
    at <= Date.parse(`${last}T00:00:00Z`) && days.length < limit;
    at += DAY
  ) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/** The calendar day an instant falls on in a time zone, as `YYYY-MM-DD`. */
export function dayIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/**
 * How many applications have reached each stage: an application counts at
 * every stage up to the furthest it has been moved to, or the one it sits in.
 */
export function stagesReached(
  stages: readonly { id: string; name: string; position: number }[],
  current: readonly { id: string; stage_id: string | null }[],
  moves: readonly { application_id: string; to_stage_id: string }[],
): { id: string; name: string; reached: number }[] {
  const positionOf = new Map(stages.map((stage) => [stage.id, stage.position]));
  const furthest = new Map<string, number>();
  const reach = (applicationId: string, stageId: string | null) => {
    const position = stageId === null ? undefined : positionOf.get(stageId);
    if (position === undefined) return;
    furthest.set(applicationId, Math.max(furthest.get(applicationId) ?? position, position));
  };
  const sent = new Set(current.map((row) => row.id));
  for (const row of current) reach(row.id, row.stage_id);
  for (const move of moves)
    if (sent.has(move.application_id)) reach(move.application_id, move.to_stage_id);
  const positions = [...furthest.values()];
  return [...stages]
    .sort((a, b) => a.position - b.position)
    .map((stage) => ({
      id: stage.id,
      name: stage.name,
      reached: positions.filter((position) => position >= stage.position).length,
    }));
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

export function dashboardHandlers(deps: Pick<GrantsDependencies, 'payments' | 'notFound'>) {
  async function statesOf(
    tx: Tx,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, SentPaymentState>> {
    return ids.length === 0 || deps.payments === undefined
      ? new Map()
      : deps.payments.states(tx, ids);
  }

  /** Each accepted decision of these applications, with its award as varied, less each offer withdrawn. */
  async function awardsOf(
    tx: Tx,
    applicationIds: readonly string[],
  ): Promise<{ applicationId: string; minor: number; decidedAt: Date }[]> {
    if (applicationIds.length === 0) return [];
    const db = dashboardDb(tx);
    const [decisions, variations, takenBack] = await Promise.all([
      db
        .selectFrom('grants.decision as d')
        .innerJoin('grants.application as a', 'a.id', 'd.application_id')
        .select(['d.application_id', 'd.amount_minor', 'd.recorded_at'])
        .where('d.outcome', '=', 'accepted')
        .where('d.amount_minor', 'is not', null)
        .where('d.application_id', 'in', applicationIds)
        // Withdrawn before its award was released, an application is no grant (#1162).
        .where('a.status', '<>', 'withdrawn')
        .execute(),
      db
        .selectFrom('grants.variation')
        .select(['application_id', 'award_after_minor'])
        .where('status', '=', 'applied')
        .where('application_id', 'in', applicationIds)
        .orderBy('settled_at', 'asc')
        .execute(),
      // The round has that money back, as the register says (#1207).
      withdrawnOffers(tx, applicationIds),
    ]);
    // The last variation applied wins, as currentAward() reads it.
    const varied = new Map(
      variations.map((row) => [row.application_id, Number(row.award_after_minor)]),
    );
    return decisions
      .filter((row) => !takenBack.has(row.application_id))
      .map((row) => ({
        applicationId: row.application_id,
        minor: varied.get(row.application_id) ?? Number(row.amount_minor),
        decidedAt: row.recorded_at,
      }));
  }

  /** When each of these applications was sent, decided and told, less those withdrawn. */
  async function timingsOf(
    tx: Tx,
    sent: readonly { id: string; status: string; submitted_at: Date | null }[],
  ): Promise<Map<string, DecisionTiming>> {
    const open = sent.filter((row) => row.status !== 'withdrawn');
    if (open.length === 0) return new Map();
    const decisions = await dashboardDb(tx)
      .selectFrom('grants.decision')
      .select(['application_id', 'recorded_at', 'released_at'])
      .where(
        'application_id',
        'in',
        open.map((row) => row.id),
      )
      .execute();
    const decisionOf = new Map(decisions.map((row) => [row.application_id, row]));
    return new Map(
      open.flatMap((row): [string, DecisionTiming][] => {
        if (row.submitted_at === null) return [];
        const decision = decisionOf.get(row.id);
        return [
          [
            row.id,
            {
              sentAt: row.submitted_at,
              decidedAt: decision?.recorded_at ?? null,
              toldAt: decision?.released_at ?? null,
            },
          ],
        ];
      }),
    );
  }

  async function getRoundDashboard({
    tx,
    input,
  }: Args<{ params: { roundId: string } }>): Promise<RoundDashboard> {
    const db = dashboardDb(tx);
    const round = await db
      .selectFrom('grants.round as r')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'r.id',
        'r.title',
        'r.opens_at',
        'r.closes_at',
        'r.timezone',
        'r.budget_minor',
        'r.currency',
        'p.id as programme_id',
        'p.title as programme_title',
      ])
      .where('r.id', '=', input.params.roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();

    const [applications, stages, moves] = await Promise.all([
      db
        .selectFrom('grants.application')
        .select(['id', 'status', 'stage_id', 'submitted_at'])
        .where('round_id', '=', round.id)
        .execute(),
      db
        .selectFrom('grants.stage')
        .select(['id', 'name', 'position'])
        .where('round_id', '=', round.id)
        .execute(),
      db
        .selectFrom('grants.stage_transition')
        .select(['application_id', 'to_stage_id'])
        .where('round_id', '=', round.id)
        .execute(),
    ]);
    const sent = applications.filter((row) => row.submitted_at !== null);
    const sentIds = sent.map((row) => row.id);
    // One withdrawn asks for nothing any more.
    const live = sent.filter((row) => row.status !== 'withdrawn').map((row) => row.id);
    const [eligible, awards, asks, forms, countries] = await Promise.all([
      sentIds.length === 0
        ? Promise.resolve([])
        : db
            .selectFrom('grants.eligibility_result')
            .select(['application_id', 'outcome'])
            .where('application_id', 'in', sentIds)
            .orderBy('checked_at', 'asc')
            .execute(),
      awardsOf(tx, sentIds),
      amountsAsked(tx, live),
      publishedDefinitions(tx, round.id),
      sentIds.length === 0
        ? Promise.resolve([])
        : db
            .selectFrom('grants.application_country')
            .select((eb) => [
              'country_code',
              eb.fn.count<string>('application_id').distinct().as('applications'),
            ])
            .where('application_id', 'in', sentIds)
            .groupBy('country_code')
            .execute(),
    ]);
    const decided =
      sentIds.length === 0
        ? 0
        : Number(
            (
              await db
                .selectFrom('grants.decision as d')
                .innerJoin('grants.application as a', 'a.id', 'd.application_id')
                .select((eb) => eb.fn.countAll<string>().as('n'))
                .where('d.application_id', 'in', sentIds)
                .where('a.status', '<>', 'withdrawn')
                .executeTakeFirstOrThrow()
            ).n,
          );
    // The latest check of each application is the one that stands.
    const lastCheck = new Map(eligible.map((row) => [row.application_id, row.outcome]));
    const asked = [...asks.values()];
    const amounts = asked.flatMap((one) => askedFor(one) ?? []);
    const budgets = asked.flatMap(({ budget }) => budget ?? []);

    const zone = round.timezone;
    const opening = dayIn(round.opens_at, zone);
    const closing = dayIn(round.closes_at, zone);
    const perDay = new Map<string, number>();
    for (const row of sent) {
      if (row.submitted_at === null) continue;
      const on = dayIn(row.submitted_at, zone);
      perDay.set(on, (perDay.get(on) ?? 0) + 1);
    }
    const lastSent = [...perDay.keys()].sort().at(-1) ?? closing;
    const days = daysFrom(opening, lastSent > closing ? lastSent : closing).map((day) => ({
      day,
      sent: perDay.get(day) ?? 0,
    }));

    return {
      round: {
        id: round.id,
        title: round.title,
        programme: { id: round.programme_id, title: round.programme_title },
        opensAt: round.opens_at.toISOString(),
        closesAt: round.closes_at.toISOString(),
        timezone: zone,
        budgetMinor: Number(round.budget_minor),
      },
      currency: currencyOf(round.currency),
      figures: {
        started: applications.length,
        submitted: sent.length,
        withdrawn: applications.filter((row) => row.status === 'withdrawn').length,
        // Nobody stopped can submit, so one with no check on record passed all the same.
        eligible: sentIds.filter((id) => lastCheck.get(id) !== 'stopped').length,
        asksEligibility: forms.some(asksEligibility),
        decided,
        awarded: awards.length,
        askedMinor: sum(amounts),
        asking: amounts.length,
        budgetsMinor: sum(budgets),
        budgets: budgets.length,
        budgetsDiffer: asked.filter(budgetDiffers).length,
        awardedMinor: sum(awards.map((award) => award.minor)),
      },
      decisionTimes: decisionTimes([...(await timingsOf(tx, sent)).values()], new Date()),
      stages: stagesReached(stages, sent, moves),
      days,
      countries: countries
        .map((row) => ({ code: row.country_code, applications: Number(row.applications) }))
        .sort((a, b) => b.applications - a.applications || a.code.localeCompare(b.code)),
    };
  }

  async function getProgrammeDashboard({
    tx,
    input,
  }: Args<{ params: { programmeId: string } }>): Promise<ProgrammeDashboard> {
    const db = dashboardDb(tx);
    const programme = await db
      .selectFrom('grants.programme')
      .select(['id', 'title'])
      .where('id', '=', input.params.programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();

    const rounds = await db
      .selectFrom('grants.round')
      .select(['id', 'title', 'opens_at', 'closes_at', 'budget_minor', 'currency'])
      .where('programme_id', '=', programme.id)
      .orderBy('opens_at', 'asc')
      .execute();
    const roundIds = rounds.map((round) => round.id);
    const sent =
      roundIds.length === 0
        ? []
        : await db
            .selectFrom('grants.application')
            .select(['id', 'round_id', 'status', 'submitted_at'])
            .where('round_id', 'in', roundIds)
            .where('submitted_at', 'is not', null)
            .execute();
    const sentIds = sent.map((row) => row.id);
    const [awards, asked, payments] = await Promise.all([
      awardsOf(tx, sentIds),
      amountsAsked(
        tx,
        sent.filter((row) => row.status !== 'withdrawn').map((row) => row.id),
      ),
      sentIds.length === 0
        ? Promise.resolve([])
        : db
            .selectFrom('grants.payment')
            .select(['id', 'application_id', 'amount_minor', 'requested_at'])
            .select((eb) => eb.cast<string>('paid_on', 'text').as('paid_on'))
            .where('application_id', 'in', sentIds)
            .execute(),
    ]);
    const states = await statesOf(
      tx,
      payments.filter((row) => row.requested_at !== null).map((row) => row.id),
    );
    const paidOn = (row: (typeof payments)[number]) =>
      row.requested_at === null ? row.paid_on : (states.get(row.id)?.paidOn ?? null);

    const roundOf = new Map(sent.map((row) => [row.id, row.round_id]));
    // Each round's amounts in the base currency at today's rate; a round in a
    // currency with no rate counts nothing and is named in missingRates.
    const converter = await baseConverter(tx);
    const currencyOfRound = new Map(rounds.map((round) => [round.id, currencyOf(round.currency)]));
    const inBase = (roundId: string | undefined, amountMinor: number) =>
      converter.toBase({
        amountMinor,
        currency:
          (roundId === undefined ? undefined : currencyOfRound.get(roundId)) ?? converter.base,
      })?.amountMinor ?? 0;
    const years = new Map<number, { awarded: number; awardedMinor: number; paidMinor: number }>();
    const yearOf = (year: number) => {
      const found = years.get(year);
      if (found !== undefined) return found;
      const made = { awarded: 0, awardedMinor: 0, paidMinor: 0 };
      years.set(year, made);
      return made;
    };
    const start = await yearStartMonth(tx);
    const dayOf = await funderDays(tx);
    for (const award of awards) {
      const year = yearOf(yearOfDay(dayOf(award.decidedAt), start));
      year.awarded += 1;
      year.awardedMinor += inBase(roundOf.get(award.applicationId), award.minor);
    }
    for (const payment of payments) {
      const on = paidOn(payment);
      if (on !== null)
        yearOf(yearOfDay(on, start)).paidMinor += inBase(
          roundOf.get(payment.application_id),
          Number(payment.amount_minor),
        );
    }

    const timings = await timingsOf(tx, sent);
    const now = new Date();
    const shownRounds = rounds.map((round) => {
      const mine = (applicationId: string) => roundOf.get(applicationId) === round.id;
      const won = awards.filter((award) => mine(award.applicationId));
      return {
        id: round.id,
        title: round.title,
        opensAt: round.opens_at.toISOString(),
        closesAt: round.closes_at.toISOString(),
        budgetMinor: inBase(round.id, Number(round.budget_minor)),
        submitted: sent.filter((row) => row.round_id === round.id).length,
        awarded: won.length,
        askedMinor: inBase(
          round.id,
          sum([...asked].flatMap(([id, one]) => (mine(id) ? (askedFor(one) ?? []) : []))),
        ),
        awardedMinor: inBase(round.id, sum(won.map((award) => award.minor))),
        medianDays: decisionTimes(
          [...timings].filter(([id]) => mine(id)).map(([, timing]) => timing),
          now,
        ).medianDays,
      };
    });
    return {
      programme,
      currency: converter.base,
      rounds: shownRounds,
      decisionTimes: decisionTimes([...timings.values()], now),
      years: [...years.entries()]
        .sort(([a], [b]) => a - b)
        .map(([year, figures]) => ({ year, name: yearName(year, start), ...figures })),
      // Read last: the sums above note each currency they had no rate for.
      missingRates: [...converter.missing],
    };
  }

  return { getRoundDashboard, getProgrammeDashboard };
}
