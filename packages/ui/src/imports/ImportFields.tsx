// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parts every import's first step shares (ADR 0067): where the file came
// from, which saved matching to use, what a system's own words mean, how it
// writes dates, and keeping the matching for the next file.

import type { DateOrder, ImportMatching, ImportSource } from '@pixel-scientists/domain/platform';

import { Checkbox } from '../Checkbox.tsx';
import { FormField, Input, Select } from '../FormField.tsx';
import { RadioGroup } from '../RadioGroup.tsx';
import { Button } from '../Button.tsx';
import { Notice } from '../layout/Notice.tsx';
import type { ImportSetupState, SourceChoice } from './setup.ts';

const NEW = 'new';

/** Says so when the systems and saved matchings could not be read, so nobody matches by hand unaware. */
export function ImportSetupProblem({
  problem,
  retry,
}: Pick<ImportSetupState, 'problem' | 'retry'>) {
  if (problem === null) return null;
  return (
    <div role="alert">
      <Notice
        tone="warning"
        title="Your systems and saved matchings could not be read"
        action={<Button onClick={retry}>Try again</Button>}
      >
        {problem}
      </Notice>
    </div>
  );
}

export interface ImportSourceFieldProps {
  readonly sources: readonly ImportSource[];
  readonly value: SourceChoice;
  readonly onChange: (next: SourceChoice) => void;
  /** Shown beside the select, or beside the new name while one is being added. */
  readonly error?: string | undefined;
}

export const IMPORT_SOURCE_ID = 'import-source';
export const IMPORT_SOURCE_NAME_ID = 'import-source-name';

/** The system a file came from: one named before, a new one, or none. */
export function ImportSourceField({ sources, value, onChange, error }: ImportSourceFieldProps) {
  const adding = value.adding !== null;
  return (
    <div className="flex max-w-md flex-col gap-4">
      <FormField
        id={IMPORT_SOURCE_ID}
        label="Which system did the file come from?"
        hint="Name it, and match the column with each record's id there. The next file from it then updates those records."
        error={adding ? undefined : error}
      >
        <Select
          value={adding ? NEW : (value.id ?? '')}
          onChange={(event) => {
            const next = event.currentTarget.value;
            onChange(
              next === NEW
                ? { id: null, adding: '' }
                : { id: next === '' ? null : next, adding: null },
            );
          }}
        >
          <option value="">A one-off file</option>
          {sources.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
          <option value={NEW}>Name another system</option>
        </Select>
      </FormField>
      {adding && (
        <FormField
          id={IMPORT_SOURCE_NAME_ID}
          label="Name of the system"
          hint="As your team knows it, such as Old grants database."
          error={error}
        >
          <Input
            value={value.adding}
            maxLength={60}
            onChange={(event) => {
              onChange({ id: null, adding: event.currentTarget.value });
            }}
          />
        </FormField>
      )}
    </div>
  );
}

export interface MatchingFieldProps {
  readonly matchings: readonly ImportMatching[];
  readonly value: string | null;
  readonly onChange: (matching: ImportMatching | null) => void;
}

/** Which saved matching the columns start from. Nothing to show until one is saved. */
export function MatchingField({ matchings, value, onChange }: MatchingFieldProps) {
  if (matchings.length === 0) return null;
  return (
    <FormField
      id="import-matching"
      label="Match the columns from"
      hint="A matching saved before fills in the columns below. Check them, and change any you need to."
      className="max-w-md"
    >
      <Select
        value={value ?? ''}
        onChange={(event) => {
          const id = event.currentTarget.value;
          onChange(matchings.find((matching) => matching.id === id) ?? null);
        }}
      >
        <option value="">The headings in the file</option>
        {matchings.map((matching) => (
          <option key={matching.id} value={matching.id}>
            {matching.source === null
              ? matching.name
              : `${matching.name} (${matching.source.name})`}
          </option>
        ))}
      </Select>
    </FormField>
  );
}

export interface ValueMeaningsProps {
  /** Makes the ids of the selects, such as `legal-form`. */
  readonly id: string;
  readonly legend: string;
  /** The words the file uses. */
  readonly values: readonly string[];
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly meaning: (value: string) => string;
  readonly onChange: (value: string, means: string) => void;
}

/** What each word a file uses means, for a field with a list of its own. */
export function ValueMeanings({
  id,
  legend,
  values,
  options,
  meaning,
  onChange,
}: ValueMeaningsProps) {
  if (values.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-body font-medium text-ink">{legend}</legend>
      <div className="grid gap-3 md:grid-cols-2">
        {values.map((value, index) => (
          <FormField key={value} id={`${id}-${String(index)}`} label={value}>
            <Select
              value={meaning(value)}
              onChange={(event) => {
                onChange(value, event.currentTarget.value);
              }}
            >
              <option value="">Not matched: these rows will be refused</option>
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </FormField>
        ))}
      </div>
    </fieldset>
  );
}

/** How the file writes dates that are not year first. */
export function DateOrderField({
  value,
  onChange,
}: {
  value: DateOrder;
  onChange: (next: DateOrder) => void;
}) {
  return (
    <RadioGroup
      legend="How does the file write 3 April 2020?"
      hint="A date with the year first, like 2020-04-03, is always read correctly."
      name="import-dates"
      value={value}
      onValueChange={(next) => {
        onChange(next as DateOrder);
      }}
      options={[
        { value: 'day_first', label: '03/04/2020, the day first' },
        { value: 'month_first', label: '04/03/2020, the month first' },
      ]}
    />
  );
}

export interface SaveMatchingFieldProps {
  readonly value: string | null;
  /** The name to save under, or null not to save. */
  readonly onChange: (name: string | null) => void;
  /** The name to start from: the matching in use, which saving again replaces. */
  readonly suggested?: string | undefined;
  readonly error?: string | undefined;
}

export const MATCHING_NAME_ID = 'import-matching-name';

/** Keeping this matching under a name for the next file. */
export function SaveMatchingField({
  value,
  onChange,
  suggested = '',
  error,
}: SaveMatchingFieldProps) {
  return (
    <div className="flex max-w-md flex-col gap-3">
      <Checkbox
        id="import-matching-save"
        label="Save this matching for the next file"
        checked={value !== null}
        onCheckedChange={(checked) => {
          onChange(checked ? suggested : null);
        }}
      />
      {value !== null && (
        <FormField
          id={MATCHING_NAME_ID}
          label="Name of the matching"
          hint="Saving under a name already used replaces that matching."
          error={error}
        >
          <Input
            value={value}
            maxLength={60}
            onChange={(event) => {
              onChange(event.currentTarget.value);
            }}
          />
        </FormField>
      )}
    </div>
  );
}
