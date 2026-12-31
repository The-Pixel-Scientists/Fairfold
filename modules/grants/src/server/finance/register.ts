// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register (#172), matched with its contract in
// apps/api/src/modules.ts. It reads every accepted decision with an amount,
// then each grant's varied award, instalments, reports, agreement, closeout
// and officer in one query per table, so the cost grows with the number of
// grants and not with round trips. Paid follows the payment schedule's own
// rule: an instalment sent to Payments is paid once Payments says so.
// Filters and totals run over every grant; only the page is cut.

import { figuresOn } from '@pixel-scientists/db';
import {
  LANGUAGE,
  currencyOf,
  fieldsFor,
  shownCustomValues,
  type CustomField,
  type CustomValue,
  type Permission,
  searchKey,
} from '@pixel-scientists/domain/platform';

import { applicantNames } from '../applicants.ts';
import type {
  GrantQuery,
  GrantRegister,
  GrantCheckCounts,
  GrantProgress,
  GrantProgressQuery,
  GrantRow,
  GrantSort,
  GrantOverview,
  GrantStatus,
  GrantTotals,
  GrantYears,
  ProgrammeFigures,
} from '../../contracts/index.ts';
import {
  GRANT_PAGE_SIZE,
  grantSorts,
  grantStatuses,
  ratings,
  reasonsFor,
  type GrantRating,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { tenantFields } from '../award/fields.ts';
import { baseConverter } from '../currency.ts';
import { yearEndOf } from './commitments.ts';
import { ratedOn, behindMeasure } from '../ratings/scorecard.ts';
import { ratingsOf, readRatingFacts, readRules } from '../ratings/read.ts';
import { officersOf } from './officers.ts';
import { checksOf, checksRaised, latestReports, owedReports } from './progress.ts';
import { yearName, yearOfDay, yearStartMonth } from './years.ts';
import {
  waitsAgain,
  type Args,
  type GrantsDependencies,
  type SentPaymentState,
} from '../programme/context.ts';
import { withdrawnOffers } from '../award/status.ts';
import type { Tx } from '../programme/tables.ts';
import { funderDays, funderToday } from '@pixel-scientists/db';

type RegisterTables = {
  'grants.history_payment': {
    application_id: string;
    amount_minor: string;
    currency: string;
    paid_on: string;
  };
  'grants.decision': {
    application_id: string;
    outcome: string;
    amount_minor: string | null;
    currency: string | null;
    released_at: Date | null;
    recorded_at: Date;
  };
  'grants.application': {
    id: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
    custom: unknown;
    status: string;
  };
  'grants.round': { id: string; title: string; programme_id: string };
  'grants.programme': { id: string; title: string };
  'grants.variation': {
    application_id: string;
    award_after_minor: string;
    status: string;
    settled_at: Date | null;
    id: string;
  };
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    amount_minor: string;
    paid_on: string | null;
    requested_at: Date | null;
    position: number;
    basis: string;
  };
  'grants.progress_report': {
    application_id: string;
    title: string;
    due_on: string;
    state: string;
    created_at: Date;
  };
  'grants.agreement': { application_id: string; state: string };
  'grants.closeout': { application_id: string };
  'grants.repayment': { application_id: string; amount_minor: string; status: string };
  'grants.grant_dates': {
    application_id: string;
    starts_on: string | null;
    ends_on: string | null;
  };
  'grants.original_terms': { application_id: string; ends_on: string | null };
  'grants.fellowship': {
    application_id: string;
    starts_on: string;
    first_ends_on: string;
    ends_on: string;
  };
  'app.tenant': { id: string; fiscal_year_start_month: number };
  'app.tenant_module': { module: string; enabled: boolean };
};

const registerDb = (tx: Tx) => tx.$extendTables<RegisterTables>();

