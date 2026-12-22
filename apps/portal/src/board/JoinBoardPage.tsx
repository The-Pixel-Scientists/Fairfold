// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where the emailed invitation opens (#394, ADR 0069). The link's token is
// kept in memory only, so someone who still has to sign in or make an
// account opens the link again afterwards, and is told so.

import { ProblemError } from '@pixel-scientists/domain/api';
import { joinBoard } from '@pixel-scientists/governance/contracts';
import { Button, buttonClassName, Link, useNavigate, useSession } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { callApi } from '../api.ts';
import { Screen } from '../auth/Screen.tsx';
import { SignOutButton } from '../auth/SignOutButton.tsx';
import { useFragmentToken } from '../auth/useFragmentToken.ts';
import { useFunderName } from '../funder.tsx';
import { PageColumn, PageIntro } from '../PageColumn.tsx';
import { boardModule, isVisible } from '../shell/modules.ts';
import { HOME_PATH, SIGN_IN_PATH, SIGN_UP_PATH } from '../paths.ts';
import { BOARD_PATH } from './paths.ts';

const NOT_JOINED = 'We could not open your board pages. Check that you are online, then try again.';

function Join({
  token,
  email,
  inside,
}: {
  token: string | null;
  email: string;
  /** Whether the person can already open the board pages. */
  inside: boolean;
}) {
  const { reload } = useSession();
  const navigate = useNavigate();
  const funder = useFunderName() ?? 'the funder';
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  const [joined, setJoined] = useState(false);
  // The session has to be read again before the board pages open: joining adds to what the person may do.
  useEffect(() => {
    if (!joined) return;
    reload();
    navigate(BOARD_PATH, { replace: true });
  }, [joined, reload, navigate]);

  async function join(given: string) {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      await callApi(joinBoard, { body: { token: given } });
      setJoined(true);
    } catch (error) {
      setProblem(error instanceof ProblemError && error.status < 500 ? error.detail : NOT_JOINED);
      setPending(false);
    }
  }

  if (token === null && inside) {
    return (
      <PageColumn>
        <PageIntro title="You already have your board pages">
          <p>There is nothing more to do here.</p>
        </PageIntro>
        <div>
          <Link to={BOARD_PATH} className={buttonClassName('primary', 'w-full sm:w-auto')}>
            Go to your board
          </Link>
        </div>
      </PageColumn>
    );
  }
  if (token === null) {
    return (
      <PageColumn>
        <PageIntro title="Open the link in your email">
          <p>
            You are signed in. Now open the link in your invitation once more, and we will take you
            to your board pages.
          </p>
          <p>
            A link works once and lasts 14 days. If yours has run out, ask {funder} to invite you
            again.
          </p>
        </PageIntro>
        <div>
          <Link to={HOME_PATH} className={buttonClassName('secondary', 'w-full sm:w-auto')}>
            Go to your home page
          </Link>
        </div>
      </PageColumn>
    );
  }
  return (
    <PageColumn>
      <PageIntro title="Join your board pages">
        <p>
          {funder} has invited you to read your meeting packs, minutes and decisions here, and to
          keep your interests up to date.
        </p>
        <p>
          You are signed in as <strong className="[overflow-wrap:anywhere]">{email}</strong>. Your
          invitation will belong to this account.
        </p>
      </PageIntro>
      <p role="alert" className="text-body font-medium text-danger empty:hidden">
        {problem}
      </p>
      <div className="flex flex-col items-start gap-3">
        <Button
          variant="primary"
          className="w-full sm:w-auto"
          aria-disabled={pending || undefined}
          onClick={() => {
            void join(token);
          }}
        >
          Join with this account
        </Button>
        <SignOutButton />
      </div>
    </PageColumn>
  );
}

function SignInFirst() {
  const funder = useFunderName() ?? 'the funder';
  return (
    <PageColumn>
      <PageIntro title="Join your board pages">
        <p>
          {funder} has invited you to read your meeting packs, minutes and decisions here. You need
          an account first.
        </p>
        <p>
          Sign in or create an account with your email address. Then open the link in your
          invitation once more.
        </p>
      </PageIntro>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Link to={SIGN_UP_PATH} className={buttonClassName('primary', 'w-full sm:w-auto')}>
          Create an account
        </Link>
        <Link to={SIGN_IN_PATH} className={buttonClassName('secondary', 'w-full sm:w-auto')}>
          Sign in
        </Link>
      </div>
    </PageColumn>
  );
}

export default function JoinBoardPage() {
  const token = useFragmentToken();
  const { state } = useSession();
  return (
    <Screen kind="open">
      {state.status === 'ready' ? (
        <Join
          token={token}
          email={state.session.user.email}
          inside={isVisible(state.session, boardModule)}
        />
      ) : (
        <SignInFirst />
      )}
    </Screen>
  );
}
