// SPDX-License-Identifier: AGPL-3.0-or-later

import { useCan } from '@pixel-scientists/ui';

import type { GrantQuery } from '../../contracts/index.ts';
import { GRANT_PROGRESS_PATH, GRANTS_PATH } from '../finance/paths.ts';

/** Every programme side by side, under the funder's address (ADR 0127). */
export const SCORECARD_PATH = '/scorecard';

/** When a grant and a programme turn amber and red. */
export const RATING_RULES_PATH = '/rating-rules';

export const programmeScorecardPath = (programmeId: string) =>
  `/programmes/${programmeId}/scorecard`;

type Behind = Pick<GrantQuery, 'status' | 'rating' | 'check' | 'measure' | 'sort'>;

/** The grants behind a figure: the register, with the filters that count the same grants. */
export function grantsBehind(query: Behind, programmeId: string | null): string {
  const search = new URLSearchParams(Object.entries(query));
  if (programmeId !== null) search.set('programme', programmeId);
  return `${GRANTS_PATH}?${search.toString()}`;
}

/**
 * The same for someone who sees the figures and not the applications: How
 * grants are doing lists the live grants by rating and programme, and opens
 * none of them. Null for a figure it has no filter for (issue 569).
 */
export function figuresBehind(query: Behind, programmeId: string | null): string | null {
  const { status, check, measure, ...filters } = query;
  if (status !== 'live' || check !== undefined || measure !== undefined) return null;
  const search = new URLSearchParams(Object.entries(filters));
  if (programmeId !== null) search.set('programme', programmeId);
  const text = search.toString();
  return text === '' ? GRANT_PROGRESS_PATH : `${GRANT_PROGRESS_PATH}?${text}`;
}

/** Where a figure leads for this person, or null where it leads nowhere they may go. */
export function useGrantsBehind(): (query: Behind, programmeId: string | null) => string | null {
  return useCan('grants.applications.read') ? grantsBehind : figuresBehind;
}
