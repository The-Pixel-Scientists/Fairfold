// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Chooses a person from the shared record through the platform search, so a
// request or a legal hold never names an id someone typed. The term goes in
// the request body and is never kept.

import { PersonPicker, type FoundPerson } from '@pixel-scientists/ui/tool';
import { useState } from 'react';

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
        <PersonPicker
          label="Person"
          hint="Search the shared record by name or email. Choose from the results."
          onPick={setPerson}
        />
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
