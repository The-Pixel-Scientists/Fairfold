// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The commitment schedule over time (#184), matched with its contracts in
// apps/api/src/modules.ts. Every instalment of an accepted award is read once,
// with its grant's organisation, programme and round, and where it stands in
// Payments; the schedule and the month behind it are both built from that.
//
// - An instalment is paid on its own paid date, or, once sent, on the date
//   Payments paid it. Paid instalments count in the month they were paid,
//   whatever became of the grant since.
// - An unpaid instalment counts in the month it falls due. One due before
//   the first month shown counts in that first month, as it still has to be
//   paid. A closed award's unpaid instalments were released when it closed,
//   so they count nowhere.
// - Carried forward is what stays unpaid past the end of the current
//   financial year, from the funder's own first month of the year.

import type {
  CommitmentMonth,
  CommitmentMonthQuery,
  CommitmentQuery,
  CommitmentSchedule,
} from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { withdrawnOffers } from '../award/status.ts';
import { applicationCurrencies, baseConverter, type BaseConverter } from '../currency.ts';
import type { Args, GrantsDependencies, SentPaymentState } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';

type CommitmentTables = {
  'grants.payment': {
    id: string;
    application_id: string;
    due_on: string;
    amount_minor: string;
    basis: string;
    condition: string;
    paid_on: string | null;
    requested_at: Date | null;
  };
  'grants.decision': { application_id: string; outcome: string };
  'grants.application': {
    id: string;
    status: string;
    organisation_id: string | null;
    applicant_person_id: string;
    round_id: string;
  };
  'grants.round': { id: string; title: string; programme_id: string };
  'grants.programme': { id: string; title: string };
  'grants.closeout': { id: string; application_id: string };
  'app.tenant': { id: string; fiscal_year_start_month: number };
};

const commitmentDb = (tx: Tx) => tx.$extendTables<CommitmentTables>();

/** `2027-04` for the month a `2027-04-30` date is in. */
const monthOf = (date: string) => date.slice(0, 7);

/** The month after `2027-12`: `2028-01`. */
export function nextMonth(month: string): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return number === 12
    ? `${String(year + 1)}-01`
    : `${String(year)}-${String(number + 1).padStart(2, '0')}`;
}

/**
 * The last day of the financial year `today` is in, for a year that starts in
 * month `start` (1 to 12): 31 March 2027 for a year from April, on any day
 * from 1 April 2026 to 31 March 2027.
 */
