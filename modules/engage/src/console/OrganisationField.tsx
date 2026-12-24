// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation a form may name, chosen from the shared record. A person is
// chosen the same way, with PersonField.

import { PersonPicker, type FoundPerson } from '@pixel-scientists/ui/tool';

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
