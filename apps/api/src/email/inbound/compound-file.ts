// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reads a compound file (Microsoft's MS-CFB), the container Outlook keeps a
// saved message in: folders and streams in one file. It reads only what is
// asked for, and nothing in the file is trusted: every chain of sectors is
// held to the number the file has room for, and every folder is visited once,
// so a file that points at itself is refused and never read for ever.

/** One stream or folder. A stream has bytes, and a folder has children. */
export interface Entry {
  readonly name: string;
  readonly children: ReadonlyMap<string, Entry>;
  /** The stream's bytes; empty for a folder. */
  read(): Uint8Array;
}

export class BadCompoundFile extends Error {
  constructor(reason: string) {
    super(`The compound file could not be read: ${reason}.`);
    this.name = 'BadCompoundFile';
  }
}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEADER_BYTES = 512;
const ENTRY_BYTES = 128;
/** The largest regular sector number. The ones above it mean free, the end of a chain, and so on. */
const LAST_SECTOR = 0xfffffffa;
const END_OF_CHAIN = 0xfffffffe;
const NO_ENTRY = 0xffffffff;
const IN_HEADER = 109;
const MAX_ENTRIES = 20_000;
/** A sound file holds each byte once. Entries that share sectors could otherwise cost a file many times over. */
const MAX_TIMES_READ = 3;
/** How deep folders go. Outlook's go two further for each email inside an email. */
const MAX_DEPTH = 64;
const FOLDER = 1;
const STREAM = 2;
const ROOT = 5;

export const isCompoundFile = (bytes: Uint8Array): boolean =>
  bytes.length > HEADER_BYTES && SIGNATURE.every((byte, index) => bytes[index] === byte);

interface Raw {
  readonly name: string;
  readonly type: number;
  readonly left: number;
  readonly right: number;
  readonly child: number;
  readonly start: number;
  readonly size: number;
}

