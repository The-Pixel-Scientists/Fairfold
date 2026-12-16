// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A historic file manifest, read in the browser: a CSV with a header row
// naming, for each file, its name and the reference of the grant or
// organisation it belongs to, with an optional label and date. Any number of
// rows: the browser sends them on in pages. Rows with a problem are listed
// by their line, and the rest go ahead.

import type { ManifestRow } from './routes.ts';

/** The headings a manifest may use for each column, in lower case. */
export const manifestHeadings = {
  fileName: ['file', 'file name', 'filename', 'file_name'],
  reference: ['reference', 'grant reference', 'organisation reference', 'record', 'id'],
  label: ['label', 'title', 'description'],
  documentOn: ['date', 'document date', 'dated'],
} as const;

export interface ManifestProblem {
  /** The line of the file, counting the header as line 1. */
  readonly line: number;
  readonly message: string;
}

export interface ParsedManifest {
  readonly rows: readonly ManifestRow[];
  readonly problems: readonly ManifestProblem[];
  /** Set when the file cannot be read at all, such as a missing column. */
  readonly refusal: string | null;
}

/** CSV records, quotes and doubled quotes understood, any line ending. */
export function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      record.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && body[index + 1] === '\n') index += 1;
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (cell !== '' || record.length > 0) {
    record.push(cell);
    records.push(record);
  }
  return records;
}

/** A date as YYYY-MM-DD from YYYY-MM-DD or DD/MM/YYYY, or null when it is not one. */
export function manifestDate(value: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const uk = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const [year, month, day] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : uk
      ? [Number(uk[3]), Number(uk[2]), Number(uk[1])]
      : [0, 0, 0];
  if (year === 0) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1) return null;
  return date.toISOString().slice(0, 10);
}

const plain = (value: string) => value.replace(/[\t\n\r]+/g, ' ').trim();

/** The manifest's rows, numbered from 1 in file order, and what is wrong with any. */
export function parseManifest(text: string): ParsedManifest {
  const records = csvRecords(text).filter((record) => record.some((cell) => cell.trim() !== ''));
  const [header, ...body] = records;
  if (header === undefined) {
    return { rows: [], problems: [], refusal: 'The manifest is empty.' };
  }
  const headings = header.map((cell) => cell.trim().toLowerCase());
  const column = (names: readonly string[]) => headings.findIndex((name) => names.includes(name));
  const columns = {
    fileName: column(manifestHeadings.fileName),
    reference: column(manifestHeadings.reference),
    label: column(manifestHeadings.label),
    documentOn: column(manifestHeadings.documentOn),
  };
  if (columns.fileName === -1 || columns.reference === -1) {
    return {
      rows: [],
      problems: [],
      refusal:
        'The manifest needs a header row with a File column and a Reference column. Label and Date are optional.',
    };
  }
  const rows: ManifestRow[] = [];
  const problems: ManifestProblem[] = [];
  body.forEach((record, index) => {
    const line = index + 2;
    const cell = (at: number) => (at === -1 ? '' : plain(record[at] ?? ''));
    const fileName = cell(columns.fileName).normalize('NFC');
    const reference = cell(columns.reference);
    const label = cell(columns.label);
    const dated = cell(columns.documentOn);
    if (fileName === '' || /[/\\]/.test(fileName) || fileName.length > 255) {
      problems.push({ line, message: 'Give the file name alone, without a folder.' });
      return;
    }
    if (reference === '' || reference.length > 200) {
      problems.push({ line, message: 'Give the reference of the grant or organisation.' });
      return;
    }
    const documentOn = dated === '' ? null : manifestDate(dated);
    if (dated !== '' && documentOn === null) {
      problems.push({ line, message: 'Write the date as 2019-06-30 or 30/06/2019.' });
      return;
    }
    rows.push({
      row: rows.length + 1,
      fileName,
      reference,
      label: label === '' ? null : label.slice(0, 200),
      documentOn,
    });
  });
  return { rows, problems, refusal: null };
}
