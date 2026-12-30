// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The figures a member copies from the accounts for a fund, each compared
// with what Fairfold had worked out for that day (ADR 0102). One copied
// wrongly is taken out and never changed.

import {
  expectedOn,
  fundsMessages,
  fundsRefusals,
  type AccountsFigures,
  type FigureInput,
} from '../contracts/index.ts';
import { heldIn, readBook } from './book.ts';
import {
  constraintOf,
  fieldProblem,
  fundsDb,
  iso,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';

export function figureHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  async function read(tx: Tx, fundId: string): Promise<AccountsFigures> {
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    const figures = book.figuresOf(fundId);
    const held = heldIn(book, fundId);
    const kept = new Map(
      (
        await fundsDb(tx)
          .selectFrom('funds.accounts_figure')
          .select(['id', 'note', 'created_at', 'created_by'])
          .where('fund_id', '=', fundId)
          .where('removed_at', 'is', null)
          .execute()
      ).map((row) => [row.id, row]),
    );
    const names = await deps.memberNames(
      tx,
      [...kept.values()].map((row) => row.created_by),
    );
    return {
      currency: fund.currency,
      figures: figures.flatMap((figure, index) => {
        const row = kept.get(figure.id);
        const before = figures[index + 1];
        if (row === undefined) return [];
        return [
          {
            id: figure.id,
            asAt: figure.asAt,
            amountMinor: figure.amountMinor,
            promisedMinor: figure.promisedMinor,
            capitalMinor: fund.keepsCapital ? figure.capitalMinor : null,
            leftOutMinor: figure.leftOut.reduce((sum, { totalMinor }) => sum + totalMinor, 0),
            leftOut: figure.leftOut.length,
            expectedMinor:
              before === undefined
                ? null
                : expectedOn(figure.asAt, before, book.flowsOf(fundId), book.incomeOf(fundId), held)
                    .totalMinor,
            note: row.note,
            addedBy: names.get(row.created_by) ?? null,
            addedAt: iso(row.created_at),
          },
        ];
      }),
      keepsCapital: fund.keepsCapital,
    };
  }

  const listAccountsFigures = ({ tx, input }: Args<{ params: { fundId: string } }>) =>
    read(tx, input.params.fundId);

  async function addAccountsFigure({
    tx,
    context,
    input,
  }: Args<{ params: { fundId: string }; body: FigureInput }>): Promise<AccountsFigures> {
    const { fundId } = input.params;
    const { asAt, amountMinor, overdrawn, promisedMinor, capitalMinor, leftOut, note } = input.body;
    const db = fundsDb(tx);
    const fund = await db
      .selectFrom('funds.fund')
      .select(['currency', 'keeps_capital'])
      .where('id', '=', fundId)
      .executeTakeFirst();
    if (fund === undefined) throw deps.notFound();
    if (asAt > (await deps.today(tx))) throw field('asAt', fundsMessages.figureDay);
    if (capitalMinor !== null && !fund.keeps_capital) {
      throw field('capitalMinor', fundsMessages.capital);
    }
    if (leftOut.length > 0) {
      const known = await db
        .selectFrom('funds.entry')
        .select('id')
        .where('id', 'in', [...leftOut])
        .where((eb) => eb.or([eb('fund_id', '=', fundId), eb('to_fund_id', '=', fundId)]))
        .where('moved_on', '<=', asAt)
        .where('removed_at', 'is', null)
        .execute();
      if (known.length !== leftOut.length) throw field('leftOut', fundsMessages.figureLeftOut);
    }
    try {
      const { id } = await db
        .insertInto('funds.accounts_figure')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fund_id: fundId,
          as_at: asAt,
          amount_minor: amountMinor,
          overdrawn,
          promised_minor: promisedMinor,
          capital_minor: capitalMinor,
          currency: fund.currency,
          note,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      if (leftOut.length > 0) {
        await db
          .insertInto('funds.figure_left_out')
          .values((eb) =>
            leftOut.map((entryId) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              figure_id: id,
              entry_id: entryId,
            })),
          )
          .execute();
      }
    } catch (error) {
      switch (constraintOf(error)) {
        case 'accounts_figure_once':
          throw deps.refuse(409, fundsRefusals.figureTaken);
        case 'accounts_figure_fund_closed':
          throw deps.refuse(409, fundsRefusals.fundClosed);
        case 'accounts_figure_as_at':
          throw field('asAt', fundsMessages.figureDay);
        default:
          throw error;
      }
    }
    await context.audit.record({
      action: 'funds.fund.figure_added',
      entityId: fundId,
      changes: {
        'funds.accounts_figure.as_at': { after: asAt },
        'funds.accounts_figure.amount_minor': { after: amountMinor },
        'funds.accounts_figure.overdrawn': { after: overdrawn },
        'funds.accounts_figure.promised_minor': { after: promisedMinor },
        ...(capitalMinor === null
          ? {}
          : { 'funds.accounts_figure.capital_minor': { after: capitalMinor } }),
        ...(leftOut.length === 0
          ? {}
          : { 'funds.figure_left_out.entry_id': { after: [...leftOut] } }),
        ...(note === '' ? {} : { 'funds.accounts_figure.note': {} }),
      },
    });
    return read(tx, fundId);
  }

  async function removeAccountsFigure({
    tx,
    context,
    input,
  }: Args<{ params: { fundId: string; figureId: string } }>): Promise<AccountsFigures> {
    const { fundId, figureId } = input.params;
    const db = fundsDb(tx);
    const row = await db
      .selectFrom('funds.accounts_figure')
      .select((eb) => ['removed_at', eb.cast<string>('as_at', 'text').as('as_at')])
      .where('id', '=', figureId)
      .where('fund_id', '=', fundId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.removed_at !== null) throw deps.refuse(409, fundsRefusals.figureRemoved);
    await db
      .updateTable('funds.accounts_figure')
      // The database sets the time itself.
      .set({ removed_at: new Date(), removed_by: context.membership.id })
      .where('id', '=', figureId)
      .execute();
    await context.audit.record({
      action: 'funds.fund.figure_removed',
      entityId: fundId,
      changes: { 'funds.accounts_figure.as_at': { before: row.as_at } },
    });
    return read(tx, fundId);
  }

  return { listAccountsFigures, addAccountsFigure, removeAccountsFigure };
}
