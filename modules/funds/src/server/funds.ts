// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fund routes' handlers. The API has already checked the route's
// contract, the session, the permission and that Fund Accounting is on. A
// fund is closed, never deleted, and a closed fund changes only to open
// again.

import { currencyOf, holdsWords } from '@pixel-scientists/domain/platform';

import {
  byMonth,
  FUND_USES_PAGE_SIZE,
  fundsMessages,
  fundsRefusals,
  FUNDS_PAGE_SIZE,
  giftsChangedFrom,
  type Fund,
  type FundChoices,
  type FundInput,
  type FundList,
  type FundMonths,
  type FundShow,
  type FundUseList,
} from '../contracts/index.ts';
import {
  budgetMinor,
  isEnding,
  isOver,
  isShort,
  lifeFigures,
  periodFigures,
  readBook,
  toFundRow,
  totalsOf,
  type Book,
} from './book.ts';
import {
  changesBetween,
  constraintOf,
  fieldProblem,
  fundsDb,
  iso,
  pageOf,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';
import { choosePeriod } from './periods.ts';
import { readSettings } from './settings.ts';

export interface FundParams {
  readonly params: { readonly fundId: string };
}

export interface ListQuery {
  readonly q: string;
  readonly type: string;
  readonly show: FundShow;
  readonly period?: string | undefined;
  readonly page: number;
}

const written = (body: FundInput) => ({
  name: body.name,
  code: body.code,
  type_key: body.typeKey,
  currency: body.currency,
  description: body.description,
  restriction: body.restriction,
  donor_party_id: body.donorId,
  uses: [...body.uses],
  spend_from: body.spendFrom,
  spend_by: body.spendBy,
  keeps_capital: body.keepsCapital,
  gifts_to_capital: body.giftsToCapital,
  ask_donor: body.askDonor,
});

/**
 * The days the answer on gifts changed, after this change. A fund that keeps
 * no capital has none, and one whose answer is the same keeps those it had.
 */
function changedOn(
  before: { readonly gifts_to_capital: boolean; readonly gifts_to_capital_changed_on: string[] },
  next: {
    readonly keepsCapital: boolean;
    readonly giftsToCapital: boolean;
    readonly from: string | null;
  },
): string[] {
  if (!next.keepsCapital) return [];
  if (next.giftsToCapital === before.gifts_to_capital) return before.gifts_to_capital_changed_on;
  return giftsChangedFrom(
    {
      giftsToCapital: before.gifts_to_capital,
      giftsToCapitalChangedOn: before.gifts_to_capital_changed_on,
    },
    next.giftsToCapital,
    next.from,
  );
}

/** In words or about a person, so an audit event names the field and never its value. */
const UNKEPT = ['description', 'restriction', 'donor_party_id'];

export function fundHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  async function refused<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      switch (constraintOf(error)) {
        case 'fund_name_once':
          throw deps.refuse(409, fundsRefusals.nameTaken);
        case 'fund_code_once':
          throw deps.refuse(409, fundsRefusals.codeTaken);
        case 'fund_move_waiting':
          throw deps.refuse(409, fundsRefusals.moveWaiting);
        case 'budget_tenant_id_fund_id_currency_fkey':
        case 'accounts_figure_tenant_id_fund_id_currency_fkey':
        case 'allocation_tenant_id_fund_id_currency_fkey':
        case 'budget_move_tenant_id_from_fund_id_currency_fkey':
        case 'budget_move_tenant_id_to_fund_id_currency_fkey':
        case 'charge_rule_tenant_id_to_fund_id_currency_fkey':
        case 'fund_charge_tenant_id_fund_id_currency_fkey':
        case 'entry_tenant_id_fund_id_currency_fkey':
        case 'entry_tenant_id_to_fund_id_currency_fkey':
          throw deps.refuse(409, fundsRefusals.currencyFixed);
        default:
          throw error;
      }
    }
  }

  async function readFund(tx: Tx, fundId: string, given?: Book): Promise<Fund> {
    const book = given ?? (await readBook(deps, tx));
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    const row = await fundsDb(tx)
      .selectFrom('funds.fund')
      .select(['description', 'restriction', 'donor_party_id', 'created_at', 'updated_at'])
      .where('id', '=', fundId)
      .executeTakeFirstOrThrow();
    const donor = row.donor_party_id;
    const name =
      donor === null ? undefined : ((await deps.partyNames(tx, [donor])).get(donor) ?? '');
    const titles = new Map((await deps.programmes(tx)).map(({ id, title }) => [id, title]));
    return {
      ...toFundRow(book, fund, lifeFigures(book, fundId), null),
      description: row.description,
      restriction: row.restriction,
      donor: donor === null ? null : { id: donor, name: name ?? '' },
      uses: [...fund.uses],
      programmes: fund.programmeIds.flatMap((id) => {
        const title = titles.get(id);
        return title === undefined ? [] : [{ id, title }];
      }),
      spendFrom: fund.spendFrom,
      keepsCapital: fund.keepsCapital,
      giftsToCapital: fund.giftsToCapital,
      giftsToCapitalChangedOn: [...fund.giftsToCapitalChangedOn],
      askDonor: fund.askDonor,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  const getFund = ({ tx, input }: Args<FundParams>) => readFund(tx, input.params.fundId);

  async function listFunds({ tx, input }: Args<{ query: ListQuery }>): Promise<FundList> {
    const { q, type, show, page } = input.query;
    const book = await readBook(deps, tx);
    const period = choosePeriod(deps, book.periods, book.today, input.query.period);
    const rows = [...book.funds.values()]
      .filter((fund) => type === '' || fund.typeKey === type)
      .filter((fund) => holdsWords(q, fund.name, fund.code))
      .map((fund) => toFundRow(book, fund, periodFigures(book, fund.id, period), period))
      .filter((row) => {
        if (show === 'all') return true;
        if (show === 'closed') return row.closedAt !== null;
        if (row.closedAt !== null) return false;
        if (show === 'over') return isOver(row);
        if (show === 'short') return isShort(row);
        if (show === 'ending') return isEnding(row, book.settings.warnDays);
        return show === 'open' || row.figures.budgetMinor === null;
      });
    const shown = pageOf(rows, page, FUNDS_PAGE_SIZE);
    return {
      period,
      funds: shown.rows,
      total: rows.length,
      page: shown.page,
      pageSize: FUNDS_PAGE_SIZE,
      totals: totalsOf(rows),
    };
  }

  async function getFundChoices({ tx }: Args<unknown>): Promise<FundChoices> {
    const { types } = await readSettings(tx);
    const tenant = await fundsDb(tx)
      .selectFrom('app.tenant')
      .select(['base_currency', 'award_currencies'])
      .executeTakeFirstOrThrow();
    const codes = [tenant.base_currency, ...tenant.award_currencies];
    return {
      types: types.filter((type) => !type.archived),
      programmes: [...(await deps.programmes(tx))],
      currencies: [...new Set(codes)].map(currencyOf),
    };
  }

  /** The type is one of the tenant's own that is not archived, unless the fund already has it. */
  async function check(tx: Tx, body: FundInput, had: string | null) {
    const { types } = await readSettings(tx);
    const type = types.find((entry) => entry.key === body.typeKey);
    if (type === undefined || (type.archived && type.key !== had)) {
      throw field('typeKey', fundsMessages.fundType);
    }
    if (body.donorId !== null && !(await deps.partyNames(tx, [body.donorId])).has(body.donorId)) {
      throw field('donorId', fundsMessages.donor);
    }
    if (body.programmeIds.length > 0) {
      const known = new Set((await deps.programmes(tx)).map(({ id }) => id));
      if (body.programmeIds.some((id) => !known.has(id))) {
        throw field('programmeIds', fundsMessages.programmes);
      }
    }
  }

  async function setProgrammes(tx: Tx, fundId: string, programmeIds: readonly string[]) {
    const db = fundsDb(tx);
    await db.deleteFrom('funds.fund_programme').where('fund_id', '=', fundId).execute();
    if (programmeIds.length === 0) return;
    await db
      .insertInto('funds.fund_programme')
      .values((eb) =>
        programmeIds.map((id) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fund_id: fundId,
          programme_id: id,
        })),
      )
      .execute();
  }

  async function createFund({ tx, context, input }: Args<{ body: FundInput }>): Promise<Fund> {
    await check(tx, input.body, null);
    const values = written(input.body);
    const { id } = await refused(() =>
      fundsDb(tx)
        .insertInto('funds.fund')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: context.membership.id,
          updated_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await setProgrammes(tx, id, input.body.programmeIds);
    await context.audit.record({
      action: 'funds.fund.created',
      entityId: id,
      changes: changesBetween('funds.fund', {}, values, UNKEPT),
    });
    return readFund(tx, id);
  }

  async function updateFund({
    tx,
    context,
    input,
  }: Args<FundParams & { body: FundInput }>): Promise<Fund> {
    const { fundId } = input.params;
    const db = fundsDb(tx);
    const before = await db
      .selectFrom('funds.fund')
      .select((eb) => [
        'name',
        'code',
        'type_key',
        'currency',
        'description',
        'restriction',
        'donor_party_id',
        'uses',
        eb.cast<string | null>('spend_from', 'text').as('spend_from'),
        eb.cast<string | null>('spend_by', 'text').as('spend_by'),
        'keeps_capital',
        'gifts_to_capital',
        eb
          .fn<string[]>('to_json', ['gifts_to_capital_changed_on'])
          .as('gifts_to_capital_changed_on'),
        'ask_donor',
        'closed_at',
      ])
      .where('id', '=', fundId)
      .forUpdate()
      .executeTakeFirst();
    if (before === undefined) throw deps.notFound();
    if (before.closed_at !== null) throw deps.refuse(409, fundsRefusals.fundClosed);
    await check(tx, input.body, before.type_key);
    if (input.body.giftsToCapital && (await readSettings(tx)).incomeFundId === fundId) {
      throw deps.refuse(409, fundsRefusals.incomeCapital);
    }
    const { keepsCapital, giftsToCapital, giftsToCapitalFrom } = input.body;
    const values = {
      ...written(input.body),
      gifts_to_capital_changed_on: changedOn(before, {
        keepsCapital,
        giftsToCapital,
        from: giftsToCapitalFrom,
      }),
    };
    const changes = changesBetween('funds.fund', before, values, UNKEPT);
    const programmes = await db
      .selectFrom('funds.fund_programme')
      .select('programme_id')
      .where('fund_id', '=', fundId)
      .execute();
    const same =
      programmes
        .map((row) => row.programme_id)
        .toSorted()
        .join() === input.body.programmeIds.toSorted().join();
    if (!same) changes['funds.fund_programme.programme_id'] = {};
    if (Object.keys(changes).length === 0) return readFund(tx, fundId);
    await refused(() =>
      db
        .updateTable('funds.fund')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', fundId)
        .execute(),
    );
    if (!same) await setProgrammes(tx, fundId, input.body.programmeIds);
    await context.audit.record({ action: 'funds.fund.changed', entityId: fundId, changes });
    return readFund(tx, fundId);
  }

  const setClosed =
    (closed: boolean) =>
    async ({ tx, context, input }: Args<FundParams>): Promise<Fund> => {
      const { fundId } = input.params;
      const db = fundsDb(tx);
      const before = await db
        .selectFrom('funds.fund')
        .select('closed_at')
        .where('id', '=', fundId)
        .forUpdate()
        .executeTakeFirst();
      if (before === undefined) throw deps.notFound();
      if ((before.closed_at !== null) === closed) return readFund(tx, fundId);
      if (closed && (await readSettings(tx)).incomeFundId === fundId) {
        throw deps.refuse(409, fundsRefusals.incomeFund);
      }
      await refused(() =>
        db
          .updateTable('funds.fund')
          // The database sets the time itself.
          .set({ closed_at: closed ? new Date() : null, updated_by: context.membership.id })
          .where('id', '=', fundId)
          .execute(),
      );
      await context.audit.record({
        action: closed ? 'funds.fund.closed' : 'funds.fund.reopened',
        entityId: fundId,
      });
      return readFund(tx, fundId);
    };

  async function getFundMonths({
    tx,
    input,
  }: Args<FundParams & { query: { period?: string | undefined } }>): Promise<FundMonths> {
    const { fundId } = input.params;
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    const asked = input.query.period;
    const period = asked === undefined ? null : choosePeriod(deps, book.periods, book.today, asked);
    return {
      currency: fund.currency,
      budgetMinor:
        period === null
          ? lifeFigures(book, fundId).budgetMinor
          : budgetMinor(book.budgetOf(fundId, period.id)),
      months: byMonth(book.flowsOf(fundId), book.incomeOf(fundId), period ?? undefined),
    };
  }

  async function listFundUses({
    tx,
    input,
  }: Args<FundParams & { query: { page: number } }>): Promise<FundUseList> {
    const { fundId } = input.params;
    const book = await readBook(deps, tx);
    const fund = book.funds.get(fundId);
    if (fund === undefined) throw deps.notFound();
    const rows = book.uses
      .flatMap(({ use, shares, own, flows }) => {
        const share = shares.find((entry) => entry.fundId === fundId);
        const parts = flows.filter((flow) => flow.fundId === fundId);
        if (share === undefined && parts.length === 0) return [];
        const kept = [
          ...(share === undefined ? [] : [share]),
          ...[...own.values()].flat().filter((entry) => entry.fundId === fundId),
        ];
        const total = (state: string) =>
          parts
            .filter((part) => part.state === state)
            .reduce((sum, part) => sum + part.amountMinor, 0);
        return [
          {
            id: use.id,
            name: use.name,
            programme: use.programme,
            path: use.path,
            use: use.use,
            closed: use.closed,
            allocatedMinor: share?.amountMinor ?? 0,
            spentMinor: total('spent') - total('returned'),
            promisedMinor: total('promised'),
            warnings: [...new Set(kept.flatMap((entry) => entry.warnings))],
            reason: kept.find((entry) => entry.reason !== '')?.reason ?? '',
          },
        ];
      })
      .toSorted((a, b) => b.allocatedMinor - a.allocatedMinor || a.name.localeCompare(b.name));
    const shown = pageOf(rows, input.query.page, FUND_USES_PAGE_SIZE);
    return {
      currency: fund.currency,
      uses: shown.rows,
      total: rows.length,
      page: shown.page,
      pageSize: FUND_USES_PAGE_SIZE,
    };
  }

  return {
    listFunds,
    getFundChoices,
    getFund,
    createFund,
    updateFund,
    closeFund: setClosed(true),
    reopenFund: setClosed(false),
    getFundMonths,
    listFundUses,
  };
}
