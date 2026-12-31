// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A payment the bank sends back (issue 285, migration 0384). A paid request
// is marked returned with the day the money came back and why, and the same
// payment is asked for again in the same step: a new request that names the
// returned one, for the same payee, amount, due day and source, which waits
// for a run like any other. The source's tool reads the new request as the
// source's own, so its instalment is no longer paid.
//
// A return recorded in error is undone while the payment made again is
// still waiting and in no run: that request is cancelled, and the returned
// one is paid again on the day it was paid. Each step is audited with ids,
// days and codes. The note is in no audit event: undoing a return keeps it
// beside the event, for the payee's own history (ADR 0141).

import { funderToday } from '@pixel-scientists/db';

import {
  financeRefusals,
  type CameBack,
  type FinanceRefusal,
  type PaymentRequest,
  type PaymentReturn,
  type PaysAgain,
  type ReturnInput,
  type ReturnReason,
} from '../contracts/index.ts';
import {
  constraintOf,
  financeDb,
  type Args,
  type FinanceDependencies,
  type Tx,
} from './context.ts';

/** What the return of each request, and the request that pays it again, add to it. */
export interface ReturnFacts {
  readonly cameBack: ReadonlyMap<string, CameBack>;
  readonly paysAgain: ReadonlyMap<string, PaysAgain>;
}

export const noReturns: ReturnFacts = { cameBack: new Map(), paysAgain: new Map() };

interface Returnable {
  readonly id: string;
  readonly status: string;
  readonly again_of: string | null;
  readonly payee_party_id: string;
  readonly source_module: string;
  readonly source_kind: string;
  readonly source_id: string;
  readonly requested_at: Date;
  readonly returned_on: string | null;
  readonly returned_reason: string | null;
  readonly returned_note: string;
  /** For a payment in a run, the bank details the run pays, which may no longer be those in use. */
  readonly bank_account_version_id?: string;
}

const sameSource = (a: Sourced, b: Sourced): boolean =>
  a.source_module === b.source_module &&
  a.source_kind === b.source_kind &&
  a.source_id === b.source_id;

type Sourced = Pick<Returnable, 'source_module' | 'source_kind' | 'source_id'>;

/**
 * The returns among these requests, and the returns the others pay again. A
 * request pays again the last payment for the same source that came back
 * before it was asked for, however it was asked for: one taken back and sent
 * again goes to the same account as before (#1131).
 */
export async function returnFacts(tx: Tx, rows: readonly Returnable[]): Promise<ReturnFacts> {
  if (rows.length === 0) return noReturns;
  const returned = rows.filter((row) => row.status === 'returned');
  const db = financeDb(tx);
  const [live, sources] = await Promise.all([
    returned.length === 0
      ? []
      : db
          .selectFrom('finance.payment_request')
          .select(['id', 'again_of', 'status', 'source_module', 'source_kind', 'source_id'])
          .where('source_id', 'in', [...new Set(returned.map((row) => row.source_id))])
          .where('status', '<>', 'cancelled')
          .execute(),
    db
      .selectFrom('finance.payment_request as r')
      .innerJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
      .select((eb) => [
        'r.id',
        'r.payee_party_id',
        'r.source_module',
        'r.source_kind',
        'r.source_id',
        'r.returned_at',
        eb.cast<string>('r.returned_on', 'text').as('returned_on'),
        'r.returned_reason',
        'i.bank_account_version_id',
        eb
          .fn<string | null>('finance.active_bank_account_version', ['r.payee_party_id'])
          .as('active_version'),
      ])
      .where('r.source_id', 'in', [...new Set(rows.map((row) => row.source_id))])
      .where('r.status', '=', 'returned')
      .orderBy('r.returned_at', 'desc')
      .execute(),
  ]);
  /** The request that pays a returned one again, or the one asked for since for the same source. */
  const againIdOf = (row: Returnable): string | null =>
    (
      live.find((other) => other.again_of === row.id) ??
      live.find((other) => other.status !== 'returned' && sameSource(other, row))
    )?.id ?? null;
  const cameBack = new Map(
    returned.map((row): [string, CameBack] => [
      row.id,
      {
        on: row.returned_on ?? '',
        reason: row.returned_reason as ReturnReason,
        note: row.returned_note,
        againId: againIdOf(row),
      },
    ]),
  );
  const paysAgain = new Map(
    rows.flatMap((row): [string, PaysAgain][] => {
      const source = sources.find(
        (back) =>
          back.id === row.again_of ||
          (back.id !== row.id &&
            sameSource(back, row) &&
            back.returned_at !== null &&
            back.returned_at <= row.requested_at),
      );
      if (source === undefined) return [];
      return [
        [
          row.id,
          {
            requestId: source.id,
            cameBackOn: source.returned_on,
            reason: source.returned_reason as ReturnReason,
            sameDetails:
              source.payee_party_id === row.payee_party_id &&
              (row.bank_account_version_id ?? source.active_version) ===
                source.bank_account_version_id,
          },
        ],
      ];
    }),
  );
  return { cameBack, paysAgain };
}

