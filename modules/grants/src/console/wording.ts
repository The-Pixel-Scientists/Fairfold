// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own words for the grants tool's lists (the Wording settings),
// or the shipped ones where it has set none.

import { useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import { reviewKindLabel } from '../contracts/index.ts';
import type { Outcome } from '../contracts/index.ts';

/** What the funder calls a decision's outcome. */
export function useOutcomeWord(): (outcome: Outcome) => string {
  const word = useWording();
  return useCallback((outcome: Outcome) => word(`outcome.${outcome}`), [word]);
}

/**
 * What the funder calls a kind of review: its own word for a default kind,
 * or the name it gave a kind of its own, which the API sends beside the key.
 */
export function useReviewKindLabel(): (kind: string, name?: string | null) => string {
  const word = useWording();
  return useCallback(
    (kind: string, name?: string | null) => reviewKindLabel(kind, word, name),
    [word],
  );
}

/** What the funder calls a grant's case officer, such as "Grants officer". */
export function useCaseOfficerWord(): string {
  return useWording()('grant_role.case_officer');
}
