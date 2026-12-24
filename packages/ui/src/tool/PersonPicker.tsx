// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses a record by searching for its name, so no page asks for an id. A
// person comes from the shared record through the platform search; a tool
// gives its own `find` for anything else. The term goes in the request body
// and is never kept.

import { call } from '@pixel-scientists/domain/api';
import {
  SEARCH_TERM_MIN_CHARACTERS,
  normaliseSearchTerm,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import { Combobox, asProblem } from '../index.ts';
import { useEffect, useState } from 'react';

export interface Found {
  id: string;
  label: string;
}

export type FoundPerson = Found;

interface Outcome {
  term: string;
  found: readonly Found[];
  status: string;
}

const DEBOUNCE_MS = 250;
const KIND = 'party.person';

/** People by name or email, for a member who may read the shared record. */
export async function findPeople(term: string): Promise<readonly FoundPerson[]> {
  const found = await call(searchTerm, { body: { term, modules: ['party'] } });
  if (found.audience !== 'staff') return [];
  return found.groups.flatMap((group) => group.results).filter((result) => result.kind === KIND);
}

export function Picker({
  label,
  hint,
  find,
  onPick,
}: {
  label: string;
  hint: string;
  /** Finds records by the words typed. Define it once, outside the page. */
  find: (term: string) => Promise<readonly Found[]>;
  onPick: (found: Found) => void;
}) {
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const term = normaliseSearchTerm(value);
  const ready = term.length >= SEARCH_TERM_MIN_CHARACTERS;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const timer = setTimeout(() => {
      find(term).then(
        (found) => {
          if (current) {
            setOutcome({
              term,
              found,
              status: found.length === 0 ? 'No matches.' : `${String(found.length)} found.`,
            });
          }
        },
        (error: unknown) => {
          if (current) {
            setOutcome({
              term,
              found: [],
              status: asProblem(error)?.detail ?? 'The search failed. Try again.',
            });
          }
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [find, term, ready]);

  const shown = ready && outcome?.term === term ? outcome : null;
  return (
    <Combobox
      label={label}
      hint={hint}
      value={value}
      onValueChange={setValue}
      groups={[{ id: 'found', label, options: shown?.found ?? [] }]}
      loading={ready && shown === null}
      status={shown?.status ?? ''}
      onSelect={(id) => {
        const chosen = shown?.found.find((each) => each.id === id);
        if (chosen === undefined) return;
        onPick(chosen);
        setValue('');
      }}
    />
  );
}

export function PersonPicker(props: {
  label: string;
  hint: string;
  onPick: (person: FoundPerson) => void;
}) {
  return <Picker {...props} find={findPeople} />;
}

/** The record chosen: the picker until one is chosen, then its name with a way to choose again. */
export function PickedField({
  id,
  label,
  hint,
  another,
  find,
  picked,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint: string;
  /** What the button to choose again says, such as "Choose someone else". */
  another: string;
  find: (term: string) => Promise<readonly Found[]>;
  picked: Found | null;
  onChange: (picked: Found | null) => void;
  error: string | undefined;
}) {
  return (
    <div id={id} tabIndex={-1} className="flex flex-col gap-2">
      {picked === null ? (
        <Picker label={label} hint={hint} find={find} onPick={onChange} />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 break-words">
            <span className="font-semibold">{`${label}:`}</span> {picked.label}
          </span>
          <button
            type="button"
            className="text-link underline"
            onClick={() => {
              onChange(null);
            }}
          >
            {another}
          </button>
        </p>
      )}
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
    </div>
  );
}

export function PersonField({
  person,
  onChange,
  error,
}: {
  person: FoundPerson | null;
  onChange: (person: FoundPerson | null) => void;
  error: string | undefined;
}) {
  return (
    <PickedField
      id="personId"
      label="Person"
      hint="Search the shared record by name or email. Choose from the results."
      another="Choose someone else"
      find={findPeople}
      picked={person}
      onChange={onChange}
      error={error}
    />
  );
}
