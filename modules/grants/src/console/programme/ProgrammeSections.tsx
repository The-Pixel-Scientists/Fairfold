// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import { programmeDashboardPath } from '../finance/paths.ts';
import { programmeScorecardPath } from '../ratings/paths.ts';
import { programmePath } from './paths.ts';

/** The way between the pages of one programme that the member may open, under the title of each. */
export function ProgrammeSections({ programmeId }: { programmeId: string }) {
  const manages = useCan('grants.programmes.manage');
  const reads = useCan('grants.applications.read');
  // Its figures have a permission of their own, and it names grants.
  const seesProgress = useCan('grants.progress.read') && reads;
  return (
    <SectionTabs
      label="Programme sections"
      sections={[
        ...(manages ? [{ to: programmePath(programmeId), label: 'Overview' }] : []),
        ...(reads ? [{ to: programmeDashboardPath(programmeId), label: 'Dashboard' }] : []),
        ...(seesProgress ? [{ to: programmeScorecardPath(programmeId), label: 'Scorecard' }] : []),
      ]}
    />
  );
}
