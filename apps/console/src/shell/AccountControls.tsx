// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Dialog,
  Link,
  TenantLogo,
  buttonClassName,
  useSession,
} from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import { useState } from 'react';

import { PREFERENCES_PATH } from '../account/preferences/paths.ts';
import { ACCOUNT_SECURITY_PATH } from '../account/security/paths.ts';
import { useTenantLook } from '../platform/settings/look.tsx';
import { useTenantSlug } from '../tenant.ts';
import { FunderList } from './FunderList.tsx';

/**
 * The funder's logo, or its name when it has none. It stays in the header on
 * a phone, where the account area folds behind the Menu button.
 */
export function FunderMark({ session }: { session: SessionData }) {
  const slug = useTenantSlug();
  const { tenant, version } = useTenantLook();
  return (
    <TenantLogo
      slug={slug}
      name={tenant?.name ?? session.activeMembership?.tenant.name ?? slug}
      hasLogo={tenant?.theme.hasLogo ?? false}
      version={version}
    />
  );
}

/**
 * The header's account area: who is signed in (by
 * name, or by address where their record has none), a
 * way to switch to another funder (only for someone who has more than one)
 * and "Sign out".
 */
export function AccountControls({ session }: { session: SessionData }) {
  const { signOut } = useSession();
  const [switching, setSwitching] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const others = session.memberships.filter(({ id }) => id !== session.activeMembership?.id);

  return (
    <>
      <p className="text-body">
        <span className="text-muted [overflow-wrap:anywhere]" title={session.user.email}>
          {session.user.name ?? session.user.email}
        </span>
      </p>
      {others.length > 0 && (
        <Button
          variant="quiet"
          onClick={() => {
            setSwitching(true);
          }}
        >
          Switch funder
        </Button>
      )}
      <Link to={PREFERENCES_PATH} className={buttonClassName('quiet')}>
        Your preferences
      </Link>
      <Link to={ACCOUNT_SECURITY_PATH} className={buttonClassName('quiet')}>
        Account security
      </Link>
      <Button
        variant="quiet"
        onClick={() => {
          setSignOutFailed(false);
          signOut().catch(() => {
            setSignOutFailed(true);
          });
        }}
      >
        Sign out
      </Button>
      {signOutFailed && (
        <p role="alert" className="text-body font-medium text-danger">
          We could not sign you out. Check your connection and try again.
        </p>
      )}
      <Dialog
        open={switching}
        onOpenChange={setSwitching}
        title="Switch funder"
        description="Choose the funder to work for. You will be taken to its console."
      >
        <FunderList memberships={others} />
      </Dialog>
    </>
  );
}
