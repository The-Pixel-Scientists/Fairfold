// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses a person from the shared record through the platform search, so a
// request or a legal hold never names an id someone typed. The term goes in
// the request body and is never kept.

import { call } from '@pixel-scientists/domain/api';
import {
  SEARCH_TERM_MIN_CHARACTERS,
  normaliseSearchTerm,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import { Combobox, asProblem } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

export interface FoundPerson {
  id: string;
  label: string;
}

interface Outcome {
  term: string;
  found: readonly FoundPerson[];
  status: string;
}

const DEBOUNCE_MS = 250;

/** People by name or email, for a member who may read the shared record. */
async function findPeople(term: string): Promise<readonly FoundPerson[]> {
  const found = await call(searchTerm, { body: { term, modules: ['party'] } });
  if (found.audience !== 'staff') return [];
  return found.groups
    .flatMap((group) => group.results)
    .filter((result) => result.kind === 'party.person');
}

function PersonPicker({ onPick }: { onPick: (person: FoundPerson) => void }) {
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const term = normaliseSearchTerm(value);
  const ready = term.length >= SEARCH_TERM_MIN_CHARACTERS;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const answer = (found: readonly FoundPerson[], status: string) => {
      if (current) setOutcome({ term, found, status });
    };
    const timer = setTimeout(() => {
      findPeople(term).then(
        (found) => {
          answer(found, found.length === 0 ? 'No matches.' : `${String(found.length)} found.`);
        },
        (error: unknown) => {
          answer([], asProblem(error)?.detail ?? 'The search failed. Try again.');
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, ready]);

  const shown = ready && outcome?.term === term ? outcome : null;
  return (
    <Combobox
      label="Person"
      hint="Search the shared record by name or email. Choose from the results."
      value={value}
      onValueChange={setValue}
      groups={[{ id: 'party.person', label: 'Person', options: shown?.found ?? [] }]}
      loading={ready && shown === null}
      status={shown?.status ?? ''}
      onSelect={(id) => {
        const chosen = shown?.found.find((person) => person.id === id);
        if (chosen === undefined) return;
        onPick(chosen);
        setValue('');
      }}
    />
  );
}

interface Props {
  error: string | undefined;
  /** The person the form is already about, such as the one a request names. */
  initial?: FoundPerson | undefined;
}

/** The person a form is about, sent as `personId`: the picker until one is chosen, then their name with a way to choose again. */
export function PersonField({ error, initial }: Props) {
  const [person, setPerson] = useState<FoundPerson | null>(initial ?? null);
  return (
    <div id="personId" tabIndex={-1} className="flex flex-col gap-2">
      <input type="hidden" name="personId" value={person?.id ?? ''} />
      {person === null ? (
        <PersonPicker onPick={setPerson} />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 break-words">
            <span className="font-semibold">Person:</span> {person.label}
          </span>
          {initial === undefined && (
            <button
              type="button"
              className="text-link underline"
              onClick={() => {
                setPerson(null);
              }}
            >
              Choose someone else
            </button>
          )}
        </p>
      )}
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
    </div>
  );
}
