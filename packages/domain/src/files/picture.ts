// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A picture that will be shown to anyone (ADR 0071): JPEG or PNG, rewritten
// without what a camera or an editor hides in the file. A phone writes where
// and when a photo was taken, whose phone it was, a small copy of the
// picture before it was cropped, and sometimes a few seconds of video after
// its end. Only the parts that draw the picture are copied across, and which
// way up it goes; everything else is left behind. Nothing is decompressed,
// and a file that cannot be followed from start to end is refused.

import type { FileType } from './types.ts';

export const pictureTypes = ['image/jpeg', 'image/png'] as const satisfies readonly FileType[];

export type PictureType = (typeof pictureTypes)[number];

/** The longest side of a picture, in pixels: larger than any screen, and small enough to open. */
export const MAX_PICTURE_SIDE = 12_000;

export type CleanPicture =
  | {
      readonly ok: true;
      readonly type: PictureType;
      readonly bytes: Uint8Array;
      readonly width: number;
      readonly height: number;
    }
  | { readonly ok: false; readonly reason: 'type' | 'unreadable' | 'too_wide' };

interface Drawn {
  readonly parts: readonly Uint8Array[];
  readonly width: number;
  readonly height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The chunks that decide what a PNG looks like. The rest are words, times and animation. */
const PNG_KEPT = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'cHRM',
  'gAMA',
  'iCCP',
  'sBIT',
  'sRGB',
  'bKGD',
  'pHYs',
]);

const viewOf = (bytes: Uint8Array): DataView =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const latin1 = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

function readPng(bytes: Uint8Array): Drawn | null {
  const view = viewOf(bytes);
  if (bytes.length < 33 || latin1(bytes, 12, 16) !== 'IHDR') return null;
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const name = latin1(bytes, at + 4, at + 8);
    if (PNG_KEPT.has(name)) parts.push(bytes.subarray(at, end));
    if (name === 'IEND') return { parts, width: view.getUint32(16), height: view.getUint32(20) };
    at = end;
  }
  return null;
}

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;
const APP15 = 0xef;
const COMMENT = 0xfe;
const ORIENTATION = 0x0112;

/** A frame header, SOF0 to SOF15, less the three markers among them that are not one. */
const isFrame = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

/** Which way up an Exif block says the picture goes, from 2 to 8, or null for as it is. */
function orientationOf(segment: Uint8Array): number | null {
  // Four bytes of marker and length, `Exif\0\0`, then a TIFF header.
  if (segment.length < 18 || latin1(segment, 4, 10) !== 'Exif\0\0') return null;
  const tiff = segment.subarray(10);
  const view = viewOf(tiff);
  const order = latin1(tiff, 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const little = order === 'II';
  const start = view.getUint32(4, little);
  if (start + 2 > tiff.length) return null;
  const count = view.getUint16(start, little);
  for (let index = 0; index < count; index++) {
    const entry = start + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    if (view.getUint16(entry, little) === ORIENTATION) {
      const value = view.getUint16(entry + 8, little);
      return value >= 2 && value <= 8 ? value : null;
    }
  }
  return null;
}

/** An Exif block that says which way up the picture goes, and nothing else. */
const exifOf = (orientation: number): Uint8Array =>
  Uint8Array.from([
    ...[0xff, APP1, 0x00, 0x22],
    ...[0x45, 0x78, 0x69, 0x66, 0x00, 0x00], // Exif, and two zeros
    ...[0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08], // a TIFF header, its one list 8 bytes in
    ...[0x00, 0x01], // one entry
    ...[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00],
    ...[0x00, 0x00, 0x00, 0x00], // no further list
  ]);

/** Whether a segment draws the picture: not a comment, and of the application's own only the ones that set its colours. */
function draws(marker: number, segment: Uint8Array): boolean {
  if (marker === COMMENT) return false;
  if (marker < APP0 || marker > APP15) return true;
  if (marker === APP2) return latin1(segment, 4, 16) === 'ICC_PROFILE\0';
  return marker === APP0 ? latin1(segment, 4, 9) === 'JFIF\0' : marker === APP14;
}

function readJpeg(bytes: Uint8Array): Drawn | null {
  const view = viewOf(bytes);
  const parts: Uint8Array[] = [];
  let size: { width: number; height: number } | null = null;
  let orientation: number | null = null;
  let scanned = false;
  for (let at = 2; at + 2 <= bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    // Any number of 0xff bytes may come before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === EOI) {
      if (size === null || !scanned) return null;
      const start = Uint8Array.from([0xff, SOI]);
      const turned = orientation === null ? [] : [exifOf(orientation)];
      const sideways = orientation !== null && orientation >= 5;
      return {
        // The JFIF block, when there is one, has to come first.
        parts: [
          start,
          ...parts.slice(0, 1),
          ...turned,
          ...parts.slice(1),
          bytes.subarray(at, at + 2),
        ],
        width: sideways ? size.height : size.width,
        height: sideways ? size.width : size.height,
      };
    }
    if (at + 4 > bytes.length) return null;
    let end = at + 2 + view.getUint16(at + 2);
    if (end < at + 4 || end > bytes.length) return null;
    const segment = bytes.subarray(at, end);
    if (isFrame(marker) && segment.length >= 9) {
      size = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    if (marker === APP1) orientation ??= orientationOf(segment);
    if (marker === SOS) {
      scanned = true;
      // The picture itself runs to the next marker: a 0xff that is not followed by a zero or a restart.
      while (end + 1 < bytes.length) {
        const next = bytes[end + 1] ?? 0;
        if (bytes[end] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        end += 1;
      }
      parts.push(bytes.subarray(at, end));
    } else if (draws(marker, segment)) {
      parts.push(segment);
    }
    at = end;
  }
  return null;
}

/** The picture without its hidden details, or why it cannot be used. */
export function cleanPicture(bytes: Uint8Array): CleanPicture {
  const png = PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
  const jpeg = bytes[0] === 0xff && bytes[1] === SOI && bytes[2] === 0xff;
  if (!png && !jpeg) return { ok: false, reason: 'type' };
  const drawn = png ? readPng(bytes) : readJpeg(bytes);
  if (drawn === null || drawn.width === 0 || drawn.height === 0) {
    return { ok: false, reason: 'unreadable' };
  }
  if (Math.max(drawn.width, drawn.height) > MAX_PICTURE_SIDE) {
    return { ok: false, reason: 'too_wide' };
  }
  const clean = new Uint8Array(drawn.parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of drawn.parts) {
    clean.set(part, at);
    at += part.length;
  }
  return {
    ok: true,
    type: png ? 'image/png' : 'image/jpeg',
    bytes: clean,
    width: drawn.width,
    height: drawn.height,
  };
}
