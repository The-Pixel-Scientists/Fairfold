// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The columns of an import's file: which one holds each field, and what the
// file's own words mean for a field with a list (ADR 0067).

import {
  countryChoices,
  isListed,
  type CustomField,
  type ImportChoice,
} from '@pixel-scientists/domain/platform';
import { identifierSchemeIds, legalForms, schemeLabel } from '@pixel-scientists/party/contracts';
import { FormField, Select, ValueMeanings } from '@pixel-scientists/ui';
import { useMemo } from 'react';

import {
  importFields,
  isOwnImportField,
  ownImportField,
  REFERENCE_FIELD,
  requiredImportFields,
} from '../../contracts/index.ts';
import type { ImportColumnField, ImportJob, ListedImportField } from '../../contracts/index.ts';
import { hasList, meaningSoFar, MOST_WORDS, wordsToMatch, type CsvFile } from './columns.ts';
import type { Mapping } from './columns.ts';
import { fieldWords } from './words.ts';

type Target = ImportJob['target'];
type Own = readonly CustomField[];

/** The control's id, with nothing a link or a selector would have to escape. */
export const mappingId = (field: ImportColumnField) => `mapping-${field.replace('.', '-')}`;

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const ownLabels = (own: Own): ImportJob['own'] =>
  own.map(({ key, label }) => ({ field: ownImportField(key), label }));

/** "Column 2: Email" when the first row names the columns, "Column 2" when it does not. */
const columnLabel = (index: number, headings: readonly string[], headerRow: boolean) => {
  const heading = headings[index] ?? '';
  return headerRow && heading !== ''
    ? `Column ${String(index + 1)}: ${heading}`
    : `Column ${String(index + 1)}`;
};

export interface ColumnFieldsProps {
  readonly target: Target;
  readonly file: CsvFile;
  readonly headerRow: boolean;
  readonly own: Own;
  readonly mapping: Mapping;
  readonly onChange: (field: ImportColumnField, column: number | undefined) => void;
  /** Whether the file came from a named system, so a column can hold its reference. */
  readonly fromSystem: boolean;
  /** The required fields that something other than a column fills. */
  readonly given: readonly ImportColumnField[];
  readonly errorFor: (field: string) => string | undefined;
}

