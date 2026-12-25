// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a calendar app reads (ADR 0093): a member's coming dates, by the key
// in their own link, with no session. The link itself is made and stopped by
// the auth routes (../auth/calendar-routes.ts).

import '../jitless/index.ts';

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import type { App, Permission } from '../platform/access.ts';
import type { ReadyModuleId } from '../platform/modules.ts';

/**
 * What a link can hold, for the page that offers one: each tool's dates, who
 * may see them, and what the page calls them. A tool's source in the API
 * stands under the same module and permission.
 */
export const calendarParts = [
  {
    app: 'console',
    module: 'cases',
    permission: 'cases.cases.read',
    words: 'your case appointments',
  },
  {
    app: 'console',
    module: 'assure',
    permission: 'assure.visits.manage',
    words: 'monitoring visits you are going on',
  },
  {
    app: 'console',
    module: 'people',
    permission: 'people.panel.score',
    words: 'interviews you are on the panel for',
  },
  {
    app: 'console',
    module: 'finder',
    permission: 'finder.bids.read',
    words: 'the deadlines of your bids',
  },
  {
    app: 'portal',
    module: 'volunteers',
    permission: 'volunteers.own.manage',
    words: 'your volunteering shifts',
  },
  {
    app: 'portal',
    module: 'people',
    permission: 'people.applications.own',
    words: 'your job interviews',
  },
  {
    app: 'portal',
    module: 'membership',
    permission: 'membership.own.manage',
    words: "members' events you have a place at",
  },
  {
    app: 'portal',
    module: 'governance',
    permission: 'governance.boards.attend',
    words: "your board's meetings",
  },
] as const satisfies readonly {
  app: App;
  module: ReadyModuleId;
  permission: Permission;
  words: string;
}[];

/** A link's secret: `fcd_`, then the tenant's id and 32 random bytes. */
export const calendarKeySchema = z.string().regex(/^fcd_[A-Za-z0-9_-]{64}$/);

/** Whatever is wrong with a key, the answer is the same 404. */
export const readCalendar = defineRoute({
  audience: 'public',
  module: 'platform',
  permission: null,
  scope: null,
  method: 'GET',
  path: '/public/calendar',
  summary: "Read a member's coming dates as a calendar, by the key in their own link",
  query: z.strictObject({ key: calendarKeySchema }),
  responses: { 200: { raw: ['text/calendar'] } },
});
