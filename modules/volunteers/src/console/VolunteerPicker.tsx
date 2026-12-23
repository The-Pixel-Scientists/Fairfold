// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses one of the organisation's volunteers by name. The name goes in
// the request's body and is never kept.

import { asProblem, Combobox } from '@pixel-scientists/ui';
import { useEffect, useState } from 'react';

import type { VolunteerSummary } from '../contracts/index.ts';
import { pageOfVolunteers } from './loaders.ts';
import { nameOf } from './PersonName.tsx';

export interface ChosenVolunteer {
  id: string;
  name: string;
  /** The roles they are in now, or null when the page does not know. */
  roleIds: readonly string[] | null;
}

const DEBOUNCE_MS = 250;

interface Outcome {
  term: string;
  found: readonly VolunteerSummary[];
  status: string;
}

function VolunteerPicker({ onPick }: { onPick: (volunteer: ChosenVolunteer) => void }) {
  const [value, setValue] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const term = value.trim();
  const ready = term.length >= 2;

  useEffect(() => {
    if (!ready) return;
    let current = true;
    const settle = (found: readonly VolunteerSummary[], status: string) => {
      if (current) setOutcome({ term, found, status });
    };
    const timer = setTimeout(() => {
      pageOfVolunteers(JSON.stringify({ search: term })).then(
        ({ items }) => {
          const found = items.filter(({ leftOn }) => leftOn === null).slice(0, 20);
          settle(found, found.length === 0 ? 'No matches.' : `${String(found.length)} found.`);
        },
        (error: unknown) => {
          settle([], asProblem(error)?.detail ?? 'The search failed. Try again.');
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
      label="Volunteer"
      hint="Search by name or email. Choose from the results."
      value={value}
      onValueChange={setValue}
      groups={[
        {
          id: 'volunteers',
          label: 'Volunteers',
          options: (shown?.found ?? []).map(({ id, person }) => ({ id, label: nameOf(person) })),
        },
      ]}
      loading={ready && shown === null}
      status={shown?.status ?? ''}
      onSelect={(id) => {
        const found = shown?.found.find((volunteer) => volunteer.id === id);
        if (found === undefined) return;
        onPick({
          id: found.id,
          name: nameOf(found.person),
          roleIds: found.roles.map((role) => role.id),
        });
        setValue('');
      }}
    />
  );
}

/** A volunteer: the picker until one is chosen, then their name with a way to choose again. */
export function VolunteerField({
  volunteer,
  onChange,
  error,
}: {
  volunteer: ChosenVolunteer | null;
  onChange: (volunteer: ChosenVolunteer | null) => void;
  error: string | undefined;
}) {
  return (
    <div id="volunteerId" tabIndex={-1} className="flex flex-col gap-2">
      {volunteer === null ? (
        <VolunteerPicker onPick={onChange} />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 wrap-anywhere">
            <span className="font-semibold">Volunteer:</span> {volunteer.name}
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
