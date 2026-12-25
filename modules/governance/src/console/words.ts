// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dates, amounts and choices in the words the screens use.

import {
  dateFormatOf,
  editableNumber,
  formatMoney,
  formatNumber,
  majorUnits,
  minorFrom,
  plainAmount,
  type Currency,
} from '@pixel-scientists/domain/platform';

import { MAX_CEILING_MINOR, voteChoiceLabels, voteChoices } from '../contracts/index.ts';
import type { Decision, HolderKind, MeetingStatus } from '../contracts/index.ts';

export const statusWords = {
  planned: 'Planned',
  held: 'Held',
  cancelled: 'Cancelled',
} as const satisfies Record<MeetingStatus, string>;

export const holderKindWords = {
  role: 'A role',
  team: 'A team',
  board: 'A board or group',
} as const satisfies Record<HolderKind, string>;

const days = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2026-04-01` as "1 April 2026". Anything else comes back as it was. */
export function formatDay(date: string): string {
  const parsed = /^\d{4}-\d{2}-\d{2}/.test(date)
    ? new Date(`${date.slice(0, 10)}T00:00:00Z`)
    : null;
  return parsed === null || Number.isNaN(parsed.getTime()) ? date : days.format(parsed);
}

/** A rule's ceiling as people read it. No ceiling is any amount. */
export function formatCeiling(ceilingMinor: number | null, currency: Currency): string {
  return ceilingMinor === null
    ? 'Any amount'
    : `Up to ${formatMoney({ amountMinor: ceilingMinor, currency })}`;
}

/** A ceiling as it is typed into a box, without a sign or separators. */
export function ceilingText(ceilingMinor: number | null, currency: Currency): string {
  return ceilingMinor === null
    ? ''
    : editableNumber(majorUnits({ amountMinor: ceilingMinor, currency }));
}

export type Parsed<T> = { value: T } | { problem: string };

/** An amount typed in a box as minor units. An empty box is no ceiling. */
export function parseCeiling(text: string, currency: Currency): Parsed<number | null> {
  if (text.trim() === '') return { value: null };
  const value = minorFrom(plainAmount(text) ?? '', currency);
  const most = majorUnits({ amountMinor: MAX_CEILING_MINOR, currency });
  return value === null || value > MAX_CEILING_MINOR
    ? {
        problem: `Enter an amount up to ${formatNumber(most)}, such as 25000, or leave it empty for any amount.`,
      }
    : { value };
}

/** A whole number typed in a box, from `min` to `max`. */
export function parseWhole(
  text: string,
  min: number,
  max: number,
  problem: string,
): Parsed<number> {
  const clean = text.trim();
  const value = /^\d+$/.test(clean) ? Number(clean) : Number.NaN;
  return Number.isNaN(value) || value < min || value > max ? { problem } : { value };
}

/** How a vote fell, such as "6 for, 1 against, 0 abstained". */
export function votesText(votes: NonNullable<Decision['votes']>): string {
  return `${String(votes.for)} for, ${String(votes.against)} against, ${String(votes.abstained)} abstained`;
}

/** A person by name. One with no name on record, as an erased person has none, is said to be so. */
export const personWords = (name: string | null) => name ?? 'Name not on record';

/** A seat's term, such as "From 1 January 2026" or "1 January 2026 to 30 November 2026". */
export function termText(startedOn: string | null, endedOn: string | null): string {
  if (startedOn === null && endedOn === null) return 'Current';
  if (endedOn === null) return `From ${formatDay(startedOn ?? '')}`;
  if (startedOn === null) return `Until ${formatDay(endedOn)}`;
  return `${formatDay(startedOn)} to ${formatDay(endedOn)}`;
}

/** Who voted which way, one line for each choice anyone made, such as "For: Ada Byron, Grace Hopper". */
export function namedVotesLines(votes: Decision['namedVotes']): string[] {
  return voteChoices.flatMap((choice) => {
    const names = votes
      .filter((vote) => vote.choice === choice)
      .map(
        (vote) =>
          `${personWords(vote.personName)}${vote.declaredInterest ? ' (declared an interest)' : ''}`,
      );
    return names.length === 0 ? [] : [`${voteChoiceLabels[choice]}: ${names.join(', ')}`];
  });
}

/** "1 approver" or "2 approvers". */
export const approversText = (count: number) =>
  `${String(count)} ${count === 1 ? 'approver' : 'approvers'}`;
