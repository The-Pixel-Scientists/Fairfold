// SPDX-License-Identifier: AGPL-3.0-or-later

import { SectionTabs, useCan } from '@pixel-scientists/ui';

import {
  DELEGATIONS_PATH,
  GOVERNANCE_PATH,
  INCIDENTS_PATH,
  INTERESTS_PATH,
  LIBRARY_PATH,
  OWN_INTERESTS_PATH,
  POLICIES_PATH,
  REGISTER_PATH,
  REGISTER_SETTINGS_PATH,
  RISKS_PATH,
  TRUSTEES_PATH,
} from './paths.ts';

/**
 * Governance's pages, each only for a member who may use it. It goes in the
 * header of each page it links to, and not on a page for one record.
 */
export function SectionNav() {
  const records = useCan('governance.records.read');
  const library = useCan('governance.policies.read');
  const incidents = useCan('governance.incidents.read');
  const declare = useCan('governance.interests.declare');
  const configure = useCan('governance.settings.manage');
  const links: readonly { label: string; to: string; shown: boolean }[] = [
    { label: 'Overview', to: GOVERNANCE_PATH, shown: records || library || incidents || declare },
    { label: 'Decision register', to: REGISTER_PATH, shown: records },
    { label: 'Delegated authority', to: DELEGATIONS_PATH, shown: records },
    { label: 'Risks', to: RISKS_PATH, shown: records },
    {
      label: 'Policies',
      to: POLICIES_PATH,
      shown: useCan('governance.policies.manage'),
    },
    {
      label: 'Incidents',
      to: INCIDENTS_PATH,
      shown: incidents,
    },
    {
      label: 'Register of interests',
      to: INTERESTS_PATH,
      shown: useCan('governance.interests.read'),
    },
    {
      label: 'Trustee access',
      to: TRUSTEES_PATH,
      shown: useCan('governance.trustees.manage'),
    },
    { label: 'Policies to read', to: LIBRARY_PATH, shown: library },
    {
      label: 'My interests',
      to: OWN_INTERESTS_PATH,
      shown: declare,
    },
    {
      label: 'Register settings',
      to: REGISTER_SETTINGS_PATH,
      shown: records && configure,
    },
  ];
  return <SectionTabs label="Governance sections" sections={links.filter(({ shown }) => shown)} />;
}
