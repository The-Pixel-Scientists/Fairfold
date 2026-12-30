// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses a person or an organisation from the shared record through the
// platform search, so a record never holds a name or an id someone typed.
// The term goes in the request body and is never kept.

import { call } from '@pixel-scientists/domain/api';
import {
  normaliseSearchTerm,
  SEARCH_TERM_MIN_CHARACTERS,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import { useEffect, useState } from 'react';

import { asProblem } from '../auth/problems.ts';
import { Button } from '../Button.tsx';
import { Combobox, PickerFrame } from '../combobox/index.ts';
import { NeedsSharedRecord } from '../session/NeedsSharedRecord.tsx';
import { useCan } from '../session/SessionProvider.tsx';

export type PartyKind = 'party.person' | 'party.organisation';

export interface FoundParty {
  id: string;
  name: string;
}

export interface PartyFieldProps {
  /** The field's id, which an error summary links to. */
  id: string;
  label: string;
  /** Adds "(optional)" to the question. */
  optional?: boolean;
  hint?: string;
  error?: string | undefined;
  /** Who may be chosen. Defaults to people and organisations. */
  kinds?: readonly PartyKind[];
  party: FoundParty | null;
  onChange: (party: FoundParty | null) => void;
}

interface Outcome {
  term: string;
  found: readonly { id: string; label: string; kind: string; secondary?: string }[];
  status: string;
}

const DEBOUNCE_MS = 250;
const EITHER: readonly PartyKind[] = ['party.person', 'party.organisation'];
const kindLabels: Record<PartyKind, string> = {
  'party.person': 'People',
  'party.organisation': 'Organisations',
};

/** The person or organisation a form is about: a search until one is chosen, then the name, with a way to choose again. */
export function PartyField({
  id,
  label,
  optional = false,
  hint = 'Search the shared record, then choose from the results.',
  error,
  kinds = EITHER,
  party,
  onChange,
}: PartyFieldProps) {
  const search = useCan('party.records.read');
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const term = normaliseSearchTerm(value);
  const ready = party === null && term.length >= SEARCH_TERM_MIN_CHARACTERS;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const settle = (found: Outcome['found'], status: string) => {
      if (current) setOutcome({ term, found, status });
    };
    const timer = setTimeout(() => {
      call(searchTerm, { body: { term, modules: ['party'] } }).then(
        (answer) => {
          const found =
            answer.audience === 'staff' ? answer.groups.flatMap((group) => group.results) : [];
          settle(found, found.length === 0 ? 'No matches.' : `${String(found.length)} found.`);
        },
        (problem: unknown) => {
          settle([], asProblem(problem)?.detail ?? 'The search failed. Try again.');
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
    <PickerFrame id={id} error={error}>
      {party === null && !search ? (
        <NeedsSharedRecord label={label} />
      ) : party === null ? (
        <Combobox
          label={optional ? `${label} (optional)` : label}
          hint={hint}
          value={value}
          onValueChange={setValue}
          groups={kinds.map((kind) => ({
            id: kind,
            label: kindLabels[kind],
            options: shown?.found.filter((result) => result.kind === kind) ?? [],
          }))}
          loading={ready && shown === null}
          status={shown?.status ?? ''}
          onSelect={(chosenId) => {
            const chosen = shown?.found.find((result) => result.id === chosenId);
            if (chosen === undefined) return;
            onChange({ id: chosen.id, name: chosen.label });
            setValue('');
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-body text-ink">
          <span className="min-w-0 break-words">
            <span className="font-semibold">{label}:</span> {party.name}
          </span>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(null);
            }}
          >
            Change <span className="sr-only">{label.toLowerCase()}</span>
          </Button>
        </div>
      )}
    </PickerFrame>
  );
}
