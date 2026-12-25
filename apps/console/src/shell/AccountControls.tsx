// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Dialog,
  Link,
  TenantLogo,
  buttonClassName,
  cx,
  useSession,
} from '@pixel-scientists/ui';
import type { SessionData } from '@pixel-scientists/ui';
import { useEffect, useId, useRef, useState } from 'react';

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
 * The header's account area: who is signed in (by name, or by address where
 * their record has none) and what they can do about it: switch to another
 * funder (only for someone who has more than one), "Your preferences",
 * "Account security" and "Sign out". On a wide screen the name is a button that opens these as a
 * short list under it, so the header stays one row; it closes on Escape, on a
 * click elsewhere and when focus leaves it. On a phone the shell folds the
 * whole area behind its Menu button, and the links sit there in the open.
 */
export function AccountControls({ session }: { session: SessionData }) {
  const { signOut } = useSession();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // Set as the switch dialog is asked for, before it takes focus, so that move of focus does not close the list.
  const dialogUp = useRef(false);
  const others = session.memberships.filter(({ id }) => id !== session.activeMembership?.id);
  const name = session.user.name ?? session.user.email;
  const stopSwitching = () => {
    setSwitching(false);
    // After the dialog has given focus back, the list closes as usual again.
    setTimeout(() => (dialogUp.current = false), 0);
  };

  useEffect(() => {
    if (!open) return undefined;
    // A press or a move of focus anywhere outside closes the list.
    // While the switch dialog is up the list stays as it is, so the dialog can give focus back to its button.
    const outside = (event: Event) => {
      if (dialogUp.current) return;
      if (event.target instanceof Node && root.current?.contains(event.target) === false) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || dialogUp.current) return;
      setOpen(false);
      opener.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div
      ref={root}
      className="relative flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-2"
    >
      <p className="text-body md:hidden">
        <span className="text-muted [overflow-wrap:anywhere]" title={session.user.email}>
          {name}
        </span>
      </p>
      <span className="hidden min-w-0 md:block">
        <button
          ref={opener}
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          title={session.user.email}
          onClick={() => {
            setOpen((now) => !now);
          }}
          className={buttonClassName('quiet', 'max-w-56 gap-1.5')}
        >
          <span className="truncate">{name}</span>
          <span className="sr-only">, your account</span>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="none">
            <path
              d={open ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'}
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </span>
      <div
        id={listId}
        className={cx(
          'flex max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-2',
          'md:absolute md:top-full md:right-0 md:z-20 md:mt-1 md:w-64 md:flex-col md:flex-nowrap md:items-stretch md:gap-1 md:rounded-lg md:border md:border-edge md:bg-surface md:p-2 md:shadow-(--shadow-overlay)',
          !open && 'md:hidden',
        )}
      >
        {typeof session.user.name === 'string' && (
          <p className="hidden px-3 py-1 text-sm text-muted [overflow-wrap:anywhere] md:block">
            {session.user.email}
          </p>
        )}
        {others.length > 0 && (
          <Button
            variant="quiet"
            className="md:justify-start"
            onClick={() => {
              dialogUp.current = true;
              setSwitching(true);
            }}
          >
            Switch organisation
          </Button>
        )}
        <Link
          to={PREFERENCES_PATH}
          className={buttonClassName('quiet', 'md:justify-start')}
          onClick={() => {
            setOpen(false);
          }}
        >
          Your preferences
        </Link>
        <Link
          to={ACCOUNT_SECURITY_PATH}
          className={buttonClassName('quiet', 'md:justify-start')}
          onClick={() => {
            setOpen(false);
          }}
        >
          Account security
        </Link>
        <Button
          variant="quiet"
          className="md:justify-start"
          onClick={() => {
            setSignOutFailed(false);
            signOut().catch(() => {
              setSignOutFailed(true);
            });
          }}
        >
          Sign out
        </Button>
      </div>
      {signOutFailed && (
        <p role="alert" className="text-body font-medium text-danger">
          We could not sign you out. Check your connection and try again.
        </p>
      )}
      <Dialog
        open={switching}
        onOpenChange={stopSwitching}
        title="Switch organisation"
        description="Choose the organisation to work for. You will be taken to its console."
        actions={<Button onClick={stopSwitching}>Cancel</Button>}
      >
        <FunderList memberships={others} />
      </Dialog>
    </div>
  );
}
