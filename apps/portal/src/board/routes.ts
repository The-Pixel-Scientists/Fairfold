// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The trustees' pages (#394). They come and go with the session, as every
// tool's do (shell/gate.tsx). The page an invitation opens is not here: it
// must open before the person holds anything.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  BOARD_DECISIONS_PATH,
  BOARD_INTERESTS_PATH,
  BOARD_MEETING_PATH,
  BOARD_MEETINGS_PATH,
  BOARD_PATH,
  BOARD_POLICIES_PATH,
  BOARD_POLICY_PATH,
  BOARD_PROPOSAL_PATH,
  BOARD_PROPOSALS_PATH,
} from './paths.ts';

const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const boardRoutes: readonly RouteDefinition[] = [
  { path: BOARD_PATH, title: 'Your board', load: () => import('./BoardHomePage.tsx') },
  { path: BOARD_MEETINGS_PATH, title: 'Meetings', load: () => import('./BoardMeetingsPage.tsx') },
  {
    path: BOARD_MEETING_PATH,
    title: 'Meeting',
    params: ids,
    load: () => import('./BoardMeetingPage.tsx'),
  },
  {
    path: BOARD_DECISIONS_PATH,
    title: 'Decisions',
    load: () => import('./BoardDecisionsPage.tsx'),
  },
  {
    path: BOARD_PROPOSALS_PATH,
    title: 'Decisions between meetings',
    load: () => import('./BoardProposalsPage.tsx'),
  },
  {
    path: BOARD_PROPOSAL_PATH,
    title: 'A decision for your group',
    params: ids,
    load: () => import('./BoardProposalPage.tsx'),
  },
  { path: BOARD_POLICIES_PATH, title: 'Policies', load: () => import('./BoardPoliciesPage.tsx') },
  {
    path: BOARD_POLICY_PATH,
    title: 'Policy',
    params: ids,
    load: () => import('./BoardPolicyPage.tsx'),
  },
  {
    path: BOARD_INTERESTS_PATH,
    title: 'Your interests',
    load: () => import('./BoardInterestsPage.tsx'),
  },
];
