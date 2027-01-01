// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What draws on the funds: the list of awards, one award with its payments,
// and choosing funds for either. A split that breaks something a fund is
// limited to is refused until the member says why it goes ahead; the checks
// that found something and the reason are then kept with it.

import { holdsWords } from '@pixel-scientists/domain/platform';
import {
  figuresOf,
  fundsMessages,
  fundsRefusals,
  inPeriod,
  USES_PAGE_SIZE,
  useProblems,
  type Share,
  type Use,
  type UseCheck,
  type UseDetail,
  type UseInput,
  type UseList,
  type UseShow,
  type UseWarning,
} from '../contracts/index.ts';
import {
  budgetMinor,
  funded,
  fundLeft,
  plainShare,
  readBook,
  toUse,
  type Allocation,
  type Book,
  type FundedUse,
} from './book.ts';
import { fundsDb, iso, pageOf, type Args, type FundsDependencies, type Tx } from './context.ts';
import { chosenAt } from './last-changes.ts';

export interface AwardParams {
  readonly params: { readonly awardId: string };
}

export interface ListQuery {
  readonly q: string;
  readonly show: UseShow;
  readonly fund?: string | undefined;
  readonly use?: string | undefined;
  readonly page: number;
}

export const needsAttention = (use: Use): boolean =>
  !use.closed && (use.state === 'none' || use.state === 'short' || use.state === 'over');

const matches = (use: Use, show: UseShow): boolean => {
  if (show === 'all') return true;
  if (show === 'attention') return needsAttention(use);
  if (show === 'warned') return use.funds.some((fund) => fund.warnings.length > 0);
  // Closed awards need no fund now, so they are out of this list as they are out of its count.
  if (show === 'none') return !use.closed && use.state === 'none';
  return use.state === show;
};

const allocated = (share: Share, sourceKind: string, sourceId: string): Allocation => ({
  ...share,
  fundName: '',
  warnings: [],
  reason: '',
  sourceKind,
  sourceId,
  chosenAt: new Date(),
});

/**
 * What the checks find for each fund of a use, were `after` how it is
 * funded: with `paymentId`, only that payment's part is checked.
 */
export function checkUse(
  book: Book,
  before: FundedUse,
  after: FundedUse,
  fundIds: readonly string[],
  paymentId: string | null,
): Map<string, UseWarning[]> {
  const { use } = after;
  return new Map(
    fundIds.map((fundId) => {
      const fund = book.funds.get(fundId);
      if (fund === undefined) return [fundId, []];
      const own = after.flows.filter(
        (flow) => flow.fundId === fundId && (paymentId === null || flow.flowId === paymentId),
      );
      const days = own.flatMap((flow) =>
        flow.on === null || flow.state === 'returned' ? [] : [flow.on],
      );
      // The fund's figures as they would be: what others draw on it, and this use as changed.
      const mine = new Set(before.flows);
      const others = book.flowsOf(fundId).filter((flow) => !mine.has(flow));
      const changed = [...others, ...after.flows.filter((flow) => flow.fundId === fundId)];
      const periods = book.periods
        .filter((period) => days.some((day) => inPeriod(day, period)))
        .map((period) =>
          figuresOf(
            changed.filter((flow) => inPeriod(flow.on, period)),
            budgetMinor(book.budgetOf(fundId, period.id)),
          ),
        );
      return [
        fundId,
        useProblems(
          fund,
          { use: use.use, programmeId: use.programme?.id ?? null },
          days,
          periods,
          fundLeft(book, fundId, changed)?.afterMinor ?? null,
          book.answerOf(fundId, use),
        ),
      ];
    }),
  );
}

/** Whether what a fund spent in a closed period, on this use, would come to something else (#1103). */
function changesClosedPeriod(book: Book, before: FundedUse, after: FundedUse): boolean {
  return book.periods.some((period) => {
    if (period.closedAt === null) return false;
    const spent = ({ flows }: FundedUse, fundId: string) =>
      figuresOf(
        flows.filter((flow) => flow.fundId === fundId && inPeriod(flow.on, period)),
        null,
      ).spentMinor;
    const fundIds = new Set([...before.flows, ...after.flows].map((flow) => flow.fundId));
    return [...fundIds].some(
      (fundId) => fundId !== null && spent(before, fundId) !== spent(after, fundId),
    );
  });
}

