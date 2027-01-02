// SPDX-License-Identifier: AGPL-3.0-or-later

import { normaliseSearchTerm } from '@pixel-scientists/domain/platform/search';
import { Combobox, useNavigate } from '@pixel-scientists/ui';
import type { ComboboxGroup, SessionData } from '@pixel-scientists/ui';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { findable, findableWords } from './addresses.ts';
import { SEARCH_PATH } from './paths.ts';
import { useSearchTerm } from './SearchTerm.tsx';
import { termProblem, useSearch } from './useSearch.ts';

const DEBOUNCE_MS = 250;

const apple = /Mac|iPhone|iPad/.test(navigator.platform);
const SHORTCUT = apple ? 'Cmd+K' : 'Ctrl+K';

/** Results shown for each kind of record, so one kind does not push the rest out of sight. */
const SHOWN = 3;

const NO_GROUPS: ComboboxGroup[] = [];

/** The last thing in the list, for someone who wants more than fits in it. */
const SEE_ALL: ComboboxGroup = {
  id: 'all',
  label: 'All results',
  hideLabel: true,
  options: [{ id: SEARCH_PATH, label: 'See all results' }],
};

/**
 * The header's search across tools. The term lives only in this component's
 * state, in the body of one POST at a time and, for the page of results, in
 * memory: it is never written to the address, history or storage, and opening
 * a result clears the box.
 */
function SearchBox({ session }: { session: SessionData }) {
  const navigate = useNavigate();
  const { hold } = useSearchTerm();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState('');
  const term = normaliseSearchTerm(value);
  const problem = termProblem(term);
  const answer = useSearch(term, { session, delay: DEBOUNCE_MS });
  const found = answer?.groups ?? NO_GROUPS;
  const groups = useMemo(
    () =>
      found.length === 0
        ? NO_GROUPS
        : [
            ...found.map((group) => ({ ...group, options: group.options.slice(0, SHOWN) })),
            SEE_ALL,
          ],
    [found],
  );

  // Before the box is painted, so the shortcut works as soon as it shows.
  useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== 'k' ||
        !(apple ? event.metaKey : event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const open = (path: string) => {
    if (path === SEARCH_PATH) hold(term);
    setValue('');
    navigate(path);
  };

  return (
    <div className="w-full min-w-0 sm:w-72 sm:max-w-full">
      <Combobox
        compact
        label="Search"
        hint={`${findableWords(session)}. Shortcut: ${SHORTCUT}`}
        inputRef={input}
        value={value}
        onValueChange={setValue}
        groups={groups}
        loading={answer?.loading ?? false}
        status={problem ?? answer?.status ?? ''}
        onSelect={open}
        onSubmit={() => {
          if (problem === null) open(SEARCH_PATH);
        }}
      />
    </div>
  );
}

/** The search box, for a member with something to find; nothing for anyone else. */
export function GlobalSearch({ session }: { session: SessionData }) {
  return findable(session).length > 0 ? <SearchBox session={session} /> : null;
}
