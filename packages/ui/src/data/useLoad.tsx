// SPDX-License-Identifier: AGPL-3.0-or-later

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { asProblem } from '../auth/problems.ts';
import { Button } from '../Button.tsx';
import { DialogClose } from '../dialog/DialogClose.tsx';
import { EmptyState } from '../EmptyState.tsx';
import { LoadingState } from '../LoadingState.tsx';

export type Loaded<T> =
  { status: 'loading' } | { status: 'failed'; message: string } | { status: 'ready'; value: T };

export interface UseLoad<T> {
  state: Loaded<T>;
  /** Reads it again from the start, showing the loading state. */
  retry: () => void;
  /** Reads it again behind what is shown, for after a change. Where that fails, what is shown stays. */
  refresh: () => void;
}

const UNEXPECTED = 'Something went wrong. Try again.';

/**
 * Reads something from the API when the page opens: loading, then the value
 * or the words for why it did not come. A failed API call carries its own
 * words. Define `load` once, outside any component, and give it the `key`
 * (such as an id) it reads by; the value is read again only when either changes.
 * The key is compared by identity, so an object key must be memoised (useMemo):
 * a new object on each render reads again on each render, without end.
 */
export function useLoad<T>(load: () => Promise<T>): UseLoad<T>;
export function useLoad<T, K>(load: (key: K) => Promise<T>, key: K): UseLoad<T>;
export function useLoad<T, K>(load: (key?: K) => Promise<T>, key?: K): UseLoad<T> {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const quiet = useRef(false);

  useEffect(() => {
    let current = true;
    const keepShown = quiet.current;
    quiet.current = false;
    load(key).then(
      (value) => {
        if (current) setState({ status: 'ready', value });
      },
      (error: unknown) => {
        if (!current) return;
        const message = asProblem(error)?.detail ?? UNEXPECTED;
        setState((now) =>
          keepShown && now.status === 'ready' ? now : { status: 'failed', message },
        );
      },
    );
    return () => {
      current = false;
    };
  }, [load, key, attempt]);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((count) => count + 1);
  }, []);

  const refresh = useCallback(() => {
    quiet.current = true;
    setAttempt((count) => count + 1);
  }, []);

  return { state, retry, refresh };
}

export interface WhenLoadedProps<T> {
  state: Loaded<T>;
  /** Says what is loading, such as "Loading programmes". */
  label: string;
  retry: () => void;
  /** The page once it is ready. */
  children: (value: T) => ReactNode;
}

/** Shows what useLoad has: the loading state, why it failed with a way to try again, or the page. */
export function WhenLoaded<T>({ state, label, retry, children }: WhenLoadedProps<T>) {
  if (state.status === 'loading') {
    return (
      <>
        <LoadingState label={label} className="rounded-lg bg-surface" />
        <DialogClose />
      </>
    );
  }
  if (state.status === 'failed') {
    return (
      <>
        <LoadFailed message={state.message} retry={retry} />
        <DialogClose />
      </>
    );
  }
  return children(state.value);
}

const FAILED = '[data-load-failed]';

/**
 * True when this failed load is all the page has to say for itself: the page
 * has no `h1` of its own, and this is the first failed load on it.
 */
function standsForThePage(own: HTMLElement): boolean {
  const page = own.closest('main') ?? own.ownerDocument.body;
  const pageHeading = [...page.querySelectorAll('h1')].some(
    (heading) => heading.closest(FAILED) === null,
  );
  return !pageHeading && page.querySelector(FAILED) === own;
}

/**
 * Why the load failed, with a way to try again. A record page takes its
 * heading from the record, so when the record does not come the page has no
 * `h1` for the router to move focus to. This then carries the page's `h1`. A
 * list page, whose heading sits outside the loader, keeps its own `h1` and
 * this stays an `h2` under it.
 */
function LoadFailed({ message, retry }: { message: string; retry: () => void }) {
  const own = useRef<HTMLDivElement>(null);
  const [mainHeading, setMainHeading] = useState(false);

  // Before the browser paints, so the heading never shows at the wrong level.
  useLayoutEffect(() => {
    const element = own.current;
    if (element === null) return undefined;
    const check = () => {
      setMainHeading(standsForThePage(element));
    };
    check();
    // A page heading that arrives or leaves later (another part of the page loading) changes the answer.
    const observer = new MutationObserver(check);
    observer.observe(element.closest('main') ?? element.ownerDocument.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={own} data-load-failed="">
      <EmptyState
        title="We could not load this page"
        headingLevel={mainHeading ? 'h1' : 'h2'}
        action={<Button onClick={retry}>Try again</Button>}
      >
        <p>{message}</p>
      </EmptyState>
    </div>
  );
}
