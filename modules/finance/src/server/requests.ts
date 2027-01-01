// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payment requests (ADR 0052): another tool's ask to pay a payee an amount
// by a date. A request names its source, and a source has one request that
// is not cancelled, so asking twice pays once. Payments never reads the
// source's tables: the tool that asked reads back where its requests stand
// through `financePayments` below, in its own request's transaction.

import { convert, currencyOf, type Currency } from '@pixel-scientists/domain/platform';
import {
  financeRefusals,
  MAX_LEDGER_ROWS,
  MAX_LISTED_REQUESTS,
  type FinanceRefusal,
  type PaymentLedger,
  type PaymentLedgerQuery,
  type PaymentRequest,
  type PaymentRequestList,
  type PaymentRequestStatus,
  type PaymentRequestTotals,
} from '../contracts/index.ts';
import {
  constraintOf,
  financeDb,
  iso,
  tenantOf,
  type Args,
  type FinanceContext,
  type FinanceDependencies,
  type Tx,
  withdrawnSources,
} from './context.ts';
import { funderToday } from '@pixel-scientists/db';
import { noReturns, returnFacts, returnHandlers, type ReturnFacts } from './returns.ts';

interface RequestRow {
  readonly id: string;
  readonly payee_party_id: string;
  readonly amount_minor: string;
  readonly currency: string;
  readonly base_currency: string;
  readonly rate: string | null;
  readonly base_amount_minor: string;
  readonly due_on: string;
  readonly source_module: string;
  readonly source_kind: string;
  readonly source_id: string;
  readonly status: string;
  readonly paid_on: string | null;
  readonly requested_at: Date;
  readonly run_id: string | null;
  readonly payable: boolean;
  readonly again_of: string | null;
  readonly returned_on: string | null;
  readonly returned_reason: string | null;
  readonly returned_note: string;
  readonly left_bank_on?: string | null;
  readonly accounts_number?: string | null;
}

/** The requests, each with the run it is in. */
const requestsOf = (tx: Tx) =>
  financeDb(tx)
    .selectFrom('finance.payment_request as r')
    .leftJoin('finance.payment_run_item as i', 'i.request_id', 'r.id');

type Requests = ReturnType<typeof requestsOf>;

/** Only the requests that stand at `status`; every one where none is given. */
function standingAt(requests: Requests, status: PaymentRequestStatus | undefined): Requests {
  if (status === 'waiting') {
    return requests.where('r.status', '=', 'requested').where('i.run_id', 'is', null);
  }
  if (status === 'in_run') {
    return requests.where('r.status', '=', 'requested').where('i.run_id', 'is not', null);
  }
  return status === undefined ? requests : requests.where('r.status', '=', status);
}

/** `day` moved on by `days`, both as `2027-02-26`. */
const daysOn = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * What every request at `status` comes to, counted by the database: a list
 * cut short cannot be added up (the figures over "Waiting to be paid").
 */
