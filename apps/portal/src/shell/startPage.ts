// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the portal's first page is called. It has one name at a time, which
// turns on who is looking and what the organisation has open, and a link to it
// in a breadcrumb says the same (PortalBreadcrumbs, #812).

import { useSession } from '@pixel-scientists/ui';

import { useFunder } from '../funder.tsx';
import { visibleSections } from './modules.ts';

/** The name where applying is all there is to do, which is also the route's own title. */
export const APPLY = 'Apply for a grant';
const START = 'Start page';

/** The heading of the first page for whoever is looking at it. */
export function useStartPageName(): string {
  const { state } = useSession();
  const funder = useFunder();
  if (state.status === 'ready') {
    const shown = visibleSections(state.session).map(({ id }) => id);
    // Applying for a grant is one of several things to do here where another tool is on, and none
    // of them where the organisation gives no grants.
    const more =
      !shown.includes('grants') ||
      shown.some((id) => !['party', 'grants', 'forms', 'privacy'].includes(id));
    return more ? START : APPLY;
  }
  // A visitor chooses between tools under the organisation's name, unless grants are all it has open.
  if (funder?.status !== 'ready') return APPLY;
  const onlyGrants = funder.open.length > 0 && funder.open.every((id) => id === 'grants');
  return onlyGrants ? APPLY : funder.name;
}
