// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments matched to the lines of a bank's export (ADR 0122, migration
// 0541). The browser reads the file and finds the payments; this checks what
// the member chose and keeps it. A match changes no payment, run, paid date
// or fund. Undoing one deletes its rows, and the audit log keeps what they
// said.
//
// A line can pay a whole run, so its events are about no one payee, like a
// run's own.

import { funderToday, type AuditChanges } from '@pixel-scientists/db';
import { currencyOf } from '@pixel-scientists/domain/platform';

import {
  BANK_NEAR_DAYS,
  financeRefusals,
  MAX_BANK_DAYS,
  MAX_BANK_PAYMENTS,
  bankReferenceOf,
  type Bank,
  type BankDone,
  type BankLine,
  type BankMatches,
  type BankQuery,
  type FinanceRefusal,
} from '../contracts/index.ts';
import {
  constraintOf,
  financeDb,
  iso,
  type Args,
  type FinanceDependencies,
  type Tx,
} from './context.ts';
import { baseOf } from './requests.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** What is read where no first day is given. */
const DAYS_BACK = 90;

const daysBefore = (day: string, days: number): string =>
  new Date(Date.parse(day) - days * DAY_MS).toISOString().slice(0, 10);

const daysApart = (one: string, other: string): number =>
  Math.abs(Date.parse(one) - Date.parse(other)) / DAY_MS;

/** The most items one list in an audit entry holds. */
const AUDIT_LIST = 20;

/**
 * The audit log's account of a line and what it paid. A list there holds
 * twenty, so a line that paid more takes an entry for each twenty (#741).
 */
function lineChanges(
  side: 'before' | 'after',
  line: { leftOn: string; amountMinor: number; currency: string },
  payments: readonly { readonly id: string; readonly run_id: string }[],
): AuditChanges[] {
  const parts = Array.from(
    { length: Math.max(1, Math.ceil(payments.length / AUDIT_LIST)) },
    (_, index) => payments.slice(index * AUDIT_LIST, (index + 1) * AUDIT_LIST),
  );
  return parts.map((part) => ({
    'finance.bank_line.left_on': { [side]: line.leftOn },
    'finance.bank_line.amount_minor': { [side]: line.amountMinor },
    'finance.bank_line.currency': { [side]: line.currency },
    'finance.bank_line_payment.payment_request_id': { [side]: part.map(({ id }) => id) },
    'finance.payment_run_item.run_id': {
      [side]: [...new Set(part.map((payment) => payment.run_id))],
    },
  }));
}

