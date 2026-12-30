// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a member records on a fund that no gift or award tells Fairfold of:
// charges, what its investments did, and moves between its capital and what
// may be spent (ADR 0133). One recorded wrongly is taken out, never changed.

import {
  fundsMessages,
  fundsRefusals,
  mostToMove,
  type EntryInput,
  type EntryList,
  type EntryRow,
} from '../contracts/index.ts';
import { movedAll, readBook } from './book.ts';
import { readFundCharges } from './charges.ts';
import {
  constraintOf,
  fieldProblem,
  fundsDb,
  iso,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';

export function entryHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  async function read(tx: Tx, fundId: string): Promise<EntryList> {
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    const entries = book.entriesOf(fundId);
    const rules = new Map(
      (await readFundCharges(tx, book.funds)).map(({ id, rule }) => [id, rule.name]),
    );
    const names = await deps.memberNames(tx, [
      ...new Set(entries.map(({ createdBy }) => createdBy)),
    ]);
    const missing = book.figuresOf(fundId)[0]?.leftOutIds;
    return {
      currency: fund.currency,
      entries: entries.map((entry): EntryRow => {
        const own = entry.fundId === fundId;
        const other = own ? entry.toFundId : entry.fundId;
        return {
          id: entry.id,
          kind: own ? entry.kind : 'charge_in',
          on: entry.on,
          amountMinor: entry.amountMinor,
          onCapital: own && entry.onCapital,
          note: entry.note,
          charge:
            entry.due === null
              ? null
              : {
                  name: rules.get(entry.due.fundChargeId) ?? '',
                  from: entry.due.from,
                  to: entry.due.to,
                  baseMinor: entry.due.baseMinor,
                  workedMinor: entry.due.workedMinor,
                },
          otherFund: other === null ? null : { id: other, name: book.funds.get(other)?.name ?? '' },
          leftOut: missing?.has(entry.id) ?? false,
          addedBy: names.get(entry.createdBy) ?? null,
          addedAt: iso(entry.createdAt),
        };
      }),
    };
  }

  const listFundEntries = ({ tx, input }: Args<{ params: { fundId: string } }>) =>
    read(tx, input.params.fundId);

  async function addFundEntry({
    tx,
    context,
    input,
  }: Args<{ params: { fundId: string }; body: EntryInput }>): Promise<EntryList> {
    const { fundId } = input.params;
    const { kind, on, amountMinor, onCapital, toFundId, note } = input.body;
    const db = fundsDb(tx);
    const fund = await db
      .selectFrom('funds.fund')
      .select(['currency', 'keeps_capital', 'closed_at'])
      .where('id', '=', fundId)
      // Two members releasing capital at once wait for each other.
      .forUpdate()
      .executeTakeFirst();
    if (fund === undefined) throw deps.notFound();
    if (fund.closed_at !== null) throw deps.refuse(409, fundsRefusals.fundClosed);
    if (on > (await deps.today(tx))) throw field('on', fundsMessages.entryDay);
    if (!fund.keeps_capital && (kind === 'release' || kind === 'keep')) {
      throw field('kind', fundsMessages.capital);
    }
    if (!fund.keeps_capital && onCapital) throw field('onCapital', fundsMessages.capital);
    if (kind === 'release' || kind === 'keep') {
      const book = await readBook(deps, tx);
      const most = mostToMove(kind, on, book.figuresOf(fundId), movedAll(book, fundId));
      if (most !== null && amountMinor > most) {
        throw field(
          'amountMinor',
          kind === 'release' ? fundsMessages.entryRelease : fundsMessages.entryKeep,
        );
      }
    }
    if (toFundId !== null) {
      const other = await db
        .selectFrom('funds.fund')
        .select(['currency', 'closed_at'])
        .where('id', '=', toFundId)
        .where('id', '<>', fundId)
        .executeTakeFirst();
      if (other === undefined || other.closed_at !== null || other.currency !== fund.currency) {
        throw field('toFundId', fundsMessages.fund);
      }
    }
    try {
      await db
        .insertInto('funds.entry')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fund_id: fundId,
          kind,
          moved_on: on,
          amount_minor: amountMinor,
          currency: fund.currency,
          on_capital: onCapital,
          note,
          to_fund_id: toFundId,
          created_by: context.membership.id,
        }))
        .execute();
    } catch (error) {
      switch (constraintOf(error)) {
        // Closed, or changed to keep no capital, by someone else since it was read.
        case 'entry_fund_closed':
          throw deps.refuse(409, fundsRefusals.fundClosed);
        case 'entry_no_capital':
          throw field('onCapital', fundsMessages.capital);
        case 'entry_moved_on':
          throw field('on', fundsMessages.entryDay);
        default:
          throw error;
      }
    }
    await context.audit.record({
      action: 'funds.fund.entry_added',
      entityId: fundId,
      changes: {
        'funds.entry.kind': { after: kind },
        'funds.entry.moved_on': { after: on },
        'funds.entry.amount_minor': { after: amountMinor },
        'funds.entry.on_capital': { after: onCapital },
        ...(toFundId === null ? {} : { 'funds.entry.to_fund_id': { after: toFundId } }),
        ...(note === '' ? {} : { 'funds.entry.note': {} }),
      },
    });
    return read(tx, fundId);
  }

  async function removeFundEntry({
    tx,
    context,
    input,
  }: Args<{ params: { fundId: string; entryId: string } }>): Promise<EntryList> {
    const { fundId, entryId } = input.params;
    const db = fundsDb(tx);
    const row = await db
      .selectFrom('funds.entry')
      .select((eb) => [
        'removed_at',
        'kind',
        'amount_minor',
        eb.cast<string>('moved_on', 'text').as('moved_on'),
      ])
      .where('id', '=', entryId)
      .where('fund_id', '=', fundId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.removed_at !== null) throw deps.refuse(409, fundsRefusals.entryRemoved);
    await db
      .updateTable('funds.entry')
      // The database sets the time itself.
      .set({ removed_at: new Date(), removed_by: context.membership.id })
      .where('id', '=', entryId)
      .execute();
    await context.audit.record({
      action: 'funds.fund.entry_removed',
      entityId: fundId,
      changes: {
        'funds.entry.kind': { before: row.kind },
        'funds.entry.moved_on': { before: row.moved_on },
        'funds.entry.amount_minor': { before: Number(row.amount_minor) },
      },
    });
    return read(tx, fundId);
  }

  return { listFundEntries, addFundEntry, removeFundEntry };
}
