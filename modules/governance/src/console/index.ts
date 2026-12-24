// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance module's staff screens: boards and other groups with their
// members, meetings, minutes and decisions, the register of interests, and
// the rules for who may approve what.
// The console opens `/governance` with the default export, a page that
// loads when someone first opens the section; `governanceConsoleRoutes`
// adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { DELEGATIONS_PATH, INTERESTS_PATH, REGISTER_PATH } from './paths.ts';

/** Only real ids are the addresses of groups and meetings, so `/governance/delegations`, `/governance/interests`, `/governance/decisions` and typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const governanceConsoleRoutes: readonly RouteDefinition[] = [
  {
    path: DELEGATIONS_PATH,
    title: 'Delegated authority',
    load: () => import('./DelegationsPage.tsx'),
  },
  {
    path: INTERESTS_PATH,
    title: 'Register of interests',
    load: () => import('./InterestsPage.tsx'),
  },
  {
    path: REGISTER_PATH,
    title: 'Decision register',
    load: () => import('./RegisterPage.tsx'),
  },
  {
    path: '/governance/:boardId',
    title: 'Board or group',
    named: true,
    params: ids,
    load: () => import('./BoardPage.tsx'),
  },
  {
    path: '/governance/meetings/:meetingId',
    title: 'Meeting',
    named: true,
    params: ids,
    load: () => import('./MeetingPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { OrganisationDecisionsPanel } from './OrganisationDecisions.tsx';
export { PersonSeatsPanel } from './PersonSeats.tsx';
