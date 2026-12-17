// SPDX-License-Identifier: AGPL-3.0-or-later

import { ProblemError } from '@pixel-scientists/domain/api';
import { stepUp, stepUpWithPassword } from '@pixel-scientists/domain/auth';
import { confirmedSession, StepUpDialog, useSession } from '@pixel-scientists/ui';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { callApi } from '../api.ts';
import { refused } from '../auth/failures.ts';

/** The API's words when an action needs a recent sign-in. */
export const STEP_UP_NEEDED = 'Confirm it is you again, then try again.';

export const stepUpFailed = 'Your password or code is not right. Check them and try again.';
export const passwordNotRight = 'That password is not right. Check it and try again.';

const needsStepUp = (error: unknown): boolean =>
  error instanceof ProblemError && error.status === 403 && error.detail === STEP_UP_NEEDED;

export interface StepUp {
  /**
   * Runs the action. If the API says it needs a recent sign-in, asks the
   * applicant to confirm it is them and runs it once more. Gives `null` when
   * they cancel instead. Any other failure, or a second refusal, is thrown.
   */
  run: <T>(action: () => Promise<T>) => Promise<T | null>;
  /** Put this in the page. */
  dialog: ReactNode;
}

/**
 * Step-up for an applicant: the password and a code once they have an
 * authenticator app, the password alone before (ADR 0010).
 */
export function useStepUp(): StepUp {
  const { state, setSession } = useSession();
  const [answer, setAnswer] = useState<((confirmed: boolean) => void) | null>(null);
  const confirmed = useRef(false);
  const withCode = state.status === 'ready' && state.session.mfa === 'complete';

  const ask = () =>
    new Promise<boolean>((resolve) => {
      confirmed.current = false;
      setAnswer(() => resolve);
    });

  async function run<T>(action: () => Promise<T>): Promise<T | null> {
    try {
      return await action();
    } catch (error) {
      if (!needsStepUp(error)) throw error;
    }
    return (await ask()) ? action() : null;
  }

  const dialog = (
    <StepUpDialog
      open={answer !== null}
      withCode={withCode}
      onOpenChange={(open) => {
        if (open) return;
        answer?.(confirmed.current);
        setAnswer(null);
      }}
      onConfirm={async (reply) => {
        setSession(
          await confirmedSession(reply, async ({ password, code }) => {
            try {
              return withCode
                ? await callApi(stepUp, { body: { password, code } })
                : await callApi(stepUpWithPassword, { body: { password } });
            } catch (error) {
              throw refused(error, withCode ? stepUpFailed : passwordNotRight);
            }
          }),
        );
        confirmed.current = true;
      }}
    />
  );

  return { run, dialog };
}
