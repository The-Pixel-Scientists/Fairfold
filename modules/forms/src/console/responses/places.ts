// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ResponseTotals } from '../../contracts/index.ts';

/** How many people on a form's waiting list there is a place for now. */
export function freeFor({
  limit,
  places,
}: {
  limit: number | null;
  places: ResponseTotals['places'];
}): number {
  if (limit === null || places === null) return 0;
  return Math.max(0, Math.min(limit - places.held, places.waiting));
}
