// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The columns of a CSV file, read in the browser so a member can say which
// column holds which field, and what the file's own words mean, before the
// file is uploaded. The server reads the whole file again and checks every
// row; nothing here is trusted.

import {
  commaFileProblem,
  countryCodeOf,
  csvRecords,
  distinctCells,
  headingAt,
  isListed,
  meaningOf,
  type CustomField,
  type ImportChoice,
  type ImportMatching,
  type MatchedColumn,
} from '@pixel-scientists/domain/platform';
import { legalForms, ORG_ID_LIST } from '@pixel-scientists/party/contracts';

import {
  IMPORT_MAX_COLUMNS,
  importFields,
  isOwnImportField,
  listedImportFields,
  ownImportField,
  REFERENCE_FIELD,
} from '../../contracts/index.ts';
import type { ImportColumnField, ImportField, ImportJob } from '../../contracts/index.ts';
import { importFieldWords } from './words.ts';

export interface CsvFile {
  /** The first record's cells, trimmed and on one line. At most IMPORT_MAX_COLUMNS. */
  readonly headings: readonly string[];
  /** Every record, the first one included. */
  readonly records: readonly (readonly string[])[];
  /** Why the service would turn the file away, in words for whoever chose it, or null. */
  readonly problem: string | null;
}

/** A file's records and the headings in the first one. */
export function readCsvFile(text: string): CsvFile {
  const records = csvRecords(text);
  const headings = (records[0] ?? []).map((cell) => cell.replace(/\s+/g, ' ').trim());
  return {
    headings:
      headings.length === 1 && headings[0] === '' ? [] : headings.slice(0, IMPORT_MAX_COLUMNS),
    records,
    // The service reads commas alone and refuses a stray quotation mark: say so before the upload.
    problem: commaFileProblem(text),
  };
}

/** Which column holds each field, counting from 1 as a spreadsheet does. */
export type Mapping = Partial<Record<ImportColumnField, number>>;

type Target = ImportJob['target'];

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Other headings people use for a field, squashed to letters and digits. */
const aliases: Readonly<Partial<Record<ImportField, readonly string[]>>> = {
  name: ['organisation', 'organisationname', 'organization', 'organizationname', 'orgname'],
  legal_form: ['legalform', 'type', 'organisationtype'],
  address_line1: ['address', 'address1', 'addressline1', 'street'],
  address_line2: ['address2', 'addressline2'],
  town: ['town', 'city', 'towncity'],
  country_code: ['country', 'countrycode'],
  identifier_scheme: ['register', 'scheme', 'identifierscheme'],
  identifier: ['identifier', 'number', 'charitynumber', 'companynumber', 'registrationnumber'],
  given_name: ['firstname', 'givenname', 'forename'],
  family_name: ['lastname', 'familyname', 'surname'],
  email: ['email', 'emailaddress'],
  phone: ['phone', 'phonenumber', 'telephone', 'mobile'],
};

/** Headings other systems use for a record's own id. */
const REFERENCES = ['reference', 'ref', 'id', 'recordid', 'externalid', 'uniqueid', 'accountid'];

/**
 * A first guess at which column holds each field, from the headings: a
 * heading that names the field, or a usual alternative. Each column is
 * guessed for one field at most. The member checks and changes it.
 */
export function guessMapping(
  target: Target,
  headings: readonly string[],
  own: readonly CustomField[] = [],
): Mapping {
  const squashed = headings.map(squash);
  const taken = new Set<number>();
  const mapping: Mapping = {};
  const guess = (field: ImportColumnField, names: readonly string[]) => {
    const index = squashed.findIndex((heading, at) => !taken.has(at) && names.includes(heading));
    if (index === -1) return;
    taken.add(index);
    mapping[field] = index + 1;
  };
  for (const field of importFields[target]) {
    guess(field, [squash(field), squash(importFieldWords[field]), ...(aliases[field] ?? [])]);
  }
  for (const { key, label } of own) guess(ownImportField(key), [squash(label), squash(key)]);
  guess(REFERENCE_FIELD, REFERENCES);
  return mapping;
}

