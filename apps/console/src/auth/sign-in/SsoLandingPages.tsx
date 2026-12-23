// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  Button,
  Link,
  LoadingState,
  PageHeading,
  useLocation,
  useNavigate,
  useSearch,
  useSession,
} from '@pixel-scientists/ui';
import type { SearchSchema } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { AuthFrame } from '../AuthFrame.tsx';
import { redirectFor, usePageSearch } from '../redirects.ts';
import { takeSsoReturn } from '../stepUp.ts';

const reasons: Record<string, string> = {
  expired: 'The sign-in took too long to finish. Try again.',
  not_started_here:
    "Start from this service's sign-in page. Signing in from a tile or link at your organisation does not work here.",
  mfa_required:
    'Your organisation did not confirm multi-factor authentication. Try again or ask your administrator.',
  not_invited:
    'You are not on the team yet. Ask an administrator to invite you, then sign in through your organisation again.',
  foreign_domain:
    'Your organisation signed you in with an email address this funder has not set up for single sign-on. Sign in with your password, or ask your administrator.',
  email_missing:
    'Your organisation did not share a confirmed email address. Ask your administrator to send the email claim.',
  provider_refused: "Your organisation's sign-in did not finish. Try again in a few minutes.",
  not_active: 'This account is not active. Ask your administrator.',
  not_you:
    'Your organisation signed in someone other than you. Sign out of your organisation, then try again as yourself.',
};

export const defaultReason =
  "Your organisation's sign-in did not confirm your identity. Try again or ask your administrator.";

/** The words for a reason code from the server. A code this page does not know gets the general words. */
export function reasonText(code: string | null): string {
  return (code !== null && reasons[code]) || defaultReason;
}

const reasonSearch: SearchSchema<{ reason: string | null }> = {
  safeParse(input) {
    const { reason } = input as Record<string, string | string[] | undefined>;
    return { success: true, data: { reason: typeof reason === 'string' ? reason : null } };
  },
};

/** The page a refused single sign-on lands on: what happened, and the way back to sign in. */
export function SsoFailedPage() {
  const result = useSearch(reasonSearch);
  return (
    <AuthFrame>
      <PageHeading>Single sign-on did not work</PageHeading>
      <p role="alert" className="text-body">
        {reasonText(result.success ? result.data.reason : null)}
      </p>
      <p className="text-body">
        <Link to="/sign-in">Back to sign in</Link>
      </p>
    </AuthFrame>
  );
}

/** Where a completed sign-in lands: wait for the session, then go on to where the person was headed. */
export function SsoSigningInPage() {
  const { state, reload } = useSession();
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { next } = usePageSearch();
  const destination = redirectFor('account', state, `${pathname}${search}`, next);

  useEffect(() => {
    if (state.status === 'signed-out') navigate('/sign-in/sso/failed', { replace: true });
    else if (destination !== null) navigate(destination, { replace: true });
  }, [state.status, destination, navigate]);

  if (state.status === 'failed') {
    return (
      <AuthFrame>
        <PageHeading>We could not check your session</PageHeading>
        <p className="text-body text-muted">Check your connection, then try again.</p>
        <div>
          <Button variant="primary" onClick={reload}>
            Try again
          </Button>
        </div>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame>
      <PageHeading>Signing you in</PageHeading>
      <LoadingState label="Signing you in" />
    </AuthFrame>
  );
}

/**
 * Where a step-up through single sign-on lands, with the session now
 * confirmed: back to the page the person left, kept by this tab, or home.
 */
export function SsoConfirmedPage() {
  const { state, reload } = useSession();
  const navigate = useNavigate();
  const [back] = useState(takeSsoReturn);

  useEffect(() => {
    if (state.status === 'signed-out') navigate('/sign-in', { replace: true });
    else if (state.status === 'ready') navigate(back ?? '/', { replace: true });
  }, [state.status, back, navigate]);

  if (state.status === 'failed') {
    return (
      <AuthFrame>
        <PageHeading>We could not check your session</PageHeading>
        <p className="text-body text-muted">Check your connection, then try again.</p>
        <div>
          <Button variant="primary" onClick={reload}>
            Try again
          </Button>
        </div>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame>
      <PageHeading>Taking you back</PageHeading>
      <LoadingState label="Taking you back" />
    </AuthFrame>
  );
}
