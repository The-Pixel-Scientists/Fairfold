// SPDX-License-Identifier: AGPL-3.0-or-later

import type { FoundPerson } from '@pixel-scientists/ui/tool';

import { MAX_SUBJECTS } from '../contracts/index.ts';
import { OrganisationField } from './OrganisationField.tsx';

/** The organisations a decision or a proposal concerns, which members' declared interests are checked against. */
export function SubjectsField({
  legend,
  subjects,
  onChange,
  error,
}: {
  legend: string;
  subjects: readonly FoundPerson[];
  onChange: (subjects: readonly FoundPerson[]) => void;
  error: string | undefined;
}) {
  return (
    <fieldset id="subjectIds" tabIndex={-1} className="flex flex-col gap-2">
      <legend className="text-body font-semibold text-ink">{legend}</legend>
      <p className="text-sm text-muted">
        Optional. Name the organisations it concerns, such as an applicant. Members&apos; named
        votes are checked against the interests they declared in them.
      </p>
      {error !== undefined && <p className="font-medium text-danger">{error}</p>}
      {subjects.length > 0 && (
        <ul className="flex flex-col gap-1">
          {subjects.map((subject) => (
            <li key={subject.id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words text-body text-ink">{subject.label}</span>
              <button
                type="button"
                className="text-link underline"
                onClick={() => {
                  onChange(subjects.filter(({ id }) => id !== subject.id));
                }}
              >
                Remove <span className="sr-only">{subject.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {subjects.length < MAX_SUBJECTS && (
        <OrganisationField
          id="subjectSearch"
          label="Add an organisation"
          hint="Search the shared record by name. Choose from the results."
          organisation={null}
          onChange={(chosen) => {
            if (chosen !== null && !subjects.some(({ id }) => id === chosen.id)) {
              onChange([...subjects, chosen]);
            }
          }}
          error={undefined}
        />
      )}
    </fieldset>
  );
}
