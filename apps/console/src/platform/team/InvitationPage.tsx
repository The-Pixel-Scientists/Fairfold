// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where an invitation's emailed link lands (ADR 0010). The token is in the
// address after `#token=`: the page reads it once, keeps it in memory only,
// and takes it out of the address bar. Signed out, it sends the person to
// create an account or sign in in a new tab, and keeps the token here: when
// they come back to this tab it reads the session again, and once they are
// signed in, one button spends it. The token is never stored, so a closed
// tab means opening the link again.
//
// An invitation is accepted in a session of its own organisation, which the
// address names. Somebody signed in at another is told so and offered to sign
// out, and somebody already in the team is led to it (#1200). The server
// refuses every other token alike, so the page then says what can be wrong.

import { ProblemError } from '@pixel-scientists/domain/api';
import { acceptInvitation, tokenSchema } from '@pixel-scientists/domain/auth';
import {
  Button,
  ErrorSummary,
  Link,
  LoadingState,
  PageHeading,
  buttonClassName,
  useNavigate,
  useSession,
  useSubmit,
} from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../../api.ts';
import { AuthFrame } from '../../auth/AuthFrame.tsx';
import { SessionFailed } from '../../auth/SessionFailed.tsx';
import { useFragmentToken } from '../../auth/useFragmentToken.ts';
import { FunderList } from '../../shell/FunderList.tsx';
import { useTenantSlug } from '../../tenant.ts';
import { useTenantLook } from '../settings/look.tsx';

const again =
  'Keep this tab open: come back to it when you have finished, and you can accept here. If you close it, open the link in your invitation email again.';

