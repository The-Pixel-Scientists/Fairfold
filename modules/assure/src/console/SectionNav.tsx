// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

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

/** The due diligence section's lists, each only for members who may use it. */
export function SectionNav() {
  const screening = useCan('assure.screening.read');
  const checks = useCan('assure.checklists.complete');
  const shared = useCan('assure.duplicates.review');
  const visits = useCan('assure.visits.manage');
  const checklists = useCan('assure.checklists.manage');
  const sections = [
    { to: ASSURE_PATH, label: 'Overview', shown: screening || checks || visits },
    { to: MATCHES_PATH, label: 'Possible matches', shown: screening },
    { to: CHECKS_PATH, label: 'Checks', shown: checks },
    { to: SHARED_DETAILS_PATH, label: 'Shared bank details', shown: shared },
    { to: CHECKLISTS_PATH, label: 'Checklists', shown: checklists },
    { to: VISITS_PATH, label: 'Visits', shown: visits },
    { to: VISIT_CALENDAR_PATH, label: 'Visit calendar', shown: visits },
    { to: RISK_PATH, label: 'Risk rules', shown: checklists },
  ];
  return (
    <SectionTabs label="Due diligence sections" sections={sections.filter(({ shown }) => shown)} />
  );
}
