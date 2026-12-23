// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';
import type { ReactNode } from 'react';

import { asProblem } from '../auth/problems.ts';
import type { StepUp } from './useStepUp.tsx';

export interface Action {
  /**
   * Runs an action from a button, asking the member to confirm it is them
   * where the API needs that. `done` takes the answer and gives the words to
   * announce. Nothing happens if they cancel the confirmation.
   */
  run: <T>(action: () => Promise<T>, done: (value: T) => string) => Promise<void>;
  /** Announces what a form on the page has just done, and clears any problem. */
  say: (notice: string) => void;
  /** Put this near the top of the page: what the last action did, and what went wrong. */
  said: ReactNode;
}

/** For the buttons on a page: what the last one did is read out politely, and what went wrong at once. */
export function useAction(stepUp?: Pick<StepUp, 'run'>): Action {
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  async function run<T>(action: () => Promise<T>, done: (value: T) => string) {
    setProblem('');
    setNotice('');
    try {
      const value = stepUp === undefined ? await action() : await stepUp.run(action);
      if (value !== null) setNotice(done(value));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  return {
    run,
    say(words) {
      setProblem('');
      setNotice(words);
    },
    said: (
      <>
        <p role="status" className="text-body text-ink empty:hidden">
          {notice}
        </p>
        {problem !== '' && (
          <p role="alert" className="text-body font-medium text-danger">
            {problem}
          </p>
        )}
      </>
    ),
  };
}
