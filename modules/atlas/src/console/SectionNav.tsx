// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs } from '@pixel-scientists/ui';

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

const sections = [
  { label: 'Overview', to: ATLAS_PATH },
  { label: 'Map', to: MAP_PATH },
  { label: 'Places and causes', to: COMPARE_PATH },
  { label: 'Gaps', to: GAPS_PATH },
  { label: 'Funders', to: FUNDERS_PATH },
  { label: 'Grants', to: GRANTS_PATH },
  { label: 'Where it comes from', to: SOURCES_PATH },
  { label: 'Themes', to: THEMES_PATH },
  { label: 'Settings', to: SETTINGS_PATH },
];

/** The way between the tool's pages, under the title of each. */
export function SectionNav() {
  return <SectionTabs label="Funding Map sections" sections={sections} />;
}