/** Every field a file of this kind can fill. */
export const fieldsOf = (target: Target, own: readonly CustomField[]): ImportColumnField[] => [
  ...importFields[target],
  REFERENCE_FIELD,
  ...own.map(({ key }) => ownImportField(key)),
];

/** A saved matching over a file's headings, without the columns the file does not have. */
export function mappingFrom(
  { columns }: ImportMatching,
  headings: readonly string[],
  fields: readonly ImportColumnField[],
): Mapping {
  const mapping: Mapping = {};
  for (const { field, heading } of columns) {
    const known = fields.find((each) => each === field);
    const at = headingAt(headings, heading);
    if (known !== undefined && at !== -1) mapping[known] = at + 1;
  }
  return mapping;
}

/**
 * The columns to save under a name, by heading, or the number of a column
 * that has no heading of its own to be found by next time.
 */
export function columnsToSave(
  mapping: readonly (readonly [ImportColumnField, number])[],
  headings: readonly string[],
): MatchedColumn[] | number {
  const columns: MatchedColumn[] = [];
  for (const [field, column] of mapping) {
    const heading = headings[column - 1] ?? '';
    if (heading === '' || headingAt(headings, heading) !== column - 1) return column;
    columns.push({ field, heading: heading.slice(0, 200) });
  }
  return columns;
}

/** More different words than this and the column is most likely the wrong one. */
export const MOST_WORDS = 60;

/** Whether the import reads a word for a field without being told what it means. */
function isKnown(field: ImportColumnField, word: string, own: readonly CustomField[]): boolean {
  const wanted = word.toLowerCase();
  if (field === 'legal_form') {
    return Object.entries(legalForms).some(
      ([code, label]) => code === wanted || label.toLowerCase() === wanted,
    );
  }
  if (field === 'country_code') return countryCodeOf(word) !== null;
  if (field === 'identifier_scheme') return ORG_ID_LIST.test(word.toUpperCase());
  return (
    own
      .find(({ key }) => ownImportField(key) === field)
      ?.options.some(({ key, label }) => key === wanted || label.toLowerCase() === wanted) ?? true
  );
}

/** Whether a field takes a value from a list, so a file's words may need a meaning. */
export function hasList(field: ImportColumnField, own: readonly CustomField[]): boolean {
  if (!isOwnImportField(field)) return (listedImportFields as readonly string[]).includes(field);
  const found = own.find(({ key }) => ownImportField(key) === field);
  return found !== undefined && isListed(found.type);
}

/** The words a column uses that the import does not know, and whether any cell is blank. */
export function wordsToMatch(
  field: ImportColumnField,
  column: number,
  rows: CsvFile['records'],
  own: readonly CustomField[],
): { readonly words: readonly string[]; readonly blanks: boolean; readonly tooMany: boolean } {
  const several = own.some(
    ({ key, type }) => ownImportField(key) === field && type === 'multi_choice',
  );
  const words = distinctCells(rows, column - 1, 5000, several ? ';' : undefined).filter(
    (word) => word.length <= 200 && !isKnown(field, word, own),
  );
  return {
    words: words.slice(0, MOST_WORDS),
    blanks: rows.some((row) => (row[column - 1] ?? '').trim() === ''),
    tooMany: words.length > MOST_WORDS,
  };
}

/** What a word means so far, or nothing. */
export const meaningSoFar = (
  choices: readonly ImportChoice[],
  field: string,
  word: string,
): string => {
  const means = meaningOf(choices, field, word);
  return means === word ? '' : means;
};

/** The meanings with one changed, or taken away when `means` is empty. */
export const withMeaning = (
  choices: readonly ImportChoice[],
  field: string,
  value: string,
  means: string,
): ImportChoice[] => [
  ...choices.filter(
    (choice) => choice.field !== field || choice.value.toLowerCase() !== value.toLowerCase(),
  ),
  ...(means === '' ? [] : [{ field, value, means }]),
];
