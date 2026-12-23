// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A volunteer's own pages, for people who sign in. The pages anyone can read
// are in the main bundle, with the portal's other open pages (App.tsx).

import type { RouteDefinition } from '@pixel-scientists/ui';

import { hasId } from '../params.ts';
import {
  VOLUNTEERING_PATH,
  VOLUNTEER_APPLY_PATH,
  VOLUNTEER_EXPENSES_PATH,
  VOLUNTEER_HOURS_PATH,
  VOLUNTEER_SHIFTS_PATH,
} from '../paths.ts';

export const volunteeringRoutes: readonly RouteDefinition[] = [
  {
    path: VOLUNTEERING_PATH,
    title: 'Volunteering',
    load: () => import('./MyVolunteeringPage.tsx'),
  },
  {
    path: VOLUNTEER_APPLY_PATH,
    title: 'Apply to volunteer',
    params: hasId('roleId'),
    load: () => import('./ApplyPage.tsx'),
  },
  { path: VOLUNTEER_SHIFTS_PATH, title: 'Shifts', load: () => import('./ShiftsPage.tsx') },
  { path: VOLUNTEER_HOURS_PATH, title: 'Your hours', load: () => import('./HoursPage.tsx') },
  {
    path: VOLUNTEER_EXPENSES_PATH,
    title: 'Your expenses',
    load: () => import('./ExpensesPage.tsx'),
  },
];
