// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import {
  DOCUMENTS_PATH,
  FUNDERS_PATH,
  KINDS_PATH,
  PASSPORT_PATH,
  PROFILE_PATH,
  REQUESTS_PATH,
  SHARES_PATH,
  TEMPLATES_PATH,
} from './paths.ts';

/** The tool's pages: the organisation's own first, then the ones for asking others, each only for members who may use it. */
export function SectionNav() {
  const own = useCan('passport.profile.read');
  const received = useCan('passport.received.read');
  const configure = useCan('passport.settings.manage');
  const ask = useCan('passport.requests.manage');
  const sections = [
    { label: 'Overview', to: PASSPORT_PATH, shown: own || received },
    { label: 'Our profile', to: PROFILE_PATH, shown: own },
    { label: 'Documents', to: DOCUMENTS_PATH, shown: own },
    { label: 'Shares', to: SHARES_PATH, shown: own },
    { label: 'Funders', to: FUNDERS_PATH, shown: own },
    {
      label: 'Kinds of document',
      to: KINDS_PATH,
      shown: own && configure,
    },
    { label: 'Profiles we asked for', to: REQUESTS_PATH, shown: received },
    {
      label: 'Question sets',
      to: TEMPLATES_PATH,
      shown: received && ask,
    },
  ];
  return (
    <SectionTabs
      label="Organisation Profile sections"
      sections={sections.filter(({ shown }) => shown)}
    />
  );
}
