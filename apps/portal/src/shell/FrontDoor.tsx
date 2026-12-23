// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link, useSession } from '@pixel-scientists/ui';

import { PageTitle } from '../apply/parts.tsx';
import { WhatNeedsYou } from '../apply/WhatNeedsYou.tsx';
import { standaloneLink } from '../links.ts';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import { GetReady } from '../party/GetReady.tsx';
import { SavedNotice } from '../party/Saved.tsx';
import { visibleSections } from './modules.ts';

/** What a signed-in person sees first: what is waiting for them, then a link to each tool the funder has switched on for them. */
export function FrontDoor() {
  const { state } = useSession();
  const sections = visibleSections(state.status === 'ready' ? state.session : null);
  const shown = new Set<string>(sections.map(({ id }) => id));
  // Applying for a grant is one of several things to do here where another tool is on.
  const more = sections.some(({ id }) => !['party', 'grants', 'forms', 'privacy'].includes(id));
  // A trustee who applies for nothing is not asked to get ready to apply.
  const trusteeOnly = shown.has('governance') && !shown.has('grants');
  return (
    <PageColumn>
      {more && <PageTitle title="Start page" />}
      <PageIntro title={more ? 'Start page' : 'Apply for a grant'}>
        <SavedNotice />
        <p>You are signed in. Choose where you want to go.</p>
      </PageIntro>
      {shown.has('grants') && <WhatNeedsYou />}
      <ul role="list" className="flex flex-col gap-4">
        {sections.map(({ id, label, description, path }) => (
          <li
            key={id}
            className="flex flex-col gap-1 rounded-lg border border-divider bg-surface p-5 shadow-(--shadow-raised) sm:p-6"
          >
            <Link
              to={path}
              className={`${standaloneLink} text-lg font-semibold [overflow-wrap:anywhere]`}
            >
              {label}
            </Link>
            <p className="text-body text-muted">{description}</p>
          </li>
        ))}
      </ul>
      {!trusteeOnly && <GetReady />}
    </PageColumn>
  );
}
