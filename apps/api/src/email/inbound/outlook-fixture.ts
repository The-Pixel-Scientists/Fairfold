// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test support: writes a message as Outlook saves one (.msg), so the reader
// is tested on made-up people and never on somebody's real email. It writes
// the parts of a compound file the reader reads, as Outlook lays them out:
// small streams in the shared one, large ones in sectors of their own.

interface Folder {
  readonly [name: string]: Uint8Array | Folder;
}

interface Slot {
  readonly name: string;
  readonly type: 1 | 2 | 5;
  readonly bytes: Uint8Array;
  child: number;
  right: number;
  start: number;
}

const SECTOR = 512;
const MINI = 64;
const CUTOFF = 4096;
const FREE = 0xffffffff;
const END = 0xfffffffe;
const TABLE = 0xfffffffd;

const isBytes = (value: Uint8Array | Folder): value is Uint8Array => value instanceof Uint8Array;

/** A compound file holding the folder. */
export function compoundFile(root: Folder): Uint8Array {
  const slots: Slot[] = [
    { name: 'Root Entry', type: 5, bytes: new Uint8Array(), child: FREE, right: FREE, start: END },
  ];
  const add = (parent: Slot, folder: Folder) => {
    // The format's order: shorter names first, then by letter.
    const names = Object.keys(folder).sort(
      (a, b) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : 1),
    );
    let before: Slot | null = null;
    for (const name of names) {
      const value = folder[name] as Uint8Array | Folder;
      const slot: Slot = {
        name,
        type: isBytes(value) ? 2 : 1,
        bytes: isBytes(value) ? value : new Uint8Array(),
        child: FREE,
        right: FREE,
        start: END,
      };
      const id = slots.push(slot) - 1;
      if (before === null) parent.child = id;
      else before.right = id;
      before = slot;
      if (!isBytes(value)) add(slot, value);
    }
  };
  add(slots[0] as Slot, root);

  const next: number[] = [];
  const sectors: Uint8Array[] = [];
  const store = (bytes: Uint8Array): number => {
    if (bytes.length === 0) return END;
    const start = sectors.length;
    for (let at = 0; at < bytes.length; at += SECTOR) {
      const sector = new Uint8Array(SECTOR);
      sector.set(bytes.subarray(at, at + SECTOR));
      next[sectors.length] = at + SECTOR < bytes.length ? sectors.length + 1 : END;
      sectors.push(sector);
    }
    return start;
  };

  const small: Uint8Array[] = [];
  const smallNext: number[] = [];
  for (const slot of slots) {
    if (slot.type !== 2 || slot.bytes.length === 0) continue;
    if (slot.bytes.length >= CUTOFF) {
      slot.start = store(slot.bytes);
      continue;
    }
    slot.start = small.length;
    for (let at = 0; at < slot.bytes.length; at += MINI) {
      const piece = new Uint8Array(MINI);
      piece.set(slot.bytes.subarray(at, at + MINI));
      smallNext[small.length] = at + MINI < slot.bytes.length ? small.length + 1 : END;
      small.push(piece);
    }
  }
  const shared = Buffer.concat(small);
  const sharedStart = store(shared);
  const smallTable = Buffer.alloc(Math.ceil(smallNext.length / 128) * SECTOR, 0xff);
  smallNext.forEach((value, index) => smallTable.writeUInt32LE(value, index * 4));
  const smallTableStart = store(smallTable);

  const directory = Buffer.alloc(Math.ceil(slots.length / 4) * SECTOR);
  slots.forEach((slot, id) => {
    const at = id * 128;
    directory.write(slot.name, at, 'utf16le');
    directory.writeUInt16LE(slot.name.length * 2 + 2, at + 64);
    directory.writeUInt8(slot.type, at + 66);
    directory.writeUInt8(1, at + 67);
    directory.writeUInt32LE(FREE, at + 68);
    directory.writeUInt32LE(slot.right, at + 72);
    directory.writeUInt32LE(slot.child, at + 76);
    directory.writeUInt32LE(slot.type === 5 ? sharedStart : slot.start, at + 116);
    directory.writeUInt32LE(slot.type === 5 ? shared.length : slot.bytes.length, at + 120);
  });
  const directoryStart = store(directory);

  let tables = 1;
  while (tables * 128 < sectors.length + tables) tables++;
  const tableStart = sectors.length;
  const table = Buffer.alloc(tables * SECTOR, 0xff);
  next.forEach((value, index) => table.writeUInt32LE(value, index * 4));
  for (let index = 0; index < tables; index++) table.writeUInt32LE(TABLE, (tableStart + index) * 4);

  const header = Buffer.alloc(SECTOR);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header);
  header.writeUInt16LE(0x3e, 24);
  header.writeUInt16LE(3, 26);
  header.writeUInt16LE(0xfffe, 28);
  header.writeUInt16LE(9, 30);
  header.writeUInt16LE(6, 32);
  header.writeUInt32LE(tables, 44);
  header.writeUInt32LE(directoryStart, 48);
  header.writeUInt32LE(CUTOFF, 56);
  header.writeUInt32LE(smallTableStart, 60);
  header.writeUInt32LE(smallTable.length / SECTOR, 64);
  header.writeUInt32LE(END, 68);
  for (let index = 0; index < 109; index++) {
    header.writeUInt32LE(index < tables ? tableStart + index : FREE, 76 + index * 4);
  }
  return Buffer.concat([header, ...sectors, table]);
}

