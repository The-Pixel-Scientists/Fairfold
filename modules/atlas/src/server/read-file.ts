// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads a file of grants as it arrives, one grant at a time, so a file far
// larger than the worker's memory can be read (ADR 0086). A JSON file is a
// 360Giving package, an object with a `grants` list, or the list alone; the
// scanner finds where each grant starts and ends and leaves the rest to
// JSON.parse. A CSV file has 360Giving's column titles, as a workbook's sheet
// does (xlsx.ts). Each reader throws UnreadableFile for a file that is not one
// or that stops part way.

export class UnreadableFile extends Error {
  constructor() {
    super('The file is not one that can be read.');
    this.name = 'UnreadableFile';
  }
}

/** Longer than any real grant, and short enough that a broken file cannot fill the memory. */
const MAX_GRANT_CHARACTERS = 1024 * 1024;

const [QUOTE, BACKSLASH, OPEN_LIST, CLOSE_LIST, OPEN, CLOSE, COLON] = [
  0x22, 0x5c, 0x5b, 0x5d, 0x7b, 0x7d, 0x3a,
];

export interface GrantReader {
  /** The whole grants in this piece of the file and what was left of the last. */
  push(text: string): unknown[];
  /** The grants still held at the end; throws when the file is not whole. */
  end(): unknown[];
}

export function jsonReader(): GrantReader {
  let depth = 0;
  let inString = false;
  let escaped = false;
  /** The depth grants sit at once the list is open, or 0. */
  let listAt = 0;
  let listDone = false;
  let key = '';
  let lastString = '';
  let stringFrom = 0;
  /** What is kept from the last piece: an unfinished grant or name. */
  let held = '';
  let grantFrom = -1;
  let begun = false;

  return {
    push(text) {
      const found: unknown[] = [];
      const piece = held + text;
      let index = held.length;
      for (; index < piece.length; index += 1) {
        const at = piece.charCodeAt(index);
        if (inString) {
          if (escaped) escaped = false;
          else if (at === BACKSLASH) escaped = true;
          else if (at === QUOTE) {
            inString = false;
            if (depth === 1 && grantFrom < 0) lastString = piece.slice(stringFrom, index);
          }
          continue;
        }
        if (at === QUOTE) {
          inString = true;
          stringFrom = index + 1;
        } else if (at === COLON) {
          if (depth === 1) key = lastString;
        } else if (at === OPEN || at === OPEN_LIST) {
          if (depth === 0 && begun) throw new UnreadableFile();
          begun = true;
          depth += 1;
          if (
            at === OPEN_LIST &&
            !listDone &&
            listAt === 0 &&
            (depth === 1 || (depth === 2 && key === 'grants'))
          ) {
            listAt = depth;
          } else if (at === OPEN && listAt > 0 && !listDone && depth === listAt + 1) {
            grantFrom = index;
          }
        } else if (at === CLOSE || at === CLOSE_LIST) {
          if (grantFrom >= 0 && depth === listAt + 1) {
            try {
              found.push(JSON.parse(piece.slice(grantFrom, index + 1)));
            } catch {
              throw new UnreadableFile();
            }
            grantFrom = -1;
          }
          if (depth === listAt) listDone = true;
          depth -= 1;
          if (depth < 0) throw new UnreadableFile();
        }
      }
      const keepFrom =
        grantFrom >= 0 ? grantFrom : inString && depth === 1 ? stringFrom - 1 : index;
      held = piece.slice(keepFrom);
      if (held.length > MAX_GRANT_CHARACTERS) throw new UnreadableFile();
      if (grantFrom >= 0) grantFrom = 0;
      if (inString) stringFrom = Math.max(stringFrom - keepFrom, 0);
      return found;
    },
    end() {
      if (!listDone || depth !== 0 || inString) throw new UnreadableFile();
      return [];
    },
  };
}

/** Far more than 360Giving's columns, and few enough that a line of commas cannot fill the memory. */
const MAX_COLUMNS = 5000;

