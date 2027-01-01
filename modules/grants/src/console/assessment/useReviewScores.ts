// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reviewer's scores while they work: held on the page, and saved to the
// server a moment after each change. One save runs at a time, and a change
// made during one is saved when it ends, so the server always ends up with
// the latest entries. A failed save is tried again on the next change, or
// when the reviewer asks. Where the same review was saved somewhere else
// since, only their asking replaces it, never the next key they press.

import { asProblem, type SaveState } from '@pixel-scientists/ui';
import { hasChanged } from '@pixel-scientists/ui/tool';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { Criterion, ReviewQuestion } from '../../contracts/index.ts';
import { saveScores } from './loaders.ts';
import { toInput } from './scoring.ts';
import type { Entries, Entry } from './scoring.ts';

const NO_QUESTIONS: readonly ReviewQuestion[] = [];

/** How long after the last change the scores are saved. */
export const SAVE_DELAY = 800;

type Saved = 'held' | 'failed' | 'changed';

export interface ReviewScores {
  entries: Entries;
  save: SaveState;
  /** Why the server will not take them until the page is read again, in its words. Null while it will. */
  refused: string | null;
  /** Whether that is because the review was saved somewhere else since, so saving again replaces it. */
  changed: boolean;
  /** Whether the server's rubric has changed since the page was read. Everything typed is still saved. */
  outOfDate: boolean;
  /** Whether what is on the page differs from what the server holds. */
  unsaved: boolean;
  change: (criterionId: string, entry: Entry) => void;
  /** Saves now, and says whether the server holds every change, or that it was changed somewhere else. */
  saveNow: () => Promise<Saved>;
}

export function useReviewScores(
  assignmentId: string,
  criteria: readonly Criterion[],
  initial: Entries,
  questions: readonly ReviewQuestion[] = NO_QUESTIONS,
  /** The mark of the rubric on the page, so the server can tell when it is out of date. */
  rubric?: string,
  /** When the scores on the page were last saved (ADR 0089). */
  updatedAt?: string,
): ReviewScores {
  const bodyOf = useCallback(
    (entries: Entries) => JSON.stringify(toInput(criteria, entries, questions)),
    [criteria, questions],
  );
  const [entries, setEntries] = useState(initial);
  const [save, setSave] = useState<SaveState>({ status: 'idle' });
  const [refused, setRefused] = useState<string | null>(null);
  const [outOfDate, setOutOfDate] = useState(false);
  const [held, setHeld] = useState(() => bodyOf(initial));
  const latest = useRef(entries);
  const heldBody = useRef(held);
  const timer = useRef<number | undefined>(undefined);
  /** Saves wait their turn, so only one is on its way at a time. */
  const queue = useRef<Promise<Saved>>(Promise.resolve('held'));
  const openedAt = useRef(updatedAt);
  /** Whether saving waits for the reviewer to ask. */
  const waiting = useRef(false);
  const [changed, setChanged] = useState(false);

  const saveNow = useCallback((): Promise<Saved> => {
    window.clearTimeout(timer.current);
    const next = queue.current.then(async () => {
      const body = bodyOf(latest.current);
      if (body === heldBody.current) return 'held';
      setSave({ status: 'saving' });
      try {
        const now = await saveScores(
          assignmentId,
          {
            ...toInput(criteria, latest.current, questions),
            ...(rubric === undefined ? {} : { rubric }),
          },
          openedAt.current === undefined ? {} : { openedAt: openedAt.current },
        );
        openedAt.current = now.updatedAt;
        setOutOfDate(now.rubric !== undefined && rubric !== undefined && now.rubric !== rubric);
      } catch (error) {
        const problem = asProblem(error);
        setRefused(problem?.status === 409 ? problem.detail : null);
        setSave({ status: 'failed' });
        waiting.current = hasChanged(error);
        setChanged(waiting.current);
        if (!waiting.current) return 'failed';
        // They have been told, so the next save they ask for goes through.
        openedAt.current = undefined;
        return 'changed';
      }
      waiting.current = false;
      setChanged(false);
      setRefused(null);
      heldBody.current = body;
      setHeld(body);
      // A change made while this was saving is saved when the next in the queue runs.
      if (bodyOf(latest.current) === body) setSave({ status: 'saved', at: new Date() });
      return 'held';
    });
    queue.current = next;
    return next;
  }, [assignmentId, criteria, questions, rubric, bodyOf]);

  const change = useCallback(
    (criterionId: string, entry: Entry) => {
      const next = { ...latest.current, [criterionId]: entry };
      latest.current = next;
      setEntries(next);
      window.clearTimeout(timer.current);
      if (waiting.current) return;
      timer.current = window.setTimeout(() => {
        void saveNow();
      }, SAVE_DELAY);
    },
    [saveNow],
  );

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  return {
    entries,
    save,
    refused,
    changed,
    outOfDate,
    unsaved: bodyOf(entries) !== held,
    change,
    saveNow,
  };
}
