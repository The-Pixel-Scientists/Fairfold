// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a CSV file in the browser (ADR 0067), so a person can match its
// columns and say what its words mean before anything is sent. The API reads
// every cell again and trusts nothing worked out here.

/** What may stand between the columns of a file. */
export type CsvSeparator = ',' | ';' | '\t';

/**
 * What separates a file's columns where it is not a comma: a semicolon, as a
 * spreadsheet set up for much of Europe saves CSV, or a tab. Judged by the
 * first two lines with anything in them, quoted values left out: each holds
 * more of the mark than commas, and both hold as many, so a heading with a
 * semicolon in its words is not taken for one.
 */
export function otherSeparator(file: string): Exclude<CsvSeparator, ','> | null {
  const lines = file
    .slice(0, 100_000)
    .replace(/^\uFEFF/, '')
    .replaceAll(/"[^"]*"/g, '')
    .split(/\r\n?|\n/)
    .filter((line) => line.trim() !== '')
    .slice(0, 2);
  const [first, second] = lines;
  if (first === undefined) return null;
  const times = (line: string, mark: string) => line.split(mark).length - 1;
  for (const mark of [';', '\t'] as const) {
    const count = times(first, mark);
    if (count === 0 || count <= times(first, ',')) continue;
    if (second === undefined || times(second, mark) === count) return mark;
  }
  return null;
}

/**
 * Why a file cannot be read where only commas are taken, in words for the
 * person who chose it, or null where nothing is wrong: its columns are
 * separated another way, or a row has a quotation mark in the middle of a
 * value, which a CSV file may only hold inside a quoted value.
 */
export function commaFileProblem(file: string): string | null {
  const mark = otherSeparator(file);
  if (mark !== null) {
    return `This file uses ${mark === ';' ? 'semicolons' : 'tabs'} between columns, where commas are needed. Save it again with commas between columns, then choose it again.`;
  }
  const row = strayQuoteRow(file);
  return row === null
    ? null
    : `Row ${String(row)} has a quotation mark in the middle of a value. Take the mark out, or open the file in a spreadsheet and save it as CSV again, then choose it again.`;
}

/**
 * The row, counting from 1 as a spreadsheet does, of the first quotation mark
 * that neither opens a value nor stands inside a quoted one, or null.
 */
function strayQuoteRow(file: string): number | null {
  const text = file.replace(/^\uFEFF/, '');
  let row = 1;
  let quoted = false;
  let closed = false;
  let empty = true;
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (quoted) {
      if (char !== '"') continue;
      if (text.charAt(at + 1) === '"') at += 1;
      else [quoted, closed] = [false, true];
    } else if (char === ',') [closed, empty] = [false, true];
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text.charAt(at + 1) === '\n') at += 1;
      row += 1;
      [closed, empty] = [false, true];
    } else if (char === ' ') continue;
    else if (closed || (char === '"' && !empty)) return row;
    else if (char === '"') quoted = true;
    else empty = false;
  }
  return quoted ? row : null;
}

/**
 * CSV records, quotes and doubled quotes understood, any line ending. The
 * columns are separated by commas unless another mark is given.
 */
export function csvRecords(text: string, separator: CsvSeparator = ','): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  /** Whether a quoted run has ended in this cell, so another may follow it as before. */
  let closed = false;
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        cell += char;
      }
    } else if (char === '"' && (cell.trim() === '' || closed)) {
      // A mark in the middle of a value that no mark opened is the mark itself, as in 5" pipe.
      // Spaces before the opening mark, as in `GR-1, "Smith, John"`, are not part of the value.
      if (!closed) cell = '';
      quoted = true;
    } else if (char === separator) {
      record.push(cell);
      cell = '';
      closed = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && body[index + 1] === '\n') index += 1;
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
      closed = false;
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

/** The words a column holds, each once and trimmed, in the order they first appear. */
export function distinctCells(
  rows: readonly (readonly string[])[],
  column: number,
  limit: number,
  /** What separates several words in one cell, where the field takes several. */
  separator?: string,
): string[] {
  const words = new Set<string>();
  for (const row of rows) {
    const cell = row[column] ?? '';
    for (const word of separator === undefined ? [cell] : cell.split(separator)) {
      if (word.trim() !== '') words.add(word.trim());
      if (words.size >= limit) return [...words];
    }
  }
  return [...words];
}

/**
 * A cell's words on one line, as a record keeps them: a line break or a tab
 * inside the cell is a space, and marks nobody can see are left out, such as
 * the zero-width space a web page leaves in a copied name. So one cell that a
 * spreadsheet wrapped over two lines does not stop a whole file being read.
 */
