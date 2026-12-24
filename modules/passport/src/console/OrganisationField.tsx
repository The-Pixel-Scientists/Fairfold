// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation a form may name, chosen from the shared record. A person is
// chosen the same way, with PersonField.

import { PersonPicker, type FoundPerson } from '@pixel-scientists/ui/tool';

/**
 * An organisation a form may name, such as the one an interest is in: the
 * picker until one is chosen, then its name with a way to choose again or
 * clear it.
 */
export function OrganisationField({
  id,
  label,
  hint,
  organisation,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint: string;
  organisation: FoundPerson | null;
  onChange: (organisation: FoundPerson | null) => void;
  error: string | undefined;
}) {
  return (
    <div id={id} tabIndex={-1} className="flex flex-col gap-2">
      {organisation === null ? (
        <PersonPicker kind="party.organisation" label={label} hint={hint} onPick={onChange} />
      ) : (
        <p className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
          <span className="min-w-0 break-words">
            <span className="font-semibold">{label}:</span> {organisation.label}
          </span>
          <button
            type="button"
            className="text-link underline"
            onClick={() => {
              onChange(null);
            }}
          >
            Remove <span className="sr-only">{organisation.label}</span>
          </button>
        </p>
      )}
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
    </div>
  );
}
