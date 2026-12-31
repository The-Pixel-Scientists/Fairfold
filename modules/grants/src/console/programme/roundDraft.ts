// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round as the form holds it, and the request it becomes. People type a
// date in three boxes, a time, and amounts in the round's currency; the
// contract takes `2027-02-02T09:00` and minor units (pence, cents). Text that cannot become either is refused
// here, in words about the box it was typed in. The contract's own checks
// (a closing time after the opening time, an award range inside the budget)
// run when the request is made.

import {
  formatMoney,
  minorDigitsOf,
  type Currency,
  type FieldProblem,
  type Money,
} from '@pixel-scientists/domain/platform';

import { defaultLadderDays, roundInputSchema } from '../../contracts/index.ts';
import type { BudgetRequest, CountriesRequest, LatePolicy, Round } from '../../contracts/index.ts';
import { splitLocal } from './format.ts';
import { refuseUnless, topField } from './problems.ts';

/** A date as the date boxes give it, and a time as `09:00`. */
export interface Moment {
  date: string | null;
  time: string;
}

export interface RoundDraft {
  title: string;
  opens: Moment;
  closes: Moment;
  /** The round's one currency (#144): the budget and award limits are all in it. */
  currency: Currency;
  /** Each amount is what the amount box gave: an amount in pence, or what was typed. */
  budget: unknown;
  awardMinimum: unknown;
  awardMaximum: unknown;
  latePolicy: LatePolicy;
  budgetRequest: BudgetRequest;
  countriesRequest: CountriesRequest;
  /** The progress report ladder's days, as typed. */
  reportDueSoonDays: string;
  reportEscalateAfterDays: string;
}

const emptyMoment: Moment = { date: null, time: '' };

export function momentOf(local: string): Moment {
  const parts = splitLocal(local);
  return parts === null ? emptyMoment : parts;
}

export function roundDraft(round?: Round, base: Currency = 'GBP'): RoundDraft {
  return {
    title: round?.title ?? '',
    currency: round?.budget.currency ?? base,
    opens: round === undefined ? emptyMoment : momentOf(round.opensAt),
    closes: round === undefined ? emptyMoment : momentOf(round.closesAt),
    budget: round?.budget ?? null,
    awardMinimum: round?.awardMinimum ?? null,
    awardMaximum: round?.awardMaximum ?? null,
    latePolicy: round?.latePolicy ?? 'refuse',
    budgetRequest: round?.budgetRequest ?? 'none',
    countriesRequest: round?.countriesRequest ?? 'none',
    reportDueSoonDays: String(round?.reportDueSoonDays ?? defaultLadderDays.dueSoonDays),
    reportEscalateAfterDays: String(
      round?.reportEscalateAfterDays ?? defaultLadderDays.escalateAfterDays,
    ),
  };
}

/** A date and time as the contract takes them, with a problem for each box that cannot become part of one. */
export function localFrom(
  field: 'opensAt' | 'closesAt',
  word: 'opening' | 'closing',
  { date, time }: Moment,
  problems: FieldProblem[],
): string {
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    problems.push({
      field: `body.${field}`,
      message: `Enter the ${word} date as a day, month and year, like 12 10 2026.`,
    });
  }
  if (!/^\d{2}:\d{2}$/.test(time)) {
    problems.push({ field: `body.${field}Time`, message: `Enter the ${word} time.` });
  }
  return `${date ?? ''}T${time}`;
}

/** Whether the opening typed so far, once it is a whole date and time, is after `saved`. */
export function opensLater({ opens }: RoundDraft, saved: string): boolean {
  const problems: FieldProblem[] = [];
  const local = localFrom('opensAt', 'opening', opens, problems);
  return problems.length === 0 && local > saved;
}

function amount(
  field: 'budget' | 'awardMinimum' | 'awardMaximum',
  what: string,
  example: number,
  value: unknown,
  currency: Currency,
  problems: FieldProblem[],
): Money {
  const minor = (value as { amountMinor?: unknown } | null)?.amountMinor;
  if (typeof minor === 'number') return { amountMinor: minor, currency };
  const like = formatMoney({ amountMinor: example * 10 ** minorDigitsOf(currency), currency });
  problems.push({
    field: `body.${field}`,
    message: `Enter the ${what} in ${currency === 'GBP' ? 'pounds' : currency}, like ${like.replace(/\.0+$/, '')}.`,
  });
  return { amountMinor: 0, currency };
}

/** A number of days as typed, or a problem for its box. */
function days(
  field: 'reportDueSoonDays' | 'reportEscalateAfterDays',
  typed: string,
  problems: FieldProblem[],
): number {
  const text = typed.trim();
  if (/^\d{1,3}$/.test(text)) return Number(text);
  problems.push({ field: `body.${field}`, message: 'Enter a whole number of days from 1 to 365.' });
  return 0;
}

/** The boxes in the order they appear, which is the order problems are listed in. */
const ORDER = [
  'title',
  'opensAt',
  'opensAtTime',
  'closesAt',
  'closesAtTime',
  'currency',
  'budget',
  'awardMinimum',
  'awardMaximum',
  'latePolicy',
  'budgetRequest',
  'countriesRequest',
  'reportDueSoonDays',
  'reportEscalateAfterDays',
];

/**
 * The request for a round, or a refusal naming everything wrong with it:
 * each box that cannot become part of one, and then what the contract's
 * checks find in the rest.
 */
export function roundBody(draft: RoundDraft) {
  const problems: FieldProblem[] = [];
  const body = {
    title: draft.title,
    opensAt: localFrom('opensAt', 'opening', draft.opens, problems),
    closesAt: localFrom('closesAt', 'closing', draft.closes, problems),
    budget: amount('budget', 'budget', 150_000, draft.budget, draft.currency, problems),
    awardMinimum: amount(
      'awardMinimum',
      'smallest award',
      5_000,
      draft.awardMinimum,
      draft.currency,
      problems,
    ),
    awardMaximum: amount(
      'awardMaximum',
      'largest award',
      25_000,
      draft.awardMaximum,
      draft.currency,
      problems,
    ),
    latePolicy: draft.latePolicy,
    budgetRequest: draft.budgetRequest,
    countriesRequest: draft.countriesRequest,
    reportDueSoonDays: days('reportDueSoonDays', draft.reportDueSoonDays, problems),
    reportEscalateAfterDays: days(
      'reportEscalateAfterDays',
      draft.reportEscalateAfterDays,
      problems,
    ),
  };
  // A time that cannot be read leaves its moment unchecked, as a date that cannot be read does.
  const covered = problems.map(({ field }) => field.replace(/Time$/, ''));
  refuseUnless(
    roundInputSchema,
    body,
    problems,
    (field) => ORDER.indexOf(topField(field)),
    covered,
  );
  return body;
}
