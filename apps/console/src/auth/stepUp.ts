// SPDX-License-Identifier: AGPL-3.0-or-later

import { startSsoStepUp, stepUp } from '@pixel-scientists/domain/auth';
import { confirmedSession, isAppPath } from '@pixel-scientists/ui';
import type { SessionData, StepUpAnswer } from '@pixel-scientists/ui';

import { callApi } from '../api.ts';
import { refused } from './failures.ts';
import { leaveFor } from './sign-in/leave.ts';

export const stepUpFailed = 'Your password or code is not right. Check them and try again.';

export const ssoCodeNotRight =
  'Enter the current code from your authenticator app, then confirm through single sign-on.';

export const ssoNotSetUp =
  'Your account does not sign in through single sign-on here. Use your password instead.';

/** The tab's own note of the page to go back to once the provider has confirmed the person. */
export const SSO_RETURN_KEY = 'tps-sso-step-up-return';

/**
 * Re-authenticates for an action that needs a recent sign-in. A screen
 * passes this, with the session's `setSession`, as the StepUpDialog's
 * `onConfirm`, then repeats the action once the dialog has closed. The
 * session that comes back holds the new `recentAuthUntil`. In a demo tab the
 * answer is the persona, who signs in again in place of a password.
 */
export async function confirmItsYou(
  answer: StepUpAnswer,
  setSession: (session: SessionData) => void,
): Promise<void> {
  setSession(
    await confirmedSession(answer, async (credentials) => {
      try {
        return await callApi(stepUp, { body: credentials });
      } catch (error) {
        throw refused(error, stepUpFailed);
      }
    }),
  );
}

/**
 * Confirms the person through their organisation's single sign-on: keeps
 * `returnTo`, the page they are on, for this tab, and sends the browser to
 * the provider. The provider comes back to the confirmed page, which goes
 * back to `returnTo` with the session re-authenticated, so the person then
 * repeats what they were doing.
 */
export async function confirmThroughSso(
  { code }: { code: string },
  returnTo: string,
  go: (url: string) => void = leaveFor,
): Promise<void> {
  let url: string | null;
  try {
    ({ url } = await callApi(startSsoStepUp, { body: code === '' ? {} : { code } }));
  } catch (error) {
    throw refused(error, ssoCodeNotRight);
  }
  if (url === null) throw new Error(ssoNotSetUp);
  if (isAppPath(returnTo)) window.sessionStorage.setItem(SSO_RETURN_KEY, returnTo);
  go(url);
}

/** The page kept by confirmThroughSso, once, or null. Anything not an app path is dropped. */
export function takeSsoReturn(): string | null {
  const kept = window.sessionStorage.getItem(SSO_RETURN_KEY);
  window.sessionStorage.removeItem(SSO_RETURN_KEY);
  return kept !== null && isAppPath(kept) ? kept : null;
}
