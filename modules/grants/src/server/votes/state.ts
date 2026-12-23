// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a vote is and what it needs from staff, worked out whenever it is
// read. No job moves a vote on.

import type { VoteKind, VoteNeed, VoteState } from '../../contracts/index.ts';
import { voteMessages } from '../../contracts/index.ts';
import type { VoteStatus } from './tables.ts';

const WEEK = 7 * 24 * 60 * 60 * 1000;

interface Timed {
  readonly status: VoteStatus;
  readonly opens_at: Date;
  readonly closes_at: Date;
}

export function voteState({ status, opens_at, closes_at }: Timed, now: Date): VoteState {
  if (status !== 'set') return status;
  if (opens_at > now) return 'upcoming';
  return closes_at > now ? 'open' : 'closed';
}

export function votersMayJoin(state: VoteState): boolean {
  return state === 'draft' || state === 'upcoming' || state === 'open';
}

/** What staff have to do next, which the list counts and filters by. */
export function needsOf(
  vote: Timed,
  facts: { readonly waiting: number; readonly undecided: number },
  now: Date,
): VoteNeed[] {
  const state = voteState(vote, now);
  if (state === 'draft') {
    return vote.opens_at.getTime() - now.getTime() < WEEK ? ['finish'] : [];
  }
  if (state === 'upcoming' || state === 'open') return facts.waiting > 0 ? ['links'] : [];
  if (state === 'closed') return ['count'];
  if (state === 'counted') return ['confirm'];
  if (state === 'confirmed') return facts.undecided === 0 ? ['publish'] : [];
  return [];
}

/** What stops a draft being set, in the order somebody would put it right. */
export function toFinish(
  vote: {
    readonly kind: VoteKind;
    readonly max_choices: number | null;
    readonly budget_minor: string | null;
    readonly closes_at: Date;
    readonly sign_up: boolean;
  },
  options: readonly { readonly cost_minor: string | null; readonly agreed: boolean }[],
  voters: number,
  now: Date,
): string[] {
  const problems: string[] = [];
  if (options.length < 2) problems.push(voteMessages.needsTwo);
  if (options.some((option) => !option.agreed)) problems.push(voteMessages.needsAgreement);
  if (vote.max_choices !== null && options.length >= 2 && vote.max_choices > options.length) {
    problems.push(voteMessages.tooManyChoices);
  }
  if (vote.kind === 'budget' && options.length > 0) {
    const costs = options.map(({ cost_minor }) => cost_minor);
    if (costs.includes(null)) problems.push(voteMessages.needsCosts);
    else if (costs.every((cost) => Number(cost) > Number(vote.budget_minor))) {
      problems.push(voteMessages.budgetTooSmall);
    }
  }
  if (!vote.sign_up && voters === 0) problems.push(voteMessages.needsWayIn);
  if (vote.closes_at <= now) problems.push(voteMessages.closesInFuture);
  return problems;
}
