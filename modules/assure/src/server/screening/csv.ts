// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The UK Sanctions List as the FCDO publishes it in CSV (ADR 0031): a line
// naming the report date, then a header, then one row for each name of each
// designation, repeated for each address, date of birth or nationality it
// holds. This turns it into the shape the JSON reader takes (list.ts), one
// designation for each Unique ID, so both formats pass the same strict
// checks. Only the columns the product uses are read; a designation's
// statement of reasons, addresses, identifiers and the rest never leave
// this function. The file's text travels into no error.
//
// Names are Name 1 to Name 5 then Name 6, the family name, as the list
// orders them. The first primary name is the designation's primary name and
// every other name, variations included, an alias. A date of birth the list
// gives only in part (dd/mm/1957) keeps the part it has; one it cannot read
// is left out, as a missing date is, so one odd cell never refuses the list.

import { refuse } from '../registries/parse.ts';

const HEADER = 'Last Updated,Unique ID,';
const REPORT_DATE = /^\s*Report Date:\s*(\d{1,2})-([A-Za-z]{3})-(\d{4})\s*$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const KINDS: Readonly<Record<string, string>> = {
  individual: 'individual',
  entity: 'entity',
  ship: 'ship',
};
const NAME_COLUMNS = ['Name 1', 'Name 2', 'Name 3', 'Name 4', 'Name 5', 'Name 6'] as const;
/** The most of each a designation keeps, as the JSON reader allows. */
const MAX_DATES = 20;
const MAX_NATIONALITIES = 20;

/** Whether the text is the CSV, not the JSON file: its first line names the report date. */
export function looksLikeCsv(body: string): boolean {
  const start = body.replace(/^\uFEFF/, '').trimStart();
  return start.startsWith('Report Date:') || start.startsWith(HEADER);
}

/**
 * The file's cells, row by row, as RFC 4180 reads them: a quoted cell may
 * hold commas, line breaks and doubled quotes. A quote left open refuses.
 */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  if (quoted) return refuse();
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** `dd/mm/yyyy` as `YYYY-MM-DD`, or null when it is not one, or not a day that exists. */
function dayOf(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (match === null) return null;
  const [, dd = '', mm = '', yyyy = ''] = match;
  const iso = `${yyyy}-${mm}-${dd}`;
  const real = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== iso ? null : iso;
}

const MONTH = /^(0[1-9]|1[0-2])$/;

/** A date of birth as far as the list gives it: a whole day, a month, or a year. */
function birthOf(value: string): string | null {
  const cell = value.trim().replace(/^'/, '');
  const whole = dayOf(cell);
  if (whole !== null) return whole;
  const month = /^dd\/(\d{2})\/(\d{4})$/i.exec(cell);
  if (month !== null)
    return MONTH.test(month[1] ?? '') ? `${month[2] ?? ''}-${month[1] ?? ''}` : null;
  const year = /^(?:dd\/mm\/)?(\d{4})$/i.exec(cell);
  return year === null ? null : (year[1] ?? null);
}

interface Gathered {
  id: string;
  kind: string;
  regime: string;
  designatedOn: string | null;
  primary: string | null;
  names: string[];
  datesOfBirth: Set<string>;
  nationalities: Set<string>;
  country: string | null;
}

/**
 * The CSV as the JSON reader's file: `{ publishedOn, designations }`.
 * Refuses a file with no report date or header, a row of the wrong width,
 * or a designation type it does not know.
 */
export function csvToList(body: string): {
  publishedOn: string;
  designations: Record<string, unknown>[];
} {
  const rows = csvRows(body.replace(/^\uFEFF/, ''));
  const first = rows[0]?.join(',') ?? '';
  const reported = REPORT_DATE.exec(first);
  const headerAt = reported === null ? 0 : 1;
  const header = rows[headerAt] ?? refuse();
  if (!header.join(',').startsWith(HEADER)) return refuse();
  const column = (name: string): number => {
    const at = header.indexOf(name);
    return at === -1 ? refuse() : at;
  };
  const at = {
    id: column('Unique ID'),
    names: NAME_COLUMNS.map(column),
    nameType: column('Name type'),
    regime: column('Regime Name'),
    kind: column('Designation Type'),
    designated: column('Date Designated'),
    birth: column('D.O.B'),
    nationality: column('Nationality(/ies)'),
    country: column('Address Country'),
  };

  let publishedOn: string | null = null;
  if (reported !== null) {
    const [, dd = '', mon = '', yyyy = ''] = reported;
    const month = MONTHS.indexOf(mon.toLowerCase());
    if (month === -1) return refuse();
    publishedOn = `${yyyy}-${String(month + 1).padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }

  const designations = new Map<string, Gathered>();
  for (const row of rows.slice(headerAt + 1)) {
    if (row.length === 1 && row[0]?.trim() === '') continue;
    if (row.length !== header.length) return refuse();
    const cell = (index: number): string => (row[index] ?? '').trim();
    const id = cell(at.id);
    const kind = KINDS[cell(at.kind).toLowerCase()] ?? refuse();
    let entry = designations.get(id);
    if (entry === undefined) {
      entry = {
        id,
        kind,
        regime: cell(at.regime),
        designatedOn: dayOf(cell(at.designated)),
        primary: null,
        names: [],
        datesOfBirth: new Set(),
        nationalities: new Set(),
        country: null,
      };
      designations.set(id, entry);
    }
    const name = at.names
      .map(cell)
      .filter((part) => part !== '')
      .join(' ');
    if (name !== '') {
      const primary = cell(at.nameType).toLowerCase() === 'primary name';
      if (primary && entry.primary === null) entry.primary = name;
      else if (name !== entry.primary && !entry.names.includes(name)) entry.names.push(name);
    }
    const birth = birthOf(cell(at.birth));
    if (birth !== null && entry.datesOfBirth.size < MAX_DATES) entry.datesOfBirth.add(birth);
    const nationality = cell(at.nationality);
    if (nationality !== '' && entry.nationalities.size < MAX_NATIONALITIES) {
      entry.nationalities.add(nationality);
    }
    entry.country ??= cell(at.country) === '' ? null : cell(at.country);
  }

  return {
    // A file with no report date says nothing of when it was published, so the reader refuses it.
    publishedOn: publishedOn ?? refuse(),
    designations: [...designations.values()].map((entry) => {
      // A designation with no name marked primary takes its first name as one.
      const primary = entry.primary ?? entry.names[0] ?? refuse();
      const aliases = entry.names.filter((name) => name !== primary);
      return {
        id: entry.id,
        kind: entry.kind,
        regime: entry.regime,
        designatedOn: entry.designatedOn,
        names: [
          { type: 'primary', name: primary },
          ...aliases.map((name) => ({ type: 'alias', name })),
        ],
        datesOfBirth: [...entry.datesOfBirth],
        nationalities: [...entry.nationalities],
        country: entry.country,
      };
    }),
  };
}
