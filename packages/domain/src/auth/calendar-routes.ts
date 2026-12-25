// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own calendar link (ADR 0093), which a calendar app reads again
// and again so that what moves in Fairfold moves there too. A member has one
// for the console and one for the portal, for the app they are signed in to.
// The address is shown once, when it is made. Anyone who has it can read the
// dates, so its key travels in the query, which no log keeps, and making
// another stops the one before. What ends an agent's connection ends a link:
// a password reset, a removed authenticator app, or signing out everywhere.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';

const own = {
  audience: 'auth',
  module: 'platform',
  permission: null,
  scope: null,
  session: 'complete',
  path: '/auth/account/calendar',
} as const;

/** The caller's link, or null where they have none. Never its address. */
export const calendarLinkSchema = z.strictObject({
  link: z
    .strictObject({
      madeAt: z.iso.datetime(),
      /** When a calendar last read it, to the hour, or null if none has. */
      readAt: z.iso.datetime().nullable(),
    })
    .nullable(),
});

export type CalendarLink = z.infer<typeof calendarLinkSchema>;

export const getCalendarLink = defineRoute({
  ...own,
  method: 'GET',
  summary: 'Read whether you have a calendar link, and when a calendar last read it',
  responses: { 200: calendarLinkSchema },
});

export const makeCalendarLink = defineRoute({
  ...own,
  method: 'POST',
  summary: 'Make your calendar link, which stops the one before',
  responses: {
    200: z.strictObject({
      /** The whole address, shown this once. */
      address: z.url(),
      link: calendarLinkSchema.shape.link.unwrap(),
    }),
  },
});

export const stopCalendarLink = defineRoute({
  ...own,
  method: 'DELETE',
  summary: 'Stop your calendar link, so that a calendar reading it finds nothing',
  responses: { 204: null },
});