/** The file's root folder. */
export function readCompoundFile(bytes: Uint8Array): Entry {
  if (!isCompoundFile(bytes)) throw new BadCompoundFile('it does not start as one');
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = file.readUInt16LE(26);
  const shift = file.readUInt16LE(30);
  if (!((major === 3 && shift === 9) || (major === 4 && shift === 12))) {
    throw new BadCompoundFile('its version is not known');
  }
  const sectorSize = 1 << shift;
  const miniSize = 1 << 6;
  if (file.readUInt16LE(32) !== 6) throw new BadCompoundFile('its small sectors are not 64 bytes');
  const cutoff = file.readUInt32LE(56);
  const sectors = Math.ceil(file.length / sectorSize);

  const sector = (number: number): Buffer => {
    const at = (number + 1) * sectorSize;
    if (number > LAST_SECTOR || at >= file.length) {
      throw new BadCompoundFile('it points past its end');
    }
    return file.subarray(at, at + sectorSize);
  };

  // Where the table of sectors is kept: the first places in the header, the rest in a chain.
  const places: number[] = [];
  const take = (from: Buffer, count: number, offset: number) => {
    for (let index = 0; index < count && offset + index * 4 + 4 <= from.length; index++) {
      const number = from.readUInt32LE(offset + index * 4);
      if (number <= LAST_SECTOR) places.push(number);
    }
  };
  take(file, IN_HEADER, 76);
  let more = file.readUInt32LE(68);
  for (let read = 0; more <= LAST_SECTOR; read++) {
    if (read > sectors) throw new BadCompoundFile('its table goes round in a circle');
    const table = sector(more);
    const last = sectorSize / 4 - 1;
    take(table, last, 0);
    more = table.length < sectorSize ? END_OF_CHAIN : table.readUInt32LE(last * 4);
  }
  if (places.length > sectors) throw new BadCompoundFile('its table is larger than it is');
  const next = Buffer.concat(places.map(sector));

  /** Every sector of a chain, joined, and cut to `size` when it is known. */
  const chain = (start: number, size?: number): Buffer => {
    const parts: Buffer[] = [];
    let held = 0;
    for (let number = start; number <= LAST_SECTOR;) {
      if (parts.length > sectors) throw new BadCompoundFile('it goes round in a circle');
      const part = sector(number);
      parts.push(part);
      held += part.length;
      if (size !== undefined && held >= size) break;
      if (number * 4 + 4 > next.length) throw new BadCompoundFile('its table is cut short');
      number = next.readUInt32LE(number * 4);
    }
    if (size !== undefined && held < size) throw new BadCompoundFile('a stream is cut short');
    const joined = Buffer.concat(parts);
    return size === undefined ? joined : joined.subarray(0, size);
  };

  const directory = chain(file.readUInt32LE(48));
  const count = Math.floor(directory.length / ENTRY_BYTES);
  if (count > MAX_ENTRIES) throw new BadCompoundFile('it holds too many entries');
  const raw = (id: number): Raw => {
    if (id >= count) throw new BadCompoundFile('it names an entry it does not have');
    const at = id * ENTRY_BYTES;
    const nameBytes = Math.min(Math.max(directory.readUInt16LE(at + 64) - 2, 0), 62);
    return {
      name: directory.toString('utf16le', at, at + nameBytes),
      type: directory.readUInt8(at + 66),
      left: directory.readUInt32LE(at + 68),
      right: directory.readUInt32LE(at + 72),
      child: directory.readUInt32LE(at + 76),
      start: directory.readUInt32LE(at + 116),
      // The upper half is for files of over 4 GB, and older writers leave rubbish in it.
      size: directory.readUInt32LE(at + 120),
    };
  };

  const root = raw(0);
  if (root.type !== ROOT) throw new BadCompoundFile('it has no root');
  let mini: { readonly next: Buffer; readonly content: Buffer } | undefined;
  /** Small streams share one stream of 64-byte sectors, with a table of their own. */
  const small = ({ start, size }: Raw): Buffer => {
    mini ??= { next: chain(file.readUInt32LE(60)), content: chain(root.start, root.size) };
    const parts: Buffer[] = [];
    const most = Math.ceil(size / miniSize);
    let number = start;
    while (parts.length < most) {
      const at = number * miniSize;
      if (number > LAST_SECTOR || at >= mini.content.length || number * 4 + 4 > mini.next.length) {
        throw new BadCompoundFile('a small stream is cut short');
      }
      parts.push(mini.content.subarray(at, at + miniSize));
      number = mini.next.readUInt32LE(number * 4);
    }
    return Buffer.concat(parts).subarray(0, size);
  };

  let left = file.length * MAX_TIMES_READ;
  const readOnce = (each: Raw): Uint8Array => {
    if (each.size === 0) return new Uint8Array();
    if (each.size > file.length) throw new BadCompoundFile('a stream is larger than it is');
    left -= each.size;
    if (left < 0) throw new BadCompoundFile('its entries share what they hold');
    return each.size < cutoff ? small(each) : chain(each.start, each.size);
  };

  const seen = new Set<number>([0]);
  const childrenOf = (first: number, depth: number): Map<string, Entry> => {
    if (depth > MAX_DEPTH) throw new BadCompoundFile('its folders go too deep');
    const children = new Map<string, Entry>();
    const waiting = [first];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      if (id === NO_ENTRY) continue;
      if (seen.has(id)) throw new BadCompoundFile('an entry is in two places');
      seen.add(id);
      const each = raw(id);
      waiting.push(each.left, each.right);
      const entry = entryOf(each, depth);
      if (entry !== null) children.set(each.name.toLowerCase(), entry);
    }
    return children;
  };
  const entryOf = (each: Raw, depth: number): Entry | null => {
    if (each.type === STREAM) {
      return {
        name: each.name,
        children: new Map(),
        read: () => readOnce(each),
      };
    }
    if (each.type !== FOLDER) return null;
    const children = childrenOf(each.child, depth + 1);
    return { name: each.name, children, read: () => new Uint8Array() };
  };

  return { name: root.name, children: childrenOf(root.child, 0), read: () => new Uint8Array() };
}
