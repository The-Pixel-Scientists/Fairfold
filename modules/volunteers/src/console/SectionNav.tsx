// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useCan } from '@pixel-scientists/ui';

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
  [VOLUNTEERS_PATH, 'Overview'],
  [PEOPLE_PATH, 'Volunteers'],
  [APPLICATIONS_PATH, 'Applications'],
  [CHECKS_PATH, 'References and checks'],
  [SHIFTS_PATH, 'Shifts'],
  [HOURS_PATH, 'Hours'],
  [CLAIMS_PATH, 'Expenses'],
  [VOLUNTEER_ROLES_PATH, 'Roles'],
  [FIGURES_PATH, 'Figures'],
] as const;

/** The page someone is on stands out from the ones they can go to. */
const link =
  'aria-[current=page]:font-semibold aria-[current=page]:text-ink aria-[current=page]:no-underline';

/** The section's pages. Settings shows to members who may change them. */
export function SectionNav() {
  const configure = useCan('volunteers.settings.manage');
  return (
    <nav aria-label="Volunteering sections">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
        {pages.map(([to, label]) => (
          <li key={to}>
            <Link to={to} className={link}>
              {label}
            </Link>
          </li>
        ))}
        {configure && (
          <li>
            <Link to={VOLUNTEER_SETTINGS_PATH} className={link}>
              Settings
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
