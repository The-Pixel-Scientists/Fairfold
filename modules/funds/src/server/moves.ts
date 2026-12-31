// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Moves between budgets. The budgets change when the last approval lands,
// in that member's own request (rule 9): nothing here runs on a timer. The
// approval engine refuses whoever asked, and the database settles a move
// only as its approval request settled.

import type { rejectionReasons } from '@pixel-scientists/domain/workflow';

import {
  fundsMessages,
  fundsRefusals,
  isBound,
  MOVE_STEP,
  MOVE_WORKFLOW,
  MOVES_PAGE_SIZE,
  moveWarnings,
  type Move,
  type MoveInput,
  type MoveList,
  type MoveStatus,
  type MoveWarning,
} from '../contracts/index.ts';
import { currencyOf } from '@pixel-scientists/domain/platform';
import { periodFigures, readBook, type Book } from './book.ts';
import {
  constraintOf,
  fieldProblem,
  fundsDb,
  iso,
  isoOrNull,
  type Args,
  type FundsContext,
  type FundsDependencies,
  type Tx,
} from './context.ts';
import { typeOf } from './settings.ts';

export interface MoveParams {
  readonly params: { readonly moveId: string };
}

type Caller = Pick<FundsContext, 'membership'>;

export function moveHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  async function read(
    tx: Tx,
    { membership }: Caller,
    filter: { id?: string; status?: MoveStatus | undefined; fund?: string | undefined },
    page = 1,
  ): Promise<MoveList> {
    const db = fundsDb(tx);
    let query = db.selectFrom('funds.budget_move as m');
    const { id, status, fund } = filter;
    if (id !== undefined) query = query.where('m.id', '=', id);
    if (status !== undefined) query = query.where('m.status', '=', status);
    if (fund !== undefined) {
      query = query.where((eb) =>
        eb.or([eb('m.from_fund_id', '=', fund), eb('m.to_fund_id', '=', fund)]),
      );
    }
    const { count } = await query
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    const total = Number(count);
    const shown = Math.min(page, Math.max(1, Math.ceil(total / MOVES_PAGE_SIZE)));
    const rows = await query
      .innerJoin('funds.fund as ff', 'ff.id', 'm.from_fund_id')
      .innerJoin('funds.fund as tf', 'tf.id', 'm.to_fund_id')
      .innerJoin('funds.period as fp', 'fp.id', 'm.from_period_id')
      .innerJoin('funds.period as tp', 'tp.id', 'm.to_period_id')
      .innerJoin('app.approval_request as r', 'r.id', 'm.approval_request_id')
      .select([
        'm.id',
        'm.from_fund_id',
        'm.from_period_id',
        'm.to_fund_id',
        'm.to_period_id',
        'm.amount_minor',
        'm.currency',
        'm.reason',
        'm.warnings',
        'm.status',
        'm.created_at',
        'm.created_by',
        'm.settled_at',
        'm.settled_by',
        'ff.name as from_fund',
        'tf.name as to_fund',
        'fp.name as from_period',
        'tp.name as to_period',
        'r.id as request_id',
        'r.required_approvals',
      ])
      .orderBy('m.created_at', 'desc')
      .orderBy('m.id')
      .limit(MOVES_PAGE_SIZE)
      .offset((shown - 1) * MOVES_PAGE_SIZE)
      .execute();
    const decisions =
      rows.length === 0
        ? []
        : await db
            .selectFrom('app.approval_decision')
            .select(['request_id', 'decided_by', 'outcome'])
            .where(
              'request_id',
              'in',
              rows.map((row) => row.request_id),
            )
            .execute();
    const names = await deps.memberNames(
      tx,
      rows.flatMap((row) =>
        row.settled_by === null ? [row.created_by] : [row.created_by, row.settled_by],
      ),
    );
    const mayDecide =
      membership.permissions.has('platform.approvals.decide') &&
      membership.permissions.has('funds.moves.approve');
    return {
      moves: rows.map((row): Move => {
        const own = decisions.filter((decision) => decision.request_id === row.request_id);
        const waiting = row.status === 'requested';
        return {
          id: row.id,
          from: {
            fundId: row.from_fund_id,
            fundName: row.from_fund,
            periodId: row.from_period_id,
            periodName: row.from_period,
          },
          to: {
            fundId: row.to_fund_id,
            fundName: row.to_fund,
            periodId: row.to_period_id,
            periodName: row.to_period,
          },
          amountMinor: Number(row.amount_minor),
          currency: currencyOf(row.currency),
          reason: row.reason,
          warnings: row.warnings.filter((code): code is MoveWarning =>
            (moveWarnings as readonly string[]).includes(code),
          ),
          now: null,
          status: row.status as MoveStatus,
          approval: {
            approvals: own.filter((decision) => decision.outcome === 'approve').length,
            requiredApprovals: row.required_approvals,
            canDecide:
              waiting &&
              mayDecide &&
              row.created_by !== membership.id &&
              !own.some((decision) => decision.decided_by === membership.id),
            canWithdraw: waiting && row.created_by === membership.id,
          },
          requestedBy: names.get(row.created_by) ?? null,
          createdAt: iso(row.created_at),
          settledBy: row.settled_by === null ? null : (names.get(row.settled_by) ?? null),
          settledAt: isoOrNull(row.settled_at),
        };
      }),
      total,
      page: shown,
      pageSize: MOVES_PAGE_SIZE,
    };
  }

  async function readMove(tx: Tx, caller: Caller, moveId: string): Promise<Move> {
    const [found] = (await read(tx, caller, { id: moveId })).moves;
    if (found === undefined) throw deps.notFound();
    if (found.status !== 'requested') return found;
    const today = foundIn(await readBook(deps, tx), found);
    return {
      ...found,
      now: { ...today, worse: today.warnings.some((code) => !found.warnings.includes(code)) },
    };
  }

  const listMoves = ({
    tx,
    context,
    input,
  }: Args<{
    query: { status?: MoveStatus | undefined; fund?: string | undefined; page: number };
  }>) => read(tx, context, input.query, input.query.page);

  const getMove = ({ tx, context, input }: Args<MoveParams>) =>
    readMove(tx, context, input.params.moveId);

  /** What a move breaks as the budgets stand, and what it would leave free in the first of them. */
  function foundIn(
    book: Book,
    move: {
      readonly from: { readonly fundId: string; readonly periodId: string };
      readonly to: { readonly fundId: string };
      readonly amountMinor: number;
    },
  ): { warnings: MoveWarning[]; freeAfterMinor: number } {
    const fund = book.funds.get(move.from.fundId);
    const period = book.periods.find((entry) => entry.id === move.from.periodId) ?? null;
    const free = periodFigures(book, move.from.fundId, period).freeMinor ?? 0;
    return {
      warnings: [
        ...(fund !== undefined &&
        isBound(typeOf(book.settings, fund.typeKey).treatment) &&
        move.from.fundId !== move.to.fundId
          ? (['from_bound'] as const)
          : []),
        ...(free < move.amountMinor ? (['leaves_short'] as const) : []),
      ],
      freeAfterMinor: free - move.amountMinor,
    };
  }

  /** The two budgets are open, in one currency, and the first has the money to move. */
  function check(book: Book, body: MoveInput): MoveWarning[] {
    const side = (fundKey: 'fromFundId' | 'toFundId', periodKey: 'fromPeriodId' | 'toPeriodId') => {
      const fund = book.funds.get(body[fundKey]);
      const period = book.periods.find((entry) => entry.id === body[periodKey]);
      if (fund?.closedAt !== null) throw field(fundKey, fundsMessages.fund);
      if (period?.closedAt !== null) throw field(periodKey, fundsMessages.period);
      return { fund, period };
    };
    const from = side('fromFundId', 'fromPeriodId');
    const to = side('toFundId', 'toPeriodId');
    if (from.fund.currency !== to.fund.currency) throw field('toFundId', fundsMessages.fund);
    const figures = periodFigures(book, from.fund.id, from.period);
    if (figures.budgetMinor === null) throw deps.refuse(409, fundsRefusals.budgetMissing);
    if (figures.budgetMinor < body.amountMinor) throw deps.refuse(409, fundsRefusals.budgetShort);
    return foundIn(book, {
      from: { fundId: from.fund.id, periodId: from.period.id },
      to: { fundId: to.fund.id },
      amountMinor: body.amountMinor,
    }).warnings;
  }

  async function requestMove({ tx, context, input }: Args<{ body: MoveInput }>): Promise<Move> {
    const { body } = input;
    const db = fundsDb(tx);
    // A move asked for or approved at the same time waits for this one.
    await db
      .selectFrom('funds.fund')
      .select('id')
      .where('id', 'in', [body.fromFundId, body.toFundId])
      .orderBy('id')
      .forUpdate()
      .execute();
    const book = await readBook(deps, tx);
    const warnings = check(book, body);
    const currency = book.funds.get(body.fromFundId)?.currency ?? 'GBP';
    // The budget moved into starts at nothing where none is set.
    await db
      .insertInto('funds.budget')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        fund_id: body.toFundId,
        period_id: body.toPeriodId,
        amount_minor: 0,
        currency,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .onConflict((conflict) => conflict.constraint('budget_once').doNothing())
      .execute();
    const requestId = await context.workflow.request({
      definitionKey: MOVE_WORKFLOW,
      stepId: MOVE_STEP,
    });
    const { id } = await db
      .insertInto('funds.budget_move')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        from_fund_id: body.fromFundId,
        from_period_id: body.fromPeriodId,
        to_fund_id: body.toFundId,
        to_period_id: body.toPeriodId,
        amount_minor: body.amountMinor,
        currency,
        reason: body.reason,
        warnings,
        approval_request_id: requestId,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'funds.budget_move.requested',
      entityId: id,
      changes: {
        'funds.budget_move.from_fund_id': { after: body.fromFundId },
        'funds.budget_move.from_period_id': { after: body.fromPeriodId },
        'funds.budget_move.to_fund_id': { after: body.toFundId },
        'funds.budget_move.to_period_id': { after: body.toPeriodId },
        'funds.budget_move.amount_minor': { after: body.amountMinor },
        ...(warnings.length === 0 ? {} : { 'funds.budget_move.warnings': { after: warnings } }),
      },
    });
    return readMove(tx, context, id);
  }

  /** The move's row, locked, which must still be waiting. */
  async function waiting(tx: Tx, moveId: string) {
    const row = await fundsDb(tx)
      .selectFrom('funds.budget_move')
      .selectAll()
      .where('id', '=', moveId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.status !== 'requested') throw deps.refuse(409, fundsRefusals.moveSettled);
    return row;
  }

  async function settle(
    tx: Tx,
    context: FundsContext,
    moveId: string,
    status: MoveStatus,
    /** What was found that nobody knew when it was asked for. */
    worse: readonly MoveWarning[] = [],
  ) {
    try {
      await fundsDb(tx)
        .updateTable('funds.budget_move')
        // The database sets the time itself.
        .set({ status, settled_at: new Date(), settled_by: context.membership.id })
        .where('id', '=', moveId)
        .execute();
    } catch (error) {
      throw constraintOf(error) === 'budget_move_settled_fixed'
        ? deps.refuse(409, fundsRefusals.moveSettled)
        : error;
    }
    await context.audit.record({
      action: `funds.budget_move.${status}` as
        'funds.budget_move.applied' | 'funds.budget_move.rejected' | 'funds.budget_move.withdrawn',
      entityId: moveId,
      ...(worse.length === 0
        ? {}
        : { changes: { 'funds.budget_move.warnings': { after: [...worse] } } }),
    });
  }

  async function approveMove({
    tx,
    context,
    input,
  }: Args<MoveParams & { query: { confirmed?: 'yes' | undefined } }>): Promise<Move> {
    const { moveId } = input.params;
    const row = await waiting(tx, moveId);
    await fundsDb(tx)
      .selectFrom('funds.fund')
      .select('id')
      .where('id', 'in', [row.from_fund_id, row.to_fund_id])
      .orderBy('id')
      .forUpdate()
      .execute();
    const decided = await context.workflow.decide(row.approval_request_id, { outcome: 'approve' });
    // The budgets are read again: a move that no longer fits is not approved, and one that has
    // become worse since it was asked for only by somebody who says so (#1107).
    const found = check(await readBook(deps, tx), {
      fromFundId: row.from_fund_id,
      fromPeriodId: row.from_period_id,
      toFundId: row.to_fund_id,
      toPeriodId: row.to_period_id,
      amountMinor: Number(row.amount_minor),
      reason: row.reason,
    });
    const worse = found.filter((code) => !row.warnings.includes(code));
    if (worse.length > 0 && input.query.confirmed !== 'yes') {
      throw deps.refuse(409, fundsRefusals.moveWorse);
    }
    if (decided.status === 'approved') await settle(tx, context, moveId, 'applied', worse);
    return readMove(tx, context, moveId);
  }

  async function rejectMove({
    tx,
    context,
    input,
  }: Args<
    MoveParams & { body: { reasonCode: (typeof rejectionReasons)[number] } }
  >): Promise<Move> {
    const { moveId } = input.params;
    const row = await waiting(tx, moveId);
    await context.workflow.decide(row.approval_request_id, {
      outcome: 'reject',
      reasonCode: input.body.reasonCode,
    });
    await settle(tx, context, moveId, 'rejected');
    return readMove(tx, context, moveId);
  }

  async function withdrawMove({ tx, context, input }: Args<MoveParams>): Promise<Move> {
    const { moveId } = input.params;
    const row = await waiting(tx, moveId);
    await context.workflow.withdraw(row.approval_request_id, 'no_longer_needed');
    await settle(tx, context, moveId, 'withdrawn');
    return readMove(tx, context, moveId);
  }

  return { listMoves, getMove, requestMove, approveMove, rejectMove, withdrawMove };
}