/** Reads the session again whenever the person comes back to this tab. */
function useReadOnReturn(reload: () => void, waiting: boolean) {
  useEffect(() => {
    if (!waiting) return undefined;
    const back = () => {
      if (document.visibilityState === 'visible') reload();
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [reload, waiting]);
}

/** Takes focus when it appears, so what happened is announced where the Accept button was. */
function Outcome({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <>
      <PageHeading ref={heading}>{title}</PageHeading>
      {children}
    </>
  );
}

/** A link with no token in it, or one cut short. */
function NotValid() {
  return (
    <Outcome title="This invitation link is not valid">
      <p className="text-body text-muted">
        Part of the address is missing. Open the link in your invitation email again. If it still
        does not work, ask the person who invited you for a new invitation.
      </p>
    </Outcome>
  );
}

function SignOut({ primary = false }: { primary?: boolean }) {
  const { signOut } = useSession();
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant={primary ? 'primary' : 'secondary'}
        onClick={() => {
          void signOut().catch(() => undefined);
        }}
      >
        Sign out
      </Button>
    </div>
  );
}

const Strong = ({ children }: { children: ReactNode }) => (
  <strong className="font-medium text-ink">{children}</strong>
);

/** The server says no more than that it was refused, so this says each thing it can be. */
function Refused({ email, team }: { email: string; team: string }) {
  return (
    <Outcome title="You cannot accept this invitation">
      <p className="text-body text-muted">
        You are signed in as <Strong>{email}</Strong>. An invitation works only for the address it
        was sent to, and only when you sign in at {team}. If either is different, sign out, then
        sign in from this page.
      </p>
      <p className="text-body text-muted">
        If both are right, the invitation has run out, was cancelled or has been used. Ask the
        person who invited you for a new one.
      </p>
      <SignOut />
    </Outcome>
  );
}

function Accept({ token, onRefused }: { token: string; onRefused: () => void }) {
  const { state, setSession, signOut } = useSession();
  const navigate = useNavigate();
  const form = useSubmit(['token'], async () => {
    try {
      setSession(await callApi(acceptInvitation, { body: { token } }));
    } catch (error) {
      // Whatever the reason, the server answers a refused token the same way.
      if (error instanceof ProblemError && error.status === 404) {
        onRefused();
        return;
      }
      throw error;
    }
    navigate('/');
  });
  const email = state.status === 'ready' ? state.session.user.email : '';

  return (
    <>
      <PageHeading>Accept your invitation</PageHeading>
      <p className="text-body text-muted">
        You are signed in as <strong className="font-medium text-ink">{email}</strong>. Accept the
        invitation to join the team and open the console.
      </p>
      <form noValidate onSubmit={form.onSubmit} className="flex flex-col gap-4">
        <ErrorSummary key={form.attempt} errors={form.errors} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" aria-disabled={form.pending || undefined}>
            Accept invitation
          </Button>
          <Button
            onClick={() => {
              void signOut();
            }}
          >
            Sign out
          </Button>
        </div>
      </form>
      <p className="text-body text-muted">
        Is this not the address the invitation was sent to? Sign out, then sign in with that one.
      </p>
    </>
  );
}

const newTab = (
  <>
    {' '}
    <span className="sr-only">(opens in a new tab)</span>
  </>
);

function Invitation({ token }: { token: string | null }) {
  const { state, reload } = useSession();
  const { tenant } = useTenantLook();
  const [refused, setRefused] = useState(false);
  const signedIn = state.status === 'ready' && state.session.mfa === 'complete';
  useReadOnReturn(reload, state.status !== 'loading' && !signedIn);

  const slug = useTenantSlug();
  const team = tenant?.name ?? slug;
  // Signing out starts again, with the same link.
  if (refused && state.status === 'signed-out') setRefused(false);

  if (token === null || !tokenSchema.safeParse(token).success) return <NotValid />;

  if (state.status === 'loading') {
    return (
      <>
        <PageHeading>Checking your session</PageHeading>
        <LoadingState label="Loading" />
      </>
    );
  }
  if (state.status === 'failed') {
    return <SessionFailed busy={state.busy} onRetry={reload} />;
  }
  if (state.status === 'ready' && state.session.mfa === 'complete') {
    const { user, activeMembership, memberships } = state.session;
    const joined = memberships.find((membership) => membership.tenant.slug === slug);
    if (joined !== undefined) {
      return (
        <Outcome title={`You are in the ${joined.tenant.name} team`}>
          <p className="text-body text-muted">
            You have already joined, so there is nothing left to accept.
          </p>
          {joined.id === activeMembership?.id ? (
            <div className="flex flex-wrap gap-2">
              <Link to="/" className={buttonClassName('primary')}>
                Open the console
              </Link>
            </div>
          ) : (
            <FunderList memberships={[joined]} />
          )}
        </Outcome>
      );
    }
    if (activeMembership !== null) {
      return (
        <>
          <PageHeading>Join {team}</PageHeading>
          <p className="text-body text-muted">
            This invitation is to join <Strong>{team}</Strong>, and you are signed in at{' '}
            <Strong>{activeMembership.tenant.name}</Strong> as <Strong>{user.email}</Strong>. To
            accept it, sign out, then sign in from this page with the address the invitation was
            sent to.
          </p>
          <SignOut primary />
        </>
      );
    }
    if (refused) return <Refused email={user.email} team={team} />;
    return (
      <Accept
        token={token}
        onRefused={() => {
          setRefused(true);
        }}
      />
    );
  }

  const links =
    state.status === 'ready' ? (
      <Link
        to={state.session.mfa === 'enrol' ? '/set-up-authenticator' : '/enter-code'}
        target="_blank"
        rel="noopener"
        className={buttonClassName('primary')}
      >
        {state.session.mfa === 'enrol' ? 'Set up your authenticator app' : 'Enter your code'}
        {newTab}
      </Link>
    ) : (
      <>
        <Link to="/sign-up" target="_blank" rel="noopener" className={buttonClassName('primary')}>
          Create an account{newTab}
        </Link>
        <Link to="/sign-in" target="_blank" rel="noopener" className={buttonClassName()}>
          Sign in{newTab}
        </Link>
      </>
    );

  return (
    <>
      <PageHeading>Join {tenant?.name ?? 'the team'}</PageHeading>
      <p className="text-body text-muted">
        {state.status === 'ready'
          ? 'You need to finish signing in, in a new tab, before you can accept.'
          : 'Before you can accept, create an account or sign in, in a new tab. Use the email address the invitation was sent to.'}{' '}
        {again}
      </p>
      <div className="flex flex-wrap gap-2">{links}</div>
    </>
  );
}

export default function InvitationPage() {
  const token = useFragmentToken();
  return (
    <AuthFrame>
      <Invitation key={token} token={token} />
    </AuthFrame>
  );
}
