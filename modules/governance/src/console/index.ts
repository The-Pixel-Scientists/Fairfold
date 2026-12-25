// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance module's staff screens: boards and other groups with their
// members, meetings, minutes and decisions, the register of interests, the
// rules for who may approve what, the registers of risks, policies and
// incidents, and trustees' access to the portal.
// The console opens `/governance` with the default export, a page that
// loads when someone first opens the section; `governanceConsoleRoutes`
// adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  DELEGATIONS_PATH,
  INCIDENTS_PATH,
  INTERESTS_PATH,
  LIBRARY_PATH,
  OWN_INTERESTS_PATH,
  POLICIES_PATH,
  REGISTER_PATH,
  REGISTER_SETTINGS_PATH,
  RISKS_PATH,
  TRUSTEES_PATH,
} from './paths.ts';

/** Only real ids are the addresses of groups and meetings, so the section's own pages and typing mistakes never reach them. */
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
    path: RISKS_PATH,
    title: 'Risks',
    load: () => import('./registers/RisksPage.tsx'),
  },
  {
    path: POLICIES_PATH,
    title: 'Policies',
    load: () => import('./registers/PoliciesPage.tsx'),
  },
  {
    path: LIBRARY_PATH,
    title: 'Policies to read',
    load: () => import('./registers/LibraryPage.tsx'),
  },
  {
    path: INCIDENTS_PATH,
    title: 'Incidents',
    load: () => import('./registers/IncidentsPage.tsx'),
  },
  {
    path: OWN_INTERESTS_PATH,
    title: 'My interests',
    load: () => import('./trustees/OwnInterestsPage.tsx'),
  },
  {
    path: TRUSTEES_PATH,
    title: 'Trustee access',
    load: () => import('./trustees/TrusteesPage.tsx'),
  },
  {
    path: REGISTER_SETTINGS_PATH,
    title: 'Register settings',
    load: () => import('./registers/SettingsPage.tsx'),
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
  {
    path: '/governance/proposals/:proposalId',
    title: 'Decision between meetings',
    named: true,
    params: ids,
    load: () => import('./ProposalPage.tsx'),
  },
  {
    path: '/governance/risks/:riskId',
    title: 'Risk',
    named: true,
    params: ids,
    load: () => import('./registers/RiskPage.tsx'),
  },
  {
    path: '/governance/policies/:policyId',
    title: 'Policy',
    named: true,
    params: ids,
    load: () => import('./registers/PolicyPage.tsx'),
  },
  {
    path: '/governance/policies/:policyId/draft',
    title: 'Write a policy',
    named: true,
    params: ids,
    load: () => import('./registers/DraftPage.tsx'),
  },
  {
    path: '/governance/library/:policyId',
    title: 'Policy',
    named: true,
    params: ids,
    load: () => import('./registers/ReadPolicyPage.tsx'),
  },
  {
    path: '/governance/incidents/:incidentId',
    title: 'Incident',
    params: ids,
    load: () => import('./registers/IncidentPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { OrganisationDecisionsPanel } from './OrganisationDecisions.tsx';
export { PersonSeatsPanel } from './PersonSeats.tsx';
