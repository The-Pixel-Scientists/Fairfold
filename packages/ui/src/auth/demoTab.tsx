// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A tab on a hosted demo (ADR 0051) remembers it, so the pages for someone
// with no session, signed out or asked to sign in, can point to the personas.
// Nobody in a demo has a password, so a sign-in form alone is a dead end
// there. A tab learns it by signing in as a persona, or from the funder's
// public look, which says so on a demo alone: a link straight to a sign-in
// page never passes the personas. The mark lives in session storage: it ends
// with the tab and is never sent anywhere.

import { useSyncExternalStore } from 'react';

import { buttonLook } from '../Button.tsx';

const DEMO_TAB = 'tps.demo-tab';

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Remember that this tab is on a demo. */
export function markDemoTab(): void {
  try {
    window.sessionStorage.setItem(DEMO_TAB, '1');
  } catch {
    // Storage is off: the pages read as they do outside a demo.
  }
  for (const listener of listeners) listener();
}

/** Whether this tab is on a demo. */
export function isDemoTab(): boolean {
  try {
    return window.sessionStorage.getItem(DEMO_TAB) === '1';
  } catch {
    return false;
  }
}

/** Whether this tab is on a demo, for a page: it is drawn again when the tab learns that it is. */
export function useDemoTab(): boolean {
  return useSyncExternalStore(subscribe, isDemoTab);
}

/**
 * The way to the personas, as a button, on a demo; nothing anywhere else. The personas are on the app's root page, which
 * is outside the funder's pages, so this is a plain link and a fresh page.
 */
export function DemoPersonasLink({
  className,
  children = 'Choose another persona',
}: {
  className?: string;
  children?: string;
}) {
  if (!useDemoTab()) return null;
  return (
    <a href="/" {...buttonLook('primary', className)}>
      {children}
    </a>
  );
}

/** A note for the sign-in and sign-up pages of a demo: no password exists, so it says where to go. */
export function DemoSignInNote({ signUp = false }: { signUp?: boolean }) {
  if (!useDemoTab()) return null;
  return (
    <p className="rounded-md border border-divider bg-accent-soft p-3 text-body text-ink">
      {signUp
        ? 'This is a demo, so nobody makes an account here.'
        : 'This is a demo, so nobody here has a password.'}{' '}
      <a href="/">Choose a persona</a> to sign in as them.
    </p>
  );
}