const DAY = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD`, `days` after `day`. */
const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), [row]);
    else group.push(row);
  }
  return groups;
}

/** One grant with what the filters and sorts need beyond its row. */
interface Built {
  readonly row: GrantRow;
  readonly programmeId: string;
  readonly officerId: string | null;
  readonly dueSoonMinor: number;
  /** Each payment made on the grant, with the day it was paid, for the years view (#281). */
  readonly payments: readonly {
    paidOn: string;
    amountMinor: number;
    currency: GrantRow['currency'];
  }[];
  /** What is awarded and in no instalment yet. */
  readonly unscheduledMinor: number;
  /**
   * Each instalment still to pay, in the grant's currency. Once the grant is
   * closed or its offer withdrawn (#347), only one still with Payments, such
   * as one the bank sent back (#1132).
   */
  readonly owed: readonly {
    dueOn: string;
    amountMinor: number;
    basis: 'liability' | 'contingent';
  }[];
  /** Of those, each that is not on its way to be paid. */
  readonly unsent: readonly { id: string; dueOn: string }[];
}

/** A live grant, with what needs somebody on it. */
export interface LiveGrant {
  readonly row: GrantRow;
  readonly checks: GrantCheckCounts;
}

const STATUS_ORDER = Object.keys(grantStatuses);

/** What a grant sorts by, or null when it has nothing to sort by. */
const sortValues: Record<GrantSort, (row: GrantRow) => string | number | null> = {
  organisation: (row) => row.organisation.name,
  status: (row) => STATUS_ORDER.indexOf(row.status),
  decided: (row) => row.decidedAt,
  awarded: (row) => row.awardMinor,
  paid: (row) => row.paidMinor,
  remaining: (row) => row.remainingMinor,
  next_payment: (row) => row.nextPayment?.dueOn ?? null,
  next_report: (row) => row.nextReport?.dueOn ?? null,
  officer: (row) => row.officer?.name ?? null,
  rating: (row) =>
    row.rating === null || row.rating.rating === null ? null : ratings.indexOf(row.rating.rating),
};

/** Grants in the order asked for, those with nothing to sort by last, and equal ones by id. */
export function inOrder({ sort = 'next_payment', dir }: Pick<GrantQuery, 'sort' | 'dir'>) {
  const value = sortValues[sort];
  const direction = (dir ?? grantSorts[sort]) === 'asc' ? 1 : -1;
  return (a: { readonly row: GrantRow }, b: { readonly row: GrantRow }): number => {
    const [left, right] = [value(a.row), value(b.row)];
    if (left === null || right === null) {
      if (left !== right) return left === null ? 1 : -1;
      return a.row.id.localeCompare(b.row.id);
    }
    const compared =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), LANGUAGE);
    return direction * compared || a.row.id.localeCompare(b.row.id);
  };
}

/**
 * Whether a grant's values pass the own-field filter: a list field holding
 * the choice, or a yes-or-no field answered so. No filter, or a field that is
 * not a list or yes-or-no field on grants now, keeps every grant.
 */
function fieldFilter(
  fields: readonly CustomField[],
  query: GrantQuery,
): (values: Readonly<Record<string, CustomValue>>) => boolean {
  const field = fields.find(({ key }) => key === query.field);
  const wanted = query.value;
  if (field === undefined || wanted === undefined) return () => true;
  switch (field.type) {
    case 'choice':
    case 'select':
      return (values) => values[field.key] === wanted;
    case 'multi_choice':
      return (values) => {
        const value = values[field.key];
        return Array.isArray(value) && value.includes(wanted);
      };
    case 'yes_no':
      return (values) => values[field.key] === (wanted === 'yes');
    default:
      return () => true;
  }
}

/** Whether a check rates a grant red or amber. */
const foundBy = (rating: GrantRating | undefined, check: GrantQuery['check']) =>
  rating?.checks.some(
    (result) => result.check === check && (result.rating === 'red' || result.rating === 'amber'),
  ) ?? false;

/** A caller whose permissions say how much of a row they get. */
export interface ReadsAs {
  readonly context: { readonly membership: { readonly permissions: ReadonlySet<Permission> } };
}

const NOT_RATED = { rating: null, reasons: [], byHand: false };

/** A rating as a row shows it: with what the figure or check asked about found, or else the checks that gave it. */
function shownRating(
  rating: GrantRating | undefined,
  { check }: GrantQuery,
  behind: string | undefined,
): GrantRow['rating'] {
  if (behind !== undefined) {
    return {
      rating: rating?.rating ?? null,
      reasons: [behind],
      byHand: (rating?.byHand ?? null) !== null,
    };
  }
  if (rating === undefined) return null;
  const checked =
    check === undefined
      ? reasonsFor(rating.checks)
      : rating.checks.filter((result) => result.check === check);
  return {
    rating: rating.rating,
    reasons:
      check === undefined && rating.byHand !== null
        ? [rating.byHand.reason]
        : checked.map(({ words }) => words),
    byHand: rating.byHand !== null,
  };
}

export function registerHandlers(deps: Pick<GrantsDependencies, 'payments'>) {
  async function statesOf(
    tx: Tx,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, SentPaymentState>> {
    return ids.length === 0 || deps.payments === undefined
      ? new Map()
      : deps.payments.states(tx, ids);
  }

  /** The funder's own today (#239). */
  function today(tx: Tx): Promise<string> {
    return funderToday(tx);
  }

  /** When each grant starts and ends, and first ended, from its own dates or its fellowship's (ADR 0098). */
  async function datesOf(tx: Tx, ids: readonly string[]) {
    const db = registerDb(tx);
    const [dates, originals, fellowships] = await Promise.all([
      db
        .selectFrom('grants.grant_dates')
        .select((eb) => [
          'application_id',
          eb.cast<string | null>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        ])
        .where('application_id', 'in', ids)
        .execute(),
      db
        .selectFrom('grants.original_terms')
        .select((eb) => ['application_id', eb.cast<string | null>('ends_on', 'text').as('ends_on')])
        .where('application_id', 'in', ids)
        .execute(),
      db
        .selectFrom('grants.fellowship')
        .select((eb) => [
          'application_id',
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string>('first_ends_on', 'text').as('first_ends_on'),
          eb.cast<string>('ends_on', 'text').as('ends_on'),
        ])
        .where('application_id', 'in', ids)
        .execute(),
    ]);
    const firstEnds = new Map(originals.map((row) => [row.application_id, row.ends_on]));
    return new Map([
      ...dates.map(
        (row) =>
          [
            row.application_id,
            {
              startsOn: row.starts_on,
              endsOn: row.ends_on,
              firstEndsOn: firstEnds.get(row.application_id) ?? null,
            },
          ] as const,
      ),
      ...fellowships.map(
        (row) =>
          [
            row.application_id,
            { startsOn: row.starts_on, endsOn: row.ends_on, firstEndsOn: row.first_ends_on },
          ] as const,
      ),
    ]);
  }

  /** Every grant the funder has made, built into rows. */
  async function allGrants(tx: Tx, fields: readonly CustomField[]): Promise<Built[]> {
    const db = registerDb(tx);
    const decisions = await db
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select((eb) => [
        'a.id',
        'a.custom',
        // The grantee: the organisation, or the person for an individual's grant (#209).
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
        'd.amount_minor',
        'd.currency',
        'd.released_at',
        'd.recorded_at',
        'r.id as round_id',
        'r.title as round_title',
        'p.id as programme_id',
        'p.title as programme_title',
      ])
      .where('d.outcome', '=', 'accepted')
      .where('d.amount_minor', 'is not', null)
      // Withdrawn before its award was released, an application is no grant (#1162).
      .where('a.status', '<>', 'withdrawn')
      .execute();
    if (decisions.length === 0) return [];
    const ids = decisions.map((row) => row.id);

    const onDay = await today(tx);
    const [
      variations,
      payments,
      reports,
      agreements,
      closeouts,
      day,
      earlier,
      ownerOf,
      takenBack,
      repayments,
    ] = await Promise.all([
      db
        .selectFrom('grants.variation')
        .select(['application_id', 'award_after_minor'])
        .where('application_id', 'in', ids)
        .where('status', '=', 'applied')
        .orderBy('settled_at')
        .orderBy('id')
        .execute(),
      db
        .selectFrom('grants.payment')
        .select((eb) => [
          'id',
          'application_id',
          eb.cast<string>('due_on', 'text').as('due_on'),
          'amount_minor',
          eb.cast<string | null>('paid_on', 'text').as('paid_on'),
          'requested_at',
          'basis',
        ])
        .where('application_id', 'in', ids)
        .orderBy('due_on')
        .orderBy('position')
        .execute(),
      db
        .selectFrom('grants.progress_report')
        .select((eb) => [
          'application_id',
          'title',
          eb.cast<string>('due_on', 'text').as('due_on'),
          'state',
        ])
        .where('application_id', 'in', ids)
        .where('state', '<>', 'accepted')
        .orderBy('due_on')
        .orderBy('created_at')
        .execute(),
      db
        .selectFrom('grants.agreement')
        .select(['application_id', 'state'])
        .where('application_id', 'in', ids)
        .execute(),
      db
        .selectFrom('grants.closeout')
        .select('application_id')
        .where('application_id', 'in', ids)
        .execute(),
      Promise.resolve(onDay),
      // Payments another system made before Fairfold (#215) count as paid.
      db
        .selectFrom('grants.history_payment')
        .select((eb) => [
          'application_id',
          'amount_minor',
          'currency',
          eb.cast<string>('paid_on', 'text').as('paid_on'),
        ])
        .where('application_id', 'in', ids)
        .execute(),
      officersOf(tx, ids, onDay),
      withdrawnOffers(tx, ids),
      db
        .selectFrom('grants.repayment')
        .select((eb) => ['application_id', eb.fn.sum<string>('amount_minor').as('minor')])
        .where('application_id', 'in', ids)
        .where('status', '=', 'recorded')
        .groupBy('application_id')
        .execute(),
    ]);

    const termsOf = await datesOf(tx, ids);

    // The last variation applied wins, as currentAward() reads it.
    const varied = new Map(
      variations.map((row) => [row.application_id, Number(row.award_after_minor)]),
    );
    const states = await statesOf(
      tx,
      payments.filter((row) => row.requested_at !== null).map((row) => row.id),
    );
    const paidOn = (row: (typeof payments)[number]) =>
      row.requested_at === null ? row.paid_on : (states.get(row.id)?.paidOn ?? null);
    const paymentsOf = groupBy(payments, (row) => row.application_id);
    const reportsOf = groupBy(reports, (row) => row.application_id);
    const agreementOf = new Map(agreements.map((row) => [row.application_id, row.state]));
    const closed = new Set(closeouts.map((row) => row.application_id));
    const repaid = new Map(repayments.map((row) => [row.application_id, Number(row.minor)]));
    const [organisations, officerNames] = await Promise.all([
      applicantNames(
        tx,
        decisions.map((row) => row.organisation_id),
      ),
      namesOf(tx, [...new Set(ownerOf.values())]),
    ]);
    const names = organisations;
    const soon = addDays(day, 90);

    return decisions.map((decision): Built => {
      const awardMinor = varied.get(decision.id) ?? Number(decision.amount_minor);
      const own = paymentsOf.get(decision.id) ?? [];
      const paid = own.filter((row) => paidOn(row) !== null);
      const isClosed = closed.has(decision.id);
      const isTakenBack = takenBack.has(decision.id);
      const isOver = isClosed || isTakenBack;
      // Nothing more is owed once it is over, but what Payments still has to pay.
      const unpaid = own.filter((row) => paidOn(row) === null && (!isOver || states.has(row.id)));
      const unpaidMinor = sum(unpaid.map((row) => Number(row.amount_minor)));
      const before = earlier.filter((row) => row.application_id === decision.id);
      const paidMinor =
        sum(paid.map((row) => Number(row.amount_minor))) +
        sum(
          before
            .filter((row) => row.currency === decision.currency)
            .map((row) => Number(row.amount_minor)),
        );
      const currency = currencyOf(decision.currency ?? 'GBP');
      const agreement = agreementOf.get(decision.id);
      const status: GrantStatus = isClosed
        ? 'closed'
        : isTakenBack
          ? 'withdrawn'
          : decision.released_at === null
            ? 'to_release'
            : agreement !== undefined && agreement !== 'accepted'
              ? 'agreement'
              : 'live';
      const remainingMinor = isOver ? unpaidMinor : Math.max(0, awardMinor - paidMinor);
      const open = reportsOf.get(decision.id) ?? [];
      const late = (report: (typeof open)[number]) =>
        report.state !== 'submitted' && report.due_on < day;
      const next = unpaid[0];
      const report = isOver ? undefined : open[0];
      const officerId = ownerOf.get(decision.id) ?? null;
      return {
        programmeId: decision.programme_id,
        officerId,
        payments: [
          ...paid.map((row) => ({
            paidOn: paidOn(row) ?? '',
            amountMinor: Number(row.amount_minor),
            currency,
          })),
          // An earlier system's payment keeps its own currency (#215).
          ...before.map((row) => ({
            paidOn: row.paid_on,
            amountMinor: Number(row.amount_minor),
            currency: currencyOf(row.currency),
          })),
        ],
        unscheduledMinor: isOver ? 0 : Math.max(0, remainingMinor - unpaidMinor),
        owed: unpaid.map((row) => ({
          dueOn: row.due_on,
          amountMinor: Number(row.amount_minor),
          basis: row.basis === 'contingent' ? ('contingent' as const) : ('liability' as const),
        })),
        unsent: unpaid
          // One that Payments cancelled, or the bank sent back and no run pays again yet, is
          // not on its way either.
          .filter((row) => {
            const state = row.requested_at === null ? undefined : states.get(row.id);
            return state === undefined || waitsAgain(state);
          })
          .map((row) => ({ id: row.id, dueOn: row.due_on })),
        dueSoonMinor: sum(
          unpaid.filter((row) => row.due_on <= soon).map((row) => Number(row.amount_minor)),
        ),
        row: {
          id: decision.id,
          organisation: {
            id: decision.organisation_id,
            name: names.get(decision.organisation_id) ?? '',
          },
          programme: { id: decision.programme_id, title: decision.programme_title },
          round: { id: decision.round_id, title: decision.round_title },
          status,
          currency,
          awardMinor,
          paidMinor,
          repaidMinor: repaid.get(decision.id) ?? 0,
          remainingMinor,
          nextPayment:
            next === undefined
              ? null
              : { dueOn: next.due_on, amountMinor: Number(next.amount_minor) },
          nextReport:
            report === undefined
              ? null
              : { dueOn: report.due_on, title: report.title, late: late(report) },
          reportsLate: isOver ? 0 : open.filter(late).length,
          officer:
            officerId === null
              ? null
              : { membershipId: officerId, name: officerNames.get(officerId) ?? null },
          terms: {
            ...(termsOf.get(decision.id) ?? { startsOn: null, endsOn: null, firstEndsOn: null }),
            firstAwardMinor: Number(decision.amount_minor),
          },
          decidedAt: decision.recorded_at.toISOString(),
          rating: null,
          custom: shownCustomValues(fields, 'grant', decision.custom),
        },
      };
    });
  }

  async function listGrants({
    tx,
    context,
    input,
  }: Args<{ query: GrantQuery }>): Promise<GrantRegister> {
    const { query } = input;
    const fields = fieldsFor(await tenantFields(tx), 'grant');
    const onGrant = await figuresOn(tx, 'grant');
    const onOrganisation = await figuresOn(tx, 'organisation');
    const figures = [...onGrant.fields, ...onOrganisation.fields];
    const day = await today(tx);
    const { rules } = await readRules(tx);
    const facts = await readRatingFacts(tx, deps);
    const rated = ratedOn(facts, rules, day);
    const behind = behindMeasure(facts, rated, rules, query.measure, day);
    const grants = (await allGrants(tx, fields)).map((grant): Built => ({
      ...grant,
      row: {
        ...grant.row,
        custom: {
          ...grant.row.custom,
          ...onGrant.values.get(grant.row.id),
          ...onOrganisation.values.get(grant.row.organisation.id),
        },
        rating: shownRating(rated.get(grant.row.id), query, behind.get(grant.row.id)),
      },
    }));
    const holds = fieldFilter([...fields, ...figures], query);
    const programmes = [
      ...new Map(grants.map(({ row }) => [row.programme.id, row.programme])).values(),
    ].sort((a, b) => a.title.localeCompare(b.title, LANGUAGE));
    const officer = query.officer === 'me' ? context.membership.id : query.officer;
    const words = searchKey(query.q ?? '');
    const shown = grants
      .filter(
        (grant) =>
          (words === '' || searchKey(grant.row.organisation.name).includes(words)) &&
          (query.organisation === undefined || grant.row.organisation.id === query.organisation) &&
          (query.programme === undefined || grant.programmeId === query.programme) &&
          (query.status === undefined || grant.row.status === query.status) &&
          (officer === undefined || grant.officerId === officer) &&
          (query.late === undefined || grant.row.reportsLate > 0) &&
          (query.rating === undefined ||
            (grant.row.rating !== null && (grant.row.rating.rating ?? 'none') === query.rating)) &&
          (query.measure === undefined || behind.has(grant.row.id)) &&
          (query.check === undefined || foundBy(rated.get(grant.row.id), query.check)) &&
          holds(grant.row.custom),
      )
      .sort(inOrder(query));
    const size = query.all === 'yes' ? Math.max(1, shown.length) : GRANT_PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(shown.length / size));
    const page = Math.min(Number(query.page ?? '1'), pages);
    const rows = shown.map(({ row }) => row);
    // Totals in the base currency, so grants in several currencies add up (#144).
    const converter = await baseConverter(tx);
    return {
      currency: converter.base,
      totals: totalsOf(shown, converter),
      grants: rows.slice((page - 1) * size, page * size),
      page,
      pages,
      programmes,
      fields,
      figures,
      // Read last: toBase above notes each currency it had no rate for.
      missingRates: [...converter.missing],
    };
  }

  /** Each programme's grants added up, in the base currency, from the same grants the register lists. */
  async function getProgrammeFigures({ tx }: Args<object>): Promise<ProgrammeFigures> {
    const grants = await allGrants(tx, fieldsFor(await tenantFields(tx), 'grant'));
    const converter = await baseConverter(tx);
    const inBase = (row: GrantRow, amountMinor: number) =>
      converter.toBase({ amountMinor, currency: row.currency })?.amountMinor ?? 0;
    const programmes = new Map<string, ProgrammeFigures['programmes'][number]>();
    for (const { programmeId, row } of grants) {
      const figures = programmes.get(programmeId) ?? {
        id: programmeId,
        grants: 0,
        live: 0,
        awardedMinor: 0,
        paidMinor: 0,
      };
      figures.grants += 1;
      if (row.status === 'live') figures.live += 1;
      figures.awardedMinor += inBase(row, row.awardMinor);
      figures.paidMinor += inBase(row, row.paidMinor);
      programmes.set(programmeId, figures);
    }
    return {
      currency: converter.base,
      programmes: [...programmes.values()],
      // Read last: toBase above notes each currency it had no rate for.
      missingRates: [...converter.missing],
    };
  }

  /** What the funder awarded and paid each of its financial years (#281, #349). */
  async function getGrantYears({ tx }: Args<unknown>): Promise<GrantYears> {
    const grants = await allGrants(tx, fieldsFor(await tenantFields(tx), 'grant'));
    const converter = await baseConverter(tx);
    const years = yearsOf(grants, converter, await yearStartMonth(tx), await funderDays(tx));
    // Read last: toBase above notes each currency it had no rate for.
    return { currency: converter.base, years, missingRates: [...converter.missing] };
  }

  /**
   * Home's grant figures from one read of the register (#294), where Home
   * once asked the register four times and the years once more.
   */
  async function getGrantOverview({ tx, context }: Args<unknown>): Promise<GrantOverview> {
    const grants = await allGrants(tx, fieldsFor(await tenantFields(tx), 'grant'));
    const converter = await baseConverter(tx);
    const mine = grants.filter(
      (grant) => grant.officerId === context.membership.id && grant.row.status === 'live',
    );
    const totals = totalsOf(grants, converter);
    const years = yearsOf(grants, converter, await yearStartMonth(tx), await funderDays(tx));
    return {
      currency: converter.base,
      totals,
      unreleased: grants.filter((grant) => grant.row.status === 'to_release').length,
      mine: {
        live: mine.length,
        late: mine.filter((grant) => grant.row.reportsLate > 0).length,
      },
      years,
      // Read last: the sums above note each currency they had no rate for.
      missingRates: [...converter.missing],
    };
  }

  /**
   * Where this financial year's grant-making stands, by programme, for a
   * board pack (#347). The year is the funder's own, from its first month;
   * amounts are in the base currency. Only released grants count (rule 8),
   * so a pack never shows an award the grantee has not been told of.
   * Null while grants is switched off.
   */
  async function grantMakingYear(tx: Tx): Promise<GrantMakingYear | null> {
    const on = await registerDb(tx)
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'grants')
      .executeTakeFirst();
    if (on?.enabled !== true) return null;
    const [grants, onDay, dayOf, tenant] = await Promise.all([
      allGrants(tx, []),
      today(tx),
      funderDays(tx),
      registerDb(tx)
        .selectFrom('app.tenant')
        .select('fiscal_year_start_month')
        .executeTakeFirstOrThrow(),
    ]);
    const converter = await baseConverter(tx);
    const { from, to } = financialYearOf(onDay, tenant.fiscal_year_start_month);
    const inYear = (day: string) => day >= from && day <= to;
    const inBase = (amountMinor: number, currency: GrantRow['currency']) =>
      converter.toBase({ amountMinor, currency })?.amountMinor ?? 0;
    const programmes = new Map<string, GrantMakingYear['programmes'][number]>();
    for (const { row, payments, owed } of grants) {
      if (row.status === 'to_release') continue;
      const line = programmes.get(row.programme.id) ?? {
        id: row.programme.id,
        name: row.programme.title,
        awarded: 0,
        awardedMinor: 0,
        paidMinor: 0,
        dueThisYearMinor: 0,
        afterYearMinor: 0,
        contingentMinor: 0,
      };
      if (inYear(dayOf(new Date(row.decidedAt)))) {
        line.awarded += 1;
        line.awardedMinor += inBase(row.awardMinor, row.currency);
      }
      for (const payment of payments) {
        if (inYear(payment.paidOn)) line.paidMinor += inBase(payment.amountMinor, payment.currency);
      }
      for (const instalment of owed) {
        const amount = inBase(instalment.amountMinor, row.currency);
        // One overdue and not paid is still to pay this year.
        if (instalment.dueOn <= to) line.dueThisYearMinor += amount;
        else line.afterYearMinor += amount;
        if (instalment.basis === 'contingent') line.contingentMinor += amount;
      }
      programmes.set(row.programme.id, line);
    }
    const shown = [...programmes.values()]
      .filter(
        (line) => line.awarded + line.paidMinor + line.dueThisYearMinor + line.afterYearMinor > 0,
      )
      .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE));
    return {
      currency: converter.base,
      from,
      to,
      today: onDay,
      programmes: shown,
      // Read last: the sums above note each currency they had no rate for.
      missingRates: [...converter.missing],
    };
  }

  /** Every grant as the register lists it, for the scorecard to add up. */
  const registerRows = async (tx: Tx): Promise<readonly GrantRow[]> =>
    (await allGrants(tx, [])).map(({ row }) => row);

  /** The awards with money in no instalment yet, for the commitments page to add to its months (#1077). */
  async function unscheduledAwards(
    tx: Tx,
    programme: string | undefined,
  ): Promise<{ awards: number; amountMinor: number }> {
    const converter = await baseConverter(tx);
    const found = (await allGrants(tx, [])).filter(
      (grant) =>
        grant.unscheduledMinor > 0 && (programme === undefined || grant.programmeId === programme),
    );
    return {
      awards: found.length,
      amountMinor: sum(
        found.map(
          ({ row, unscheduledMinor }) =>
            converter.toBase({ amountMinor: unscheduledMinor, currency: row.currency })
              ?.amountMinor ?? 0,
        ),
      ),
    };
  }

  /** Every live grant, as the register counts them, with its checks (progress.ts). */
  async function liveGrants(tx: Tx): Promise<readonly LiveGrant[]> {
    const grants = (await allGrants(tx, [])).filter(({ row }) => row.status === 'live');
    const checks = await checksOf(tx, grants, await today(tx));
    return grants.flatMap(({ row }) => {
      const own = checks.get(row.id);
      return own === undefined ? [] : [{ row, checks: own }];
    });
  }

  /** How every live grant is doing, those with the most to act on first. */
  async function getGrantProgress({
    tx,
    input,
    context,
  }: Args<{ query: GrantProgressQuery }> & ReadsAs): Promise<GrantProgress> {
    const live = await liveGrants(tx);
    const ids = live.map(({ row }) => row.id);
    const { reports, questions } = await latestReports(tx, ids, input.query.question);
    const day = await today(tx);
    const owed = await owedReports(tx, ids, day);
    const rated = await ratingsOf(tx, deps, day);
    // A colleague wrote the reason for a rating set by hand for those who can open the grant.
    const readsReasons = context.membership.permissions.has('grants.applications.read');
    const ratingOf = (id: string) => {
      const rating = shownRating(rated.get(id), {}, undefined) ?? NOT_RATED;
      return rating.byHand && !readsReasons ? { ...rating, reasons: [] } : rating;
    };
    return {
      today: day,
      questions,
      grants: [...live]
        .sort(
          (a, b) =>
            checksRaised(b.checks) - checksRaised(a.checks) ||
            a.row.organisation.name.localeCompare(b.row.organisation.name, LANGUAGE) ||
            a.row.id.localeCompare(b.row.id),
        )
        .map(({ row, checks }) => ({
          id: row.id,
          organisation: row.organisation,
          programme: row.programme,
          round: row.round,
          officer: row.officer,
          currency: row.currency,
          awardMinor: row.awardMinor,
          paidMinor: row.paidMinor,
          startsOn: row.terms?.startsOn ?? null,
          endsOn: row.terms?.endsOn ?? null,
          checks,
          lateReport: owed.get(row.id)?.lateReport ?? null,
          sentBack: owed.get(row.id)?.sentBack ?? null,
          rating: ratingOf(row.id),
          latestReport: reports.get(row.id) ?? null,
        })),
    };
  }

  return {
    listGrants,
    getProgrammeFigures,
    getGrantYears,
    getGrantOverview,
    grantMakingYear,
    registerRows,
    unscheduledAwards,
    getGrantProgress,
    liveGrants,
  };
}

/** One programme's line in the year's grant-making (#347), in the base currency. */
export interface GrantMakingProgramme {
  readonly id: string;
  readonly name: string;
  /** Grants decided this financial year, and their amount now. */
  awarded: number;
  awardedMinor: number;
  /** Paid this financial year, whichever way it was paid. */
  paidMinor: number;
  /** Still to pay by the year end, overdue instalments included. */
  dueThisYearMinor: number;
  /** Still to pay after the year end. */
  afterYearMinor: number;
  /** Of what is still to pay, the part that waits on a condition. */
  contingentMinor: number;
}

export interface GrantMakingYear {
  readonly currency: GrantRow['currency'];
  /** The first and last days of the funder's financial year that holds today. */
  readonly from: string;
  readonly to: string;
  readonly today: string;
  /** Programmes with anything awarded, paid or still to pay, by name. */
  readonly programmes: readonly GrantMakingProgramme[];
  /** Currencies with no rate recorded: their grants are left out of the amounts. */
  readonly missingRates: readonly GrantRow['currency'][];
}

/**
 * The first and last days of the financial year `today` falls in, for a year
 * starting in month `start` (1 to 12): 1 April 2026 to 31 March 2027 for a
 * year from April, on any day in between.
 */
export function financialYearOf(today: string, start: number): { from: string; to: string } {
  const [year = 0, month = 1] = today.split('-').map(Number);
  const startYear = month >= start ? year : year - 1;
  return {
    from: `${String(startYear)}-${String(start).padStart(2, '0')}-01`,
    to: yearEndOf(today, start),
  };
}

type Converter = Awaited<ReturnType<typeof baseConverter>>;

/** The totals of some grants, in the base currency so several currencies add up (#144). */
function totalsOf(grants: readonly Built[], converter: Converter): GrantTotals {
  const inBase = (row: GrantRow, amountMinor: number) =>
    converter.toBase({ amountMinor, currency: row.currency })?.amountMinor ?? 0;
  const rows = grants.map(({ row }) => row);
  return {
    grants: rows.length,
    live: rows.filter((row) => row.status === 'live').length,
    awardedMinor: sum(rows.map((row) => inBase(row, row.awardMinor))),
    unreleasedMinor: sum(
      rows.filter((row) => row.status === 'to_release').map((row) => inBase(row, row.awardMinor)),
    ),
    paidMinor: sum(rows.map((row) => inBase(row, row.paidMinor))),
    repaidMinor: sum(rows.map((row) => inBase(row, row.repaidMinor))),
    remainingMinor: sum(rows.map((row) => inBase(row, row.remainingMinor))),
    releasedMinor: sum(
      rows
        .filter((row) => row.status === 'closed' || row.status === 'withdrawn')
        .map((row) =>
          inBase(row, Math.max(0, row.awardMinor - row.paidMinor - row.remainingMinor)),
        ),
    ),
    dueSoonMinor: sum(grants.map((grant) => inBase(grant.row, grant.dueSoonMinor))),
    reportsLate: sum(rows.map((row) => row.reportsLate)),
  };
}

/**
 * What some grants awarded and paid each of the funder's financial years
 * (#349), oldest first, by the programme dashboard's rules: an award in the
 * year it was decided, at its current amount, and a payment in the year it
 * was paid. The day it was decided is the funder's own (`dayOf`).
 */
function yearsOf(
  grants: readonly Built[],
  converter: Converter,
  start: number,
  dayOf: (at: Date) => string,
): GrantYears['years'] {
  const inBase = (amountMinor: number, currency: GrantRow['currency']) =>
    converter.toBase({ amountMinor, currency })?.amountMinor ?? 0;
  const years = new Map<number, { awarded: number; awardedMinor: number; paidMinor: number }>();
  const yearOf = (year: number) => {
    const found = years.get(year);
    if (found !== undefined) return found;
    const made = { awarded: 0, awardedMinor: 0, paidMinor: 0 };
    years.set(year, made);
    return made;
  };
  for (const { row, payments } of grants) {
    const year = yearOf(yearOfDay(dayOf(new Date(row.decidedAt)), start));
    year.awarded += 1;
    year.awardedMinor += inBase(row.awardMinor, row.currency);
    for (const payment of payments) {
      if (payment.paidOn === '') continue;
      yearOf(yearOfDay(payment.paidOn, start)).paidMinor += inBase(
        payment.amountMinor,
        payment.currency,
      );
    }
  }
  return [...years.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, figures]) => ({ year, name: yearName(year, start), ...figures }));
}
