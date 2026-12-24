// SPDX-License-Identifier: AGPL-3.0-or-later

import { useSession } from '@pixel-scientists/ui';

/** The reader's own membership, which is what names the member who looks after a bid. */
export function useOwnId(): string | null {
  const { state } = useSession();
  return state.status === 'ready' ? (state.session.activeMembership?.id ?? null) : null;
}