export function useHandlers(deps: FundsDependencies) {
  function find(book: Book, awardId: string): FundedUse {
    const found = book.uses.find(({ use }) => use.id === awardId);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  function toDetail(found: FundedUse): UseDetail {
    const { use, flows, own, shares } = found;
    return {
      ...toUse(found),
      undatedMinor: use.undatedMinor,
      updatedAt: iso(chosenAt(shares)),
      payments: use.flows
        .toSorted((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id))
        .map((payment) => {
          const given = own.get(payment.id);
          return {
            id: payment.id,
            on: payment.on,
            amountMinor: payment.amountMinor,
            state: payment.state,
            own: given !== undefined,
            updatedAt: iso(chosenAt(given ?? [])),
            funds:
              given?.map(plainShare) ??
              flows.flatMap((flow) => {
                const share = shares.find((entry) => entry.fundId === flow.fundId);
                return flow.flowId === payment.id && share !== undefined
                  ? [{ ...plainShare(share), amountMinor: flow.amountMinor }]
                  : [];
              }),
          };
        }),
    };
  }

  async function readDetail(tx: Tx, awardId: string): Promise<UseDetail> {
    return toDetail(find(await readBook(deps, tx), awardId));
  }

  const getAwardFunds = ({ tx, input }: Args<AwardParams>) => readDetail(tx, input.params.awardId);

  async function listAwardFunds({ tx, input }: Args<{ query: ListQuery }>): Promise<UseList> {
    const { q, show, fund, use: only, page } = input.query;
    const rows = (await readBook(deps, tx)).uses
      .map(toUse)
      .filter((use) => matches(use, show))
      .filter((use) => only === undefined || use.id === only)
      .filter((use) => fund === undefined || use.funds.some((share) => share.fundId === fund))
      .filter((use) => holdsWords(q, use.name, use.programme?.title))
      .toSorted((a, b) => b.amountMinor - a.amountMinor || a.name.localeCompare(b.name));
    const shown = pageOf(rows, page, USES_PAGE_SIZE);
    return { uses: shown.rows, total: rows.length, page: shown.page, pageSize: USES_PAGE_SIZE };
  }

  /** The funds are open and in the use's currency, and add up as they must. */
  function checkShares(
    book: Book,
    { use }: FundedUse,
    had: readonly Allocation[],
    { funds }: UseInput,
    paymentId: string | null,
  ) {
    funds.forEach((share, index) => {
      const fund = book.funds.get(share.fundId);
      const kept = had.some((entry) => entry.fundId === share.fundId);
      if (
        fund === undefined ||
        fund.currency !== use.currency ||
        (fund.closedAt !== null && !kept)
      ) {
        throw deps.refuse(400, fundsMessages.fund, [
          { field: `body.funds.${String(index)}.fundId`, message: fundsMessages.fund },
        ]);
      }
    });
    const total = funds.reduce((sum, share) => sum + share.amountMinor, 0);
    if (paymentId === null) {
      if (total > use.amountMinor) throw deps.refuse(409, fundsRefusals.overAward);
      return;
    }
    const payment = use.flows.find((flow) => flow.id === paymentId);
    if (payment === undefined) throw deps.notFound();
    if (funds.length > 0 && total !== payment.amountMinor) {
      throw deps.refuse(409, fundsRefusals.notPayment);
    }
  }

  /** The use as it would be with these funds, and what the checks find in it. */
  function plan(book: Book, found: FundedUse, input: UseInput, paymentId: string | null) {
    const { source } = found.use;
    const kind = paymentId === null ? source.kind : source.paymentKind;
    const id = paymentId ?? found.use.id;
    const had = paymentId === null ? found.shares : (found.own.get(paymentId) ?? []);
    checkShares(book, found, had, input, paymentId);
    const rest = [...found.shares, ...[...found.own.values()].flat()].filter(
      (entry) => entry.sourceKind !== kind || entry.sourceId !== id,
    );
    const after = funded(found.use, [
      ...rest,
      ...input.funds.map((share) => allocated(share, kind, id)),
    ]);
    const warnings = checkUse(
      book,
      found,
      after,
      input.funds.map((share) => share.fundId),
      paymentId,
    );
    return { kind, id, had, warnings, after };
  }

  async function checkAwardFunds({
    tx,
    input,
  }: Args<AwardParams & { body: UseInput }>): Promise<UseCheck> {
    const book = await readBook(deps, tx);
    const { warnings } = plan(book, find(book, input.params.awardId), input.body, null);
    return {
      funds: [...warnings].map(([fundId, found]) => ({ fundId, warnings: found })),
    };
  }

  async function save(
    { tx, context }: Pick<Args<unknown>, 'tx' | 'context'>,
    awardId: string,
    body: UseInput,
    paymentId: string | null,
  ): Promise<UseDetail> {
    const db = fundsDb(tx);
    // Two members choosing funds at once wait for each other, so each sees what the last saved.
    await db.selectFrom('funds.fund').select('id').orderBy('id').forShare().execute();
    const book = await readBook(deps, tx);
    const found = find(book, awardId);
    const { kind, id, had, warnings, after } = plan(book, found, body, paymentId);
    if (changesClosedPeriod(book, found, after)) throw deps.refuse(409, fundsRefusals.yearClosed);
    const warned = [...warnings.values()].some((list) => list.length > 0);
    if (warned && body.reason === '') {
      throw deps.refuse(400, fundsRefusals.warned, [
        { field: 'body.reason', message: fundsMessages.reason },
      ]);
    }
    const { source } = found.use;
    // A closed fund the use already draws on keeps its row as it is.
    const kept = new Set(
      had
        .filter((entry) => {
          const share = body.funds.find((given) => given.fundId === entry.fundId);
          const closed = book.funds.get(entry.fundId)?.closedAt ?? null;
          return closed !== null && share?.amountMinor === entry.amountMinor;
        })
        .map((entry) => entry.fundId),
    );
    if (
      body.funds.some(
        (share) =>
          !kept.has(share.fundId) && (book.funds.get(share.fundId)?.closedAt ?? null) !== null,
      )
    ) {
      throw deps.refuse(409, fundsRefusals.fundClosed);
    }
    let remove = db
      .deleteFrom('funds.allocation')
      .where('source_module', '=', source.module)
      .where('source_kind', '=', kind)
      .where('source_id', '=', id);
    if (kept.size > 0) remove = remove.where('fund_id', 'not in', [...kept]);
    await remove.execute();
    const rows = body.funds.filter((share) => !kept.has(share.fundId));
    if (rows.length > 0) {
      await db
        .insertInto('funds.allocation')
        .values((eb) =>
          rows.map((share) => {
            const problems = warnings.get(share.fundId) ?? [];
            return {
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              fund_id: share.fundId,
              source_module: source.module,
              source_kind: kind,
              source_id: id,
              amount_minor: share.amountMinor,
              currency: found.use.currency,
              warnings: problems,
              reason: problems.length > 0 ? body.reason : '',
              created_by: context.membership.id,
            };
          }),
        )
        .execute();
    }
    await context.audit.record({
      action: 'funds.allocation.set',
      entityId: awardId,
      changes: {
        ...(paymentId === null ? {} : { 'funds.allocation.source_id': { after: paymentId } }),
        'funds.allocation.fund_id': {
          before: had.map((entry) => entry.fundId),
          after: body.funds.map((share) => share.fundId),
        },
        'funds.allocation.amount_minor': {
          before: had.map((entry) => entry.amountMinor),
          after: body.funds.map((share) => share.amountMinor),
        },
        ...(warned
          ? {
              'funds.allocation.warnings': { after: [...new Set([...warnings.values()].flat())] },
              'funds.allocation.reason': {},
            }
          : {}),
      },
    });
    // Each fund's own history says what was put on it, changed or taken off, and why (#1110). The
    // reason is free text, so it is kept beside the event and never in it (ADR 0141).
    for (const fundId of new Set([...had, ...body.funds].map((entry) => entry.fundId))) {
      const was = had.find((entry) => entry.fundId === fundId);
      const now = body.funds.find((share) => share.fundId === fundId);
      const problems = warnings.get(fundId) ?? [];
      const reason = kept.has(fundId) || problems.length === 0 ? '' : body.reason;
      const amounts = {
        ...(was === undefined ? {} : { before: was.amountMinor }),
        ...(now === undefined ? {} : { after: now.amountMinor }),
      };
      if (was?.amountMinor === now?.amountMinor && (reason === '' || was?.reason === reason)) {
        continue;
      }
      const words = now === undefined ? (was?.reason ?? '') : reason;
      const change = was === undefined ? 'added' : now === undefined ? 'removed' : 'changed';
      await context.audit.record({
        action: `funds.fund.${source.kind === 'award' ? 'award' : 'project'}_${change}`,
        entityId: fundId,
        changes: {
          'funds.allocation.source_id':
            change === 'removed' ? { before: awardId } : { after: awardId },
          'funds.allocation.amount_minor': amounts,
          ...(paymentId === null ? {} : { 'funds.allocation.source_kind': { after: kind } }),
          ...(now === undefined || problems.length === 0
            ? {}
            : { 'funds.allocation.warnings': { after: problems } }),
        },
        ...(words === '' ? {} : { earlier: { 'funds.allocation.reason': words } }),
      });
    }
    return readDetail(tx, awardId);
  }

  /**
   * A fund's history with the name of each award or project it was given to, and the reason given
   * for one as what was said, not as what was said before it.
   */
  async function namedHistory<
    Event extends {
      readonly action: string;
      readonly changes: Readonly<Record<string, { before?: unknown; after?: unknown }>>;
    },
  >(tx: Tx, events: readonly Event[]): Promise<Event[]> {
    const source = 'funds.allocation.source_id';
    const reason = 'funds.allocation.reason';
    if (!events.some((event) => source in event.changes)) return [...events];
    const names = new Map((await deps.uses(tx)).map((use) => [use.id, use.name]));
    const named = (value: unknown) => names.get(String(value)) ?? value;
    return events.map((event) => {
      const at = event.changes[source];
      if (at === undefined) return event;
      const said = event.changes[reason]?.before;
      return {
        ...event,
        changes: {
          ...event.changes,
          [source]: Object.fromEntries(Object.entries(at).map(([key, id]) => [key, named(id)])),
          ...(said === undefined || event.action.endsWith('_removed')
            ? {}
            : { [reason]: { after: said } }),
        },
      };
    });
  }

  const setAwardFunds = (args: Args<AwardParams & { body: UseInput }>) =>
    save(args, args.input.params.awardId, args.input.body, null);

  const setPaymentFunds = (
    args: Args<{ params: { awardId: string; paymentId: string }; body: UseInput }>,
  ) => save(args, args.input.params.awardId, args.input.body, args.input.params.paymentId);

  return {
    listAwardFunds,
    getAwardFunds,
    checkAwardFunds,
    setAwardFunds,
    setPaymentFunds,
    namedHistory,
  };
}
