// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a CSV file in the browser (ADR 0067), so a person can match its
// columns and say what its words mean before anything is sent. The API reads
// every cell again and trusts nothing worked out here.

/** CSV records, quotes and doubled quotes understood, any line ending. */
export function csvRecords(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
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
