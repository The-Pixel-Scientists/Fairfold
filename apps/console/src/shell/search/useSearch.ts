// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One search across the tools, for the box in the header and for the page of
// results. The term goes in the body of one POST at a time and nowhere else.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  SEARCH_TERM_MAX_CHARACTERS,
  SEARCH_TERM_MIN_CHARACTERS,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import type { SearchResponse } from '@pixel-scientists/domain/platform/search';
import type { ComboboxGroup, SessionData } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import { retryAfterSeconds } from '../../api.ts';
import { addressFor, searchKinds } from './addresses.ts';

const plural = (count: number, one: string, other: string) =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

export interface Found {
  /** A group for each kind of record. An option's id is the address it opens. */
  groups: ComboboxGroup[];
  /** More matched than were sent. */
  more: boolean;
}

export interface SearchOutcome extends Found {
  loading: boolean;
  /** One short line to show and read out. */
  status: string;
}

interface Hit {
  kind: string;
  id: string;
  label?: string;
  reference?: string;
  detail?: string | undefined;
}

/** What the member can open, under a heading for each kind of record, in the console's order. */
export function foundIn(response: SearchResponse, session: SessionData): Found {
  const options = new Map<string, ComboboxGroup['options'][number][]>();
  let more = false;
  for (const group of response.groups) {
    let shown = false;
    for (const hit of group.results as readonly Hit[]) {
      const path = addressFor(session, hit.kind, hit.id);
      if (path === null) continue;
      shown = true;
      options.set(hit.kind, [
        ...(options.get(hit.kind) ?? []),
        {
          id: path,
          label: hit.reference ?? hit.label ?? '',
          ...(hit.detail === undefined ? {} : { secondary: hit.detail }),
        },
      ]);
    }
    more ||= group.more && shown;
  }
  return {
    groups: Object.entries(searchKinds).flatMap(([kind, { group }]) => {
      const found = options.get(kind);
      return found === undefined ? [] : [{ id: kind, label: group, options: found }];
    }),
    more,
  };
}

export function countMessage({ groups, more }: Found): string {
  const results = groups.reduce((sum, group) => sum + group.options.length, 0);
  if (results === 0) return 'No results for that search';
  const count = plural(results, 'result', 'results');
  return more ? `More than ${count}` : count;
}

function failureMessage(error: unknown, retryAfter: number | null): string {
  if (error instanceof ProblemError && error.status === 429) {
    return retryAfter === null
      ? 'Too many searches. Try again in a few seconds'
      : `Too many searches. Try again in ${plural(retryAfter, 'second', 'seconds')}`;
  }
  return 'The search did not run. Try again';
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** What to say about a term that is too short or too long, nothing for an empty box, and null when it can be searched. */
export function termProblem(term: string): string | null {
  if (term === '') return '';
  if (term.length < SEARCH_TERM_MIN_CHARACTERS) {
    return `Enter at least ${String(SEARCH_TERM_MIN_CHARACTERS)} characters`;
  }
  if (term.length > SEARCH_TERM_MAX_CHARACTERS) {
    return `Enter no more than ${String(SEARCH_TERM_MAX_CHARACTERS)} characters`;
  }
  return null;
}

interface Options {
  session: SessionData;
  /** Results for each tool; the server's own number when left out. */
  limit?: number;
  /** How long to wait for typing to stop, in milliseconds. */
  delay: number;
}

/** The answer to a term already normalised, or null until there is one. A term's answer is never shown for another. */
export function useSearch(term: string, { session, limit, delay }: Options): SearchOutcome | null {
  const [answer, setAnswer] = useState<(SearchOutcome & { term: string }) | null>(null);

  useEffect(() => {
    if (termProblem(term) !== null) return;
    const controller = new AbortController();
    const nothing = { term, groups: [], more: false };
    const timer = setTimeout(() => {
      let retryAfter: number | null = null;
      setAnswer({ ...nothing, loading: true, status: 'Searching' });
      call(
        searchTerm,
        { body: { term, ...(limit === undefined ? {} : { limit }) } },
        {
          fetch: async (url, init) => {
            const response = await fetch(url, { ...init, signal: controller.signal });
            if (response.status === 429) {
              retryAfter = retryAfterSeconds(response.headers.get('retry-after'));
            }
            return response;
          },
        },
      )
        .then((response) => {
          const found = foundIn(response, session);
          setAnswer({ term, ...found, loading: false, status: countMessage(found) });
        })
        .catch((error: unknown) => {
          if (isAbort(error)) return;
          setAnswer({ ...nothing, loading: false, status: failureMessage(error, retryAfter) });
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, limit, delay, session]);

  return termProblem(term) === null && answer?.term === term ? answer : null;
}
