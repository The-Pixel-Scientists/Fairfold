// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the import screens say about states, failures and fields. A row's
// error is said by its field and code; a cell's value is never in it.

import { formatNumber } from '@pixel-scientists/domain/platform';

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  isOwnImportField,
  REFERENCE_FIELD,
} from '../../contracts/index.ts';
import type {
  ImportColumnField,
  ImportField,
  ImportJob,
  ImportRowNote,
  ImportRowOutcome,
  ImportRowStatus,
} from '../../contracts/index.ts';

export const importFieldWords = {
  name: 'name',
  legal_form: 'legal form',
  address_line1: 'address line 1',
  town: 'town or city',
  postcode: 'postcode',
  address_line2: 'address line 2',
  country_code: 'country',
  website: 'website',
  identifier_scheme: 'identifier register',
  identifier: 'identifier',
  given_name: 'first name',
  family_name: 'last name',
  email: 'email address',
  phone: 'phone number',
} as const satisfies Record<ImportField, string>;

/** Any field a column can fill, in words: the funder's own fields by their names. */
export function fieldWords(field: ImportColumnField, own: ImportJob['own']): string {
  if (field === REFERENCE_FIELD) return 'reference in that system';
  if (isOwnImportField(field)) {
    return own.find((each) => each.field === field)?.label ?? field.slice('own.'.length);
  }
  return importFieldWords[field];
}

/** What the trial run found, one for each row. */
export const statusWords = {
  add: 'New',
  change: 'Changes',
  same: 'No change',
  duplicate: 'Likely duplicate',
  error: 'Refused',
} as const satisfies Record<ImportRowStatus, string>;

export const statusTones = {
  add: 'success',
  change: 'info',
  same: 'neutral',
  duplicate: 'warning',
  error: 'danger',
} as const satisfies Record<ImportRowStatus, string>;

/** What a finished import did with a row. */
export const outcomeWords = {
  added: 'Added',
  changed: 'Changed',
  linked: 'Reference added',
  left: 'Left alone',
  moved_on: 'Left alone: changed since the check',
} as const satisfies Record<ImportRowOutcome, string>;

export const noteWords = {
  email_kept:
    'The file has a different email address. An import never changes one, so change it on the record if it is right.',
  identifier_kept:
    'The file has a different number for the same register. An import never changes one, so change it on the record if it is right.',
  record_changed: 'Someone has changed this record since the check, so it was left alone.',
} as const satisfies Record<ImportRowNote, string>;

export const stateWords = {
  queued: 'Waiting to check the file',
  checking: 'Checking the file',
  ready: 'Checked. Nothing has been saved yet',
  failed: 'The file could not be used',
  importing: 'Importing records',
  completed: 'Import finished',
} as const satisfies Record<ImportJob['state'], string>;

const megabytes = IMPORT_MAX_BYTES / (1024 * 1024);

export const failureWords = {
  file_unreadable:
    'The file could not be read. Check that it opens in a spreadsheet, then upload it again.',
  not_csv:
    'The file is not a CSV file. Save it as CSV from your spreadsheet, then upload it again.',
  too_large: `The file is larger than ${String(megabytes)} MB. Split it into smaller files and upload each one.`,
  too_many_rows: `The file has more than ${String(IMPORT_MAX_ROWS)} rows. Split it into smaller files and upload each one.`,
  too_many_columns: `The file has more than ${String(IMPORT_MAX_COLUMNS)} columns. Remove the columns you do not need, then upload it again.`,
  no_rows:
    'The file has no rows to import. Add the records below the header row, then upload it again.',
} as const satisfies Record<NonNullable<ImportJob['failure']>, string>;

export const targetWords = {
  organisation: ['organisation', 'organisations'],
  person: ['person', 'people'],
} as const;

/** "1 organisation" or "120 people". */
export const counted = (target: ImportJob['target'], count: number): string => {
  const [one, many] = targetWords[target];
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
};

/** What an import adds and updates, such as "add 3 organisations and update 1 organisation". */
export function workWords(
  target: ImportJob['target'],
  verbs: { readonly add: string; readonly update: string },
  { adding, updating }: { readonly adding: number; readonly updating: number },
): string {
  const parts = [
    ...(adding > 0 ? [`${verbs.add} ${counted(target, adding)}`] : []),
    ...(updating > 0 ? [`${verbs.update} ${counted(target, updating)}`] : []),
  ];
  const text = parts.join(' and ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "3 rows" or "1 row". */
export const rowsWords = (count: number): string =>
  `${formatNumber(count)} ${count === 1 ? 'row' : 'rows'}`;
