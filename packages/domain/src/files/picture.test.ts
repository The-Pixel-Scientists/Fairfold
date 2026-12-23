// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { cleanPicture, MAX_PICTURE_SIDE } from './picture.ts';

// Every runtime has it, but this package's types name neither the browser's globals nor Node's.
const { atob } = globalThis as unknown as { atob: (text: string) => string };
const decoded = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const textOf = (bytes: Uint8Array) => String.fromCharCode(...bytes);
const joined = (...parts: readonly Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const words = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** 8 by 16 pixels, turned on its side by its Exif block, which also names a phone; and a comment. */
const JPEG = decoded(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4QA6RXhpZgAATU0AKgAAAAgAAgEPAAIAAAAMAAAAJgESAAMAAAABAAYAAAAAAA' +
    'BTRUNSRVRQSE9ORQD//gAMU0VDUkVUTk9URf/bAEMAUDc8RjwyUEZBRlpVUF94yIJ4bm549a+5kcj/////////////' +
    '///////////////////////////////////////AAAsIABAACAEBEQD/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBA' +
    'UGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoW' +
    'FxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoq' +
    'OkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/2gAIAQEAAD8Ajor/' +
    '2Q==',
);
/** 3 by 2 pixels, with an author. */
const PNG = decoded(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAAAAAC4HznGAAAAEXRFWHRBdXRob3IAU0VDUkVUTkFNRVNqRJQAAAAQSU' +
    'RBVHicY+RkYGBiYGAAAABXAA3jJTvCAAAAAElFTkSuQmCC',
);

describe('cleanPicture()', () => {
  it('leaves behind what a JPEG hides, and anything after its end, and keeps which way up it goes', () => {
    expect(textOf(JPEG)).toContain('SECRETPHONE');
    const clean = cleanPicture(joined(JPEG, words('SECRETVIDEO')));
    expect(clean).toMatchObject({ ok: true, type: 'image/jpeg', width: 16, height: 8 });
    if (!clean.ok) return;
    expect(textOf(clean.bytes)).not.toContain('SECRET');
    expect(textOf(clean.bytes)).toContain('Exif');
    // What is left is a picture that cleans to itself.
    expect(cleanPicture(clean.bytes)).toEqual(clean);
  });

  it('leaves behind the words in a PNG', () => {
    expect(textOf(PNG)).toContain('SECRETNAME');
    const clean = cleanPicture(joined(PNG, words('SECRETVIDEO')));
    expect(clean).toMatchObject({ ok: true, type: 'image/png', width: 3, height: 2 });
    if (clean.ok) expect(textOf(clean.bytes)).not.toContain('SECRET');
  });

  it('refuses anything else, and a picture cut short at any point', () => {
    expect(cleanPicture(words('GIF89a and more'))).toEqual({ ok: false, reason: 'type' });
    expect(cleanPicture(words('<svg></svg>'))).toEqual({ ok: false, reason: 'type' });
    for (const whole of [JPEG, PNG]) {
      for (let length = 8; length < whole.length; length++) {
        expect(cleanPicture(whole.subarray(0, length)).ok, String(length)).toBe(false);
      }
    }
  });

  it('refuses a picture larger than any screen', () => {
    const wide = Uint8Array.from(PNG);
    new DataView(wide.buffer).setUint32(16, MAX_PICTURE_SIDE + 1);
    expect(cleanPicture(wide)).toEqual({ ok: false, reason: 'too_wide' });
  });
});
