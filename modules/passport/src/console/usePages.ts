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

/** What has been read of the list `key` names, and where its next page starts. */
interface List<K, Item> {
  readonly key: K;
  readonly items: readonly Item[];
  readonly cursor: string | null;
}

/** The last page asked for after the first. */
interface Asked<K> {
  readonly key: K;
  readonly cursor: string;
  readonly pending: boolean;
  readonly problem: string;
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
  const [list, setList] = useState<List<K, P['items'][number]> | null>(null);
  const [asked, setAsked] = useState<Asked<K> | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    load(key).then(
      (page) => {
        if (!current) return;
        setList({ key, items: page.items, cursor: page.nextCursor });
        setAsked(null);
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

  // What was asked of another list, or of this one before it started again, says nothing here.
  const cursor = list?.key === key ? list.cursor : null;
  const more = asked?.key === key && asked.cursor === cursor ? asked : null;

  async function read(from: string) {
    if (more?.pending === true) return;
    const ask = { key, cursor: from };
    setAsked({ ...ask, pending: true, problem: '' });
    const answered = (before: Asked<K> | null, next: Asked<K> | null) =>
      before?.key === key && before.cursor === from ? next : before;
    try {
      const page = await load(key, from);
      // Only a list that still ends where this page starts takes it.
      setList((before) =>
        before?.key === key && before.cursor === from
          ? { key, items: [...before.items, ...page.items], cursor: page.nextCursor }
          : before,
      );
      setAsked((before) => answered(before, null));
    } catch (error) {
      const problem = asProblem(error)?.detail ?? FAILED;
      setAsked((before) => answered(before, { ...ask, pending: false, problem }));
    }
  }

  return {
    state,
    items: list?.items ?? [],
    more:
      cursor === null
        ? null
        : {
            pending: more?.pending ?? false,
            problem: more?.problem ?? '',
            read: () => void read(cursor),
          },
    retry,
  };
}
