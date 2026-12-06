// SPDX-License-Identifier: AGPL-3.0-or-later

import { asProblem } from '@pixel-scientists/ui';
import { useState } from 'react';

import type { StepUp } from './useStepUp.tsx';

export interface Action {
  /** What went wrong with the last action, in the API's words, or nothing. */
  problem: string;
  /** What the last action did, to be read out, or nothing. */
  notice: string;
  /**
   * Runs an action from a button, asking the member to confirm it is them
   * where the API needs that. `done` takes the answer and gives the words to
   * announce. Nothing happens if they cancel the confirmation.
   */
  run: <T>(action: () => Promise<T>, done: (value: T) => string) => Promise<void>;
  /** Announces what a form on the page has just done, and clears any problem. */
  say: (notice: string) => void;
}

export function useAction(stepUp: StepUp): Action {
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  async function run<T>(action: () => Promise<T>, done: (value: T) => string) {
    setProblem('');
    setNotice('');
    try {
      const value = await stepUp.run(action);
      if (value !== null) setNotice(done(value));
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
    }
  }
  function say(words: string) {
    setProblem('');
    setNotice(words);
  }
  return { problem, notice, run, say };
}
