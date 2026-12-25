// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A planned visit as a calendar takes it, from the button on the page and
// from a member's own calendar link (ADR 0093) alike.

import type { PathCalendarEntry } from '@pixel-scientists/domain/platform';

/** `to` is the page it links to. */
export const visitEntry = (
  visit: { readonly id: string; readonly organisationName: string; readonly visitedOn: string },
  to: string,
): PathCalendarEntry => ({
  id: `visit-${visit.id}`,
  title: `Monitoring visit: ${visit.organisationName}`,
  when: { startsOn: visit.visitedOn },
  to,
});
