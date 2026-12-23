// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState } from 'react';
import type { ReactNode } from 'react';

import { asProblem, Button, EmptyState } from '../index.ts';

/**
 * A tool nobody has set up yet. Someone who may change its settings can start
 * from what Fairfold suggests; anyone else is told what has to happen first.
 */
export function SetUp({
  title,
  may,
  waiting,
  start,
  onDone,
  children,
}: {
  /** What the button's step is, such as "Set recruitment up". */
  title: string;
  /** Whether the member may change the tool's settings. */
  may: boolean;
  /** What to say to a member who may not. */
  waiting: Readonly<{ title: string; words: string }>;
  start: () => Promise<unknown>;
  onDone: () => void;
  /** What Fairfold suggests, and that all of it can change. */
  children: ReactNode;
}) {
  const [problem, setProblem] = useState('');
  const [pending, setPending] = useState(false);
  if (!may) {
    return (
      <EmptyState title={waiting.title}>
        <p>{waiting.words}</p>
      </EmptyState>
    );
  }
  const begin = async () => {
    setPending(true);
    setProblem('');
    try {
      await start();
      onDone();
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? 'Something went wrong. Try again.');
      setPending(false);
    }
  };
  return (
    <EmptyState
      title={title}
      action={
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            aria-disabled={pending || undefined}
            onClick={() => {
              if (!pending) void begin();
            }}
          >
            Use the suggested set-up
          </Button>
          {problem !== '' && (
            <p role="alert" className="font-medium text-danger">
              {problem}
            </p>
          )}
        </div>
      }
    >
      {children}
    </EmptyState>
  );
}
