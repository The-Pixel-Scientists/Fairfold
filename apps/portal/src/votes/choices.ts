// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a voter has chosen so far, and whether it makes a ballot. The
// database checks the same rules again when the ballot is cast.

import type { PublicVote } from '@pixel-scientists/grants/contracts';
import { formatMoney } from '@pixel-scientists/domain/platform';

export type Rules = Pick<
  PublicVote,
  'kind' | 'maxChoices' | 'budgetMinor' | 'currency' | 'options'
>;

export const money = (vote: Pick<PublicVote, 'currency'>, amountMinor: number) =>
  formatMoney({ amountMinor, currency: vote.currency });

export function costOf(vote: Rules, choices: readonly string[]): number {
  return vote.options
    .filter(({ id }) => choices.includes(id))
    .reduce((sum, { costMinor }) => sum + (costMinor ?? 0), 0);
}

/** Why these choices are not a ballot yet, or null when they are. */
export function problemWith(vote: Rules, choices: readonly string[]): string | null {
  if (choices.length === 0) return 'Make a choice first.';
  const most = vote.kind === 'one' ? 1 : vote.maxChoices;
  if (most !== null && choices.length > most) {
    return `You have chosen ${String(choices.length)}. Take off ${String(choices.length - most)} so that you have ${String(most)} or fewer.`;
  }
  if (vote.kind === 'budget' && vote.budgetMinor !== null) {
    const over = costOf(vote, choices) - vote.budgetMinor;
    if (over > 0) {
      return `Your choices come to ${money(vote, over)} more than the budget. Take one off.`;
    }
  }
  return null;
}

/** What to do, in a sentence. */
export function askOf(vote: Rules): string {
  const most = String(vote.maxChoices ?? 0);
  switch (vote.kind) {
    case 'one':
      return 'Choose the one you would most like to see funded.';
    case 'several':
      return vote.maxChoices === 1
        ? 'Choose the one you would like to see funded.'
        : `Choose up to ${most} that you would like to see funded.`;
    case 'ranked':
      return `Put up to ${most} in order, with your favourite first.`;
    case 'budget':
      return `Choose any that fit inside ${money(vote, vote.budgetMinor ?? 0)}.`;
  }
}

/** A list with one entry moved a place up or down. */
export function moved(choices: readonly string[], from: number, by: -1 | 1): string[] {
  const next = [...choices];
  const [entry] = next.splice(from, 1);
  if (entry !== undefined) next.splice(from + by, 0, entry);
  return next;
}
