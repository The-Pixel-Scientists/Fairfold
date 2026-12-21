// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register (#172), matched with its contract in
// apps/api/src/modules.ts. It reads every accepted decision with an amount,
// then each grant's varied award, instalments, reports, agreement, closeout
// and officer in one query per table, so the cost grows with the number of
// grants and not with round trips. Paid follows the payment schedule's own
// rule: an instalment sent to Payments is paid once Payments says so.
// Filters and totals run over every grant; only the page is cut.

import {
  currencyOf,
  fieldsFor,
  shownCustomValues,
  type CustomField,
  type CustomValue,
} from '@pixel-scientists/domain/platform';

import { applicantNames } from '../applicants.ts';
import type {
  GrantQuery,
  GrantRegister,
  GrantRow,
  GrantOverview,
  GrantStatus,
  GrantTotals,
  GrantYears,
  ProgrammeFigures,
} from '../../contracts/index.ts';
import { GRANT_PAGE_SIZE } from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { tenantFields } from '../award/fields.ts';
import { baseConverter } from '../currency.ts';
import type { Args, GrantsDependencies, SentPaymentState } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { funderToday } from '@pixel-scientists/db';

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
  'grants.application_owner': { application_id: string; membership_id: string };
  'grants.grant_role': {
    application_id: string;
    role: string;
    membership_id: string;
    starts_on: string;
    ends_on: string | null;
  };
};

/** The grant role whose holder is the grant's officer on the register (#241). */
export const CASE_OFFICER = 'case_officer';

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
}

const byNextPayment = (a: Built, b: Built) =>
  (a.row.nextPayment?.dueOn ?? '9999').localeCompare(b.row.nextPayment?.dueOn ?? '9999');

