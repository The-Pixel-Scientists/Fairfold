// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's staff screens. The console opens `/volunteers`
// with the default export, a page that loads when someone first opens the
// section; `volunteersConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  APPLICATIONS_PATH,
  CHECKS_PATH,
  CLAIMS_PATH,
  FIGURES_PATH,
  HOURS_PATH,
  IMPORT_VOLUNTEERS_PATH,
  NEW_CLAIM_PATH,
  NEW_ROLE_PATH,
  NEW_SHIFT_PATH,
  NEW_VOLUNTEER_PATH,
  PEOPLE_PATH,
  SHIFTS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_SETTINGS_PATH,
} from './paths.ts';

/** Only real ids are the addresses of records, so `/volunteers/people/new` and typing mistakes never reach them. */
const params: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const volunteersConsoleRoutes: readonly RouteDefinition[] = [
  { path: PEOPLE_PATH, title: 'People who volunteer', load: () => import('./VolunteersPage.tsx') },
  {
    path: NEW_VOLUNTEER_PATH,
    title: 'Add a volunteer',
    load: () => import('./NewVolunteerPage.tsx'),
  },
  {
    path: IMPORT_VOLUNTEERS_PATH,
    title: 'Bring in volunteers',
    load: () => import('./ImportVolunteersPage.tsx'),
  },
  {
    path: `${PEOPLE_PATH}/:volunteerId`,
    title: 'Volunteer',
    params,
    load: () => import('./VolunteerPage.tsx'),
  },
  {
    path: APPLICATIONS_PATH,
    title: 'Applications to volunteer',
    load: () => import('./ApplicationsPage.tsx'),
  },
  { path: CHECKS_PATH, title: 'References and checks', load: () => import('./ChecksPage.tsx') },
  {
    path: VOLUNTEER_ROLES_PATH,
    title: 'Volunteering roles',
    load: () => import('./RolesPage.tsx'),
  },
  { path: NEW_ROLE_PATH, title: 'Make a role', load: () => import('./NewRolePage.tsx') },
  {
    path: `${VOLUNTEER_ROLES_PATH}/:roleId`,
    title: 'Volunteering role',
    params,
    load: () => import('./RolePage.tsx'),
  },
  {
    path: `${VOLUNTEER_ROLES_PATH}/:roleId/edit`,
    title: 'Change a role',
    named: true,
    params,
    load: () => import('./EditRolePage.tsx'),
  },
  { path: SHIFTS_PATH, title: 'Shifts', load: () => import('./ShiftsPage.tsx') },
  { path: NEW_SHIFT_PATH, title: 'Make a shift', load: () => import('./NewShiftPage.tsx') },
  {
    path: `${SHIFTS_PATH}/:shiftId`,
    title: 'Shift',
    params,
    load: () => import('./ShiftPage.tsx'),
  },
  { path: HOURS_PATH, title: 'Volunteers’ hours', load: () => import('./HoursPage.tsx') },
  { path: CLAIMS_PATH, title: 'Volunteers’ expenses', load: () => import('./ClaimsPage.tsx') },
  {
    path: NEW_CLAIM_PATH,
    title: 'Claim for a volunteer',
    load: () => import('./NewClaimPage.tsx'),
  },
  {
    path: `${CLAIMS_PATH}/:claimId`,
    title: 'Expense claim',
    params,
    load: () => import('./ClaimPage.tsx'),
  },
  { path: FIGURES_PATH, title: 'Volunteering figures', load: () => import('./FiguresPage.tsx') },
  {
    path: VOLUNTEER_SETTINGS_PATH,
    title: 'Volunteering settings',
    load: () => import('./SettingsPage.tsx'),
  },
];

export { default } from './Landing.tsx';
export { PersonVolunteeringPanel } from './PersonPanel.tsx';