async function totalsOf(
  tx: Tx,
  status: PaymentRequestStatus | undefined,
): Promise<PaymentRequestTotals> {
  // The funder's own today, not UTC's (#239).
  const today = await funderToday(tx);
  const soon = daysOn(today, 30);
  const [rows, unpaid, again] = await Promise.all([
    standingAt(requestsOf(tx), status)
      .select((eb) => {
        // ISO dates compare as text in the same order as dates.
        const due = eb.cast<string>('r.due_on', 'text');
        const unpayable = eb.not(eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id']));
        return [
          'r.base_currency',
          eb.fn.countAll<string>().as('payments'),
          eb.fn.sum<string>('r.base_amount_minor').as('minor'),
          eb.fn
            .sum<string | null>('r.base_amount_minor')
            .filterWhere(due, '<=', soon)
            .as('soon_minor'),
          eb.fn.countAll<string>().filterWhere(due, '<', today).as('overdue'),
          eb.fn.countAll<string>().filterWhere(unpayable).as('unpayable'),
          eb.fn
            .sum<string | null>('r.base_amount_minor')
            .filterWhere(unpayable)
            .as('unpayable_minor'),
        ];
      })
      .groupBy('r.base_currency')
      .orderBy('r.base_currency')
      .execute(),
    // One payee may be owed in two currencies, so payees are counted apart.
    standingAt(requestsOf(tx), status)
      .select((eb) => eb.fn.count<string>('r.payee_party_id').distinct().as('payees'))
      .where((eb) => eb.not(eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id'])))
      .executeTakeFirst(),
    // Those paying a returned payment again that would go to the bank details the last one
    // came back from, however they were asked for (#1131).
    standingAt(requestsOf(tx), status)
      .innerJoin('finance.payment_request as back', (join) =>
        join
          .onRef('back.source_module', '=', 'r.source_module')
          .onRef('back.source_kind', '=', 'r.source_kind')
          .onRef('back.source_id', '=', 'r.source_id')
          .onRef('back.payee_party_id', '=', 'r.payee_party_id')
          .onRef('back.id', '<>', 'r.id')
          .onRef('back.returned_at', '<=', 'r.requested_at'),
      )
      .innerJoin('finance.payment_run_item as sent', 'sent.request_id', 'back.id')
      .select((eb) => eb.fn.count<string>('r.id').distinct().as('same'))
      .where('back.status', '=', 'returned')
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('finance.payment_request as later')
              .select('later.id')
              .where('later.status', '=', 'returned')
              .whereRef('later.source_module', '=', 'back.source_module')
              .whereRef('later.source_kind', '=', 'back.source_kind')
              .whereRef('later.source_id', '=', 'back.source_id')
              .whereRef('later.id', '<>', 'r.id')
              .whereRef('later.returned_at', '>', 'back.returned_at')
              .whereRef('later.returned_at', '<=', 'r.requested_at'),
          ),
        ),
      )
      .where((eb) => eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id']))
      .where((eb) =>
        eb(
          eb.fn<string | null>('finance.active_bank_account_version', ['back.payee_party_id']),
          '=',
          eb.ref('sent.bank_account_version_id'),
        ),
      )
      .executeTakeFirst(),
  ]);
  const count = (pick: (row: (typeof rows)[number]) => string): number =>
    rows.reduce((sum, row) => sum + Number(pick(row)), 0);
  const amounts = (pick: (row: (typeof rows)[number]) => string | null) =>
    rows
      .filter((row) => Number(pick(row) ?? 0) !== 0)
      .map((row) => ({
        currency: currencyOf(row.base_currency),
        totalMinor: Number(pick(row)),
      }));
  return {
    payments: count((row) => row.payments),
    amounts: amounts((row) => row.minor),
    dueSoon: {
      amounts: amounts((row) => row.soon_minor),
      overdue: count((row) => row.overdue),
    },
    notPayable: {
      payments: count((row) => row.unpayable),
      payees: Number(unpaid?.payees ?? 0),
      amounts: amounts((row) => row.unpayable_minor),
    },
    sameDetails: Number(again?.same ?? 0),
  };
}

/** The requests' rows with the run each is in and whether its payee can be paid now. */
function select(tx: Tx, requests: Requests = requestsOf(tx)) {
  return requests.select((eb) => [
    'r.id',
    'r.payee_party_id',
    'r.amount_minor',
    'r.currency',
    'r.base_currency',
    'r.rate',
    'r.base_amount_minor',
    eb.cast<string>('r.due_on', 'text').as('due_on'),
    'r.source_module',
    'r.source_kind',
    'r.source_id',
    'r.status',
    eb.cast<string | null>('r.paid_on', 'text').as('paid_on'),
    'r.requested_at',
    'i.run_id',
    eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id']).as('payable'),
    'r.again_of',
    eb.cast<string | null>('r.returned_on', 'text').as('returned_on'),
    'r.returned_reason',
    'r.returned_note',
    eb
      .selectFrom('finance.bank_line_payment as p')
      .innerJoin('finance.bank_line as l', 'l.id', 'p.line_id')
      .whereRef('p.payment_request_id', '=', 'r.id')
      .select((of) => of.cast<string>('l.left_on', 'text').as('left_on'))
      .as('left_bank_on'),
    eb
      .selectFrom('finance.accounts_record as ar')
      .whereRef('ar.source_id', '=', 'r.id')
      .where('ar.kind', '=', 'payment')
      .where('ar.status', '<>', 'left_out')
      .select('ar.number')
      .orderBy('ar.created_at', 'desc')
      .limit(1)
      .as('accounts_number'),
  ]);
}

const statusOf = (row: Pick<RequestRow, 'status' | 'run_id'>): PaymentRequestStatus =>
  row.status === 'requested'
    ? row.run_id === null
      ? 'waiting'
      : 'in_run'
    : (row.status as PaymentRequestStatus);

/** `2027-04-01`: the first day of the month `back` months before the month `day` is in. */
export function monthStart(day: string, back: number): string {
  const [year = 0, month = 1] = day.split('-').map(Number);
  const index = year * 12 + (month - 1) - back;
  return `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, '0')}-01`;
}

/** Every month from the one `from` is in to the one `to` is in, as `2027-04`. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = from.slice(0, 7); month <= to.slice(0, 7);) {
    months.push(month);
    month = monthStart(`${month}-01`, -1).slice(0, 7);
  }
  return months;
}

const toRequest = (
  row: RequestRow,
  names: ReadonlyMap<string, string>,
  returns: ReturnFacts = noReturns,
  withdrawn: ReadonlySet<string> = new Set(),
): PaymentRequest => ({
  id: row.id,
  payeePartyId: row.payee_party_id,
  payeeName: names.get(row.payee_party_id) ?? '',
  amountMinor: Number(row.amount_minor),
  currency: currencyOf(row.currency),
  // In the base currency at the rate recorded when it was asked for (#144).
  base: {
    amountMinor: Number(row.base_amount_minor),
    currency: currencyOf(row.base_currency),
    rate: row.rate === null ? null : plainRate(row.rate),
  },
  dueOn: row.due_on,
  source: { module: row.source_module, kind: row.source_kind, id: row.source_id },
  status: statusOf(row),
  runId: row.status === 'requested' ? row.run_id : null,
  paidOn: row.paid_on,
  payable: row.payable,
  requestedAt: iso(row.requested_at),
  cameBack: returns.cameBack.get(row.id) ?? null,
  paysAgain: returns.paysAgain.get(row.id) ?? null,
  leftBankOn: row.left_bank_on ?? null,
  accountsNumber: row.accounts_number ?? null,
  offerWithdrawn: withdrawn.has(row.source_id),
});

export function requestHandlers(deps: FinanceDependencies) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  async function listPaymentRequests({
    tx,
    input,
  }: Args<{ query: { status?: PaymentRequestStatus } }>): Promise<PaymentRequestList> {
    const { status } = input.query;
    const found = await select(tx, standingAt(requestsOf(tx), status))
      .orderBy('r.due_on')
      .orderBy('r.id')
      .limit(MAX_LISTED_REQUESTS + 1)
      .execute();
    const truncated = found.length > MAX_LISTED_REQUESTS;
    const rows = found.slice(0, MAX_LISTED_REQUESTS);
    const [names, returns, withdrawn] = await Promise.all([
      deps.payeeNames(
        tx,
        rows.map((row) => row.payee_party_id),
      ),
      returnFacts(tx, rows),
      withdrawnSources(tx, deps, rows),
    ]);
    return {
      currency: (await baseOf(tx)).base,
      requests: rows.map((row) => toRequest(row, names, returns, withdrawn)),
      truncated,
      // Counted by the database only where the list is cut short: a whole list adds up as it is.
      ...(truncated ? { totals: await totalsOf(tx, status) } : {}),
    };
  }

  /** The paid side of the books: totals and months over every match, then the newest payments. */
  async function listPaymentLedger({
    tx,
    input,
  }: Args<{ query: PaymentLedgerQuery }>): Promise<PaymentLedger> {
    const db = financeDb(tx);
    // The funder's own today, not UTC's (#239).
    const to = input.query.to ?? (await funderToday(tx));
    const from = input.query.from ?? monthStart(to, 11);
    const { payee } = input.query;

    let byMonth = db
      .selectFrom('finance.payment_request as r')
      .select((eb) => [
        eb.fn<string>('to_char', ['r.paid_on', eb.val('YYYY-MM')]).as('month'),
        eb.fn.countAll<string>().as('payments'),
        // In the base currency, as each was recorded when it was asked for (#144):
        // payments in different currencies cannot be added up as they stand.
        eb.fn.sum<string>('r.base_amount_minor').as('paid_minor'),
      ])
      // What came back from the bank went out all the same (#285).
      .where('r.status', 'in', ['paid', 'returned'])
      // ISO dates compare as text in the same order as dates.
      .where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '<=', to))
      .groupBy('month');
    if (payee !== undefined) byMonth = byMonth.where('r.payee_party_id', '=', payee);
    // What the bank sent back, by the month it came back.
    let backByMonth = db
      .selectFrom('finance.payment_request as r')
      .select((eb) => [
        eb.fn<string>('to_char', ['r.returned_on', eb.val('YYYY-MM')]).as('month'),
        eb.fn.countAll<string>().as('returned'),
        eb.fn.sum<string>('r.base_amount_minor').as('returned_minor'),
      ])
      .where('r.status', '=', 'returned')
      .where((eb) => eb(eb.cast<string>('r.returned_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('r.returned_on', 'text'), '<=', to))
      .groupBy('month');
    if (payee !== undefined) backByMonth = backByMonth.where('r.payee_party_id', '=', payee);
    const [paidRows, backRows] = await Promise.all([byMonth.execute(), backByMonth.execute()]);
    const counted = new Map(
      paidRows.map((row) => [
        row.month,
        { payments: Number(row.payments), paidMinor: Number(row.paid_minor) },
      ]),
    );
    const cameBack = new Map(
      backRows.map((row) => [
        row.month,
        { returned: Number(row.returned), returnedMinor: Number(row.returned_minor) },
      ]),
    );

    let listed = select(tx)
      .where('r.status', 'in', ['paid', 'returned'])
      // ISO dates compare as text in the same order as dates.
      .where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '<=', to));
    if (payee !== undefined) listed = listed.where('r.payee_party_id', '=', payee);
    const rows = await listed
      .orderBy('r.paid_on', 'desc')
      .orderBy('r.id')
      .limit(MAX_LEDGER_ROWS + 1)
      .execute();
    const shown = rows.slice(0, MAX_LEDGER_ROWS);
    const [names, returns] = await Promise.all([
      deps.payeeNames(
        tx,
        shown.map((row) => row.payee_party_id),
      ),
      returnFacts(tx, shown),
    ]);
    const months = monthsBetween(from, to).map((month) => ({
      month,
      ...(counted.get(month) ?? { payments: 0, paidMinor: 0 }),
      returnedMinor: cameBack.get(month)?.returnedMinor ?? 0,
    }));
    return {
      currency: (await baseOf(tx)).base,
      from,
      to,
      totals: {
        payments: months.reduce((sum, month) => sum + month.payments, 0),
        paidMinor: months.reduce((sum, month) => sum + month.paidMinor, 0),
        returned: [...cameBack.values()].reduce((sum, month) => sum + month.returned, 0),
        returnedMinor: months.reduce((sum, month) => sum + month.returnedMinor, 0),
      },
      months,
      payments: shown.map((row) => toRequest(row, names, returns)),
      truncated: rows.length > MAX_LEDGER_ROWS,
    };
  }

  async function cancelPaymentRequest({
    tx,
    context,
    input,
  }: Args<{ params: { requestId: string } }>): Promise<PaymentRequest> {
    const { requestId } = input.params;
    const found = await select(tx).where('r.id', '=', requestId).executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.status !== 'requested') throw refuse('requestClosed');
    if (found.run_id !== null) throw refuse('requestInRun');
    await cancel(tx, context, { id: requestId, payeePartyId: found.payee_party_id }, refuse);
    return readRequest(tx, requestId);
  }

  /** One request as the routes answer it, with its return. */
  async function readRequest(tx: Tx, requestId: string): Promise<PaymentRequest> {
    const row = await select(tx).where('r.id', '=', requestId).executeTakeFirstOrThrow();
    const [names, returns, withdrawn] = await Promise.all([
      deps.payeeNames(tx, [row.payee_party_id]),
      returnFacts(tx, [row]),
      withdrawnSources(tx, deps, [row]),
    ]);
    return toRequest(row, names, returns, withdrawn);
  }

  return {
    listPaymentRequests,
    listPaymentLedger,
    cancelPaymentRequest,
    ...returnHandlers(deps, readRequest),
  };
}

