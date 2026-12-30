// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads grants from an Excel workbook (.xlsx), which is what most funders who
// publish their own grants give (ADR 0086). A workbook is a zip of XML files:
// one lists the sheets, one holds the words the cells share, and each sheet
// has a file of its own. The first sheet with 360Giving's column titles is
// read, a row at a time, into the same rows a CSV file gives.

import { grantRows, UnreadableFile } from './read-file.ts';
import { xmlReader } from './xml.ts';
import { zipFiles, type ZipFile } from './zip.ts';

/** The largest workbook taken, as it arrives. It is held whole while it is read. */
export const MAX_WORKBOOK_BYTES = 30 * 1024 * 1024;
/** What one sheet may unpack to. It is read as it unpacks. */
const MAX_SHEET_BYTES = 2 * 1024 * 1024 * 1024;
/** The words cells share are held while the sheet is read. */
const MAX_SHARED_BYTES = 64 * 1024 * 1024;
const MAX_LIST_BYTES = 4 * 1024 * 1024;
/** What the whole workbook may unpack to: one full sheet, the shared words and its lists. */
const MAX_UNPACKED_BYTES = MAX_SHEET_BYTES + MAX_SHARED_BYTES + 2 * MAX_LIST_BYTES;
/** Excel keeps no more of one cell than this. */
const MAX_CELL = 32_767;
/** Cells further right than this are left out. 360Giving's columns are far fewer. */
const MAX_COLUMNS = 5000;

const DAY_MS = 86_400_000;
/** Day 0 of Excel's two calendars. The first is a day early because it counts 29 February 1900. */
const EPOCH_1900 = Date.UTC(1899, 11, 30);
const EPOCH_1904 = Date.UTC(1904, 0, 1);

/** The columns that hold a day, which a cell keeps as a count of days. */
const DAY_TITLES = /\bdate\b/i;

/** Column C is 2. */
function columnAt(reference: string): number {
  let at = 0;
  for (const letter of /^[A-Z]{1,3}/.exec(reference)?.[0] ?? '') {
    at = at * 26 + letter.charCodeAt(0) - 64;
  }
  return at - 1;
}

interface Cell {
  readonly text: string;
  /** Whether it was kept as a number, which a day is too. */
  readonly number: boolean;
}

async function sharedWords(file: ZipFile | undefined): Promise<readonly string[]> {
  const words: string[] = [];
  if (file === undefined) return words;
  let item: string | null = null;
  let inText = false;
  let sound = 0;
  const reader = xmlReader({
    open(name) {
      if (name === 'si') item = '';
      // How a word is said, which Japanese and Chinese sheets keep beside it, is not the word.
      if (name === 'rPh') sound += 1;
      inText = name === 't' && sound === 0;
    },
    close(name) {
      if (name === 'rPh') sound -= 1;
      if (name === 'si' && item !== null) {
        words.push(item);
        item = null;
      }
      inText = false;
    },
    text(more) {
      if (inText && item !== null && item.length < MAX_CELL) item += more;
    },
  });
  for await (const text of file.text(MAX_SHARED_BYTES)) reader.push(text);
  reader.end();
  return words;
}

/** The rows of a sheet as they unpack, a batch at a time. */
async function* sheetRows(file: ZipFile, shared: readonly string[]): AsyncGenerator<Cell[][]> {
  let rows: Cell[][] = [];
  let row: Cell[] = [];
  let at = -1;
  let type = 'n';
  let value = '';
  let inValue = false;
  const empty: Cell = { text: '', number: false };
  const reader = xmlReader({
    open(name, attributes) {
      if (name === 'row') {
        row = [];
        at = -1;
      } else if (name === 'c') {
        const reference = attributes.get('r');
        at = reference === undefined ? at + 1 : columnAt(reference);
        type = attributes.get('t') ?? 'n';
        value = '';
      }
      inValue = name === 'v' || name === 't';
    },
    close(name) {
      inValue = false;
      if (name === 'c' && at >= 0 && at < MAX_COLUMNS) {
        while (row.length < at) row.push(empty);
        if (type === 's') row[at] = { text: shared[Number(value)] ?? '', number: false };
        else if (type === 'n') row[at] = { text: value.trim(), number: value.trim() !== '' };
        // An error, such as #N/A, is nothing.
        else row[at] = { text: type === 'e' ? '' : value, number: false };
      } else if (name === 'row') {
        rows.push(row);
        row = [];
      }
    },
    text(more) {
      if (inValue && value.length < MAX_CELL) value += more;
    },
  });
  for await (const text of file.text(MAX_SHEET_BYTES)) {
    reader.push(text);
    if (rows.length > 0) yield rows;
    rows = [];
  }
  reader.end();
}

