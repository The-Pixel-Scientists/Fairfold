// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { fileInUtf8, fileWords } from './file-words.ts';

const WORDS = 'Name,Gift\r\nZoë O’Brien at Café Nero,£12.50\r\n';

const utf16 = (text: string, big: boolean): Uint8Array<ArrayBuffer> => {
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

it('keeps the letters of a UTF-8 file that holds a stray byte, and marks where it was', async () => {
  const good = new TextEncoder().encode(WORDS.repeat(3));
  const bytes = new Uint8Array(good.length + 1);
  bytes.set(good);
  bytes[good.length] = 0xe9;
  const file = new File([bytes], 'gifts.csv', { type: 'text/csv' });

  const read = await fileInUtf8(file);

  expect(read.words).toBe(`${WORDS.repeat(3)}\uFFFD`);
  // The service takes UTF-8 alone, so it is sent the words as they were read.
  expect(await read.file.text()).toBe(read.words);
  expect(read.file).not.toBe(file);
});

it('reads a file saved as Unicode text, in either byte order', async () => {
  expect(await fileWords(new Blob([utf16(WORDS, false)]))).toBe(WORDS);
  expect(await fileWords(new Blob([utf16(WORDS, true)]))).toBe(WORDS);
});

it('hands on a file saved another way as the same words in UTF-8, under its own name', async () => {
  const saved = new File([Uint8Array.of(0x43, 0x61, 0x66, 0xe9, 0x2c, 0xa3, 0x35)], 'gifts.csv');
  const { words, file } = await fileInUtf8(saved);
  expect(words).toBe('Café,£5');
  expect(file.name).toBe('gifts.csv');
  expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual(
    Array.from(new TextEncoder().encode('Café,£5')),
  );
});

it('hands on a UTF-8 file, and one that is no kind of text, as it is', async () => {
  const plain = new File(['Café,£5'], 'gifts.csv', { type: 'text/csv' });
  expect((await fileInUtf8(plain)).file).toBe(plain);
  const workbook = new File([Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x00, 0xe9, 0xff)], 'a.csv');
  expect((await fileInUtf8(workbook)).file).toBe(workbook);
});

it('leaves out the NUL characters of a file in UTF-16 that does not say it is', async () => {
  const bytes = Uint8Array.from(
    Array.from('Name,Gift\nAda,5\n', (letter) => [letter.charCodeAt(0), 0]).flat(),
  );
  expect(await fileWords(new Blob([bytes]))).toBe('Name,Gift\nAda,5\n');
});
