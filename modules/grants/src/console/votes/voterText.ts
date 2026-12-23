// SPDX-License-Identifier: AGPL-3.0-or-later
//
// People to put on a register, read from what somebody pasted or a CSV file
// they chose: an address on each line, with a name beside it if there is one.
// A row of headings, if there is one, is not a voter. Lines that hold no
// address are given back by number, so whoever pasted them can put them
// right; nothing is dropped without saying so.

export interface VoterLine {
  readonly email: string;
  readonly name: string;
}

export interface VoterText {
  readonly voters: readonly VoterLine[];
  /** Line numbers, from 1, that have words on them and no address. */
  readonly unread: readonly number[];
  /** Lines naming an address an earlier line has. */
  readonly repeated: number;
}

/** Enough to tell an address from a name. The API checks each one properly. */
const ADDRESS = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
/** An address in a mail program's list: `Sam Whitby <sam@example.org>`. */
const NAMED = /^(.*)<([^<>]+)>$/;

/** A line's cells, split at commas, tabs and semicolons outside quotes. */
export function cellsOf(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at] ?? '';
    if (char === '"' && quoted && line[at + 1] === '"') {
      cell += '"';
      at += 1;
    } else if (char === '"') quoted = !quoted;
    else if (!quoted && (char === ',' || char === '\t' || char === ';')) {
      cells.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

const EMAIL_HEADING = /e-?mail/i;
const NAME_HEADING = /name/i;

export function votersIn(text: string): VoterText {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const voters = new Map<string, VoterLine>();
  const unread: number[] = [];
  let repeated = 0;
  let nameColumns: number[] | null = null;
  let started = false;
  for (const [index, line] of lines.entries()) {
    const cells = cellsOf(line);
    if (cells.every((cell) => cell === '')) continue;
    const isHeading =
      !started &&
      !cells.some((cell) => ADDRESS.test(cell)) &&
      cells.some((cell) => EMAIL_HEADING.test(cell));
    started = true;
    if (isHeading) {
      nameColumns = cells.flatMap((cell, at) =>
        NAME_HEADING.test(cell) && !EMAIL_HEADING.test(cell) ? [at] : [],
      );
      continue;
    }
    const named = cells.length === 1 ? NAMED.exec(cells[0] ?? '') : null;
    const parts = named === null ? cells : [named[2]?.trim() ?? '', named[1]?.trim() ?? ''];
    const at = parts.findIndex((cell) => ADDRESS.test(cell));
    const email = parts[at];
    if (email === undefined) {
      unread.push(index + 1);
      continue;
    }
    // With headings, only the columns called a name; without, the first other words on the line.
    const name =
      nameColumns === null
        ? (parts.find((cell, other) => other !== at && cell !== '') ?? '')
        : nameColumns
            .map((column) => parts[column] ?? '')
            .filter((cell) => cell !== '')
            .join(' ');
    const key = email.toLowerCase();
    if (voters.has(key)) repeated += 1;
    else voters.set(key, { email, name: name.slice(0, 200) });
  }
  return { voters: [...voters.values()], unread, repeated };
}