type Value = string | number | Date | Uint8Array | Folder;

/** A folder of properties, by Microsoft's number for each. */
function withProperties(
  headerBytes: number,
  properties: Readonly<Record<number, Value>>,
  extra: Folder = {},
): Folder {
  const folder: Record<string, Uint8Array | Folder> = { ...extra };
  const fixed: Buffer[] = [Buffer.alloc(headerBytes)];
  for (const [key, value] of Object.entries(properties)) {
    const id = Number(key);
    const row = Buffer.alloc(16);
    row.writeUInt16LE(id, 2);
    row.writeUInt32LE(6, 4);
    const name = (type: string) =>
      `__substg1.0_${id.toString(16).toUpperCase().padStart(4, '0')}${type}`;
    if (typeof value === 'number') {
      row.writeUInt16LE(3, 0);
      row.writeInt32LE(value, 8);
    } else if (value instanceof Date) {
      row.writeUInt16LE(0x40, 0);
      row.writeBigUInt64LE((BigInt(value.getTime()) + 11_644_473_600_000n) * 10_000n, 8);
    } else if (typeof value === 'string') {
      row.writeUInt16LE(0x1f, 0);
      const bytes = Buffer.from(value, 'utf16le');
      row.writeUInt32LE(bytes.length + 2, 8);
      folder[name('001F')] = bytes;
    } else if (isBytes(value)) {
      row.writeUInt16LE(0x102, 0);
      row.writeUInt32LE(value.length, 8);
      folder[name('0102')] = value;
    } else {
      row.writeUInt16LE(0xd, 0);
      folder[name('000D')] = value;
    }
    fixed.push(row);
  }
  folder['__properties_version1.0'] = Buffer.concat(fixed);
  return folder;
}

export interface FixtureMessage {
  readonly properties: Readonly<Record<number, Value>>;
  readonly recipients?: readonly Readonly<Record<number, Value>>[];
  readonly attachments?: readonly Readonly<Record<number, Value | FixtureMessage>>[];
}

const isMessage = (value: Value | FixtureMessage): value is FixtureMessage =>
  typeof value === 'object' && 'properties' in value;

function messageFolder(message: FixtureMessage, headerBytes: number): Folder {
  const extra: Record<string, Folder> = {};
  const number = (index: number) => index.toString(16).toUpperCase().padStart(8, '0');
  message.recipients?.forEach((properties, index) => {
    extra[`__recip_version1.0_#${number(index)}`] = withProperties(8, properties);
  });
  message.attachments?.forEach((properties, index) => {
    const values = Object.fromEntries(
      Object.entries(properties).map(([id, value]) => [
        id,
        isMessage(value) ? messageFolder(value, 24) : value,
      ]),
    );
    extra[`__attach_version1.0_#${number(index)}`] = withProperties(8, values);
  });
  return withProperties(headerBytes, message.properties, extra);
}

/** The message as Outlook would save it. */
export const outlookMessage = (message: FixtureMessage): Uint8Array =>
  compoundFile({
    '__nameid_version1.0': {
      '__substg1.0_00020102': new Uint8Array(16),
      '__substg1.0_00030102': new Uint8Array(),
      '__substg1.0_00040102': new Uint8Array(),
    },
    ...messageFolder(message, 32),
  });