async function cancel(
  tx: Tx,
  context: Pick<FinanceContext, 'audit'>,
  request: { readonly id: string; readonly payeePartyId: string },
  refuse: (code: FinanceRefusal) => Error,
): Promise<void> {
  try {
    await financeDb(tx)
      .updateTable('finance.payment_request')
      .set({ status: 'cancelled' })
      .where('id', '=', request.id)
      .execute();
  } catch (error) {
    const constraint = constraintOf(error);
    if (constraint === 'payment_request_in_run') throw refuse('requestInRun');
    if (constraint === 'payment_request_final') throw refuse('requestClosed');
    throw error;
  }
  await context.audit.record({
    action: 'finance.payment_request.cancelled',
    entityId: request.id,
    subjectPartyId: request.payeePartyId,
    changes: { 'finance.payment_request.status': { before: 'requested', after: 'cancelled' } },
  });
}

/** What another tool asks Payments to pay. */
export interface PaymentAsk {
  readonly payeePartyId: string;
  /** Whole minor units of `currency`. */
  readonly amountMinor: number;
  /** Left out, pounds. */
  readonly currency?: Currency;
  /** `YYYY-MM-DD`. */
  readonly dueOn: string;
  readonly source: { readonly module: string; readonly kind: string; readonly id: string };
}

