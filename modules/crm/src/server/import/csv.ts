// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A small RFC 4180 reader for an uploaded import (ADR 0025): quoted fields
// with commas, doubled quotes and line breaks inside, CRLF, LF or CR between
// records, in UTF-8 with or without a byte order mark or as a spreadsheet on
// Windows saves it. The size cap is checked as the bytes stream in, so a file
// over it is never held whole. A failure is
// one of the contract's fixed codes and carries no cell, header or file name.

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_COLUMNS,
  type importFailures,
} from '../../contracts/index.ts';

export type ImportFailure = (typeof importFailures)[number];

export class CsvFailure extends Error {
  override name = 'CsvFailure';
  readonly code: ImportFailure;

  constructor(code: ImportFailure) {
    super(code);
    this.code = code;
  }
}

class Records {
  readonly rows: string[][] = [];
  private record: string[] = [];
  private field = '';
  private quoted = false;
  private closed = false;
  private skipLineFeed = false;

  private readonly maxRecords: number;

  constructor(maxRecords: number) {
    this.maxRecords = maxRecords;
  }

  write(text: string): void {
    for (const char of text) this.take(char);
  }

  finish(): string[][] {
    if (this.quoted) throw new CsvFailure('not_csv');
    if (this.field !== '' || this.record.length > 0 || this.closed) this.endRecord();
    return this.rows;
  }

  private take(char: string): void {
    if (this.quoted) {
      if (char === '"') {
        this.quoted = false;
        this.closed = true;
      } else this.field += char;
      return;
    }
    if (this.skipLineFeed) {
      this.skipLineFeed = false;
      if (char === '\n') return;
    }
    if (this.closed && char === '"') {
      this.quoted = true;
      this.closed = false;
      this.field += '"';
    } else if (this.closed && char !== ',' && char !== '\n' && char !== '\r') {
      throw new CsvFailure('not_csv');
    } else if (char === ',') this.endField();
    else if (char === '\n' || char === '\r') {
      this.endRecord();
      this.skipLineFeed = char === '\r';
    } else if (char === '"') {
      if (this.field !== '') throw new CsvFailure('not_csv');
      this.quoted = true;
    } else this.field += char;
  }

  private endField(): void {
    this.record.push(this.field);
    if (this.record.length > IMPORT_MAX_COLUMNS) throw new CsvFailure('too_many_columns');
    this.field = '';
    this.closed = false;
  }

  private endRecord(): void {
    this.endField();
    this.rows.push(this.record);
    if (this.rows.length > this.maxRecords) throw new CsvFailure('too_many_rows');
    this.record = [];
  }
}

/**
 * The file's words. A spreadsheet on Windows saves "CSV" in Windows-1252 and
 * "Unicode text" in UTF-16, so a file that is not UTF-8 is read as the one it
 * is. Bytes that are no kind of text are `not_csv`.
 */
function wordsOf(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // A workbook or a picture named ".csv" has bytes no text file holds.
    if (bytes.includes(0)) throw new CsvFailure('not_csv');
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * Every record of the file, a blank line as `['']`. `maxRecords` counts a
 * header row. A source that fails to read is `file_unreadable`.
 */
export async function readCsv(
  source: AsyncIterable<Uint8Array>,
  maxRecords: number,
): Promise<string[][]> {
  const records = new Records(maxRecords);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for await (const chunk of source) {
      bytes += chunk.byteLength;
      if (bytes > IMPORT_MAX_BYTES) throw new CsvFailure('too_large');
      chunks.push(chunk);
    }
    const whole = new Uint8Array(bytes);
    let at = 0;
    for (const chunk of chunks) {
      whole.set(chunk, at);
      at += chunk.byteLength;
    }
    records.write(wordsOf(whole));
    return records.finish();
  } catch (error) {
    throw error instanceof CsvFailure ? error : new CsvFailure('file_unreadable');
  }
}
