// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How a use is shared between funds, and where a budget stands. Pure
// functions, so the server and the tests work out the same figures.
//
// An award's payments are shared in the proportions of the amounts each
// fund was given, by the exact split every amount uses (ADR 0041), so that
// a fund's parts of them add up to what it was given. Where
// the funds cover only part of an award, they pay what has been paid already
// first and then what is due soonest, and the rest draws on no fund: raising
// an award never takes money that has gone out back into a fund (#1164). A
// payment with funds of its own uses those instead.

import { splitMinor } from '@pixel-scientists/domain/platform';

import type { DonorAnswer } from './donor-views.ts';
import type { Figures, FundUse } from './funds.ts';
import { receivedIn, type Income } from './left.ts';
import type { UseState, UseWarning } from './uses.ts';

export type FlowState = 'spent' | 'promised' | 'returned';

/** Money paid, due or come back on a day. */
export interface Flow {
  readonly id: string;
  readonly on: string;
  readonly amountMinor: number;
  readonly state: FlowState;
}

/** One fund's part of an award or a payment. */
export interface Share {
  readonly fundId: string;
  readonly amountMinor: number;
}

/** A fund's part of one flow. `on` is null for money with no date yet, and `fundId` for a part no fund covers. */
export interface FundFlow {
  readonly fundId: string | null;
  readonly flowId: string | null;
  readonly on: string | null;
  readonly amountMinor: number;
  readonly state: FlowState;
}

export interface Fundable {
  readonly amountMinor: number;
  /** Awarded with no payment date yet. */
  readonly undatedMinor: number;
  readonly flows: readonly Flow[];
}

const sum = (shares: readonly Share[]) =>
  shares.reduce((total, share) => total + share.amountMinor, 0);

/** `amountMinor` shared between the funds in proportion, and the part no fund covers, which has no fund. */
export function shareOut(
  amountMinor: number,
  shares: readonly Share[],
  wholeMinor: number,
): { fundId: string | null; amountMinor: number }[] {
  const uncovered = Math.max(0, wholeMinor - sum(shares));
  const parts = [
    ...shares.map((share) => ({ fundId: share.fundId, of: share.amountMinor })),
    ...(uncovered > 0 || shares.length === 0 ? [{ fundId: null, of: uncovered || 1 }] : []),
  ];
  const split = splitMinor(
    amountMinor,
    parts.map((part) => part.of),
  );
  return parts
    .map(({ fundId }, index) => ({ fundId, amountMinor: split[index] ?? 0 }))
    .filter((part) => part.amountMinor > 0);
}

/**
 * `amounts` in turn, each shared out so that every fund's parts add up, to
 * the penny, to its share of them all. Each amount takes its parts from what
 * the funds have left, so the last one takes exactly the rest. Where the funds do not
 * cover them all, the last ones go without.
 */
function shareInTurn(amounts: readonly number[], shares: readonly Share[], wholeMinor: number) {
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  if (total === 0) return amounts.map(() => []);
  const all = shareOut(total, shares, wholeMinor);
  const left = all.filter((part) => part.fundId !== null);
  return amounts.map((amount) => {
    const covered = Math.min(
      amount,
      left.reduce((sum, part) => sum + part.amountMinor, 0),
    );
    const parts =
      covered === 0
        ? []
        : splitMinor(
            covered,
            left.map((part) => part.amountMinor),
          );
    return [
      ...left.flatMap((part, index) => {
        const amountMinor = parts[index] ?? 0;
        part.amountMinor -= amountMinor;
        return amountMinor === 0 ? [] : [{ fundId: part.fundId, amountMinor }];
      }),
      // What the funds do not reach has no fund.
      ...(amount === covered ? [] : [{ fundId: null, amountMinor: amount - covered }]),
    ];
  });
}

/** Every part of every payment of a use, by the fund it draws on. */
export function fundFlows(
  use: Fundable,
  shares: readonly Share[],
  own: ReadonlyMap<string, readonly Share[]>,
): FundFlow[] {
  const undated = { id: null, on: null, amountMinor: use.undatedMinor, state: 'promised' as const };
  const flows = [
    ...use.flows.toSorted((a, b) => a.on.localeCompare(b.on) || a.id.localeCompare(b.id)),
    ...(use.undatedMinor > 0 ? [undated] : []),
  ];
  const ownOf = (flow: { readonly id: string | null }) =>
    flow.id === null ? undefined : own.get(flow.id);
  const parted = (
    flow: (typeof flows)[number],
    parts: readonly { readonly fundId: string | null; readonly amountMinor: number }[],
  ): FundFlow[] =>
    parts.map((part) => ({ ...part, flowId: flow.id, on: flow.on, state: flow.state }));

  // Money out shares the award between the funds, what is paid before what is only due. Money
  // back is shared the same way, on its own, over what was paid.
  const short = sum(shares) < use.amountMinor;
  const spentMinor = flows.reduce(
    (total, flow) =>
      flow.state === 'spent' && ownOf(flow) === undefined ? total + flow.amountMinor : total,
    0,
  );
  return [false, true].flatMap((back) => {
    const some = flows.filter((flow) => (flow.state === 'returned') === back);
    const open = some.filter((flow) => ownOf(flow) === undefined);
    const shared = short
      ? [
          ...open.filter((flow) => flow.state !== 'promised'),
          ...open.filter((flow) => flow.state === 'promised'),
        ]
      : open;
    const parts = shareInTurn(
      shared.map((flow) => flow.amountMinor),
      shares,
      back && short && spentMinor > 0 ? Math.min(spentMinor, use.amountMinor) : use.amountMinor,
    );
    return [
      ...shared.flatMap((flow, index) => parted(flow, parts[index] ?? [])),
      ...some.flatMap((flow) => {
        const given = ownOf(flow);
        return given === undefined
          ? []
          : parted(flow, shareOut(flow.amountMinor, given, flow.amountMinor));
      }),
    ];
  });
}

