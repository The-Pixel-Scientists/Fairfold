// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Finds one thing by what is typed and gives back the one chosen, so a form
// never holds an id someone typed. The term goes in the request, never in
// the page's address.

import { call } from '@pixel-scientists/domain/api';
import {
  normaliseSearchTerm,
  SEARCH_TERM_MIN_CHARACTERS,
  searchTerm,
} from '@pixel-scientists/domain/platform/search';
import { asProblem, Button, Combobox } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

export interface Found {
  id: string;
  label: string;
}

interface Outcome {
  term: string;
  found: readonly Found[];
  status: string;
}

const DEBOUNCE_MS = 250;

/** People or organisations in the shared record, for a member who may read it. */
const inShared =
  (kind: 'party.person' | 'party.organisation') =>
  async (term: string): Promise<readonly Found[]> => {
    const found = await call(searchTerm, { body: { term, modules: ['party'] } });
    if (found.audience !== 'staff') return [];
    return found.groups.flatMap((group) => group.results).filter((result) => result.kind === kind);
  };

export const findPeople = inShared('party.person');
export const findOrganisations = inShared('party.organisation');

/** The search until something is chosen, then its name with a way to clear it. Declare `find` outside the component. */
export function Finder({
  id,
  label,
  hint,
  find,
  chosen,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint: string;
  find: (term: string) => Promise<readonly Found[]>;
  chosen: Found | null;
  onChange: (found: Found | null) => void;
  error?: string | undefined;
}) {
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const term = normaliseSearchTerm(value);
  const ready = term.length >= SEARCH_TERM_MIN_CHARACTERS;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const settle = (found: readonly Found[], status: string) => {
      if (current) setOutcome({ term, found, status });
    };
    const timer = setTimeout(() => {
      find(term).then(
        (found) => {
          settle(found, found.length === 0 ? 'No matches.' : `${String(found.length)} found.`);
        },
        (failure: unknown) => {
          settle([], asProblem(failure)?.detail ?? 'The search failed. Try again.');
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, ready, find]);

  const shown = ready && outcome?.term === term ? outcome : null;
  return (
    <div id={id} tabIndex={-1} className="flex flex-col gap-2">
      {chosen === null ? (
        <Combobox
          label={label}
          hint={hint}
          value={value}
          onValueChange={setValue}
          groups={[{ id, label, options: shown?.found ?? [] }]}
          loading={ready && shown === null}
          status={shown?.status ?? ''}
          onSelect={(picked) => {
            const found = shown?.found.find((item) => item.id === picked);
            if (found === undefined) return;
            onChange(found);
            setValue('');
          }}
        />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 wrap-anywhere">
            <span className="font-semibold">{label}:</span> {chosen.label}
          </span>
          <Button
            variant="quiet"
            onClick={() => {
              onChange(null);
            }}
          >
            Change <span className="sr-only">{chosen.label}</span>
          </Button>
        </p>
      )}
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
    </div>
  );
}
