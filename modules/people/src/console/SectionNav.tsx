// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import {
  CANDIDATES_PATH,
  FIGURES_PATH,
  INTERVIEWS_PATH,
  RECRUITMENT_PATH,
  RECRUITMENT_SETTINGS_PATH,
  SCORING_PATH,
  VACANCIES_PATH,
} from './paths.ts';

/** The section's pages, each to those who may open it. Someone who only sits on panels has one, and needs no list of it. */
export function SectionNav() {
  const read = useCan('people.vacancies.read');
  const see = useCan('people.candidates.read');
  const score = useCan('people.panel.score');
  const configure = useCan('people.settings.manage');
  if (!read) return null;
  return (
    <SectionTabs
      label="Recruitment sections"
      sections={[
        // What waits for somebody is about the people who applied.
        ...(see ? [{ to: RECRUITMENT_PATH, label: 'Overview' }] : []),
        { to: VACANCIES_PATH, label: 'Vacancies' },
        ...(see
          ? [
              { to: CANDIDATES_PATH, label: 'Candidates' },
              { to: INTERVIEWS_PATH, label: 'Interviews' },
            ]
          : []),
        ...(score ? [{ to: SCORING_PATH, label: 'My scoring' }] : []),
        { to: FIGURES_PATH, label: 'Figures' },
        ...(configure ? [{ to: RECRUITMENT_SETTINGS_PATH, label: 'Settings' }] : []),
      ]}
    />
  );
}
