// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses a person from the shared record through the platform search, so a
// consent never holds an id someone typed. The term goes in the request
// body and is never kept.

import { call } from '@pixel-scientists/domain/api';
import {
  SEARCH_TERM_MIN_CHARACTERS,
  normaliseSearchTerm,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import { Combobox, NeedsSharedRecord, asProblem, useCan } from '@pixel-scientists/ui';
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

type Kind = 'party.person' | 'party.organisation';

/** People by name or email, or organisations by name, for a member who may read the shared record. */
async function findParties(term: string, kind: Kind): Promise<readonly FoundPerson[]> {
  const found = await call(searchTerm, { body: { term, modules: ['party'] } });
  if (found.audience !== 'staff') return [];
  return found.groups.flatMap((group) => group.results).filter((result) => result.kind === kind);
}

interface PickerProps {
  label: string;
  hint: string;
  onPick: (person: FoundPerson) => void;
  kind?: Kind;
}

/** The search, or what to do about it for a member whose roles cannot read the shared record. */
export function PersonPicker(props: PickerProps) {
  if (!useCan('party.records.read')) return <NeedsSharedRecord label={props.label} />;
  return <Picker {...props} />;
}

function Picker({ label, hint, onPick, kind = 'party.person' }: PickerProps) {
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const term = normaliseSearchTerm(value);
  const ready = term.length >= SEARCH_TERM_MIN_CHARACTERS;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const timer = setTimeout(() => {
      findParties(term, kind).then(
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
  }, [term, ready, kind]);

  const shown = ready && outcome?.term === term ? outcome : null;
  return (
    <Combobox
      label={label}
      hint={hint}
      value={value}
      onValueChange={setValue}
      groups={[{ id: kind, label, options: shown?.found ?? [] }]}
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

/** The person a consent is from: the picker until one is chosen, then their name with a way to choose again. */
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
    <div id="personId" tabIndex={-1} className="flex flex-col gap-2">
      {person === null ? (
        <PersonPicker
          label="Person"
          hint="Search the shared record by name or email. Choose from the results."
          onPick={onChange}
        />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 break-words">
            <span className="font-semibold">Person:</span> {person.label}
          </span>
          <button
            type="button"
            className="text-link underline"
            onClick={() => {
              onChange(null);
            }}
          >
            Choose someone else
          </button>
        </p>
      )}
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
    </div>
  );
}

/** An optional organisation: the picker until one is chosen, then its name with a way to clear it. */
export function OrganisationField({
  organisation,
  onChange,
  error,
  hint,
}: {
  organisation: FoundPerson | null;
  onChange: (organisation: FoundPerson | null) => void;
  error: string | undefined;
  hint: string;
}) {
  return (
    <div id="organisationId" tabIndex={-1} className="flex flex-col gap-2">
      {organisation === null ? (
        <PersonPicker
          label="Organisation (optional)"
          hint={hint}
          kind="party.organisation"
          onPick={onChange}
        />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 break-words">
            <span className="font-semibold">Organisation:</span> {organisation.label}
          </span>
          <button
            type="button"
            className="text-link underline"
            onClick={() => {
              onChange(null);
            }}
          >
            Choose another or none
          </button>
        </p>
      )}
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
    </div>
  );
}
