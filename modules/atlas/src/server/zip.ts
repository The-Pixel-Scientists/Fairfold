// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The files inside a zip archive, which is what an Excel workbook is. The
// archive is held whole and each file is unpacked as it is read, so nothing
// unpacked is held but the piece being looked at. Encrypted and zip64
// archives are refused. A name in the archive only finds a file in it.

import { UnreadableFile } from './read-file.ts';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
const END_BYTES = 22;
const ENTRY_BYTES = 46;
/** The longest comment an archive's end record can carry. */
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;

export interface ZipFile {
  /** Its text a piece at a time, up to `max` bytes of it. */
  text(max: number): AsyncGenerator<string>;
}

function endRecord(bytes: Buffer): number {
  const last = bytes.length - END_BYTES;
  for (let at = last; at >= Math.max(0, last - MAX_COMMENT); at -= 1) {
    if (bytes.readUInt32LE(at) === END) return at;
  }
  throw new UnreadableFile();
}

/** How much the files of one archive have unpacked to so far, against the most they may. */
interface Unpacked {
  size: number;
  readonly most: number;
}

async function* textOf(
  packed: Buffer,
  method: number,
  max: number,
  all: Unpacked,
): AsyncGenerator<string> {
  const source = new Blob([new Uint8Array(packed)]).stream();
  const stream =
    method === STORED ? source : source.pipeThrough(new DecompressionStream('deflate-raw'));
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  try {
    for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      all.size += chunk.byteLength;
      // A small archive can unpack to more than any memory holds, or than any reader has time for.
      if (size > max || all.size > all.most) throw new UnreadableFile();
      yield decoder.decode(chunk, { stream: true });
    }
    yield decoder.decode();
  } catch (error) {
    // Bytes that do not unpack, or are not text.
    if (error instanceof TypeError) throw new UnreadableFile();
    throw error;
  }
}

/**
 * Every file in the archive by name, none of them unpacked yet. `most` is what
 * they may unpack to between them, however many times each is read.
 */
export function zipFiles(bytes: Buffer, most = Infinity): ReadonlyMap<string, ZipFile> {
  const all: Unpacked = { size: 0, most };
  try {
    const end = endRecord(bytes);
    const count = bytes.readUInt16LE(end + 10);
    let at = bytes.readUInt32LE(end + 16);
    const files = new Map<string, ZipFile>();
    for (let index = 0; index < count; index += 1) {
      if (bytes.readUInt32LE(at) !== ENTRY) throw new UnreadableFile();
      const flags = bytes.readUInt16LE(at + 8);
      const method = bytes.readUInt16LE(at + 10);
      const packedSize = bytes.readUInt32LE(at + 20);
      const nameLength = bytes.readUInt16LE(at + 28);
      const local = bytes.readUInt32LE(at + 42);
      const name = bytes.toString('utf8', at + ENTRY_BYTES, at + ENTRY_BYTES + nameLength);
      at += ENTRY_BYTES + nameLength + bytes.readUInt16LE(at + 30) + bytes.readUInt16LE(at + 32);
      if ((flags & 1) === 1 || (method !== STORED && method !== DEFLATED)) {
        throw new UnreadableFile();
      }
      if (bytes.readUInt32LE(local) !== LOCAL) throw new UnreadableFile();
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const packed = bytes.subarray(start, start + packedSize);
      if (packed.length !== packedSize) throw new UnreadableFile();
      files.set(name, { text: (max) => textOf(packed, method, max, all) });
    }
    return files;
  } catch (error) {
    // An archive that was cut short reads past its end.
    if (error instanceof RangeError) throw new UnreadableFile();
    throw error;
  }
}
