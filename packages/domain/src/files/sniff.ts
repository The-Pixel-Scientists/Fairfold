// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a file is, from its own bytes (ADR 0047). The bytes, the name and
// the type a browser declares are all claims: the server checks the type
// with sniffFileType() and stores a file only as the type found, while the
// browser runs it only to warn early. This check is the boundary for what
// is stored, so it stays small:
//   - PDF, JPEG and PNG by their first bytes;
//   - Word and Excel by the entry names in a ZIP's central directory;
//   - OpenDocument by a ZIP's first entry, an uncompressed `mimetype`;
//   - for the file service alone (sniffStoredFileType), CSV as anything
//     else that is UTF-8 text with no control characters but tab, CR and
//     LF, up to MAX_FILE_BYTES, and starts like nothing a browser or
//     spreadsheet would run. A cell a spreadsheet would run as a formula
//     is the import's to refuse.
// It never decompresses anything, reads a bounded part of any input, and
// refuses (never throws on) whatever it cannot read. Because it reads only
// those bytes and names, it says nothing about the rest of a file: clamd
// scans the content, including for VBA macros under any part name, and
// fileNameMatchesType() ties the file's name to the type found here.

import { MAX_FILE_BYTES, type FileType, type StoredFileType } from './types.ts';

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const BOM = [0xef, 0xbb, 0xbf];

// ZIP record signatures, read little-endian.
const LOCAL_HEADER = 0x04034b50; // PK 03 04
const CENTRAL_HEADER = 0x02014b50; // PK 01 02
const END_RECORD = 0x06054b50; // PK 05 06

const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
/** The end record's comment is at most 65,535 bytes, so the record starts in the last 65,557. */
const END_SEARCH = END_SIZE + 0xffff;
const MAX_ZIP_ENTRIES = 10_000;

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ODT = 'application/vnd.oasis.opendocument.text';
const ODS = 'application/vnd.oasis.opendocument.spreadsheet';

interface Entry {
  /** Lower case, with `/` for `\` and no leading `/`: Office reads part names without regard to case. */
  name: string;
  localOffset: number;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);
}

function latin1(bytes: Uint8Array, start: number, end: number): string {
  let text = '';
  for (const byte of bytes.subarray(start, end)) text += String.fromCharCode(byte);
  return text;
}

/** Where the end record starts: the last signature whose comment ends the file exactly. */
function findEnd(bytes: Uint8Array, view: DataView): number | null {
  for (let at = bytes.length - END_SIZE; at >= Math.max(0, bytes.length - END_SEARCH); at--) {
    // End record: 0 signature, 20 comment length, 22 comment.
    if (
      view.getUint32(at, true) === END_RECORD &&
      at + END_SIZE + view.getUint16(at + 20, true) === bytes.length
    ) {
      return at;
    }
  }
  return null;
}

/**
 * The central directory's entries, or null if it is split, ZIP64, too long or disagrees with itself.
 * `bytes` may be the end of a file alone, with `before` bytes of it left out: the file's own
 * offsets count from its start.
 */
