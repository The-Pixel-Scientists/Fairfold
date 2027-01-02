// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Keeps an application's answers saved as they change (docs/UI-REFERENCE.md,
// autosave that says so). Answers are saved a moment after the last change, when
// the page is left or hidden, and on demand. A failed save leaves the answers on
// screen and tries again. A save based on old answers is refused with a 409:
// saving stops until the person chooses to load the latest answers. Where the
// newer answers are ones this page sent, and only the reply was lost, saving goes on.
//
// What is typed and not yet saved is also kept in this window (party/drafts.ts),
// so a session that ends does not lose it, with the saved version it was typed
// on top of. Where somebody has saved since, the screen asks which answers to
// carry on with before any of this runs. A save refused because nobody is
// signed in any more reads the session again, which sends the person to sign in
// and back here, rather than telling them to check a connection that is fine.

import { ProblemError } from '@pixel-scientists/domain/api';
import type { Answers } from '@pixel-scientists/domain/forms';
import { getApplication, saveApplicationAnswers } from '@pixel-scientists/grants/contracts';
import type { Application } from '@pixel-scientists/grants/contracts';
import { useSession } from '@pixel-scientists/ui';
import type { SaveState } from '@pixel-scientists/ui';
import { useEffect, useRef, useState } from 'react';

import { callApi } from '../api.ts';
import { useDraft } from '../party/drafts.ts';
import { differentAnswers, savable } from './form.ts';
import { trackSave } from './reads.ts';

/** How long after the last change the answers are saved. */
export const SAVE_DELAY_MS = 1000;
/** How long to wait before each new try after a failed save; the last is kept. */
export const RETRY_DELAYS_MS = [3000, 10_000, 30_000];

export interface Autosave {
  /** What is on screen, saved or not. */
  answers: Answers;
  /** Called with a question's id and its new answer, or null when the person clears it. */
  change: (fieldId: string, value: unknown) => void;
  status: SaveState;
  /** The server holds newer answers than the page was built on, so nothing more is saved. */
  stale: boolean;
  /** The page opened with what was typed before, and is saving it. */
  restored: boolean;
  /** Questions whose answers cannot be saved until they are fixed. */
  held: readonly string[];
  /** Saves now. Resolves true once everything that can be saved is saved. */
  save: () => Promise<boolean>;
  /** Forgets what was typed here, before the page loads the latest answers. */
  forget: () => void;
}

/** Whether a failed save is worth trying again: the API was out of reach or too busy. */
function worthRetrying(error: unknown): boolean {
  return (
    error instanceof ProblemError &&
    (error.status === 0 || error.status === 429 || error.status >= 500)
  );
}

/** What is kept in this window for an application, with the saved version it was typed on top of. */
export const useKeptAnswers = ({ id, answers, answersVersion }: Application) =>
  useDraft<Answers>(`application:${id}`, answers, String(answersVersion));

