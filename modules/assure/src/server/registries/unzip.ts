// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one file inside a zip archive (ADR 0031). OSCR has published its
// register as a CSV and as a zip of one, so the download takes either. This
// reads the archive's directory, takes its single file, and unpacks it with
// the platform's own decompressor, stopping past `max` bytes, so a small
// archive can never fill the worker's memory. Encrypted, split, zip64 and
// multi-file archives are refused. No name or path from the archive is used.

import { refuse } from './parse.ts';

const END = 0x06054b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
const END_BYTES = 22;
/** The longest comment an archive's end record can carry. */
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;

/** Whether the bytes start as a zip archive with a file in it does. */
export const isZip = (bytes: Buffer): boolean =>
  bytes.length > END_BYTES && bytes.readUInt32LE(0) === LOCAL;

function endRecord(bytes: Buffer): number {
  const last = bytes.length - END_BYTES;
  for (let at = last; at >= Math.max(0, last - MAX_COMMENT); at--) {
    if (bytes.readUInt32LE(at) === END) return at;
  }
  return refuse();
}

async function inflate(packed: Buffer, max: number): Promise<Buffer> {
  const stream = new Blob([new Uint8Array(packed)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) return refuse();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** The bytes of the only file in the archive, or refuses. */
export async function onlyFile(bytes: Buffer, max: number): Promise<Buffer> {
  try {
    const end = endRecord(bytes);
    const at = bytes.readUInt32LE(end + 16);
    if (bytes.readUInt16LE(end + 10) !== 1 || bytes.readUInt32LE(at) !== ENTRY) return refuse();
    const flags = bytes.readUInt16LE(at + 8);
    const method = bytes.readUInt16LE(at + 10);
    const packedSize = bytes.readUInt32LE(at + 20);
    const size = bytes.readUInt32LE(at + 24);
    const local = bytes.readUInt32LE(at + 42);
    if ((flags & 1) === 1 || size > max || bytes.readUInt32LE(local) !== LOCAL) return refuse();
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const packed = bytes.subarray(start, start + packedSize);
    if (packed.length !== packedSize) return refuse();
    const file =
      method === STORED ? packed : method === DEFLATED ? await inflate(packed, max) : refuse();
    return file.length === size ? file : refuse();
  } catch {
    // A truncated archive reads past its end; what went wrong is never told.
    return refuse();
  }
}
