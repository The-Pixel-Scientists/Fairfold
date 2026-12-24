// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own pages, for people who sign in. What membership costs is in
// the main bundle, with the portal's other open pages (App.tsx).

import type { RouteDefinition } from '@pixel-scientists/ui';

import { hasId } from '../params.ts';
import {
  MEMBERSHIP_JOIN_PATH,
  MEMBER_DEVELOPMENT_PATH,
  MEMBER_DIRECTORY_PATH,
  MEMBER_ENTRY_PATH,
  MEMBER_EVENTS_PATH,
  MY_MEMBERSHIP_PATH,
} from '../paths.ts';

export const membershipRoutes: readonly RouteDefinition[] = [
  {
    path: MY_MEMBERSHIP_PATH,
    title: 'Your membership',
    load: () => import('./MyMembershipPage.tsx'),
  },
  {
    path: MEMBERSHIP_JOIN_PATH,
    title: 'Join',
    params: hasId('gradeId'),
    load: () => import('./JoinPage.tsx'),
  },
  { path: MEMBER_EVENTS_PATH, title: "Members' events", load: () => import('./EventsPage.tsx') },
  {
    path: MEMBER_DEVELOPMENT_PATH,
    title: 'Professional development',
    load: () => import('./DevelopmentPage.tsx'),
  },
  {
    path: MEMBER_DIRECTORY_PATH,
    title: 'Find a member',
    load: () => import('./MembersDirectoryPage.tsx'),
  },
  {
    path: MEMBER_ENTRY_PATH,
    title: 'What the directory says',
    params: hasId('memberId'),
    load: () => import('./EntryPage.tsx'),
  },
];
