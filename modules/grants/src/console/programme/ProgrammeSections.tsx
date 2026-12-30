// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs } from '@pixel-scientists/ui';

import { programmeDashboardPath } from '../finance/paths.ts';
import { programmeScorecardPath } from '../ratings/paths.ts';
import { programmePath } from './paths.ts';

/** The way between one programme's own pages, under the title of each. */
export function ProgrammeSections({ programmeId }: { programmeId: string }) {
  return (
    <SectionTabs
      label="Programme sections"
      sections={[
        { to: programmePath(programmeId), label: 'Overview' },
        { to: programmeDashboardPath(programmeId), label: 'Dashboard' },
        { to: programmeScorecardPath(programmeId), label: 'Scorecard' },
      ]}
    />
  );
}
