// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One import row (ADR 0025): the cells a column mapping picked out, what is
// wrong with them, and what would make it the same record as an earlier row.
// Rows are read by the contract's readImportRow(), which uses party's own
// schemas. A cell that holds a formula or hidden characters is refused and
// never stored.

import { searchKey } from '@pixel-scientists/domain/platform';
import type { NewParty, PartyKind } from '@pixel-scientists/party/contracts';

import {
  importFields,
  isOwnImportField,
  plainRules,
  readImportRow,
  REFERENCE_FIELD,
  type ImportCells,
  type ImportColumnField,
  type ImportField,
  type ImportRowError,
  type ImportRules,
  type ReadImportRow,
} from '../../contracts/index.ts';

export type Cells = ImportCells;

/** Longest cell kept: longer than any field but the funder's own long text. */
const CELL_MAX = 500;
const OWN_CELL_MAX = 2001;

const cellMax = (field: string) => (isOwnImportField(field) ? OWN_CELL_MAX : CELL_MAX);

/** A stored row read again. Null for one with an error, or whose cells were erased. */
export function readStored(
  target: PartyKind,
  cells: Cells,
  rules: ImportRules,
  existing?: Partial<Record<ImportField, string>>,
): (ReadImportRow & { readonly party: NewParty }) | null {
  if (Object.keys(cells).length === 0) return null;
  const read = readImportRow(target, cells, rules, existing);
  return read.party === null ? null : { ...read, party: read.party };
}

/** What identifies a new record within its file, to refuse the same one twice. */
function sameRecord(target: PartyKind, cells: Cells): string {
  const text = (value: string | undefined) => (value ?? '').trim().toLowerCase();
  // "St Mary’s  Hall" is "St Mary's Hall": the apostrophe and the spacing are how it was typed.
  const name = (value: string | undefined) => searchKey(value ?? '');
  if (target === 'organisation') {
    return `${name(cells.name)}|${text(cells.postcode).replace(/\s+/g, '')}`;
  }
  // Without an address, the same name and phone number is the same person twice.
  return (
    text(cells.email) ||
    [name(cells.given_name), name(cells.family_name), text(cells.phone)].join('|')
  );
}

const NOT_STORED: readonly string[] = ['formula', 'hidden_characters'];

/** The cells a mapping (column number to field) picks out of a record of the file. */
export function cellsOf(
  mapping: Readonly<Record<string, ImportColumnField>>,
  record: readonly string[],
): Cells {
  const cells: Cells = {};
  for (const [column, field] of Object.entries(mapping)) {
    const value = record[Number(column) - 1];
    if (value !== undefined) cells[field] = value;
  }
  return cells;
}

/** The record a row's reference found, as the check needs it. */
export interface MatchedRecord {
  readonly id: string;
  /** The record's values as cells; null when it is the other kind of record. */
  readonly values: Partial<Record<ImportField, string>> | null;
}

/** What earlier rows of the file held. */
export interface Seen {
  readonly references: Set<string>;
  readonly matched: Set<string>;
  readonly records: Set<string>;
}

export const nothingSeen = (): Seen => ({
  references: new Set(),
  matched: new Set(),
  records: new Set(),
});

export interface CheckedRow {
  readonly cells: Cells;
  readonly errors: ImportRowError[];
}

/** A row's cells checked, against the record its reference found if any. */
export function checkRow(
  target: PartyKind,
  raw: Cells,
  seen: Seen,
  rules: ImportRules = plainRules,
  match?: MatchedRecord,
): CheckedRow {
  const read = readImportRow(target, raw, rules, match?.values ?? undefined);
  const codes = new Map(read.errors.map(({ field, code }) => [field, code]));
  for (const [field, value] of Object.entries(raw)) {
    if (value?.includes('\0') === true) codes.set(field as ImportColumnField, 'hidden_characters');
  }
  if (match !== undefined && match.values === null) codes.set(REFERENCE_FIELD, 'other_kind');
  if (read.reference !== null && !codes.has(REFERENCE_FIELD)) {
    // Two references can find one record, once two records here were merged.
    if (
      seen.references.has(read.reference) ||
      (match !== undefined && seen.matched.has(match.id))
    ) {
      codes.set(REFERENCE_FIELD, 'repeated_in_file');
    }
    seen.references.add(read.reference);
    if (match !== undefined) seen.matched.add(match.id);
  }
  if (codes.size === 0 && match === undefined) {
    const key = sameRecord(target, raw);
    if (seen.records.has(key)) {
      const field =
        target === 'organisation'
          ? 'name'
          : (raw.email ?? '').trim() === ''
            ? 'family_name'
            : 'email';
      codes.set(field, 'repeated_in_file');
    }
    seen.records.add(key);
  }
  const cells: Cells = {};
  const fields = Object.keys(raw) as ImportColumnField[];
  const ordered = [
    ...importFields[target].filter((field) => fields.includes(field)),
    ...fields.filter((field) => field === REFERENCE_FIELD || isOwnImportField(field)),
  ];
  for (const field of ordered) {
    const value = raw[field];
    if (value !== undefined && !NOT_STORED.includes(codes.get(field) ?? '')) {
      cells[field] = value.slice(0, cellMax(field));
    }
  }
  return { cells, errors: [...codes].map(([field, code]) => ({ field, code })) };
}
