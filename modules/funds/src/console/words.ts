// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Amounts, dates and states in the words the screens use.

import {
  dateFormatOf,
  formatDay,
  formatMoney,
  formatNumber,
  isCurrency,
} from '@pixel-scientists/domain/platform';
import type { MeterTone, TagTone } from '@pixel-scientists/ui';

import { entryKindLabels, rateWords } from '../contracts/index.ts';
import type {
  Fund,
  ChargeRule,
  EntryRow,
  Figures,
  FundUse,
  MoveStatus,
  Period,
  Treatment,
  UseState,
} from '../contracts/index.ts';

/** £2,500, in the fund's own currency. */
export const money = (amountMinor: number, currency: string): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

/** `2027-02-26` as "26 February 2027", wherever the browser is. */
export const formatDate = (date: string): string => formatDay(date);

const monthFormat = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortMonth = dateFormatOf({ month: 'short', timeZone: 'UTC' });

export const monthName = (month: string): string =>
  monthFormat.format(new Date(`${month}-01T00:00Z`));

/** "Apr", and "Jan 27" where the year turns. */
export const monthTick = (month: string): string => {
  const name = shortMonth.format(new Date(`${month}-01T00:00Z`));
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name;
};

/** "1 fund", "1,204 funds". */
export const count = (n: number, one: string, other = `${one}s`): string =>
  `${formatNumber(n)} ${n === 1 ? one : other}`;

export const periodSpan = (period: Pick<Period, 'startsOn' | 'endsOn'>): string =>
  `${formatDate(period.startsOn)} to ${formatDate(period.endsOn)}`;

/** A period in a list to choose from. */
export const periodOption = (period: Period): string =>
  `${period.name}${period.current ? ' (now)' : ''}${period.closedAt === null ? '' : ' (closed)'}`;

/** How long is left to spend a fund. */
export function daysLeftWords(daysLeft: number): string {
  if (daysLeft < 0) return `${count(-daysLeft, 'day')} ago`;
  if (daysLeft === 0) return 'Today';
  return `${count(daysLeft, 'day')} left`;
}

/** What is free, or how far over it is: "£400 free", "£120 over". */
export const freeWords = (freeMinor: number, currency: string): string =>
  freeMinor < 0 ? `${money(-freeMinor, currency)} over` : `${money(freeMinor, currency)} free`;

/** £2,500, or "£120 below zero", so nobody has to spot a minus sign. */
export const signedMoney = (amountMinor: number, currency: string): string =>
  amountMinor < 0 ? `${money(-amountMinor, currency)} below zero` : money(amountMinor, currency);

/** How the accounts differ from what Fairfold had worked out. */
export const differenceWords = (differenceMinor: number, currency: string): string => {
  if (differenceMinor === 0) return 'They agree';
  return `${money(Math.abs(differenceMinor), currency)} ${differenceMinor < 0 ? 'less' : 'more'} in the accounts`;
};

/** What each kind of spending is called: an award a grant was made by, or a project of our own. */
export const useNouns: Readonly<Record<FundUse, { noun: string; amount: string; open: string }>> = {
  grants: { noun: 'award', amount: 'Award', open: 'Open the grant' },
  activities: { noun: 'project', amount: 'Budget', open: 'Open the project' },
  costs: { noun: 'cost', amount: 'Cost', open: 'Open the cost' },
};

/** "1 award or project", "12 awards or projects", for a count of both together. */
export const usesCount = (n: number): string => count(n, 'award or project', 'awards or projects');

export const treatmentTones = {
  unrestricted: 'neutral',
  designated: 'info',
  restricted: 'warning',
  endowment: 'warning',
} as const satisfies Record<Treatment, TagTone>;

export const useStateTones = {
  none: 'warning',
  short: 'warning',
  over: 'danger',
  matched: 'success',
} as const satisfies Record<UseState, TagTone>;

export const moveTones = {
  requested: 'warning',
  applied: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
} as const satisfies Record<MoveStatus, TagTone>;

/** How a budget's bar looks: over it, nearly all used, or neither. */
export function usedTone({ budgetMinor, spentMinor, promisedMinor }: Figures): MeterTone {
  if (budgetMinor === null) return 'accent';
  const used = spentMinor + promisedMinor;
  if (used > budgetMinor) return 'danger';
  return used >= budgetMinor * 0.9 ? 'warning' : 'accent';
}

