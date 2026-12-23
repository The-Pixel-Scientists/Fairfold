// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Scottish and Northern Irish charity registers as their regulators
// publish them in CSV (ADR 0031). Each file has a header naming its columns
// and one row per charity. Columns are found by name, never by place, under
// the names the regulator's own field list and its files use, so a column
// added or moved changes nothing here. Only the columns below are read: the
// address, which can be a trustee's home, and everything else a row carries
// never leave this file. The file's text travels into no error.
//
// A file missing a column a lookup needs, with a row of the wrong width, a
// number that is not the register's, a blank name or the same number twice
// is refused whole. A date or figure that cannot be read is left out, as a
// blank one is, so one odd cell never costs a day's register.

import { csvRows } from '../screening/csv.ts';
import { HIDDEN } from '../../contracts/schemas.ts';
import { Refused, refuse } from './parse.ts';

/** The registers read from a download, with the list each one's file loads as. */
export const downloadedRegisters = { oscr: 'oscr_register', ccni: 'ccni_register' } as const;

export type DownloadedRegister = keyof typeof downloadedRegisters;

/** One charity as assure.load_reference_list() takes it. */
export interface RegisterRow {
  readonly identifier: string;
  readonly name: string;
  readonly status: 'registered' | 'removed';
  readonly registered_on: string | null;
  readonly removed_on: string | null;
  readonly accounts_period_end: string | null;
  readonly income_minor: number | null;
  readonly expenditure_minor: number | null;
}

const MAX_NAME = 300;
/** Far above either register, and any figure a charity files. */
const MAX_ROWS = 500_000;
const MAX_POUNDS = 1e11;
/** Each download must hold at least this share of the rows the last one did (ADR 0031). */
const MAX_DROP = 0.1;
/** The fewest charities a whole register has: each has held several times this for years. */
export const MIN_CHARITIES: Readonly<Record<DownloadedRegister, number>> = {
  oscr: 10_000,
  ccni: 3_000,
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function realDay(yyyy: string, mm: string, dd: string): string | null {
  const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  const day = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** A day as the files write one, with any time of day after it left off, or null. */
export function dayOf(cell: string): string | null {
  const value = cell.trim();
  const slashed = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s.*)?$/.exec(value);
  if (slashed !== null) return realDay(slashed[3] ?? '', slashed[2] ?? '', slashed[1] ?? '');
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(value);
  if (iso !== null) return realDay(iso[1] ?? '', iso[2] ?? '', iso[3] ?? '');
  const worded = /^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-](\d{4})(?:\s.*)?$/.exec(value);
  if (worded === null) return null;
  const month = MONTHS.indexOf((worded[2] ?? '').toLowerCase());
  return month === -1 ? null : realDay(worded[3] ?? '', String(month + 1), worded[1] ?? '');
}