export const cellWords = (cell: string): string =>
  cell
    .replaceAll(/[\p{Cf}\p{Cs}]/gu, '')
    .replaceAll(/[\p{Cc}\p{Z}]+/gu, ' ')
    .trim();

/** One row of a file, by its number as a spreadsheet shows it. */
export interface CsvRow {
  readonly row: number;
  readonly cells: readonly string[];
}

/** A file with more stray quotation marks than this is read as a spreadsheet would read it. */
const STRAY_QUOTES = 20;

/**
 * The rows of a file with values separated by commas, semicolons or tabs, less
 * any that are blank, which still count towards the numbers of the rest. A
 * quotation mark that opens a value and is never closed, or is closed only
 * lines later in the middle of another value, is read as the mark itself, so
 * the rows after it are not lost inside one value.
 */
export function readCsvRows(file: string): CsvRow[] {
  const text = file.replace(/^\uFEFF/, '');
  const first = text
    .slice(0, Math.max(0, text.search(/\r|\n/)) || undefined)
    .replaceAll(/"[^"]*"/g, '');
  const counts = [',', ';', '\t'].map((mark) => [mark, first.split(mark).length] as const);
  const [separator = ','] = counts.toSorted((a, b) => b[1] - a[1])[0] ?? [];
  const rows: CsvRow[] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  let opened = 0;
  let strays = 0;
  let number = 0;
  const endRow = () => {
    row.push(value);
    number += 1;
    if (row.some((cell) => cell.trim() !== '')) rows.push({ row: number, cells: row });
    [row, value] = [[], ''];
  };
  /** Whether a value can end here: at a separator, the end of a line or of the file. */
  const endsAt = (at: number) =>
    at >= text.length || [separator, '\n', '\r'].includes(text.charAt(at));
  for (let at = 0; at < text.length; at += 1) {
    const letter = text.charAt(at);
    let stray = false;
    if (quoted) {
      if (letter !== '"') value += letter;
      else if (text.charAt(at + 1) === '"') {
        value += '"';
        at += 1;
      } else {
        quoted = false;
        // Closed lines later and in the middle of a value: it was never a pair.
        stray = /[\r\n]/.test(value) && !endsAt(at + 1);
      }
      stray ||= quoted && at >= text.length - 1;
    } else if (letter === '"' && value === '') {
      quoted = true;
      opened = at;
      stray = at === text.length - 1;
    } else if (letter === separator) {
      row.push(value);
      value = '';
    } else if (letter === '\n') endRow();
    else if (letter !== '\r') value += letter;
    else if (text.charAt(at + 1) !== '\n') endRow();
    // Nothing has ended since that mark, so go back and read it as itself.
    if (stray && strays < STRAY_QUOTES) {
      strays += 1;
      [quoted, value, at] = [false, '"', opened];
    }
  }
  if (value !== '' || row.length > 0) endRow();
  return rows;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** The number of a month by its name or the start of it, such as "Sept", or 0. */
const monthNamed = (word: string): number =>
  word.length < 3 ? 0 : MONTHS.findIndex((month) => month.startsWith(word.toLowerCase())) + 1;

/**
 * A day as a file writes it, or null. A day written with slashes is read
 * day first, as it is written in the United Kingdom.
 */
export function readDay(value: string): string | null {
  const text = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
  const uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?: .*)?$/.exec(text);
  const named = /^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4}|\d{2})$/i.exec(text);
  const parts =
    iso !== null
      ? [iso[1], iso[2], iso[3]]
      : uk !== null
        ? [uk[3], uk[2], uk[1]]
        : named !== null
          ? [named[3], String(monthNamed(named[2] ?? '')), named[1]]
          : null;
  if (parts === null) return null;
  const [year = '', month = '', on = ''] = parts;
  const day = `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, '0')}-${on.padStart(2, '0')}`;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : null;
}

/** Which column each field is probably in, by the headings it is known by, counting from 0. */
export function columnsNamed<Field extends string>(
  row: readonly string[],
  headings: Readonly<Record<Field, readonly string[]>>,
): Partial<Record<Field, number>> {
  const words = row.map((heading) =>
    heading
      .trim()
      .toLowerCase()
      .replaceAll(/[_\s]+/g, ' '),
  );
  const found: Partial<Record<Field, number>> = {};
  for (const field of Object.keys(headings) as Field[]) {
    const at = words.findIndex((heading) => headings[field].includes(heading));
    if (at !== -1) found[field] = at;
  }
  return found;
}
