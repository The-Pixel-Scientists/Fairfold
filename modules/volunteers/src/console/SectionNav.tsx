// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import {
  APPLICATIONS_PATH,
  CHECKS_PATH,
  CLAIMS_PATH,
  FIGURES_PATH,
  HOURS_PATH,
  PEOPLE_PATH,
  SHIFTS_PATH,
  VOLUNTEER_ROLES_PATH,
  VOLUNTEER_SETTINGS_PATH,
  VOLUNTEERS_PATH,
} from './paths.ts';

const pages = [
  { to: VOLUNTEERS_PATH, label: 'Overview' },
  { to: PEOPLE_PATH, label: 'Volunteers' },
  { to: APPLICATIONS_PATH, label: 'Applications' },
  { to: CHECKS_PATH, label: 'References and checks' },
  { to: SHIFTS_PATH, label: 'Shifts' },
  { to: HOURS_PATH, label: 'Hours' },
  { to: CLAIMS_PATH, label: 'Expenses' },
  { to: VOLUNTEER_ROLES_PATH, label: 'Roles' },
  { to: FIGURES_PATH, label: 'Figures' },
];

/** The section's pages. Settings shows to members who may change them. */
export function SectionNav() {
  const configure = useCan('volunteers.settings.manage');
  return (
    <SectionTabs
      label="Volunteering sections"
      sections={configure ? [...pages, { to: VOLUNTEER_SETTINGS_PATH, label: 'Settings' }] : pages}
    />
  );
}