/** Pounds as pence, or null when blank, below zero or not an amount. */
export function penceOf(cell: string): number | null {
  const value = cell.trim().replace(/^£/, '').replaceAll(',', '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return null;
  const pence = Math.round(Number(value) * 100);
  return pence > MAX_POUNDS * 100 ? null : pence;
}

/** The name on one line, or refuses a blank one. A register's stray control character becomes a space. */
function nameOf(cell: string): string {
  const name = Array.from(cell)
    .map((character) => (HIDDEN.test(character) ? ' ' : character))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .trim();
  return name === '' ? refuse() : name;
}

interface Layout {
  /** Each field's column, by any of the names a file may give it. */
  readonly columns: {
    readonly number: readonly string[];
    readonly name: readonly string[];
    readonly status: readonly string[];
    readonly registered: readonly string[];
    readonly yearEnd: readonly string[];
    readonly income: readonly string[];
    readonly expenditure: readonly string[];
    /** Only in a file of former charities. */
    readonly removed: readonly string[];
    /** Set on a row for part of a charity, which has no number of its own. */
    readonly part: readonly string[];
  };
  readonly number: (cell: string) => string;
}

const LAYOUTS: Readonly<Record<DownloadedRegister, Layout>> = {
  oscr: {
    columns: {
      number: ['charity number'],
      name: ['charity name'],
      status: ['charity status'],
      registered: ['registered date', 'registration date'],
      yearEnd: ['year end'],
      income: ['most recent year income', 'income'],
      expenditure: ['most recent year expenditure', 'expenditure'],
      removed: ['ceased date'],
      part: [],
    },
    number: (cell) => (/^SC\d{6}$/.test(cell) ? cell : refuse()),
  },
  ccni: {
    columns: {
      number: ['reg charity number', 'registered charity number', 'charity number'],
      name: ['charity name'],
      status: ['status', 'charity status'],
      registered: ['date registered', 'registered date'],
      yearEnd: ['date for financial year ending', 'financial year end'],
      income: ['total income'],
      expenditure: ['total spending', 'total expenditure'],
      removed: ['date removed', 'removed date'],
      part: ['sub charity number'],
    },
    number: (cell) =>
      /^1\d{5}$/.test(cell.replace(/^NIC/, '')) ? cell.replace(/^NIC/, '') : refuse(),
  },
};

const heading = (cell: string): string => cell.trim().toLowerCase().replace(/\s+/g, ' ');

/** One file's rows. `former` marks a file that lists only charities no longer on the register. */
export function registerRows(
  register: DownloadedRegister,
  body: string,
  former = false,
): readonly RegisterRow[] {
  const { columns, number } = LAYOUTS[register];
  const [header, ...rows] = csvRows(body.replace(/^\uFEFF/, ''));
  const names = (header ?? refuse()).map(heading);
  const find = (options: readonly string[]) => names.findIndex((name) => options.includes(name));
  const needed = (options: readonly string[]) => {
    const at = find(options);
    return at === -1 ? refuse() : at;
  };
  const at = {
    number: needed(columns.number),
    name: needed(columns.name),
    status: needed(columns.status),
    registered: needed(columns.registered),
    yearEnd: needed(columns.yearEnd),
    income: needed(columns.income),
    expenditure: needed(columns.expenditure),
    removed: former ? needed(columns.removed) : find(columns.removed),
    part: find(columns.part),
  };
  if (rows.length > MAX_ROWS) return refuse();
  return rows.flatMap((row): RegisterRow[] => {
    if (row.length === 1 && row[0]?.trim() === '') return [];
    if (row.length !== names.length) return refuse();
    const cell = (index: number): string => (index === -1 ? '' : (row[index] ?? '').trim());
    if (!['', '0'].includes(cell(at.part))) return [];
    const removed = former || /^(removed|ceased|deregistered)\b/i.test(cell(at.status));
    const periodEnd = dayOf(cell(at.yearEnd));
    return [
      {
        identifier: number(cell(at.number).toUpperCase()),
        name: nameOf(cell(at.name)),
        status: removed ? 'removed' : 'registered',
        registered_on: dayOf(cell(at.registered)),
        removed_on: removed ? dayOf(cell(at.removed)) : null,
        accounts_period_end: periodEnd,
        // Figures with no year to put them in say nothing, so they are left out.
        income_minor: periodEnd === null ? null : penceOf(cell(at.income)),
        expenditure_minor: periodEnd === null ? null : penceOf(cell(at.expenditure)),
      },
    ];
  });
}

export type CheckedRegister =
  | { readonly ok: true; readonly rows: readonly RegisterRow[] }
  | {
      readonly ok: false;
      readonly failure: 'register_refused' | 'register_too_small' | 'register_shrank';
    };

/**
 * A register's files as one set of rows, or the reason they were refused.
 * `currentRows` is the live version's row count, or null when there is none.
 * A charity in both files is on the register now: it left and came back.
 */
export function checkRegister(
  register: DownloadedRegister,
  files: { readonly current: string; readonly former: string | null },
  currentRows: number | null,
  minimum: number = MIN_CHARITIES[register],
): CheckedRegister {
  let current: readonly RegisterRow[];
  let former: readonly RegisterRow[];
  try {
    current = registerRows(register, files.current);
    former = files.former === null ? [] : registerRows(register, files.former, true);
  } catch (error) {
    if (error instanceof Refused) return { ok: false, failure: 'register_refused' };
    throw error;
  }
  const once = (rows: readonly RegisterRow[]) => new Map(rows.map((row) => [row.identifier, row]));
  const live = once(current);
  if (live.size !== current.length) return { ok: false, failure: 'register_refused' };
  if (current.length < minimum) return { ok: false, failure: 'register_too_small' };
  // One charity can leave more than once; the last row for it is the one kept.
  const rows = [...new Map([...once(former), ...live]).values()];
  if (currentRows !== null && rows.length < currentRows * (1 - MAX_DROP)) {
    return { ok: false, failure: 'register_shrank' };
  }
  return { ok: true, rows };
}
