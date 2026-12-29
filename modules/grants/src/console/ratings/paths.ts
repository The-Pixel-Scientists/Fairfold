// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GrantQuery } from '../../contracts/index.ts';
import { GRANTS_PATH } from '../finance/paths.ts';

/** Every programme side by side, under the funder's address (ADR 0127). */
export const SCORECARD_PATH = '/scorecard';

/** When a grant and a programme turn amber and red. */
export const RATING_RULES_PATH = '/rating-rules';

export const programmeScorecardPath = (programmeId: string) =>
  `/programmes/${programmeId}/scorecard`;

/** The grants behind a figure: the register, with the filters that count the same grants. */
export function grantsBehind(
  query: Pick<GrantQuery, 'status' | 'rating' | 'check' | 'measure' | 'sort'>,
  programmeId: string | null,
): string {
  const search = new URLSearchParams(Object.entries(query));
  if (programmeId !== null) search.set('programme', programmeId);
  return `${GRANTS_PATH}?${search.toString()}`;
}