/** Whether the shares cover a use. A closed use is settled, so however it was funded stands. */
export function stateOf(
  use: { readonly amountMinor: number; readonly closed: boolean },
  shares: readonly Share[],
): UseState {
  if (shares.length === 0) return 'none';
  const covered = sum(shares);
  if (use.closed || covered === use.amountMinor) return 'matched';
  return covered < use.amountMinor ? 'short' : 'over';
}

/** Spent and promised in some flows, and what a budget has left after both. */
export function figuresOf(
  flows: readonly Pick<FundFlow, 'amountMinor' | 'state'>[],
  budgetMinor: number | null,
): Figures {
  let spentMinor = 0;
  let promisedMinor = 0;
  for (const { state, amountMinor } of flows) {
    if (state === 'spent') spentMinor += amountMinor;
    else if (state === 'returned') spentMinor -= amountMinor;
    else promisedMinor += amountMinor;
  }
  return {
    budgetMinor,
    spentMinor,
    promisedMinor,
    freeMinor: budgetMinor === null ? null : budgetMinor - spentMinor - promisedMinor,
  };
}

export interface Dates {
  readonly startsOn: string;
  readonly endsOn: string;
}

export const inPeriod = (on: string | null, period: Dates): boolean =>
  on !== null && on >= period.startsOn && on <= period.endsOn;

/** What the checks read about a fund. */
export interface FundLimits {
  readonly uses: readonly FundUse[];
  /** None means any programme. */
  readonly programmeIds: readonly string[];
  readonly spendFrom: string | null;
  readonly spendBy: string | null;
  /** The donor is asked about each award. */
  readonly askDonor: boolean;
}

/** A period the use has money in, with the fund's figures there once the use is counted. */
export interface PeriodAfter {
  readonly budgetMinor: number | null;
  readonly freeMinor: number | null;
}

/**
 * What a person should know before a fund pays for this. `on` is every day
 * the fund's part is paid or due, `periods` each period those days fall in,
 * and `afterMinor` what would be left in the fund once everything is paid,
 * where that is known. `answer` is what the donor said, where anything is recorded. Money already paid is checked too: a fund given to an award late can
 * still be the wrong one.
 */
export function useProblems(
  fund: FundLimits,
  use: { readonly use: FundUse; readonly programmeId: string | null },
  on: readonly string[],
  periods: readonly PeriodAfter[],
  afterMinor: number | null,
  answer: DonorAnswer | null = null,
): UseWarning[] {
  const found: UseWarning[] = [];
  const { spendFrom, spendBy } = fund;
  if (spendFrom !== null && on.some((day) => day < spendFrom)) found.push('before_start');
  if (spendBy !== null && on.some((day) => day > spendBy)) found.push('after_end');
  if (
    fund.programmeIds.length > 0 &&
    (use.programmeId === null || !fund.programmeIds.includes(use.programmeId))
  ) {
    found.push('other_programme');
  }
  if (!fund.uses.includes(use.use)) found.push('other_use');
  if (periods.some((period) => period.freeMinor !== null && period.freeMinor < 0)) {
    found.push('over_budget');
  }
  if (periods.some((period) => period.budgetMinor === null)) found.push('no_budget');
  if (afterMinor !== null && afterMinor < 0) found.push('over_left');
  if (answer === 'declined') found.push('donor_declined');
  if (fund.askDonor && answer === null && use.use === 'grants') found.push('donor_not_asked');
  return found;
}

/** Each month with money in it from the first to the last, with none left out between them. */
export function byMonth(
  flows: readonly FundFlow[],
  incomes: readonly Income[],
  within?: Dates,
): { month: string; receivedMinor: number; spentMinor: number; promisedMinor: number }[] {
  const months = new Map<
    string,
    { receivedMinor: number; spentMinor: number; promisedMinor: number }
  >();
  const counted = ({ on }: { readonly on: string | null }) =>
    on !== null && (within === undefined || inPeriod(on, within));
  const dated = flows.filter(counted);
  // A fee is no income, and a month with nothing but a fee has nothing in it.
  const came = incomes.filter(({ kind }) => kind !== 'fee').filter(counted);
  const ends =
    within === undefined
      ? [...dated, ...came].map(({ on }) => (on ?? '').slice(0, 7)).toSorted()
      : [within.startsOn.slice(0, 7), within.endsOn.slice(0, 7)];
  const [first, last] = [ends[0], ends.at(-1)];
  if (first === undefined || last === undefined) return [];
  for (let month = first; month <= last; month = nextMonth(month)) {
    months.set(month, { receivedMinor: 0, spentMinor: 0, promisedMinor: 0 });
  }
  for (const flow of dated) {
    const month = months.get((flow.on ?? '').slice(0, 7));
    if (month === undefined) continue;
    if (flow.state === 'promised') month.promisedMinor += flow.amountMinor;
    else month.spentMinor += flow.state === 'spent' ? flow.amountMinor : -flow.amountMinor;
  }
  for (const income of came) {
    const month = months.get(income.on.slice(0, 7));
    if (month !== undefined) month.receivedMinor += receivedIn([income]);
  }
  return [...months].map(([month, figures]) => ({ month, ...figures }));
}

function nextMonth(month: string): string {
  const [year = 0, number = 1] = month.split('-').map(Number);
  return number === 12
    ? `${String(year + 1)}-01`
    : `${String(year)}-${String(number + 1).padStart(2, '0')}`;
}
