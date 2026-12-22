// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';

import {
  ANSWERS_PATH,
  BIDS_PATH,
  BOARD_PATH,
  FIGURES_PATH,
  FINDER_PATH,
  FUNDERS_PATH,
  FUNDS_PATH,
  SETTINGS_PATH,
} from './paths.ts';

const links = [
  { section: 'overview', label: 'Overview', to: FINDER_PATH },
  { section: 'bids', label: 'Bids', to: BIDS_PATH },
  { section: 'board', label: 'Board', to: BOARD_PATH },
  { section: 'funders', label: 'Funders', to: FUNDERS_PATH },
  { section: 'funds', label: 'Funds', to: FUNDS_PATH },
  { section: 'answers', label: 'Answers', to: ANSWERS_PATH },
  { section: 'figures', label: 'Figures', to: FIGURES_PATH },
  { section: 'settings', label: 'Settings', to: SETTINGS_PATH },
] as const;

export type Section = (typeof links)[number]['section'];

/** The tool's pages. A page for one record passes no `current`, as it is none of the lists. */
export function SectionNav({ current }: { current?: Section }) {
  return (
    <nav aria-label="Bid Manager sections">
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
