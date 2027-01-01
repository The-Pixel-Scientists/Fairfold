// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import {
  APPLICATIONS_PATH,
  DEVELOPMENT_PATH,
  EVENTS_PATH,
  FIGURES_PATH,
  MEMBERS_PATH,
  MEMBERSHIP_PATH,
  MEMBERSHIP_SETTINGS_PATH,
  MONEY_PATH,
} from './paths.ts';

/** The section's pages, each to those who may open it. */
export function SectionNav() {
  const read = useCan('membership.records.read');
  const develop = useCan('membership.development.read');
  const configure = useCan('membership.settings.manage');
  if (!read) return null;
  return (
    <SectionTabs
      label="Membership sections"
      sections={[
        { to: MEMBERSHIP_PATH, label: 'Overview' },
        { to: MEMBERS_PATH, label: 'Members' },
        { to: APPLICATIONS_PATH, label: 'Applications' },
        { to: MONEY_PATH, label: 'Money' },
        { to: EVENTS_PATH, label: 'Events' },
        ...(develop ? [{ to: DEVELOPMENT_PATH, label: 'Development' }] : []),
        { to: FIGURES_PATH, label: 'Figures' },
        ...(configure ? [{ to: MEMBERSHIP_SETTINGS_PATH, label: 'Settings' }] : []),
      ]}
    />
  );
}
