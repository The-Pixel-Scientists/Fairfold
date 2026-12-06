// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's own words for the grants tool's lists (the Wording settings),
// or the shipped ones where it has set none.

import { useWording } from '@pixel-scientists/ui';
import { useCallback } from 'react';

import type { Outcome } from '../contracts/index.ts';

/** What the funder calls a decision's outcome. */
export function useOutcomeWord(): (outcome: Outcome) => string {
  const word = useWording();
  return useCallback((outcome: Outcome) => word(`outcome.${outcome}`), [word]);
}