function readDirectory(bytes: Uint8Array, view: DataView, before = 0): Entry[] | null {
  const end = findEnd(bytes, view);
  if (end === null) return null;
  // End record: 4 this disk, 6 the directory's disk, 8 entries on this disk,
  // 10 entries in all, 12 directory size, 16 directory offset.
  const total = view.getUint16(end + 10, true);
  const size = view.getUint32(end + 12, true);
  const start = view.getUint32(end + 16, true);
  const split =
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0 ||
    view.getUint16(end + 8, true) !== total;
  // The directory must run exactly up to the end record. That refuses ZIP64,
  // whose own records sit between the two, as do the count limit and the
  // 0xFFFFFFFF checks below on the fields ZIP64 marks.
  if (split || total === 0 || total > MAX_ZIP_ENTRIES || start + size !== end + before) return null;

  const entries: Entry[] = [];
  let at = start - before;
  // The directory starts before the bytes given, so it cannot be read.
  if (at < 0) return null;
  for (let i = 0; i < total; i++) {
    if (at + CENTRAL_SIZE > end || view.getUint32(at, true) !== CENTRAL_HEADER) return null;
    // Central header: 20 compressed size, 24 size, 28 name length, 30 extra
    // length, 32 comment length, 34 disk, 42 local header offset, 46 name.
    const compressed = view.getUint32(at + 20, true);
    const uncompressed = view.getUint32(at + 24, true);
    const nameEnd = at + CENTRAL_SIZE + view.getUint16(at + 28, true);
    const next = nameEnd + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    if (
      next > end ||
      view.getUint16(at + 34, true) !== 0 ||
      [compressed, uncompressed, localOffset].includes(0xffffffff) ||
      localOffset + LOCAL_SIZE + compressed > start
    ) {
      return null;
    }
    const name = latin1(bytes, at + CENTRAL_SIZE, nameEnd)
      .toLowerCase()
      .replaceAll('\\', '/');
    entries.push({ name: name.replace(/^\/+/, ''), localOffset });
    at = next;
  }
  return at === end ? entries : null;
}

/**
 * An entry named as macros usually are: a VBA project or Excel 4.0 macro
 * sheets in Office, Basic or scripts in OpenDocument. A fast first pass by
 * name only: Office finds a VBA project through a relationship, so the part
 * can have any name, and only clamd's macro alert finds one named otherwise.
 */
function isMacro(name: string): boolean {
  return (
    name.endsWith('vbaproject.bin') ||
    name.startsWith('xl/macrosheets/') ||
    name.startsWith('basic/') ||
    name.startsWith('scripts/')
  );
}

/** The type an OpenDocument file names in its first entry, stored uncompressed at offset 0. */
function openDocumentType(bytes: Uint8Array, view: DataView): FileType | null {
  // Local header: 8 method (0 is stored), 18 compressed size, 22 size,
  // 26 name length, 28 extra length, 30 name, then extra, then the data.
  const size = view.getUint32(22, true);
  const nameLength = view.getUint16(26, true);
  const data = LOCAL_SIZE + nameLength + view.getUint16(28, true);
  if (
    view.getUint16(8, true) !== 0 ||
    view.getUint32(18, true) !== size ||
    latin1(bytes, LOCAL_SIZE, LOCAL_SIZE + nameLength) !== 'mimetype' ||
    size > ODS.length ||
    data + size > bytes.length
  ) {
    return null;
  }
  const type = latin1(bytes, data, data + size);
  return type === ODT || type === ODS ? type : null;
}

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The type of a ZIP from its start, and its end with `before` bytes left out ahead of it. */
function sniffZip(bytes: Uint8Array, end = bytes, before = 0): FileType | null {
  const view = viewOf(bytes);
  if (view.getUint32(0, true) !== LOCAL_HEADER) return null;
  const entries = readDirectory(end, viewOf(end), before);
  if (entries === null || entries.some(({ name }) => isMacro(name))) return null;
  const names = new Set(entries.map(({ name }) => name));
  const contentTypes = names.has('[content_types].xml');
  if (entries[0]?.name === 'mimetype' && entries[0].localOffset === 0) {
    return contentTypes ? null : openDocumentType(bytes, view);
  }
  const word = names.has('word/document.xml');
  const excel = names.has('xl/workbook.xml');
  if (!contentTypes || word === excel) return null;
  return word ? DOCX : XLSX;
}

/** A UTF-8 sequence's length from its first byte, or 0 for a byte no sequence starts with. */
function sequenceLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead < 0xc0) return 0;
  if (lead < 0xe0) return 2;
  if (lead < 0xf0) return 3;
  return lead < 0xf8 ? 4 : 0;
}

/** The smallest code point a sequence of each length may hold: anything less is overlong. */
const SMALLEST = [0, 0, 0x80, 0x800, 0x10000];