const sorts: Record<NonNullable<GrantQuery['sort']>, (a: Built, b: Built) => number> = {
  next_payment: byNextPayment,
  awarded: (a, b) => b.row.awardMinor - a.row.awardMinor,
  remaining: (a, b) => b.row.remainingMinor - a.row.remainingMinor,
  organisation: (a, b) => a.row.organisation.name.localeCompare(b.row.organisation.name, 'en-GB'),
  decided: (a, b) => b.row.decidedAt.localeCompare(a.row.decidedAt),
};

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
      .execute();
    if (decisions.length === 0) return [];
    const ids = decisions.map((row) => row.id);

    const onDay = await today(tx);
    const [variations, payments, reports, agreements, closeouts, owners, day, earlier, officers] =
      await Promise.all([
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
        db
          .selectFrom('grants.application_owner')
          .select(['application_id', 'membership_id'])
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
        // The grant's case officer today, where one is named on the grant (#241).
        db
          .selectFrom('grants.grant_role')
          .select(['application_id', 'membership_id'])
          .where('application_id', 'in', ids)
          .where('role', '=', CASE_OFFICER)
          // ISO dates compare as text in the same order as dates.
          .where((eb) => eb(eb.cast<string>('starts_on', 'text'), '<=', onDay))
          .where((eb) =>
            eb.or([eb('ends_on', 'is', null), eb(eb.cast<string>('ends_on', 'text'), '>=', onDay)]),
          )
          .execute(),
      ]);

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
    // After award the officer is the grant's case officer, else whoever owned the submission.
    const ownerOf = new Map([
      ...owners.map((row): [string, string] => [row.application_id, row.membership_id]),
      ...officers.map((row): [string, string] => [row.application_id, row.membership_id]),
    ]);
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
      const unpaid = own.filter((row) => paidOn(row) === null);
      const before = earlier.filter((row) => row.application_id === decision.id);
      const paidMinor =
        sum(paid.map((row) => Number(row.amount_minor))) +
        sum(
          before
            .filter((row) => row.currency === decision.currency)
            .map((row) => Number(row.amount_minor)),
        );
      const currency = currencyOf(decision.currency ?? 'GBP');
      const isClosed = closed.has(decision.id);
      const agreement = agreementOf.get(decision.id);
      const status: GrantStatus = isClosed
        ? 'closed'
        : decision.released_at === null
          ? 'to_release'
          : agreement !== undefined && agreement !== 'accepted'
            ? 'agreement'
            : 'live';
      const open = reportsOf.get(decision.id) ?? [];
      const late = (report: (typeof open)[number]) =>
        report.state !== 'submitted' && report.due_on < day;
      const next = isClosed ? undefined : unpaid[0];
      const report = isClosed ? undefined : open[0];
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
        dueSoonMinor: isClosed
          ? 0
          : sum(unpaid.filter((row) => row.due_on <= soon).map((row) => Number(row.amount_minor))),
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
          remainingMinor: isClosed ? 0 : Math.max(0, awardMinor - paidMinor),
          nextPayment:
            next === undefined
              ? null
              : { dueOn: next.due_on, amountMinor: Number(next.amount_minor) },
          nextReport:
            report === undefined
              ? null
              : { dueOn: report.due_on, title: report.title, late: late(report) },
          reportsLate: isClosed ? 0 : open.filter(late).length,
          officer:
            officerId === null
              ? null
              : { membershipId: officerId, name: officerNames.get(officerId) ?? null },
          decidedAt: decision.recorded_at.toISOString(),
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
    const grants = await allGrants(tx, fields);
    const holds = fieldFilter(fields, query);
    const programmes = [
      ...new Map(grants.map(({ row }) => [row.programme.id, row.programme])).values(),
    ].sort((a, b) => a.title.localeCompare(b.title, 'en-GB'));
    const officer = query.officer === 'me' ? context.membership.id : query.officer;
    const words = query.q?.toLocaleLowerCase('en-GB');
    const shown = grants
      .filter(
        (grant) =>
          (words === undefined ||
            words === '' ||
            grant.row.organisation.name.toLocaleLowerCase('en-GB').includes(words)) &&
          (query.organisation === undefined || grant.row.organisation.id === query.organisation) &&
          (query.programme === undefined || grant.programmeId === query.programme) &&
          (query.status === undefined || grant.row.status === query.status) &&
          (officer === undefined || grant.officerId === officer) &&
          (query.late === undefined || grant.row.reportsLate > 0) &&
          holds(grant.row.custom),
      )
      .sort(
        (a, b) => sorts[query.sort ?? 'next_payment'](a, b) || a.row.id.localeCompare(b.row.id),
      );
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

  /** What the funder awarded and paid each calendar year (#281). */
  async function getGrantYears({ tx }: Args<unknown>): Promise<GrantYears> {
    const grants = await allGrants(tx, fieldsFor(await tenantFields(tx), 'grant'));
    const converter = await baseConverter(tx);
    const years = yearsOf(grants, converter);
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
    const years = yearsOf(grants, converter);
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

  return { listGrants, getProgrammeFigures, getGrantYears, getGrantOverview };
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
    paidMinor: sum(rows.map((row) => inBase(row, row.paidMinor))),
    remainingMinor: sum(rows.map((row) => inBase(row, row.remainingMinor))),
    dueSoonMinor: sum(grants.map((grant) => inBase(grant.row, grant.dueSoonMinor))),
    reportsLate: sum(rows.map((row) => row.reportsLate)),
  };
}

/**
 * What some grants awarded and paid each calendar year, oldest first, by the
 * programme dashboard's rules: an award in the year it was decided, at its
 * current amount, and a payment in the year it was paid.
 */
function yearsOf(grants: readonly Built[], converter: Converter): GrantYears['years'] {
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
    const year = yearOf(new Date(row.decidedAt).getUTCFullYear());
    year.awarded += 1;
    year.awardedMinor += inBase(row.awardMinor, row.currency);
    for (const payment of payments) {
      if (payment.paidOn === '') continue;
      yearOf(Number(payment.paidOn.slice(0, 4))).paidMinor += inBase(
        payment.amountMinor,
        payment.currency,
      );
    }
  }
  return [...years.entries()]
    .sort(([a], [b]) => a - b)
    .map(([year, figures]) => ({ year, ...figures }));
}
