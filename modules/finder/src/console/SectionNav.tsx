// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs } from '@pixel-scientists/ui';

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

const sections = [
  { label: 'Overview', to: FINDER_PATH },
  { label: 'Bids', to: BIDS_PATH },
  { label: 'Board', to: BOARD_PATH },
  { label: 'Funders', to: FUNDERS_PATH },
  { label: 'Funds', to: FUNDS_PATH },
  { label: 'Answers', to: ANSWERS_PATH },
  { label: 'Figures', to: FIGURES_PATH },
  { label: 'Settings', to: SETTINGS_PATH },
];

/** The way between the tool's pages, under the title of each. */
export function SectionNav() {
  return <SectionTabs label="Bid Manager sections" sections={sections} />;
}
