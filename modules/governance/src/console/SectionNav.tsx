// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useCan } from '@pixel-scientists/ui';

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

export type Section =
  | 'overview'
  | 'decisions'
  | 'delegations'
  | 'interests'
  | 'risks'
  | 'policies'
  | 'incidents'
  | 'trustees'
  | 'library'
  | 'own'
  | 'settings';

/**
 * Governance's pages, each only for a member who may use it. The console's
 * menu opens the overview, which links to the rest. A page for one record
 * passes no `current`, as it is none of the lists.
 */
export function SectionNav({ current }: { current?: Section }) {
  const records = useCan('governance.records.read');
  const library = useCan('governance.policies.read');
  const links: readonly { section: Section; label: string; to: string; shown: boolean }[] = [
    { section: 'overview', label: 'Overview', to: GOVERNANCE_PATH, shown: true },
    { section: 'decisions', label: 'Decision register', to: REGISTER_PATH, shown: records },
    { section: 'delegations', label: 'Delegated authority', to: DELEGATIONS_PATH, shown: records },
    { section: 'risks', label: 'Risks', to: RISKS_PATH, shown: records },
    {
      section: 'policies',
      label: 'Policies',
      to: POLICIES_PATH,
      shown: useCan('governance.policies.manage'),
    },
    {
      section: 'incidents',
      label: 'Incidents',
      to: INCIDENTS_PATH,
      shown: useCan('governance.incidents.read'),
    },
    {
      section: 'interests',
      label: 'Register of interests',
      to: INTERESTS_PATH,
      shown: useCan('governance.interests.read'),
    },
    {
      section: 'trustees',
      label: 'Trustee access',
      to: TRUSTEES_PATH,
      shown: useCan('governance.trustees.manage'),
    },
    { section: 'library', label: 'Policies to read', to: LIBRARY_PATH, shown: library },
    {
      section: 'own',
      label: 'My interests',
      to: OWN_INTERESTS_PATH,
      shown: useCan('governance.interests.declare'),
    },
    {
      section: 'settings',
      label: 'Register settings',
      to: REGISTER_SETTINGS_PATH,
      shown: useCan('governance.settings.manage'),
    },
  ];
  const shown = links.filter((link) => link.shown);
  if (shown.length < 2) return null;
  return (
    <nav aria-label="Governance sections">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-body">
        {shown.map((link) => (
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
