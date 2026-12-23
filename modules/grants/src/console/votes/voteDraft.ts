// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A vote as its form holds it, and the request it becomes, as roundDraft.ts
// does for a round. What cannot become part of the request is refused in
// words about the box it was typed in.

import type { Currency, FieldProblem } from '@pixel-scientists/domain/platform';

import { VOTE_LIMITS, voteInputSchema, voteMessages } from '../../contracts/index.ts';
import type { VoteDetail, VoteInput, VoteKind } from '../../contracts/index.ts';
import { refuseUnless, topField } from '../programme/problems.ts';
import { localFrom, momentOf } from '../programme/roundDraft.ts';
import type { Moment } from '../programme/roundDraft.ts';

export interface VoteDraft {
  title: string;
  introduction: string;
  kind: VoteKind;
  maxChoices: string;
  /** What the amount box gave: an amount, or what was typed. */
  budget: unknown;
  opens: Moment;
  closes: Moment;
  signUp: boolean;
  eligibility: string;
  postcodeAreas: string;
  keepVotersDays: string;
}

export function voteDraft(vote?: VoteDetail): VoteDraft {
  return {
    title: vote?.title ?? '',
    introduction: vote?.introduction ?? '',
    kind: vote?.kind ?? 'one',
    maxChoices: String(vote?.maxChoices ?? 3),
    budget:
      vote === undefined || vote.budgetMinor === null
        ? null
        : { amountMinor: vote.budgetMinor, currency: vote.currency },
    opens: vote === undefined ? { date: null, time: '09:00' } : momentOf(vote.opensAt),
    closes: vote === undefined ? { date: null, time: '17:00' } : momentOf(vote.closesAt),
    signUp: vote?.signUp ?? false,
    eligibility: vote?.eligibility ?? '',
    postcodeAreas: vote?.postcodeAreas.join(', ') ?? '',
    keepVotersDays: String(vote?.keepVotersDays ?? 180),
  };
}

/** An amount as a box gives it, in minor units. Null for an empty box or words that are not one. */
export function minorOf(value: unknown): number | null {
  const minor = (value as { amountMinor?: unknown } | null)?.amountMinor;
  return typeof minor === 'number' ? minor : null;
}

export const areasOf = (typed: string): string[] =>
  typed
    .toUpperCase()
    .split(/[\s,;]+/)
    .filter((part) => part !== '');

/** The boxes in the order they appear, which is the order problems are listed in. */
export const VOTE_FIELDS = [
  'title',
  'introduction',
  'kind',
  'maxChoices',
  'budgetMinor',
  'opensAt',
  'opensAtTime',
  'closesAt',
  'closesAtTime',
  'signUp',
  'eligibility',
  'postcodeAreas',
  'keepVotersDays',
] as const;

const wholeNumber = (typed: string): number | null =>
  /^\d{1,4}$/.test(typed.trim()) ? Number(typed) : null;

export function voteBody(draft: VoteDraft): VoteInput {
  const problems: FieldProblem[] = [];
  const limited = draft.kind === 'several' || draft.kind === 'ranked';
  const most = limited ? wholeNumber(draft.maxChoices) : null;
  const areas = draft.signUp ? areasOf(draft.postcodeAreas) : [];
  const days = wholeNumber(draft.keepVotersDays);
  if (areas.some((area) => !VOTE_LIMITS.outcode.test(area))) {
    problems.push({ field: 'body.postcodeAreas', message: voteMessages.postcodeArea });
  }
  if (days === null || days < 1 || days > 365) {
    problems.push({
      field: 'body.keepVotersDays',
      message: 'Enter a whole number of days from 1 to 365.',
    });
  }
  const body = {
    title: draft.title,
    introduction: draft.introduction,
    eligibility: draft.signUp ? draft.eligibility : '',
    kind: draft.kind,
    maxChoices: most,
    budgetMinor: draft.kind === 'budget' ? minorOf(draft.budget) : null,
    opensAt: localFrom('opensAt', 'opening', draft.opens, problems),
    closesAt: localFrom('closesAt', 'closing', draft.closes, problems),
    signUp: draft.signUp,
    postcodeAreas: areas,
    keepVotersDays: days ?? 180,
  };
  refuseUnless(
    voteInputSchema,
    body,
    problems,
    (field) => VOTE_FIELDS.findIndex((box) => box === topField(field)),
    problems.map(({ field }) => field.replace(/Time$/, '')),
  );
  return body;
}

export type OptionDraft = { title: string; summary: string; cost: unknown; agreed: boolean };

/** The request for one entry on the ballot, less the submission it is for. */
export const optionBody = (draft: OptionDraft, kind: VoteKind, currency: Currency) => {
  const costMinor = minorOf(draft.cost);
  const typed = kind === 'budget' && draft.cost !== null && draft.cost !== '';
  return {
    body: {
      title: draft.title,
      summary: draft.summary,
      costMinor: kind === 'budget' ? costMinor : null,
      agreed: draft.agreed,
    },
    problems:
      typed && (costMinor === null || costMinor <= 0)
        ? [
            {
              field: 'body.costMinor',
              message: `Enter the cost in ${currency === 'GBP' ? 'pounds' : currency}, like 2,500.`,
            },
          ]
        : [],
  };
};
