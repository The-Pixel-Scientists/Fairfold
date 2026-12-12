// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A tab that signed in as a demo persona (ADR 0051) remembers it, so the
// pages a persona lands on with no session, signed out or asked to sign in,
// can point back to the personas. Nobody in a demo has a password, so a
// sign-in form alone is a dead end there. The mark lives in session storage:
// it ends with the tab, is never sent anywhere, and no page asks the API
// whether this is a demo, so an ordinary deployment makes no extra request.

import { buttonClassName } from '../Button.tsx';

const DEMO_TAB = 'tps.demo-tab';

/** Remember that this tab signed in as a demo persona. */
export function markDemoTab(): void {
  try {
    window.sessionStorage.setItem(DEMO_TAB, '1');
  } catch {
    // Storage is off: the pages read as they do outside a demo.
  }
}

/** Whether this tab signed in as a demo persona. */
export function isDemoTab(): boolean {
  try {
    return window.sessionStorage.getItem(DEMO_TAB) === '1';
  } catch {
    return false;
  }
}

/**
 * The way back to the personas, as a button, in a tab that signed in as
 * one; nothing anywhere else. The personas are on the app's root page, which
 * is outside the funder's pages, so this is a plain link and a fresh page.
 */
export function DemoPersonasLink({ className }: { className?: string }) {
  if (!isDemoTab()) return null;
  return (
    <a href="/" className={buttonClassName('primary', className)}>
      Choose another persona
    </a>
  );
}

/** A note for the sign-in page of a demo tab: no password exists, so it says where to go. */
export function DemoSignInNote() {
  if (!isDemoTab()) return null;
  return (
    <p className="rounded-md border border-divider bg-accent-soft p-3 text-body text-ink">
      This is a demo, so nobody here has a password. <a href="/">Choose a persona</a> to sign in as
      them.
    </p>
  );
}
