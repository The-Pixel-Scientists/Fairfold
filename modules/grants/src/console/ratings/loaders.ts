// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import {
  clearGrantRating,
  getGrantRating,
  getRatingRules,
  getScorecard,
  listGrants,
  setGrantRating,
  setRatingRules,
} from '../../contracts/index.ts';
import type { RatingByHandInput, RatingRulesInput } from '../../contracts/index.ts';

export const loadRules = () => call(getRatingRules, {});

export const saveRules = (body: RatingRulesInput, options: { readonly openedAt?: string }) =>
  call(setRatingRules, { body }, options);

/** Every programme's scorecard, for anyone who may see the figures. */
export const loadScorecards = () => call(getScorecard, { query: {} });

/** One programme's scorecard with the thresholds behind it. */
export async function loadScorecard(programmeId: string) {
  const [scorecard, rules] = await Promise.all([
    call(getScorecard, { query: { programme: programmeId } }),
    loadRules(),
  ]);
  return { scorecard, rules };
}

export type LoadedScorecard = Awaited<ReturnType<typeof loadScorecard>>;

/** The live grants with the reddest first. */
export const loadReddest = (programmeId: string) =>
  call(listGrants, {
    query: {
      status: 'live',
      sort: 'rating',
      ...(programmeId === '' ? {} : { programme: programmeId }),
    },
  });

/** A grant's rating with the thresholds its checks go by. */
export async function loadGrantRating(submissionId: string) {
  const [rating, rules] = await Promise.all([
    call(getGrantRating, { params: { submissionId } }),
    loadRules(),
  ]);
  return { rating, rules };
}

export const setRating = (
  submissionId: string,
  body: RatingByHandInput,
  options: { readonly openedAt?: string },
) => call(setGrantRating, { params: { submissionId }, body }, options);

export const clearRating = (submissionId: string) =>
  call(clearGrantRating, { params: { submissionId } });
