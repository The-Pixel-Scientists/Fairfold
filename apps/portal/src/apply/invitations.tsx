// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Invitations to work on someone else's application (#242), waiting for
// whoever is signed in with the address they went to. Accepting puts the
// application in Your applications; declining clears the invitation.

import { ProblemError } from '@pixel-scientists/domain/api';
import {
  answerColleagueInvitation,
  listColleagueInvitations,
} from '@pixel-scientists/grants/contracts';
import type { ColleagueInvitation } from '@pixel-scientists/grants/contracts';
import { Button } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { callApi } from '../api.ts';
import { dateOf } from './format.ts';
import { Block } from './parts.tsx';

const notSent = 'Your answer was not sent. Check your connection and try again.';

/** The invitations waiting for the caller, or nothing when there are none or they cannot be read. */
export function Invitations({ onAccepted }: { onAccepted: () => void }) {
  const [invitations, setInvitations] = useState<readonly ColleagueInvitation[]>([]);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let current = true;
    callApi(listColleagueInvitations, {}).then(
      (list) => {
        if (current) setInvitations(list.invitations);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, []);

  async function answer(invitation: ColleagueInvitation, accept: boolean) {
    if (pending) return;
    setPending(true);
    setProblem(null);
    try {
      const list = await callApi(answerColleagueInvitation, {
        body: { invitationId: invitation.id, accept },
      });
      setInvitations(list.invitations);
      setNotice(
        accept
          ? `You are now working on ${invitation.organisation}’s application. It is in your list below.`
          : 'Invitation declined.',
      );
      if (accept) onAccepted();
    } catch (error) {
      setProblem(
        error instanceof ProblemError && error.status >= 400 && error.status < 500
          ? error.detail
          : notSent,
      );
    } finally {
      setPending(false);
    }
  }

  if (invitations.length === 0) {
    return notice === '' ? null : (
      <p role="status" className="text-body font-medium text-ink">
        {notice}
      </p>
    );
  }

  return (
    <Block title="Invitations">
      <p role="status" className="text-body font-medium text-ink empty:hidden">
        {notice}
      </p>
      {problem !== null && (
        <p role="alert" className="text-body font-medium text-danger">
          {problem}
        </p>
      )}
      <ul role="list" aria-label="Invitations" className="flex flex-col gap-4">
        {invitations.map((invitation) => (
          <li
            key={invitation.id}
            className="flex flex-col gap-4 rounded-lg border border-divider bg-surface p-5 sm:p-6"
          >
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-muted">{invitation.programme}</p>
              <h3 className="text-lg font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">
                {invitation.organisation === ''
                  ? invitation.round
                  : `${invitation.organisation}: ${invitation.round}`}
              </h3>
              <p className="text-body text-ink">
                {invitation.invitedBy ?? 'The applicant'} invited you to work on this application on{' '}
                {dateOf(invitation.invitedAt)}.{' '}
                {invitation.maySubmit
                  ? 'You will be able to submit it for the organisation too.'
                  : 'You will be able to read and change the answers, and send messages.'}
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Button
                variant="primary"
                className="w-full sm:w-auto"
                aria-disabled={pending || undefined}
                onClick={() => void answer(invitation, true)}
              >
                Accept{' '}
                <span className="sr-only">the invitation from {invitation.organisation}</span>
              </Button>
              <Button
                className="w-full sm:w-auto"
                aria-disabled={pending || undefined}
                onClick={() => void answer(invitation, false)}
              >
                Decline{' '}
                <span className="sr-only">the invitation from {invitation.organisation}</span>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Block>
  );
}