/** The routes that record and undo a return; `read` answers a request as the routes do. */
export function returnHandlers(
  deps: FinanceDependencies,
  read: (tx: Tx, requestId: string) => Promise<PaymentRequest>,
) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  async function returnPaymentRequest({
    tx,
    context,
    input,
  }: Args<{ params: { requestId: string }; body: ReturnInput }>): Promise<PaymentReturn> {
    const { requestId } = input.params;
    const { returnedOn, reason, note = '' } = input.body;
    const db = financeDb(tx);
    const found = await db
      .selectFrom('finance.payment_request')
      .selectAll()
      .select((eb) => [
        eb.cast<string | null>('paid_on', 'text').as('paid_day'),
        eb.cast<string>('due_on', 'text').as('due_day'),
      ])
      .where('id', '=', requestId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.status !== 'paid' || found.paid_day === null) throw refuse('notPaid');
    if (returnedOn < found.paid_day || returnedOn > (await funderToday(tx))) {
      throw refuse('returnedBeforePaid');
    }
    try {
      await db
        .updateTable('finance.payment_request')
        .set({
          status: 'returned',
          returned_on: returnedOn,
          returned_reason: reason,
          returned_note: note,
        })
        .where('id', '=', requestId)
        .execute();
    } catch (error) {
      if (constraintOf(error) === 'payment_request_final') throw refuse('notPaid');
      if (constraintOf(error) === 'payment_request_returned') throw refuse('returnedBeforePaid');
      throw error;
    }
    // The same payment, asked for again at the base amount it was paid at. The
    // payee is still without it, so it is as late as it was before (#962).
    const { id: againId } = await db
      .insertInto('finance.payment_request')
      .values({
        tenant_id: found.tenant_id,
        payee_party_id: found.payee_party_id,
        amount_minor: found.amount_minor,
        currency: found.currency,
        base_currency: found.base_currency,
        rate: found.rate,
        base_amount_minor: found.base_amount_minor,
        due_on: found.due_day,
        source_module: found.source_module,
        source_kind: found.source_kind,
        source_id: found.source_id,
        requested_by: context.membership.id,
        again_of: requestId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'finance.payment_request.returned',
      entityId: requestId,
      subjectPartyId: found.payee_party_id,
      changes: {
        'finance.payment_request.status': { before: 'paid', after: 'returned' },
        'finance.payment_request.returned_on': { after: returnedOn },
        'finance.payment_request.returned_reason': { after: reason },
      },
    });
    await context.audit.record({
      action: 'finance.payment_request.created',
      entityId: againId,
      subjectPartyId: found.payee_party_id,
      changes: {
        'finance.payment_request.source_module': { after: found.source_module },
        'finance.payment_request.source_kind': { after: found.source_kind },
        'finance.payment_request.source_id': { after: found.source_id },
        'finance.payment_request.again_of': { after: requestId },
      },
    });
    return { returned: await read(tx, requestId), again: await read(tx, againId) };
  }

  async function undoPaymentReturn({
    tx,
    context,
    input,
  }: Args<{ params: { requestId: string } }>): Promise<PaymentRequest> {
    const { requestId } = input.params;
    const db = financeDb(tx);
    const found = await db
      .selectFrom('finance.payment_request')
      .select((eb) => [
        'id',
        'status',
        'payee_party_id',
        'source_module',
        'source_kind',
        'source_id',
        eb.cast<string | null>('returned_on', 'text').as('returned_on'),
        'returned_reason',
        'returned_note',
      ])
      .where('id', '=', requestId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.status !== 'returned') throw refuse('notReturned');
    const again = await db
      .selectFrom('finance.payment_request as r')
      .leftJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
      .select(['r.id', 'r.status', 'r.again_of', 'i.run_id'])
      .where('r.source_module', '=', found.source_module)
      .where('r.source_kind', '=', found.source_kind)
      .where('r.source_id', '=', found.source_id)
      // The one that pays it again, or one asked for since: a source has one live request.
      .where((eb) =>
        eb.or([
          eb.and([eb('r.again_of', '=', requestId), eb('r.status', '<>', 'cancelled')]),
          eb('r.status', 'not in', ['cancelled', 'returned']),
        ]),
      )
      .orderBy((eb) => eb('r.again_of', 'is not distinct from', requestId), 'desc')
      .forUpdate('r')
      .executeTakeFirst();
    if (again !== undefined) {
      if (again.status !== 'requested') throw refuse('paidAgain');
      if (again.run_id !== null) throw refuse('paidAgainInRun');
      // Asked for since with another amount or payee: undoing the return is not what cancels it.
      if (again.again_of !== requestId) throw refuse('askedAgain');
      await db
        .updateTable('finance.payment_request')
        .set({ status: 'cancelled' })
        .where('id', '=', again.id)
        .execute();
      await context.audit.record({
        action: 'finance.payment_request.cancelled',
        entityId: again.id,
        subjectPartyId: found.payee_party_id,
        changes: { 'finance.payment_request.status': { before: 'requested', after: 'cancelled' } },
      });
    }
    await db
      .updateTable('finance.payment_request')
      .set({ status: 'paid' })
      .where('id', '=', requestId)
      .execute();
    await context.audit.record({
      action: 'finance.payment_request.return_undone',
      entityId: requestId,
      subjectPartyId: found.payee_party_id,
      // Undoing clears the return from the payment, so its history keeps what was said (#1135).
      changes: {
        'finance.payment_request.status': { before: 'returned', after: 'paid' },
        'finance.payment_request.returned_on': { before: found.returned_on, after: null },
        'finance.payment_request.returned_reason': { before: found.returned_reason, after: null },
      },
      ...(found.returned_note === ''
        ? {}
        : { earlier: { 'finance.payment_request.returned_note': found.returned_note } }),
    });
    return read(tx, requestId);
  }

  return { returnPaymentRequest, undoPaymentReturn };
}
