// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A bid's deadline as a calendar takes it, from the button on the page and
// from a member's own calendar link (ADR 0093) alike.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

/** `to` is the page it links to. */
export const bidEntry = (
  bid: { readonly id: string; readonly title: string; readonly funder: string },
  deadlineOn: string,
  to: string,
): PathCalendarEntry => ({
  id: `bid-${bid.id}`,
  title: `Bid due: ${bid.title}, ${bid.funder}`,
  when: { startsOn: deadlineOn },
  to,
});
