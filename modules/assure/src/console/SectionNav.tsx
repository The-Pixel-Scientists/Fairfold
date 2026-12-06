// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useCan } from '@pixel-scientists/ui';

import { ASSURE_PATH, CHECKLISTS_PATH, VISITS_PATH } from './paths.ts';

export type Section = 'matches' | 'checklists' | 'visits';

/**
 * The due diligence section's lists, each only for members who may use it.
 * The console's menu opens the possible matches, so without these links a
 * member has no way from there to the checklists or the visits.
 */
export function SectionNav({ current }: { current: Section }) {
  const links: readonly { section: Section; label: string; to: string; shown: boolean }[] = [
    {
      section: 'matches',
      label: 'Possible matches',
      to: ASSURE_PATH,
      shown: useCan('assure.screening.read'),
    },
    {
      section: 'checklists',
      label: 'Checklists',
      to: CHECKLISTS_PATH,
      shown: useCan('assure.checklists.manage'),
    },
    { section: 'visits', label: 'Visits', to: VISITS_PATH, shown: useCan('assure.visits.manage') },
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