/** Splits CSV as it arrives: quoted fields, doubled quotes, and line breaks inside quotes. */
function csvRows(): { push(text: string): string[][]; end(): string[][] } {
  let row: string[] = [];
  let field = '';
  let quoted = false;
  /** A quote just closed a field, unless another follows it. */
  let closing = false;
  /** The last character ended a row with a carriage return. */
  let afterReturn = false;
  const endField = () => {
    if (row.length >= MAX_COLUMNS) throw new UnreadableFile();
    row.push(field);
    field = '';
    closing = false;
  };
  const push = (text: string): string[][] => {
    const rows: string[][] = [];
    for (const character of text) {
      if (quoted && !closing) {
        if (character === '"') closing = true;
        else field += character;
      } else if (closing && character === '"') {
        field += '"';
        closing = false;
      } else if (character === ',') {
        endField();
        quoted = false;
      } else if (character === '\n' || character === '\r') {
        // The line feed of a CR LF pair ends nothing more; a CR alone ends a row, as an older Mac wrote it.
        if (character === '\r' || !afterReturn) {
          endField();
          quoted = false;
          rows.push(row);
          row = [];
        }
      } else if (character === '"' && field === '') {
        quoted = true;
      } else {
        if (closing) throw new UnreadableFile();
        field += character;
      }
      afterReturn = character === '\r' && !quoted;
      if (field.length > MAX_GRANT_CHARACTERS) throw new UnreadableFile();
    }
    return rows;
  };
  return {
    push,
    end() {
      if (quoted && !closing) throw new UnreadableFile();
      return field === '' && row.length === 0 ? [] : push('\n');
    },
  };
}

/** `Recipient Org:0:Name` and `Recipient Org:Name` are the same column. */
const column = (title: string) =>
  title
    .trim()
    .toLowerCase()
    .replace(/:0(?=:|$)/g, '');

type Row = ReadonlyMap<string, string>;

/** One row of a 360Giving spreadsheet as the grant its JSON would hold. */
function grantOfRow(row: Row): unknown {
  const text = (title: string) => {
    const value = row.get(column(title))?.trim();
    return value === undefined || value === '' ? undefined : value;
  };
  const places = Array.from({ length: 20 }, (_, index) => {
    const at = index === 0 ? '' : `:${String(index)}`;
    return {
      name: text(`Beneficiary Location${at}:Name`),
      geoCode: text(`Beneficiary Location${at}:Geographic Code`),
      countryCode: text(`Beneficiary Location${at}:Country Code`),
    };
  }).filter((place) => Object.values(place).some((value) => value !== undefined));
  const individual = text('Recipient Ind:Identifier') ?? text('Recipient Ind:Name');
  return {
    id: text('Identifier'),
    title: text('Title'),
    description: text('Description'),
    currency: text('Currency'),
    amountAwarded: text('Amount Awarded'),
    awardDate: text('Award Date'),
    fundingOrganization: [{ id: text('Funding Org:Identifier'), name: text('Funding Org:Name') }],
    ...(individual === undefined
      ? {
          recipientOrganization: [
            {
              id: text('Recipient Org:Identifier'),
              name: text('Recipient Org:Name'),
              charityNumber: text('Recipient Org:Charity Number'),
              companyNumber: text('Recipient Org:Company Number'),
              postalCode: text('Recipient Org:Postal Code'),
              location: [
                {
                  name: text('Recipient Org:Location:Name'),
                  geoCode: text('Recipient Org:Location:Geographic Code'),
                },
              ],
            },
          ],
        }
      : { recipientIndividual: [{ id: individual }] }),
    beneficiaryLocation: places,
    grantProgramme: [{ title: text('Grant Programme:Title') }],
    classifications: [{ title: text('Classifications:Title') }],
  };
}

export interface GrantRows {
  /** Whether these are the titles of a file of grants. */
  fits(titles: readonly string[]): boolean;
  /** Whether the titles have been read. */
  begun(): boolean;
  /** The grants in the file's next rows. The first row of all has the titles. */
  take(rows: readonly (readonly string[])[]): unknown[];
}

/** Rows of cells under 360Giving's column titles, as grants. */
export function grantRows(): GrantRows {
  let titles: readonly string[] | null = null;
  const titlesIn = (cells: readonly string[]) =>
    cells.map((cell) => column(cell.replace(/^\uFEFF/, '')));
  const fits = (cells: readonly string[]) => {
    const found = titlesIn(cells);
    return found.includes('identifier') && found.includes('amount awarded');
  };
  return {
    fits,
    begun: () => titles !== null,
    take: (rows) =>
      rows.flatMap((cells) => {
        if (titles === null) {
          if (!fits(cells)) throw new UnreadableFile();
          titles = titlesIn(cells);
          return [];
        }
        // A line with nothing in it.
        if (cells.every((cell) => cell.trim() === '')) return [];
        return [grantOfRow(new Map(titles.map((title, index) => [title, cells[index] ?? ''])))];
      }),
  };
}

export function csvReader(): GrantReader {
  const rows = csvRows();
  const grants = grantRows();
  return {
    push: (text) => grants.take(rows.push(text)),
    end() {
      const last = grants.take(rows.end());
      if (!grants.begun()) throw new UnreadableFile();
      return last;
    },
  };
}
