// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SessionData } from '@pixel-scientists/ui';

import { SignOutButton } from './SignOutButton.tsx';

/**
 * The header's account area: who is signed in, by name or else by address,
 * and "Sign out". The two stay
 * on one line, so on a phone the header does not take a third of the first
 * screen; a long address is cut short there, with the whole of it on hover.
 */
export function AccountControls({ session }: { session: SessionData }) {
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-2">
      <p
        className="min-w-0 flex-1 basis-0 truncate text-body text-muted"
        title={session.user.email}
      >
        {session.user.name ?? session.user.email}
      </p>
      <SignOutButton />
    </div>
  );
}
