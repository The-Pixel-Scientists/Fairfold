// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useCan } from '@pixel-scientists/ui';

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

export type Section =
  'overview' | 'profile' | 'documents' | 'shares' | 'funders' | 'kinds' | 'requests' | 'templates';

/**
 * The tool's pages: the organisation's own first, then the ones for asking
 * others, each only for members who may use it. A page for one record passes
 * no `current`, as it is none of the lists.
 */
export function SectionNav({ current }: { current?: Section }) {
  const own = useCan('passport.profile.read');
  const received = useCan('passport.received.read');
  const links: readonly { section: Section; label: string; to: string; shown: boolean }[] = [
    { section: 'overview', label: 'Overview', to: PASSPORT_PATH, shown: own || received },
    { section: 'profile', label: 'Our profile', to: PROFILE_PATH, shown: own },
    { section: 'documents', label: 'Documents', to: DOCUMENTS_PATH, shown: own },
    { section: 'shares', label: 'Shares', to: SHARES_PATH, shown: own },
    { section: 'funders', label: 'Funders', to: FUNDERS_PATH, shown: own },
    {
      section: 'kinds',
      label: 'Kinds of document',
      to: KINDS_PATH,
      shown: useCan('passport.settings.manage'),
    },
    { section: 'requests', label: 'Profiles we asked for', to: REQUESTS_PATH, shown: received },
    {
      section: 'templates',
      label: 'Question sets',
      to: TEMPLATES_PATH,
      shown: useCan('passport.requests.manage'),
    },
  ];
  const shown = links.filter((link) => link.shown);
  if (shown.length < 2) return null;
  return (
    <nav aria-label="Organisation Profile sections">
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