/** What share of the budget is spent and promised, as a whole number out of 100. Null without a budget to share. */
export function usedPercent({ budgetMinor, spentMinor, promisedMinor }: Figures): number | null {
  if (budgetMinor === null || budgetMinor === 0) return null;
  return Math.round(((spentMinor + promisedMinor) / budgetMinor) * 100);
}

const measureWords = {
  start: 'what is in the fund just before the first day',
  end: 'what is in the fund at the end of the last day',
  average: 'what is in the fund, halfway between just before the first day and the end of the last',
} as const satisfies Record<NonNullable<ChargeRule['measured']>, string>;

const everyWords = {
  month: 'every month',
  quarter: 'every three months',
  half_year: 'every six months',
  year: 'every year',
} as const satisfies Record<ChargeRule['every'], string>;

/** How a charge is worked out: "1.5% a year of what is in the fund at the end of the last day, every three months, paid to General fund". */
export function ruleWords(
  rule: Pick<
    ChargeRule,
    | 'basis'
    | 'rate'
    | 'amountMinor'
    | 'currency'
    | 'measured'
    | 'countsGiftAid'
    | 'every'
    | 'fromCapital'
    | 'toFund'
  >,
): string {
  const rate = rateWords(rule.rate ?? 0);
  const set = money(rule.amountMinor ?? 0, rule.currency);
  const every = everyWords[rule.every];
  const worked = {
    held: `${rate} a year of ${measureWords[rule.measured ?? 'end']}, ${every}`,
    gifts: `${rate} of the gifts that come in${rule.countsGiftAid ? ', with their Gift Aid' : ''}, ${every}`,
    // A set sum is for the year, however many parts it is taken in.
    set: rule.every === 'year' ? `${set} once a year` : `${set} a year, in parts ${every}`,
  }[rule.basis];
  return [
    worked,
    ...(rule.fromCapital ? ['taken from the capital in a fund that keeps some'] : []),
    ...(rule.toFund === null ? [] : [`paid to ${rule.toFund.name}`]),
  ].join(', ');
}

/** "1 July 2026 to 30 September 2026". */
export const daysWords = (days: { readonly from: string; readonly to: string }): string =>
  `${formatDate(days.from)} to ${formatDate(days.to)}`;

export const entryLabel = (kind: EntryRow['kind']): string =>
  kind === 'charge_in' ? 'Charge paid in from another fund' : entryKindLabels[kind];

/** An entry's sum, and which way it went: "£1,200 in". A move of capital goes neither way. */
export function entrySum(
  { kind, amountMinor }: Pick<EntryRow, 'kind' | 'amountMinor'>,
  currency: string,
): string {
  const sum = money(amountMinor, currency);
  if (kind === 'release' || kind === 'keep') return sum;
  return `${sum} ${kind === 'charge' || kind === 'loss' ? 'out' : 'in'}`;
}

/** The part of the fund an entry changed. */
export function entryPart({ kind, onCapital }: Pick<EntryRow, 'kind' | 'onCapital'>): string {
  if (kind === 'release') return 'From capital, to spend';
  if (kind === 'keep') return 'Into capital';
  return onCapital ? 'Capital' : 'To spend';
}

/** An entry in one line, to choose it or name it by: "Charge, £426.38 out on 5 July 2026". */
export const entryWords = (
  entry: Pick<EntryRow, 'kind' | 'amountMinor' | 'on' | 'charge'>,
  currency: string,
): string =>
  `${entry.charge?.name ?? entryLabel(entry.kind)}, ${entrySum(entry, currency)} on ${formatDate(entry.on)}`;

/** What gifts do to the capital of a fund that keeps some, and since when. */
export function giftsWords({
  giftsToCapital,
  giftsToCapitalChangedOn,
}: Pick<Fund, 'giftsToCapital' | 'giftsToCapitalChangedOn'>): string {
  const since = giftsToCapitalChangedOn.at(-1);
  const what = giftsToCapital ? 'add to it' : 'may be spent';
  return since === undefined
    ? `Gifts and Gift Aid ${what}`
    : `From ${formatDate(since)}, gifts and Gift Aid ${what}`;
}
