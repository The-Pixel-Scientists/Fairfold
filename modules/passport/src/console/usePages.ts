// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A list the API gives a page at a time, which grows as the reader asks for
// more. Changing `key` starts it again.

import { asProblem } from '@pixel-scientists/ui';
import type { Loaded } from '@pixel-scientists/ui';
import { useCallback, useEffect, useState } from 'react';

const FAILED = 'Something went wrong. Try again.';

interface Page {
  readonly items: readonly unknown[];
  readonly nextCursor: string | null;
}

export interface Pages<P extends Page> {
  /** The first page as it came, for anything it says about the whole list. */
  state: Loaded<P>;
  /** Everything read so far. */
  items: readonly P['items'][number][];
  more: { readonly pending: boolean; readonly problem: string; readonly read: () => void } | null;
  retry: () => void;
}

/** `load` must be defined once, outside the page, as useLoad's is. */
export function usePages<K, P extends Page>(
  load: (key: K, cursor?: string) => Promise<P>,
  key: K,
): Pages<P> {
  const [state, setState] = useState<Loaded<P>>({ status: 'loading' });
  const [items, setItems] = useState<readonly P['items'][number][]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load(key).then(
      (page) => {
        if (!current) return;
        setItems(page.items);
        setCursor(page.nextCursor);
        setProblem('');
        setState({ status: 'ready', value: page });
      },
      (error: unknown) => {
        if (current) setState({ status: 'failed', message: asProblem(error)?.detail ?? FAILED });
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

  async function read(from: string) {
    if (pending) return;
    setPending(true);
    setProblem('');
    try {
      const page = await load(key, from);
      setItems((before) => [...before, ...page.items]);
      setCursor(page.nextCursor);
    } catch (error) {
      setProblem(asProblem(error)?.detail ?? FAILED);
    } finally {
      setPending(false);
    }
  }

  return {
    state,
    items,
    more: cursor === null ? null : { pending, problem, read: () => void read(cursor) },
    retry,
  };
}
