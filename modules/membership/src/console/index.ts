// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's staff screens. The console opens `/membership`
// with the default export, a page that loads when someone first opens the
// section; `membershipConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  APPLICATIONS_PATH,
  DEVELOPMENT_PATH,
  EVENTS_PATH,
  FIGURES_PATH,
  MEMBERS_PATH,
  MEMBERSHIP_SETTINGS_PATH,
  MONEY_PATH,
  NEW_EVENT_PATH,
  IMPORT_MEMBERS_PATH,
  NEW_MEMBER_PATH,
  NEW_REVIEW_PATH,
  REVIEWS_PATH,
  STATEMENT_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so `/membership/members/new` and typing mistakes never reach them. */
const params: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const membershipConsoleRoutes: readonly RouteDefinition[] = [
  { path: MEMBERS_PATH, title: 'Members', load: () => import('./MembersPage.tsx') },
  { path: NEW_MEMBER_PATH, title: 'Add a member', load: () => import('./NewMemberPage.tsx') },
  {
    path: IMPORT_MEMBERS_PATH,
    title: 'Bring in members',
    load: () => import('./ImportMembersPage.tsx'),
  },
  {
    path: `${MEMBERS_PATH}/:memberId`,
    title: 'Member',
    params,
    load: () => import('./MemberPage.tsx'),
  },
  {
    path: `${MEMBERS_PATH}/:memberId/development`,
    title: 'Professional development',
    params,
    load: () => import('./MemberDevelopmentPage.tsx'),
  },
  {
    path: APPLICATIONS_PATH,
    title: 'Membership applications',
    load: () => import('./ApplicationsPage.tsx'),
  },
  {
    path: `${APPLICATIONS_PATH}/:applicationId`,
    title: 'Membership application',
    params,
    load: () => import('./ApplicationPage.tsx'),
  },
  { path: MONEY_PATH, title: 'Membership money', load: () => import('./MoneyPage.tsx') },
  {
    path: STATEMENT_PATH,
    title: 'Match a bank statement',
    load: () => import('./StatementPage.tsx'),
  },
  {
    path: `${MONEY_PATH}/:chargeId`,
    title: 'Amount asked for',
    params,
    load: () => import('./ChargePage.tsx'),
  },
  { path: EVENTS_PATH, title: 'Events for members', load: () => import('./EventsPage.tsx') },
  { path: NEW_EVENT_PATH, title: 'Plan an event', load: () => import('./NewEventPage.tsx') },
  {
    path: `${EVENTS_PATH}/:eventId`,
    title: 'Event for members',
    params,
    load: () => import('./EventPage.tsx'),
  },
  {
    path: `${EVENTS_PATH}/:eventId/edit`,
    title: 'Change an event',
    params,
    load: () => import('./EditEventPage.tsx'),
  },
  {
    path: DEVELOPMENT_PATH,
    title: 'Professional development',
    load: () => import('./DevelopmentPage.tsx'),
  },
  { path: REVIEWS_PATH, title: 'Development reviews', load: () => import('./ReviewsPage.tsx') },
  { path: NEW_REVIEW_PATH, title: 'Start a review', load: () => import('./NewReviewPage.tsx') },
  {
    path: `${REVIEWS_PATH}/:reviewId`,
    title: 'Development review',
    params,
    load: () => import('./ReviewPage.tsx'),
  },
  { path: FIGURES_PATH, title: 'Membership figures', load: () => import('./FiguresPage.tsx') },
  {
    path: MEMBERSHIP_SETTINGS_PATH,
    title: 'Membership settings',
    load: () => import('./SettingsPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { OrganisationMembershipPanel, PersonMembershipPanel } from './PartyPanel.tsx';
