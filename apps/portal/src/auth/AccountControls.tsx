// SPDX-License-Identifier: AGPL-3.0-or-later

import { Link } from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';

import { ACCOUNT_PATH } from '../paths.ts';

import { SignOutButton } from './SignOutButton.tsx';

/**
 * The header's account area: who is signed in, by name or else by address,
 * and "Sign out". The name is the way to Your account from every page (how
 * they sign in, extra security, formats and the calendar link). The two stay
 * on one line, so on a phone the header does not take a third of the first
 * screen; a long address is cut short there, with the whole of it on hover.
 */
export function AccountControls({ session }: { session: SessionData }) {
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-2">
      <Link
        to={ACCOUNT_PATH}
        className="relative min-w-0 flex-1 basis-0 truncate text-body text-muted underline underline-offset-4 hover:text-ink"
        title={session.user.email}
      >
        <span>{session.user.name ?? session.user.email}</span>
        {/* A name alone does not say where the link goes. */}
        <span className="sr-only">: your account</span>
      </Link>
      <SignOutButton />
    </div>
  );
}
