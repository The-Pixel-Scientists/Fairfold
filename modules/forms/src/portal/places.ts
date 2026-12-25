// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PlaceState } from '../contracts/index.ts';

/** Where a person stands on a form with a limited number of places. */
export const YOUR_PLACE: Record<PlaceState, string> = {
  held: 'You have a place',
  waiting: 'You are on the waiting list',
  given_up: 'You gave up your place',
};