/** A code point a CSV may hold: a character, not a surrogate, and no control but tab, LF and CR. */
function isTextPoint(point: number): boolean {
  if ((point >= 0xd800 && point <= 0xdfff) || point > 0x10ffff) return false;
  const control = point < 0x20 || (point >= 0x7f && point <= 0x9f);
  return !control || point === 0x09 || point === 0x0a || point === 0x0d;
}

/** Whether the bytes from `start` are well-formed UTF-8 of text points only. */
function isText(bytes: Uint8Array, start: number): boolean {
  let at = start;
  while (at < bytes.length) {
    const lead = bytes[at] ?? 0;
    const length = sequenceLength(lead);
    if (length === 0 || at + length > bytes.length) return false;
    let point = length === 1 ? lead : lead & (0x7f >> length);
    for (let i = 1; i < length; i++) {
      const next = bytes[at + i] ?? 0;
      if ((next & 0xc0) !== 0x80) return false;
      point = (point << 6) | (next & 0x3f);
    }
    if (point < (SMALLEST[length] ?? 0) || !isTextPoint(point)) return false;
    at += length;
  }
  return true;
}

/**
 * How text starts when another program would read it as something else,
 * whatever its name: markup (HTML, SVG or XML), a script, or SYLK, which
 * Excel opens with its macros from a `.csv` name.
 */
const NOT_CSV = /^(?:<|#!|ID;)/;

/** Tab, LF, CR and space: what a browser skips before it looks for markup. */
const SPACE = [0x09, 0x0a, 0x0d, 0x20];

/**
 * Text a CSV parser reads, after an optional BOM: not empty, not too large,
 * and not NOT_CSV. A ZIP never passes, as its signature holds 03 and 04.
 */
function isCsv(bytes: Uint8Array): boolean {
  const start = startsWith(bytes, BOM) ? BOM.length : 0;
  let first = start;
  while (SPACE.includes(bytes[first] ?? 0)) first++;
  return (
    bytes.length > start &&
    bytes.length <= MAX_FILE_BYTES &&
    !NOT_CSV.test(latin1(bytes, first, first + 3)) &&
    isText(bytes, start)
  );
}

/**
 * The attachment type these bytes are, or null for anything else. Pure, and
 * never throws. The browser uses it, for a form's file question.
 */
export function sniffFileType(bytes: Uint8Array): FileType | null {
  if (startsWith(bytes, PDF)) return 'application/pdf';
  if (startsWith(bytes, JPEG)) return 'image/jpeg';
  if (startsWith(bytes, PNG)) return 'image/png';
  if (bytes.length < LOCAL_SIZE + END_SIZE) return null;
  try {
    return sniffZip(bytes);
  } catch {
    // Every read above is bounded, but a read past the end must refuse, never throw.
    return null;
  }
}

/** How much of a large file's start and of its end sniffLargeFileType() needs: a directory of 10,000 entries fits. */
export const SNIFF_WINDOW_BYTES = 2 * 1024 * 1024;

/**
 * sniffFileType() for a file too large to hold (ADR 0065): the same checks, from its first and last
 * SNIFF_WINDOW_BYTES and its size. A ZIP whose directory does not fit in the end is refused.
 */
export function sniffLargeFileType(
  start: Uint8Array,
  end: Uint8Array,
  size: number,
): FileType | null {
  if (start.length < LOCAL_SIZE + END_SIZE || end.length < END_SIZE || end.length > size) {
    return null;
  }
  if (startsWith(start, PDF)) return 'application/pdf';
  if (startsWith(start, JPEG)) return 'image/jpeg';
  if (startsWith(start, PNG)) return 'image/png';
  try {
    return sniffZip(start, end, size - end.length);
  } catch {
    return null;
  }
}

/**
 * The stored type these bytes are: an attachment type, else CSV, else null.
 * The file service's check, whatever the upload's purpose; the purpose's
 * own list of types then decides.
 */
export function sniffStoredFileType(bytes: Uint8Array): StoredFileType | null {
  return sniffFileType(bytes) ?? (isCsv(bytes) ? 'text/csv' : null);
}