/** Where a source's request stands, as its own tool reads it. */
export interface PaymentState {
  readonly requestId: string;
  readonly status: PaymentRequestStatus;
  /** `YYYY-MM-DD`, once the bank has paid. */
  readonly paidOn: string | null;
  /** `YYYY-MM-DD`: where the request pays again a payment the bank sent back, the day it came back (#285). */
  readonly cameBackOn: string | null;
}

type Caller = Pick<FinanceContext, 'audit' | 'membership'>;

/**
 * Payments' contract for the tools that ask it to pay (ADR 0052). Each
 * function runs in the caller's own request transaction, as the session's
 * member, so the tool's change and its request commit or roll back together.
 */
export const financePayments = {
  /**
   * Asks for a payment, or finds the one already asked for this source.
   * `created` is false where the source already has a request that is not
   * cancelled, whatever its amount: a source that changes cancels and asks
   * again.
   */
  async request(
    tx: Tx,
    context: Caller,
    ask: PaymentAsk,
  ): Promise<
    { readonly requestId: string; readonly created: boolean } | { readonly noRate: Currency }
  > {
    const db = financeDb(tx);
    const existing = await db
      .selectFrom('finance.payment_request')
      .select('id')
      .where('source_module', '=', ask.source.module)
      .where('source_kind', '=', ask.source.kind)
      .where('source_id', '=', ask.source.id)
      // A request that came back from the bank is paid again by another (#285).
      .where('status', 'not in', ['cancelled', 'returned'])
      .executeTakeFirst();
    if (existing !== undefined) return { requestId: existing.id, created: false };
    // The base amount is fixed now, at the rate in use today (#144).
    const currency = ask.currency ?? 'GBP';
    // The last payment for this source may have come back from the bank, and its request then
    // been taken back: this one pays it again, and says so (#1131).
    const back = await db
      .selectFrom('finance.payment_request')
      .select(['id', 'payee_party_id', 'amount_minor', 'currency'])
      .where('source_module', '=', ask.source.module)
      .where('source_kind', '=', ask.source.kind)
      .where('source_id', '=', ask.source.id)
      .where('status', '=', 'returned')
      .orderBy('returned_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    const againOf =
      back?.payee_party_id === ask.payeePartyId &&
      Number(back.amount_minor) === ask.amountMinor &&
      back.currency === currency
        ? back.id
        : null;
    const { base, rateFor } = await baseOf(tx);
    const rate = currency === base ? null : rateFor(currency);
    if (currency !== base && rate === null) return { noRate: currency };
    const inBase =
      rate === null
        ? ask.amountMinor
        : convert({ amountMinor: ask.amountMinor, currency }, rate, base).amountMinor;
    const { id } = await db
      .insertInto('finance.payment_request')
      .values({
        tenant_id: await tenantOf(tx),
        payee_party_id: ask.payeePartyId,
        amount_minor: ask.amountMinor,
        currency,
        base_currency: base,
        rate,
        base_amount_minor: inBase,
        due_on: ask.dueOn,
        source_module: ask.source.module,
        source_kind: ask.source.kind,
        source_id: ask.source.id,
        requested_by: context.membership.id,
        again_of: againOf,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'finance.payment_request.created',
      entityId: id,
      subjectPartyId: ask.payeePartyId,
      changes: {
        'finance.payment_request.source_module': { after: ask.source.module },
        'finance.payment_request.source_kind': { after: ask.source.kind },
        'finance.payment_request.source_id': { after: ask.source.id },
        ...(againOf === null ? {} : { 'finance.payment_request.again_of': { after: againOf } }),
      },
    });
    return { requestId: id, created: true };
  },

  /**
   * Cancels a source's waiting request. Answers `in_run` or `paid` where it
   * is too late, so the caller can say so in its own words, and `none`
   * where the source has no request to cancel.
   */
  async cancel(
    tx: Tx,
    context: Caller,
    source: PaymentAsk['source'],
  ): Promise<'cancelled' | 'in_run' | 'paid' | 'none'> {
    const found = await select(tx)
      .where('r.source_module', '=', source.module)
      .where('r.source_kind', '=', source.kind)
      .where('r.source_id', '=', source.id)
      .where('r.status', 'not in', ['cancelled', 'returned'])
      .executeTakeFirst();
    if (found === undefined) return 'none';
    if (found.status === 'paid') return 'paid';
    if (found.run_id !== null) return 'in_run';
    await cancel(tx, context, { id: found.id, payeePartyId: found.payee_party_id }, () => {
      throw new Error('A waiting payment request could not be cancelled.');
    });
    return 'cancelled';
  },

  /** Where the request of each of a tool's sources stands, by source id. Cancelled requests are left out. */
  async states(
    tx: Tx,
    source: { readonly module: string; readonly kind: string },
    sourceIds: readonly string[],
  ): Promise<ReadonlyMap<string, PaymentState>> {
    if (sourceIds.length === 0) return new Map();
    // Only what a state needs, from tables the worker may read as well: a
    // warehouse feed asks this, and it may not ask who can be paid.
    const rows = await financeDb(tx)
      .selectFrom('finance.payment_request as r')
      .leftJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
      .leftJoin('finance.payment_request as back', (join) =>
        join.onRef('back.id', '=', 'r.again_of').on('back.status', '=', 'returned'),
      )
      .select((eb) => [
        'r.id',
        'r.source_id',
        'r.status',
        eb.cast<string | null>('r.paid_on', 'text').as('paid_on'),
        'i.run_id',
        eb.cast<string | null>('back.returned_on', 'text').as('came_back_on'),
      ])
      .where('r.source_module', '=', source.module)
      .where('r.source_kind', '=', source.kind)
      .where('r.source_id', 'in', [...new Set(sourceIds)])
      .where('r.status', 'not in', ['cancelled', 'returned'])
      .execute();
    return new Map(
      rows.map((row) => [
        row.source_id,
        {
          requestId: row.id,
          status: statusOf(row),
          paidOn: row.paid_on,
          cameBackOn: row.came_back_on,
        },
      ]),
    );
  },
} as const;

export type FinancePayments = typeof financePayments;

/** A rate as numeric gives it back, without the zeros its scale pads it with: 1.17250000 is 1.1725. */
const plainRate = (stored: string): string =>
  stored.includes('.') ? stored.replace(/0+$/, '').replace(/\.$/, '') : stored;

/** The funder's base currency and the rate in use today for each other currency (#144). */
export async function baseOf(
  tx: Tx,
): Promise<{ readonly base: Currency; readonly rateFor: (currency: Currency) => string | null }> {
  const db = tx.$extendTables<RateTables>();
  const tenant = await db
    .selectFrom('app.tenant')
    .select('base_currency')
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirst();
  const base = currencyOf(tenant?.base_currency ?? 'GBP');
  const rows = await db
    .selectFrom('app.exchange_rate')
    .distinctOn('currency')
    .select(['currency', 'rate'])
    .where('base_currency', '=', base)
    // Today in UTC, as the date a rate takes effect is written.
    .where('effective_on', '<=', (eb) =>
      eb.cast<Date>(eb.val(new Date().toISOString().slice(0, 10)), 'date'),
    )
    .orderBy('currency')
    .orderBy('effective_on', 'desc')
    .orderBy('created_at', 'desc')
    .execute();
  const rates = new Map(rows.map(({ currency, rate }) => [currency, rate]));
  return { base, rateFor: (currency) => rates.get(currency) ?? null };
}

/** The currencies the organisation uses, its base currency first. */
export async function currenciesOf(tx: Tx): Promise<Currency[]> {
  const tenant = await tx
    .$extendTables<RateTables>()
    .selectFrom('app.tenant')
    .select(['base_currency', 'award_currencies'])
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirstOrThrow();
  return [...new Set([tenant.base_currency, ...tenant.award_currencies])].map(currencyOf);
}

/** The platform tables a rate is read from (migration 0291), as app_api may read them. */
type RateTables = {
  'app.tenant': { id: string; base_currency: string; award_currencies: string[] };
  'app.exchange_rate': {
    currency: string;
    base_currency: string;
    rate: string;
    effective_on: Date;
    created_at: Date;
  };
};