/** Each sheet's file, in the order a person sees them, and which calendar it counts days by. */
async function sheets(files: ReadonlyMap<string, ZipFile>) {
  const read = async (
    path: string,
    open: (name: string, attributes: ReadonlyMap<string, string>) => void,
  ) => {
    const file = files.get(path);
    if (file === undefined) throw new UnreadableFile();
    const reader = xmlReader({ open, close: () => undefined, text: () => undefined });
    for await (const text of file.text(MAX_LIST_BYTES)) reader.push(text);
    reader.end();
  };
  const targets = new Map<string, string>();
  await read('xl/_rels/workbook.xml.rels', (name, attributes) => {
    if (name !== 'Relationship') return;
    const target = attributes.get('Target') ?? '';
    targets.set(
      attributes.get('Id') ?? '',
      target.startsWith('/') ? target.slice(1) : `xl/${target}`,
    );
  });
  const found: ZipFile[] = [];
  let epoch = EPOCH_1900;
  await read('xl/workbook.xml', (name, attributes) => {
    if (name === 'workbookPr' && /^(1|true)$/.test(attributes.get('date1904') ?? '')) {
      epoch = EPOCH_1904;
    }
    if (name !== 'sheet') return;
    const file = files.get(targets.get(attributes.get('id') ?? '') ?? '');
    // A sheet is looked at once, however many times the workbook lists it.
    if (file !== undefined && !found.includes(file)) found.push(file);
  });
  return { found, epoch };
}

/** The words a cell shows, for the reader that takes the same columns from a CSV file. */
function shown({ text, number }: Cell, day: boolean, epoch: number): string {
  if (!number) return text;
  const value = Number(text);
  if (!Number.isFinite(value)) return '';
  if (!day) return String(value);
  const on = new Date(epoch + Math.floor(value) * DAY_MS);
  // A column of dates can hold a year alone, or a mistake, which is no day.
  return value < 366 || Number.isNaN(on.getTime()) ? text : on.toISOString().slice(0, 10);
}

/** The grants in a workbook, a batch at a time. Throws UnreadableFile where it has none of the titles. */
export async function* workbookGrants(bytes: Buffer): AsyncGenerator<unknown[]> {
  const files = zipFiles(bytes, MAX_UNPACKED_BYTES);
  const { found, epoch } = await sheets(files);
  let shared: readonly string[] | null = null;
  for (const sheet of found) {
    shared ??= await sharedWords(files.get('xl/sharedStrings.xml'));
    const reader = grantRows();
    let days: readonly boolean[] | null = null;
    for await (const rows of sheetRows(sheet, shared)) {
      const cells: string[][] = [];
      for (const row of rows) {
        if (row.every(({ text }) => text.trim() === '')) continue;
        days ??= row.map(({ text }) => DAY_TITLES.test(text));
        const known = days;
        cells.push(row.map((cell, at) => shown(cell, known[at] ?? false, epoch)));
      }
      const [first] = cells;
      if (first === undefined) continue;
      // Notes and lists of codes have sheets of their own, before or after the grants.
      if (!reader.begun() && !reader.fits(first)) break;
      yield reader.take(cells);
    }
    if (reader.begun()) return;
  }
  throw new UnreadableFile();
}
