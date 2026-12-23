// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useCan } from '@pixel-scientists/ui';

import {
  ASSURE_PATH,
  CHECKLISTS_PATH,
  MATCHES_PATH,
  CHECKS_PATH,
  RISK_PATH,
  SHARED_DETAILS_PATH,
  VISIT_CALENDAR_PATH,
  VISITS_PATH,
} from './paths.ts';

export type Section =
  'overview' | 'matches' | 'checks' | 'shared' | 'checklists' | 'visits' | 'calendar' | 'risk';

/**
 * The due diligence section's lists, each only for members who may use it.
 * The console's menu opens the overview, which links to each list. A page
 * for one record passes no `current`, as it is none of the lists.
 */
export function SectionNav({ current }: { current?: Section }) {
  const screening = useCan('assure.screening.read');
  const checks = useCan('assure.checklists.complete');
  const visits = useCan('assure.visits.manage');
  const links: readonly { section: Section; label: string; to: string; shown: boolean }[] = [
    {
      section: 'overview',
      label: 'Overview',
      to: ASSURE_PATH,
      shown: screening || checks || visits,
    },
    {
      section: 'matches',
      label: 'Possible matches',
      to: MATCHES_PATH,
      shown: screening,
    },
    {
      section: 'checks',
      label: 'Checks',
      to: CHECKS_PATH,
      shown: checks,
    },
    {
      section: 'shared',
      label: 'Shared bank details',
      to: SHARED_DETAILS_PATH,
      shown: useCan('assure.duplicates.review'),
    },
    {
      section: 'checklists',
      label: 'Checklists',
      to: CHECKLISTS_PATH,
      shown: useCan('assure.checklists.manage'),
    },
    { section: 'visits', label: 'Visits', to: VISITS_PATH, shown: visits },
    {
      section: 'calendar',
      label: 'Visit calendar',
      to: VISIT_CALENDAR_PATH,
      shown: visits,
    },
    {
      section: 'risk',
      label: 'Risk rules',
      to: RISK_PATH,
      shown: useCan('assure.checklists.manage'),
    },
  ];
  const shown = links.filter((link) => link.shown);
  if (shown.length < 2) return null;
  return (
    <nav aria-label="Due diligence sections">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
        {shown.map((link) => (
          <li key={link.section}>
            <Link
              to={link.to}
              aria-current={link.section === current ? 'page' : undefined}
              className="text-ink underline-offset-4 aria-[current=page]:font-semibold aria-[current=page]:decoration-2"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
