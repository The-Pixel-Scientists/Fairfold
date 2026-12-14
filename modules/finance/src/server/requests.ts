// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payment requests (ADR 0052): another tool's ask to pay a payee an amount
// by a date. A request names its source, and a source has one request that
// is not cancelled, so asking twice pays once. Payments never reads the
// source's tables: the tool that asked reads back where its requests stand
// through `financePayments` below, in its own request's transaction.

import {
  financeRefusals,
  MAX_LEDGER_ROWS,
  type FinanceRefusal,
  type PaymentLedger,
  type PaymentLedgerQuery,
  type PaymentRequest,
  type PaymentRequestList,
  type PaymentRequestStatus,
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
} from './context.ts';

const MAX_LISTED = 500;

interface RequestRow {
  readonly id: string;
  readonly payee_party_id: string;
  readonly amount_minor: string;
  readonly due_on: string;
  readonly source_module: string;
  readonly source_kind: string;
  readonly source_id: string;
  readonly status: string;
  readonly paid_on: string | null;
  readonly requested_at: Date;
  readonly run_id: string | null;
  readonly payable: boolean;
}

/** The requests' rows with the run each is in and whether its payee can be paid now. */
function select(tx: Tx) {
  return financeDb(tx)
    .selectFrom('finance.payment_request as r')
    .leftJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
    .select((eb) => [
      'r.id',
      'r.payee_party_id',
      'r.amount_minor',
      eb.cast<string>('r.due_on', 'text').as('due_on'),
      'r.source_module',
      'r.source_kind',
      'r.source_id',
      'r.status',
      eb.cast<string | null>('r.paid_on', 'text').as('paid_on'),
      'r.requested_at',
      'i.run_id',
      eb.fn<boolean>('finance.payee_payable', ['r.payee_party_id']).as('payable'),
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

const toRequest = (row: RequestRow, names: ReadonlyMap<string, string>): PaymentRequest => ({
  id: row.id,
  payeePartyId: row.payee_party_id,
  payeeName: names.get(row.payee_party_id) ?? '',
  amountMinor: Number(row.amount_minor),
  currency: 'GBP',
  dueOn: row.due_on,
  source: { module: row.source_module, kind: row.source_kind, id: row.source_id },
  status: statusOf(row),
  runId: row.status === 'requested' ? row.run_id : null,
  paidOn: row.paid_on,
  payable: row.payable,
  requestedAt: iso(row.requested_at),
});

export function requestHandlers(deps: FinanceDependencies) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  async function listPaymentRequests({
    tx,
    input,
  }: Args<{ query: { status?: PaymentRequestStatus } }>): Promise<PaymentRequestList> {
    const { status } = input.query;
    let query = select(tx);
    if (status === 'waiting') {
      query = query.where('r.status', '=', 'requested').where('i.run_id', 'is', null);
    } else if (status === 'in_run') {
      query = query.where('r.status', '=', 'requested').where('i.run_id', 'is not', null);
    } else if (status !== undefined) {
      query = query.where('r.status', '=', status);
    }
    const rows = await query.orderBy('r.due_on').orderBy('r.id').limit(MAX_LISTED).execute();
    const names = await deps.payeeNames(
      tx,
      rows.map((row) => row.payee_party_id),
    );
    return { currency: 'GBP', requests: rows.map((row) => toRequest(row, names)) };
  }

  /** The paid side of the books: totals and months over every match, then the newest payments. */
  async function listPaymentLedger({
    tx,
    input,
  }: Args<{ query: PaymentLedgerQuery }>): Promise<PaymentLedger> {
    const db = financeDb(tx);
    const { today } = await db
      .selectNoFrom((eb) =>
        eb
          .fn<string>('to_char', [
            eb.fn('timezone', [eb.val('UTC'), eb.fn('now', [])]),
            eb.val('YYYY-MM-DD'),
          ])
          .as('today'),
      )
      .executeTakeFirstOrThrow();
    const to = input.query.to ?? today;
    const from = input.query.from ?? monthStart(to, 11);
    const { payee } = input.query;

    let byMonth = db
      .selectFrom('finance.payment_request as r')
      .select((eb) => [
        eb.fn<string>('to_char', ['r.paid_on', eb.val('YYYY-MM')]).as('month'),
        eb.fn.countAll<string>().as('payments'),
        eb.fn.sum<string>('r.amount_minor').as('paid_minor'),
      ])
      .where('r.status', '=', 'paid')
      // ISO dates compare as text in the same order as dates.
      .where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '>=', from))
      .where((eb) => eb(eb.cast<string>('r.paid_on', 'text'), '<=', to))
      .groupBy('month');
    if (payee !== undefined) byMonth = byMonth.where('r.payee_party_id', '=', payee);
    const counted = new Map(
      (await byMonth.execute()).map((row) => [
        row.month,
        { payments: Number(row.payments), paidMinor: Number(row.paid_minor) },
      ]),
    );

    let listed = select(tx)
      .where('r.status', '=', 'paid')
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
    const names = await deps.payeeNames(
      tx,
      shown.map((row) => row.payee_party_id),
    );
    const months = monthsBetween(from, to).map((month) => ({
      month,
      ...(counted.get(month) ?? { payments: 0, paidMinor: 0 }),
    }));
    return {
      currency: 'GBP',
      from,
      to,
      totals: {
        payments: months.reduce((sum, month) => sum + month.payments, 0),
        paidMinor: months.reduce((sum, month) => sum + month.paidMinor, 0),
      },
      months,
      payments: shown.map((row) => toRequest(row, names)),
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
    const row = await select(tx).where('r.id', '=', requestId).executeTakeFirstOrThrow();
    return toRequest(row, await deps.payeeNames(tx, [row.payee_party_id]));
  }

  return { listPaymentRequests, listPaymentLedger, cancelPaymentRequest };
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
  /** Whole pence, in pounds. */
  readonly amountMinor: number;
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
  ): Promise<{ readonly requestId: string; readonly created: boolean }> {
    const db = financeDb(tx);
    const existing = await db
      .selectFrom('finance.payment_request')
      .select('id')
      .where('source_module', '=', ask.source.module)
      .where('source_kind', '=', ask.source.kind)
      .where('source_id', '=', ask.source.id)
      .where('status', '<>', 'cancelled')
      .executeTakeFirst();
    if (existing !== undefined) return { requestId: existing.id, created: false };
    const { id } = await db
      .insertInto('finance.payment_request')
      .values({
        tenant_id: await tenantOf(tx),
        payee_party_id: ask.payeePartyId,
        amount_minor: ask.amountMinor,
        currency: 'GBP',
        due_on: ask.dueOn,
        source_module: ask.source.module,
        source_kind: ask.source.kind,
        source_id: ask.source.id,
        requested_by: context.membership.id,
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
      .where('r.status', '<>', 'cancelled')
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
    const rows = await select(tx)
      .where('r.source_module', '=', source.module)
      .where('r.source_kind', '=', source.kind)
      .where('r.source_id', 'in', [...new Set(sourceIds)])
      .where('r.status', '<>', 'cancelled')
      .execute();
    return new Map(
      rows.map((row) => [
        row.source_id,
        { requestId: row.id, status: statusOf(row), paidOn: row.paid_on },
      ]),
    );
  },
} as const;

export type FinancePayments = typeof financePayments;
