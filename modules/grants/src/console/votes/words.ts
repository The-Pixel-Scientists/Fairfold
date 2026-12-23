// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How community votes read (#119): their addresses, the tone each state
// takes, the ways of voting explained, and the calls the screens make.

import { call } from '@pixel-scientists/domain/api';
import type { TagTone } from '@pixel-scientists/ui';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { getVote, listVotes } from '../../contracts/index.ts';
import type { VoteDetail, VoteKind, VoteQuery, VoteState } from '../../contracts/index.ts';
import { pounds } from '../finance/drafts.ts';

export const VOTES_PATH = '/votes';
export const NEW_VOTE_PATH = '/votes/new';

export const votePath = (voteId: string) => `${VOTES_PATH}/${voteId}`;

/** Starts a vote with its round already chosen. */
export const newVotePath = (roundId: string) => `${NEW_VOTE_PATH}?round=${roundId}`;

/** The list's address for these filters, leaving out what is not set. */
export function votesAddress(query: VoteQuery): string {
  const entries = Object.entries(query).filter(([, value]) => value !== '');
  return `${VOTES_PATH}${entries.length === 0 ? '' : `?${new URLSearchParams(entries).toString()}`}`;
}

export const stateTones: Record<VoteState, TagTone> = {
  draft: 'neutral',
  upcoming: 'info',
  open: 'success',
  closed: 'warning',
  counted: 'warning',
  confirmed: 'info',
  published: 'success',
  cancelled: 'neutral',
};

/** What each way of voting asks of a voter, and how it is counted. */
export const kindHints: Record<VoteKind, string> = {
  one: 'Each voter picks one. The most votes comes first.',
  several: 'Each voter picks up to a number you set. The most votes comes first.',
  ranked:
    'Each voter puts their favourites in order. A first choice earns the most points, a second one fewer, and so on.',
  budget:
    'Each voter picks any that fit inside a budget, going by what each one costs. The most votes comes first.',
};

/** "Choose up to 3", for a vote as it is set up. */
export function kindWords(
  vote: Pick<VoteDetail, 'kind' | 'maxChoices' | 'budgetMinor' | 'currency'>,
) {
  const most = String(vote.maxChoices ?? 0);
  switch (vote.kind) {
    case 'one':
      return 'Choose one';
    case 'several':
      return `Choose up to ${most}`;
    case 'ranked':
      return `Put up to ${most} in order`;
    case 'budget':
      return `Share out ${pounds(vote.budgetMinor, vote.currency)}`;
  }
}

/** "1,204", as every count here reads. */
export const number = (value: number) => formatNumber(value);

/** "35%", or a dash where nobody could vote. "Under 1%" rather than a nought that is not one. */
export function share(part: number, whole: number): string {
  if (whole === 0) return '–';
  const percent = (part / whole) * 100;
  return percent > 0 && percent < 1 ? 'Under 1%' : `${String(Math.round(percent))}%`;
}

export const loadVote = (voteId: string) => call(getVote, { params: { voteId } });

export const loadVotes = (query: VoteQuery) => call(listVotes, { query });
