// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import {
  ATLAS_PATH,
  COMPARE_PATH,
  FUNDERS_PATH,
  GAPS_PATH,
  GRANTS_PATH,
  MAP_PATH,
  SETTINGS_PATH,
  SOURCES_PATH,
  THEMES_PATH,
} from './paths.ts';

const links = [
  { section: 'overview', label: 'Overview', to: ATLAS_PATH },
  { section: 'map', label: 'Map', to: MAP_PATH },
  { section: 'compare', label: 'Places and causes', to: COMPARE_PATH },
  { section: 'gaps', label: 'Gaps', to: GAPS_PATH },
  { section: 'funders', label: 'Funders', to: FUNDERS_PATH },
  { section: 'grants', label: 'Grants', to: GRANTS_PATH },
  { section: 'sources', label: 'Where it comes from', to: SOURCES_PATH },
  { section: 'themes', label: 'Themes', to: THEMES_PATH },
  { section: 'settings', label: 'Settings', to: SETTINGS_PATH },
] as const;

export type Section = (typeof links)[number]['section'];

/** The tool's pages. A page for one record passes no `current`, as it is none of the lists. */
export function SectionNav({ current }: { current?: Section }) {
  return (
    <nav aria-label="Funding Map sections">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
        {links.map((link) => (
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