export function useAutosave(application: Application): Autosave {
  const { id, form } = application;
  const { definition } = form;
  const draft = useKeptAnswers(application);
  const { refresh } = useSession();
  const [status, setStatus] = useState<SaveState>({
    status: 'saved',
    at: new Date(application.updatedAt),
  });
  const [stale, setStale] = useState(false);
  const [held, setHeld] = useState<readonly string[]>([]);

  const latest = useRef(draft.values);
  const saved = useRef({
    answers: savable(definition, application.answers, {}).body,
    version: application.answersVersion,
    at: new Date(application.updatedAt),
  });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const failures = useRef(0);
  /** What was sent on top of the saved version with no answer, any of which may have gone in. */
  const unanswered = useRef<readonly Answers[]>([]);
  const blocked = useRef(false);
  const closed = useRef(false);
  const queue = useRef(Promise.resolve(true));
  const { discard, follow } = draft;

  /** Goes on from the saved answers where they are this page's own, whose answer was lost (#1225). */
  async function savedHere(): Promise<boolean> {
    if (unanswered.current.length === 0) return false;
    const now = await callApi(getApplication, { params: { applicationId: id } }).catch(
      () => undefined,
    );
    if (now === undefined || now.form.id !== form.id) return false;
    const own = unanswered.current.some(
      (sent) => differentAnswers(definition, sent, now.answers).size === 0,
    );
    if (!own) return false;
    unanswered.current = [];
    saved.current = {
      answers: savable(definition, now.answers, {}).body,
      version: now.answersVersion,
      at: new Date(now.updatedAt),
    };
    follow(String(now.answersVersion));
    return true;
  }

  /** One save at a time, so each is based on the version the last one made. Never rejects. */
  async function send(): Promise<boolean> {
    if (blocked.current) return false;
    const sending = latest.current;
    const { body, held: notSaved } = savable(definition, sending, saved.current.answers);
    setHeld(notSaved);
    if (JSON.stringify(body) === JSON.stringify(saved.current.answers)) {
      setStatus({ status: 'saved', at: saved.current.at });
      // What was typed says the same as what is saved, so there is nothing to keep.
      if (notSaved.length === 0) discard();
      return true;
    }
    setStatus({ status: 'saving' });
    try {
      const result = await callApi(saveApplicationAnswers, {
        params: { applicationId: id },
        body: { basedOn: saved.current.version, answers: body },
      });
      saved.current = {
        answers: body,
        version: result.answersVersion,
        at: new Date(result.updatedAt),
      };
      failures.current = 0;
      unanswered.current = [];
      follow(String(result.answersVersion));
      // Changes made while this was on its way are still to be saved.
      if (latest.current === sending) {
        setStatus({ status: 'saved', at: saved.current.at });
        if (notSaved.length === 0) discard();
      }
      return true;
    } catch (error) {
      if (error instanceof ProblemError && error.status === 409) {
        if (await savedHere()) return send();
        blocked.current = true;
        setStale(true);
        setStatus({ status: 'idle' });
        return false;
      }
      setStatus({ status: 'failed' });
      // The session has ended. What was typed is kept in this window until they sign in again.
      if (error instanceof ProblemError && error.status === 401) {
        void refresh().catch(() => undefined);
      }
      if (error instanceof ProblemError && (error.status === 0 || error.status >= 500)) {
        unanswered.current = [...unanswered.current, body];
      }
      if (!closed.current && worthRetrying(error)) {
        const wait = RETRY_DELAYS_MS[Math.min(failures.current, RETRY_DELAYS_MS.length - 1)];
        failures.current += 1;
        timer.current = setTimeout(() => {
          void save();
        }, wait);
      }
      return false;
    }
  }

  function save(): Promise<boolean> {
    clearTimeout(timer.current);
    queue.current = queue.current.then(send);
    return trackSave(id, queue.current);
  }

  function change(fieldId: string, value: unknown) {
    const next = { ...latest.current, [fieldId]: value };
    latest.current = next;
    draft.change(next);
    if (!blocked.current) setStatus({ status: 'saving' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void save();
    }, SAVE_DELAY_MS);
  }

  // The latest save, for the listeners below, which are set up once.
  const flush = useRef(save);
  useEffect(() => {
    flush.current = save;
  });

  useEffect(() => {
    const run = flush;
    closed.current = false;
    if (draft.restored) void run.current();
    function saveWhenHidden() {
      if (document.visibilityState === 'hidden') void run.current();
    }
    function saveWhenOnline() {
      void run.current();
    }
    document.addEventListener('visibilitychange', saveWhenHidden);
    window.addEventListener('online', saveWhenOnline);
    return () => {
      document.removeEventListener('visibilitychange', saveWhenHidden);
      window.removeEventListener('online', saveWhenOnline);
      closed.current = true;
      void run.current();
    };
  }, [draft.restored]);

  return {
    answers: draft.values,
    change,
    status,
    stale,
    restored: draft.restored,
    held,
    save,
    forget: discard,
  };
}