/** A select for each field, saying which column holds it. */
export function ColumnFields({
  target,
  file,
  headerRow,
  own,
  mapping,
  onChange,
  fromSystem,
  given,
  errorFor,
}: ColumnFieldsProps) {
  const labels = ownLabels(own);
  const required = requiredImportFields[target] as readonly string[];
  const updates = fromSystem && mapping[REFERENCE_FIELD] !== undefined;
  const optional = (field: ImportColumnField) =>
    updates || !required.includes(field) || given.includes(field);
  const count = Math.max(file.headings.length, 1);
  const field = (each: ImportColumnField, hint?: string) => (
    <FormField
      key={each}
      id={mappingId(each)}
      label={capitalised(fieldWords(each, labels))}
      hint={hint}
      optional={optional(each)}
      error={errorFor(mappingId(each))}
    >
      <Select
        value={mapping[each] === undefined ? '' : String(mapping[each])}
        onChange={(event) => {
          const { value } = event.currentTarget;
          onChange(each, value === '' ? undefined : Number(value));
        }}
      >
        <option value="">Not in the file</option>
        {Array.from({ length: count }, (_, index) => (
          <option key={index} value={String(index + 1)}>
            {columnLabel(index, file.headings, headerRow)}
          </option>
        ))}
      </Select>
    </FormField>
  );
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-2 text-body font-medium text-ink">
        Which column holds each field?
      </legend>
      <p className="max-w-prose text-body text-muted">
        Check each one. A field that is not in the file stays blank on a new record, and stays as it
        is on a record already here.
      </p>
      {fromSystem && (
        <div className="max-w-md">
          {field(
            REFERENCE_FIELD,
            "Each record's id in the other system. A row whose reference is already here updates that record.",
          )}
        </div>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {importFields[target].map((each) =>
          field(
            each,
            each === 'email' && !updates
              ? 'Someone with no email address is added without one, and is not emailed.'
              : undefined,
          ),
        )}
      </div>
      {own.length > 0 && (
        <>
          <p className="text-body font-medium text-ink">Your own fields</p>
          <div className="grid gap-4 md:grid-cols-2">
            {own.map(({ key }) => field(ownImportField(key)))}
          </div>
        </>
      )}
    </fieldset>
  );
}

interface Option {
  readonly value: string;
  readonly label: string;
}

const listedOptions: Readonly<Record<ListedImportField, () => readonly Option[]>> = {
  legal_form: () => Object.entries(legalForms).map(([value, label]) => ({ value, label })),
  identifier_scheme: () =>
    identifierSchemeIds.map((value) => ({ value, label: schemeLabel(value) })),
  country_code: () => countryChoices().map(({ code, name }) => ({ value: code, label: name })),
};

const optionsOf = (field: ImportColumnField, own: Own): readonly Option[] =>
  isOwnImportField(field)
    ? (own
        .find(({ key, type }) => ownImportField(key) === field && isListed(type))
        ?.options.map(({ key, label }) => ({ value: key, label })) ?? [])
    : listedOptions[field as ListedImportField]();

/** What a blank means when nobody says, for the fields that have an answer of their own. */
const blankWords: Readonly<Record<ListedImportField, string>> = {
  legal_form: 'Not given: a new record is refused',
  identifier_scheme: 'Not given: a row with a number is refused',
  country_code: 'United Kingdom',
};

export interface WordFieldsProps {
  readonly target: Target;
  readonly rows: CsvFile['records'];
  readonly own: Own;
  readonly mapping: Mapping;
  readonly choices: readonly ImportChoice[];
  readonly onChange: (field: string, value: string, means: string) => void;
}

/** What the file's own words mean, and what to take where it does not say. */
export function WordFields({ target, rows, own, mapping, choices, onChange }: WordFieldsProps) {
  const labels = ownLabels(own);
  const found = useMemo(
    () =>
      ([...importFields[target], ...own.map(({ key }) => ownImportField(key))] as const)
        .filter((field) => hasList(field, own))
        .map((field) => {
          const column = mapping[field];
          return {
            field,
            ...(column === undefined
              ? { words: [], blanks: true, tooMany: false }
              : wordsToMatch(field, column, rows, own)),
          };
        }),
    [target, own, mapping, rows],
  );
  /** Only a field of ours needs a value where the file is blank; a register, only with a number. */
  const asksBlank = (field: ImportColumnField, blanks: boolean): field is ListedImportField =>
    blanks &&
    !isOwnImportField(field) &&
    (field !== 'identifier_scheme' || mapping.identifier !== undefined);
  const shown = found.filter(
    ({ field, words, blanks }) => words.length > 0 || asksBlank(field, blanks),
  );
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-5">
      {shown.map(({ field, words, blanks, tooMany }) => {
        const label = fieldWords(field, labels);
        const id = `words-${field.replace('.', '-')}`;
        return (
          <div key={field} className="flex flex-col gap-3">
            <ValueMeanings
              id={id}
              legend={`What does the file mean by each ${label}?`}
              values={words}
              options={optionsOf(field, own)}
              meaning={(word) => meaningSoFar(choices, field, word)}
              onChange={(word, means) => {
                onChange(field, word, means);
              }}
            />
            {tooMany && (
              <p className="text-body text-muted">
                {`The column holds more than ${String(MOST_WORDS)} different words we do not know. Check that it is the right one.`}
              </p>
            )}
            {asksBlank(field, blanks) && (
              <FormField
                id={`${id}-blank`}
                label={capitalised(label)}
                hint={
                  mapping[field] === undefined
                    ? 'For every row, since the file has no column for it.'
                    : 'For the rows where the column is blank.'
                }
                className="max-w-md"
              >
                <Select
                  value={meaningSoFar(choices, field, '')}
                  onChange={(event) => {
                    onChange(field, '', event.currentTarget.value);
                  }}
                >
                  <option value="">{blankWords[field]}</option>
                  {optionsOf(field, own).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              </FormField>
            )}
          </div>
        );
      })}
    </div>
  );
}