export function bankHandlers(deps: FinanceDependencies) {
  const refuse = (code: FinanceRefusal): Error => deps.refuse(409, financeRefusals[code]);

  /**
   * Lines whose money left between two days, or, for the page's own list, matched since a day,
   * and whether there were more than are listed.
   */
  async function linesOf(
    tx: Tx,
    which: { readonly from: string; readonly to: string } | { readonly matchedSince: string },
  ): Promise<{ readonly lines: BankLine[]; readonly more: boolean }> {
    const since = 'matchedSince' in which;
    const db = financeDb(tx);
    const found = await db
      .selectFrom('finance.bank_line as l')
      .select((eb) => [
        'l.id',
        eb.cast<string>('l.left_on', 'text').as('left_on'),
        'l.amount_minor',
        'l.currency',
        'l.matched_by',
        'l.matched_at',
      ])
      .where((eb) =>
        since
          ? eb('l.matched_at', '>=', new Date(which.matchedSince))
          : eb.and([
              eb(eb.cast<string>('l.left_on', 'text'), '>=', which.from),
              eb(eb.cast<string>('l.left_on', 'text'), '<=', which.to),
            ]),
      )
      .orderBy(since ? 'l.matched_at' : 'l.left_on', 'desc')
      .orderBy(since ? 'l.left_on' : 'l.matched_at', 'desc')
      .orderBy('l.id')
      .limit(MAX_BANK_PAYMENTS + 1)
      .execute();
    const lines = found.slice(0, MAX_BANK_PAYMENTS);
    const more = found.length > MAX_BANK_PAYMENTS;
    if (lines.length === 0) return { lines: [], more };
    const paid = await db
      .selectFrom('finance.bank_line_payment as p')
      .innerJoin('finance.payment_request as r', 'r.id', 'p.payment_request_id')
      .select((eb) => [
        'p.line_id',
        'r.id',
        'r.payee_party_id',
        'r.amount_minor',
        'r.currency',
        eb.cast<string | null>('r.paid_on', 'text').as('paid_on'),
      ])
      .where(
        'p.line_id',
        'in',
        lines.map((line) => line.id),
      )
      .orderBy('r.id')
      .execute();
    const [payees, members] = await Promise.all([
      deps.payeeNames(tx, [...new Set(paid.map((row) => row.payee_party_id))]),
      deps.memberNames(tx, [...new Set(lines.map((line) => line.matched_by))]),
    ]);
    const byLine = Map.groupBy(paid, (row) => row.line_id);
    const listed = lines.map((line) => ({
      id: line.id,
      leftOn: line.left_on,
      amountMinor: Number(line.amount_minor),
      currency: currencyOf(line.currency),
      matchedBy: members.get(line.matched_by) ?? null,
      matchedAt: iso(line.matched_at),
      payments: (byLine.get(line.id) ?? []).map((row) => ({
        requestId: row.id,
        reference: bankReferenceOf(row.id),
        payeeName: payees.get(row.payee_party_id) ?? '',
        amountMinor: Number(row.amount_minor),
        currency: currencyOf(row.currency),
        paidOn: row.paid_on,
      })),
    }));
    return { lines: listed, more };
  }

  async function getBank({ tx, input }: Args<{ query: BankQuery }>): Promise<Bank> {
    const today = await funderToday(tx);
    const to =
      input.query.to ??
      // A first day alone reads on to today, or as far as one read goes.
      (input.query.from === undefined
        ? today
        : ([today, daysBefore(input.query.from, -MAX_BANK_DAYS)].sort()[0] ?? today));
    const from = input.query.from ?? daysBefore(to, DAYS_BACK);
    const rows = await financeDb(tx)
      .selectFrom('finance.payment_request as r')
      .innerJoin('finance.payment_run_item as i', 'i.request_id', 'r.id')
      .innerJoin('finance.payment_run as run', 'run.id', 'i.run_id')
      .leftJoin('finance.bank_line_payment as p', 'p.payment_request_id', 'r.id')
      .select((eb) => [
        'r.id',
        'r.payee_party_id',
        'r.amount_minor',
        'r.currency',
        'r.source_module',
        'r.source_kind',
        'r.source_id',
        'i.run_id',
        'p.line_id',
        eb.cast<string | null>('r.paid_on', 'text').as('paid_on'),
        eb.cast<string | null>('r.returned_on', 'text').as('returned_on'),
      ])
      .where((eb) =>
        eb.or([
          eb.and([
            // What came back from the bank went out all the same (#285).
            eb('r.status', 'in', ['paid', 'returned']),
            eb(eb.cast<string>('r.paid_on', 'text'), '>=', from),
            eb(eb.cast<string>('r.paid_on', 'text'), '<=', to),
          ]),
          // The bank has the file, and no one has recorded that it paid.
          eb.and([eb('r.status', '=', 'requested'), eb('run.status', '=', 'released')]),
        ]),
      )
      .orderBy('r.paid_on', 'desc')
      .orderBy('r.id')
      .limit(MAX_BANK_PAYMENTS + 1)
      .execute();
    const shown = rows.slice(0, MAX_BANK_PAYMENTS);
    const [names, matched, { base }, paidIn] = await Promise.all([
      deps.payeeNames(tx, [...new Set(shown.map((row) => row.payee_party_id))]),
      linesOf(
        tx,
        input.query.from === undefined && input.query.to === undefined
          ? { matchedSince: from }
          : { from, to },
      ),
      baseOf(tx),
      financeDb(tx)
        .selectFrom('finance.payment_request')
        .select('currency')
        .distinct()
        .where('status', 'in', ['paid', 'returned'])
        .orderBy('currency')
        .execute(),
    ]);
    return {
      currency: base,
      currencies: [...new Set([base, ...paidIn.map(({ currency }) => currencyOf(currency))])],
      from,
      to,
      payments: shown.map((row) => ({
        requestId: row.id,
        reference: bankReferenceOf(row.id),
        payeePartyId: row.payee_party_id,
        payeeName: names.get(row.payee_party_id) ?? '',
        amountMinor: Number(row.amount_minor),
        currency: currencyOf(row.currency),
        source: { module: row.source_module, kind: row.source_kind, id: row.source_id },
        runId: row.run_id,
        paidOn: row.paid_on,
        cameBackOn: row.returned_on,
        lineId: row.line_id,
      })),
      lines: matched.lines,
      truncated: rows.length > MAX_BANK_PAYMENTS || matched.more,
    };
  }

  async function matchBankLines({
    tx,
    context,
    input,
  }: Args<{ body: BankMatches }>): Promise<BankDone> {
    const { currency, lines } = input.body;
    const db = financeDb(tx);
    const ids = lines.flatMap((line) => line.requestIds);
    // In one order, so two members matching at once wait for each other.
    const found = await db
      .selectFrom('finance.payment_request')
      .select((eb) => [
        'id',
        'status',
        'amount_minor',
        'currency',
        eb.cast<string | null>('paid_on', 'text').as('paid_on'),
      ])
      .where('id', 'in', ids)
      .orderBy('id')
      .forUpdate()
      .execute();
    if (found.length < ids.length) throw deps.notFound();
    if (found.some(({ status }) => status !== 'paid' && status !== 'returned')) {
      throw refuse('bankNotPaid');
    }
    const taken = await db
      .selectFrom('finance.bank_line_payment')
      .select('id')
      .where('payment_request_id', 'in', ids)
      .limit(1)
      .executeTakeFirst();
    if (taken !== undefined) throw refuse('bankMatched');
    const runs = await db
      .selectFrom('finance.payment_run_item')
      .select(['request_id', 'run_id'])
      .where('request_id', 'in', ids)
      .execute();
    const runOf = new Map(runs.map((row) => [row.request_id, row.run_id]));
    const payments = new Map(
      found.map((row) => [row.id, { ...row, run_id: runOf.get(row.id) ?? '' }]),
    );
    const today = await funderToday(tx);

    for (const line of lines) {
      const paid = line.requestIds.flatMap((id) => payments.get(id) ?? []);
      const same =
        paid.every((payment) => payment.currency === currency) &&
        paid.reduce((sum, payment) => sum + Number(payment.amount_minor), 0) === line.amountMinor;
      if (!same && !line.differs) throw refuse('bankAmountDiffers');
      if (line.leftOn > today) throw refuse('bankLeftLater');
      const far = paid.some(
        ({ paid_on: paidOn }) => paidOn !== null && daysApart(line.leftOn, paidOn) > BANK_NEAR_DAYS,
      );
      if (far && line.farApart !== true) throw refuse('bankFarApart');
      let id: string;
      try {
        ({ id } = await db
          .insertInto('finance.bank_line')
          .values((eb) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            left_on: line.leftOn,
            amount_minor: line.amountMinor,
            currency,
            matched_by: context.membership.id,
          }))
          .returning('id')
          .executeTakeFirstOrThrow());
        await db
          .insertInto('finance.bank_line_payment')
          .values((eb) =>
            line.requestIds.map((requestId) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              line_id: id,
              payment_request_id: requestId,
            })),
          )
          .execute();
      } catch (error) {
        if (constraintOf(error) === 'bank_line_payment_once') throw refuse('bankMatched');
        if (constraintOf(error) === 'bank_line_payment_paid') throw refuse('bankNotPaid');
        throw error;
      }
      for (const changes of lineChanges('after', { ...line, currency }, paid)) {
        await context.audit.record({ action: 'finance.bank_line.matched', entityId: id, changes });
      }
    }
    return { lines: lines.length, payments: ids.length };
  }

  async function unmatchBankLine({
    tx,
    context,
    input,
  }: Args<{ params: { lineId: string } }>): Promise<BankDone> {
    const { lineId } = input.params;
    const db = financeDb(tx);
    const line = await db
      .selectFrom('finance.bank_line')
      .select((eb) => [
        eb.cast<string>('left_on', 'text').as('left_on'),
        'amount_minor',
        'currency',
      ])
      .where('id', '=', lineId)
      .executeTakeFirst();
    if (line === undefined) throw deps.notFound();
    const paid = await db
      .selectFrom('finance.bank_line_payment as p')
      .innerJoin('finance.payment_run_item as i', 'i.request_id', 'p.payment_request_id')
      .select(['p.payment_request_id as id', 'i.run_id'])
      .where('p.line_id', '=', lineId)
      .orderBy('p.payment_request_id')
      .execute();
    await db.deleteFrom('finance.bank_line_payment').where('line_id', '=', lineId).execute();
    const gone = await db
      .deleteFrom('finance.bank_line')
      .where('id', '=', lineId)
      .executeTakeFirst();
    // Someone else undid it a moment ago.
    if (gone.numDeletedRows === 0n) throw deps.notFound();
    const was = {
      leftOn: line.left_on,
      amountMinor: Number(line.amount_minor),
      currency: line.currency,
    };
    for (const changes of lineChanges('before', was, paid)) {
      await context.audit.record({
        action: 'finance.bank_line.unmatched',
        entityId: lineId,
        changes,
      });
    }
    return { lines: 1, payments: paid.length };
  }

  return { getBank, matchBankLines, unmatchBankLine };
}
