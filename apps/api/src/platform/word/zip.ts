// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writes a zip archive, which is what a Word document is. Every file's name
// and text come from this server, and the archive is small enough to hold
// whole, so nothing here streams or needs zip64.

import { crc32, deflateRawSync } from 'node:zlib';

const LOCAL = 0x04034b50;
const ENTRY = 0x02014b50;
const END = 0x06054b50;
const VERSION = 20;
/** The name is UTF-8. */
const FLAGS = 0x0800;
const DEFLATED = 8;
/** 1 January 1980, the first day a zip can hold: the time a document was made is inside it. */
const DAY = 0x21;
/** What a zip without zip64 can count. */
const MAX_FILES = 0xffff;
const MAX_BYTES = 0xffffffff;

export function zip(files: Readonly<Record<string, string>>): Buffer {
  const entries = Object.entries(files);
  const pieces: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const [name, text] of entries) {
    const path = Buffer.from(name, 'utf8');
    const bytes = Buffer.from(text, 'utf8');
    const packed = deflateRawSync(bytes);
    // The same thirteen fields sit in a file's own header and in the directory.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(VERSION, 0);
    shared.writeUInt16LE(FLAGS, 2);
    shared.writeUInt16LE(DEFLATED, 4);
    shared.writeUInt16LE(DAY, 8);
    shared.writeUInt32LE(crc32(bytes), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(bytes.length, 18);
    shared.writeUInt16LE(path.length, 22);

    const local = Buffer.alloc(4);
    local.writeUInt32LE(LOCAL);
    pieces.push(local, shared, path, packed);

    const start = Buffer.alloc(6);
    start.writeUInt32LE(ENTRY);
    start.writeUInt16LE(VERSION, 4);
    const end = Buffer.alloc(14);
    end.writeUInt32LE(at, 10);
    directory.push(start, shared, end, path);
    at += local.length + shared.length + path.length + packed.length;
  }
  const listed = Buffer.concat(directory);
  if (entries.length > MAX_FILES || at + listed.length > MAX_BYTES) {
    throw new Error('The archive is too large.');
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(listed.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...pieces, listed, end]);
}
