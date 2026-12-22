// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Amounts, dates and states in the words the screens use.

import { formatMoney, isCurrency } from '@pixel-scientists/domain/platform';
import type { MeterTone, TagTone } from '@pixel-scientists/ui';

import type {
  ContractPaymentState,
  ContractState,
  Phase,
  ProjectFigures,
  PurchaseApprovalStatus,
  PurchaseState,
} from '../contracts/index.ts';

/** £2,500, in the record's own currency. */
export const money = (amountMinor: number, currency: string): string =>
  formatMoney({ amountMinor, currency: isCurrency(currency) ? currency : 'GBP' });

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2027-02-26` as "26 February 2027", wherever the browser is. */
export const formatDate = (date: string): string => dateFormat.format(new Date(`${date}T00:00Z`));

const monthFormat = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const shortMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' });

export const monthName = (month: string): string =>
  monthFormat.format(new Date(`${month}-01T00:00Z`));

/** "Apr", and "Jan 27" where the year turns. */
export const monthTick = (month: string): string => {
  const name = shortMonth.format(new Date(`${month}-01T00:00Z`));
  return month.endsWith('-01') ? `${name} ${month.slice(2, 4)}` : name;
};

/** Today on the browser's calendar, `2027-02-26`. */
export function today(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "1 project", "1,204 projects". */
export const count = (n: number, one: string, other = `${one}s`): string =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : other}`;

/** From one day to another, where either may not be known. */
export function span(from: string | null, to: string | null): string {
  if (from !== null && to !== null) return `${formatDate(from)} to ${formatDate(to)}`;
  if (from !== null) return `From ${formatDate(from)}`;
  return to === null ? 'No dates set' : `Until ${formatDate(to)}`;
}

/** 95 minutes as "1 hour 35 minutes". */
export function timeWords(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const left = minutes % 60;
  if (hours === 0) return count(left, 'minute');
  return left === 0 ? count(hours, 'hour') : `${count(hours, 'hour')} ${count(left, 'minute')}`;
}

/** A person as a list shows them, who may have left. */
export const personName = (person: { readonly name: string | null } | null): string =>
  person === null ? 'Nobody yet' : (person.name ?? 'Someone who has left');

export const phaseTones = {
  before: 'info',
  during: 'success',
  after: 'neutral',
} as const satisfies Record<Phase, TagTone>;

export const purchaseTones = {
  quoting: 'info',
  ready: 'info',
  waiting: 'warning',
  approved: 'success',
  contracted: 'success',
  cancelled: 'neutral',
} as const satisfies Record<PurchaseState, TagTone>;

export const approvalTones = {
  requested: 'warning',
  applied: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
} as const satisfies Record<PurchaseApprovalStatus, TagTone>;

export const contractTones = {
  coming: 'info',
  running: 'success',
  ending: 'warning',
  over: 'danger',
  ended: 'neutral',
} as const satisfies Record<ContractState, TagTone>;

export const paymentTones = {
  planned: 'neutral',
  waiting: 'info',
  in_run: 'info',
  paid: 'success',
} as const satisfies Record<ContractPaymentState, TagTone>;

/** How a budget's bar looks: over it, nearly all used, or neither. */
export function usedTone({ budgetMinor, spentMinor, promisedMinor }: ProjectFigures): MeterTone {
  if (budgetMinor === null) return 'accent';
  const used = spentMinor + promisedMinor;
  if (used > budgetMinor) return 'danger';
  return used >= budgetMinor * 0.9 ? 'warning' : 'accent';
}

/** What share of the budget is spent and agreed, as a whole number out of 100. Null without a budget to share. */
export function usedPercent({
  budgetMinor,
  spentMinor,
  promisedMinor,
}: ProjectFigures): number | null {
  if (budgetMinor === null || budgetMinor === 0) return null;
  return Math.round(((spentMinor + promisedMinor) / budgetMinor) * 100);
}

/** What the months of spending come to, in a sentence. Null with nothing in them. */
export function monthsTakeaway(
  months: readonly {
    readonly month: string;
    readonly spentMinor: number;
    readonly promisedMinor: number;
  }[],
  currency: string,
): string | null {
  const [first] = months;
  if (first === undefined) return null;
  const total = (read: 'spentMinor' | 'promisedMinor') =>
    months.reduce((sum, month) => sum + month[read], 0);
  const most = months.reduce(
    (top, month) =>
      month.spentMinor + month.promisedMinor > top.spentMinor + top.promisedMinor ? month : top,
    first,
  );
  return `${money(total('spentMinor'), currency)} spent and ${money(total('promisedMinor'), currency)} still to pay. The largest month is ${monthName(most.month)}, at ${money(most.spentMinor + most.promisedMinor, currency)}.`;
}