export function yearEndOf(today: string, start: number): string {
  const [year = 0, month = 1] = today.split('-').map(Number);
  // The year ends in the month before `start`, in this calendar year or the next.
  const endMonth = start === 1 ? 12 : start - 1;
  const endYear = month <= endMonth ? year : year + 1;
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  return `${String(endYear)}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

export type InstalmentState = CommitmentMonth['instalments'][number]['state'];

export interface Instalment {
  readonly id: string;
  readonly submissionId: string;
  readonly organisationId: string;
  readonly programme: { readonly id: string; readonly name: string };
  readonly round: { readonly id: string; readonly name: string };
  readonly dueOn: string;
  readonly amountMinor: number;
  readonly basis: 'liability' | 'contingent';
  readonly condition: string;
  /** Whether its award is closed or its offer withdrawn, so that nothing more is sent. */
  readonly over: boolean;
  readonly state: InstalmentState;
  readonly paidOn: string | null;
}

/** Where an instalment stands, from its own row and Payments' answer for it. */
export function stateOf(
  row: { readonly paid_on: string | null; readonly requested_at: Date | null },
  sent: SentPaymentState | undefined,
): { state: InstalmentState; paidOn: string | null } {
  if (sent?.status === 'paid') return { state: 'paid', paidOn: sent.paidOn ?? row.paid_on };
  if (row.paid_on !== null) return { state: 'paid', paidOn: row.paid_on };
  if (row.requested_at === null || sent === undefined) return { state: 'scheduled', paidOn: null };
  return { state: sent.status, paidOn: null };
}

const empty = () => ({ liabilityMinor: 0, contingentMinor: 0, payments: 0 });

/**
 * Whether an unpaid instalment still counts: its award is not over, or
 * Payments still has it to pay, as one the bank sent back is (#1132).
 */
const owed = (row: Instalment) =>
  row.state !== 'paid' && (!row.over || row.state === 'waiting' || row.state === 'in_run');

export function commitmentHandlers(
  deps: Pick<GrantsDependencies, 'payments'> & {
    /** The awards with money in no instalment yet, of one programme or every one. */
    readonly unscheduledAwards: (
      tx: Tx,
      programme: string | undefined,
    ) => Promise<CommitmentSchedule['unscheduled']>;
  },
) {
  async function statesOf(tx: Tx, ids: readonly string[]) {
    return ids.length === 0 || deps.payments === undefined
      ? new Map<string, SentPaymentState>()
      : deps.payments.states(tx, ids);
  }

  /** Today in UTC, and the funder's first month of the financial year: the session's tenant is the one row it sees. */
  async function calendar(tx: Tx): Promise<{ today: string; yearStart: number }> {
    const row = await commitmentDb(tx)
      .selectFrom('app.tenant')
      .select((eb) => [
        eb
          .fn<string>('to_char', [
            eb.fn('timezone', [eb.val('UTC'), eb.fn('now', [])]),
            eb.val('YYYY-MM-DD'),
          ])
          .as('today'),
        'fiscal_year_start_month',
      ])
      .executeTakeFirstOrThrow();
    return { today: row.today, yearStart: row.fiscal_year_start_month };
  }

  /**
   * Every instalment of an accepted award, of one programme where one is
   * given, in the base currency at today's rate (#144). An instalment in a
   * currency with no rate is left out and named in the converter's `missing`.
   */
  async function instalments(
    tx: Tx,
    toBase: BaseConverter,
    programme?: string,
  ): Promise<Instalment[]> {
    let query = commitmentDb(tx)
      .selectFrom('grants.payment as p')
      .innerJoin('grants.decision as d', 'd.application_id', 'p.application_id')
      .innerJoin('grants.application as a', 'a.id', 'p.application_id')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as g', 'g.id', 'r.programme_id')
      .select((eb) => [
        'p.id',
        'p.application_id',
        // The grantee: the organisation, or the person for an individual's grant (#209).
        eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
        'g.id as programme_id',
        'g.title as programme_title',
        'r.id as round_id',
        'r.title as round_title',
        eb.cast<string>('p.due_on', 'text').as('due_on'),
        'p.amount_minor',
        'p.basis',
        'p.condition',
        eb.cast<string | null>('p.paid_on', 'text').as('paid_on'),
        'p.requested_at',
        eb
          .exists(
            eb
              .selectFrom('grants.closeout as c')
              .select('c.id')
              .whereRef('c.application_id', '=', 'p.application_id'),
          )
          .as('closed'),
      ])
      .where('d.outcome', '=', 'accepted')
      .where('a.status', '<>', 'withdrawn');
    if (programme !== undefined) query = query.where('g.id', '=', programme);
    const rows = await query.orderBy('p.due_on').orderBy('p.id').execute();
    const states = await statesOf(
      tx,
      rows.filter((row) => row.requested_at !== null).map((row) => row.id),
    );
    const takenBack = await withdrawnOffers(tx, [
      ...new Set(rows.map((row) => row.application_id)),
    ]);
    const currencies = await applicationCurrencies(
      tx,
      rows.map((row) => row.application_id),
    );
    return rows.flatMap((row) => {
      const inBase = toBase.toBase({
        amountMinor: Number(row.amount_minor),
        currency: currencies.get(row.application_id) ?? toBase.base,
      });
      if (inBase === null) return [];
      return [
        {
          id: row.id,
          submissionId: row.application_id,
          organisationId: row.organisation_id,
          programme: { id: row.programme_id, name: row.programme_title },
          round: { id: row.round_id, name: row.round_title },
          dueOn: row.due_on,
          amountMinor: inBase.amountMinor,
          basis: row.basis === 'contingent' ? ('contingent' as const) : ('liability' as const),
          condition: row.condition,
          over: Boolean(row.closed) || takenBack.has(row.application_id),
          ...stateOf(row, states.get(row.id)),
        },
      ];
    });
  }

  async function getCommitments({
    tx,
    input,
  }: Args<{ query: CommitmentQuery }>): Promise<CommitmentSchedule> {
    const { today, yearStart } = await calendar(tx);
    const thisMonth = monthOf(today);
    const first = input.query.from ?? thisMonth;
    const count = Number(input.query.months ?? '12');
    const months = [first];
    while (months.length < count) months.push(nextMonth(months.at(-1) ?? first));
    const last = months.at(-1) ?? first;
    const yearEnd = yearEndOf(today, yearStart);

    const byMonth = new Map(months.map((month) => [month, { ...empty(), paidMinor: 0 }]));
    const later = empty();
    const carriedForward = { yearEnd, ...empty() };
    const toBase = await baseConverter(tx);
    for (const row of await instalments(tx, toBase, input.query.programme)) {
      if (row.state === 'paid') {
        const paid = row.paidOn === null ? undefined : byMonth.get(monthOf(row.paidOn));
        if (paid !== undefined) paid.paidMinor += row.amountMinor;
        continue;
      }
      if (!owed(row)) continue;
      const month = monthOf(row.dueOn);
      // A payment past due and not made counts in the first month.
      const bucket = month > last ? later : (byMonth.get(month < first ? first : month) ?? later);
      const key = row.basis === 'liability' ? 'liabilityMinor' : 'contingentMinor';
      bucket[key] += row.amountMinor;
      bucket.payments += 1;
      if (row.dueOn > yearEnd) {
        carriedForward[key] += row.amountMinor;
        carriedForward.payments += 1;
      }
    }
    return {
      currency: toBase.base,
      // Read last: toBase above notes each currency it had no rate for.
      missingRates: [...toBase.missing],
      months: months.map((month) => ({
        month,
        ...(byMonth.get(month) ?? { ...empty(), paidMinor: 0 }),
      })),
      later,
      unscheduled: await deps.unscheduledAwards(tx, input.query.programme),
      thisMonth,
      carriedForward,
    };
  }

  async function getCommitmentMonth({
    tx,
    input,
  }: Args<{ query: CommitmentMonthQuery }>): Promise<CommitmentMonth> {
    const { month, from, programme } = input.query;
    const toBase = await baseConverter(tx);
    const rows = (await instalments(tx, toBase, programme)).filter((row) =>
      row.state === 'paid'
        ? row.paidOn !== null && monthOf(row.paidOn) === month
        : owed(row) &&
          (monthOf(row.dueOn) === month || (from === month && monthOf(row.dueOn) < month)),
    );
    const names = await applicantNames(
      tx,
      rows.map((row) => row.organisationId),
    );
    return {
      currency: toBase.base,
      month,
      instalments: rows.map((row) => ({
        id: row.id,
        submissionId: row.submissionId,
        organisation: { id: row.organisationId, name: names.get(row.organisationId) ?? '' },
        programme: row.programme,
        round: row.round,
        dueOn: row.dueOn,
        amountMinor: row.amountMinor,
        basis: row.basis,
        condition: row.condition,
        state: row.state,
        paidOn: row.paidOn,
      })),
    };
  }

  return { getCommitments, getCommitmentMonth };
}
