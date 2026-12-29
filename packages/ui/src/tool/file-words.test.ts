// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { fileWords } from './file-words.ts';

const WORDS = 'Name,Gift\r\nZoë O’Brien at Café Nero,£12.50\r\n';

const utf16 = (text: string, big: boolean): Uint8Array => {
  const bytes = new Uint8Array(2 + text.length * 2);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0xfeff, !big);
  for (let at = 0; at < text.length; at += 1) {
    view.setUint16(2 + at * 2, text.charCodeAt(at), !big);
  }
  return bytes;
};

it('reads a file saved as UTF-8, with a byte order mark or without', async () => {
  expect(await fileWords(new Blob([WORDS]))).toBe(WORDS);
  expect(await fileWords(new Blob(['\uFEFF', WORDS]))).toBe(WORDS);
});

it('reads a file a spreadsheet on Windows saved as CSV, which is not UTF-8', async () => {
  // Windows-1252: ë is EB, ’ is 92, é is E9 and £ is A3.
  const bytes = Uint8Array.from(
    Array.from(
      WORDS,
      (letter) => ({ ë: 0xeb, '’': 0x92, é: 0xe9, '£': 0xa3 })[letter] ?? letter.charCodeAt(0),
    ),
  );
  expect(await fileWords(new Blob([bytes]))).toBe(WORDS);
});

it('reads a file saved as Unicode text, in either byte order', async () => {
  expect(await fileWords(new Blob([utf16(WORDS, false)]))).toBe(WORDS);
  expect(await fileWords(new Blob([utf16(WORDS, true)]))).toBe(WORDS);
});
