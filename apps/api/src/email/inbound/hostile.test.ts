// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The limits of the email reader: a file costs about as much to read as any
// other of its size, whatever is in it, and one that says it holds more than
// it does is refused. The time allowed is generous, for a busy machine.

import { describe, expect, it } from 'vitest';

import { compoundFile, outlookMessage } from './outlook-fixture.ts';
import { readEmailFile } from './email-file.ts';
import { loggedColumns, quotedMailboxes } from './matching.ts';
import { htmlToText } from './mime.ts';
import { newWords, replyText, wholeText } from './reply-text.ts';

const MB = 1024 * 1024;
const ALLOWED_MS = 5000;

const fill = (piece: string, bytes: number) => piece.repeat(Math.ceil(bytes / piece.length));
const HEADERS = 'From: Ada <ada@example.org>\r\nSubject: Synthetic\r\n';
const eml = (headers: string, body: string) =>
  Buffer.from(`${HEADERS}${headers}\r\n${body}`, 'latin1');
const html = (body: string) => eml('Content-Type: text/html\r\n', body);
const outlook = (properties: Record<number, string>) =>
  outlookMessage({
    properties: { 0x0042: 'Ada', 0x5d02: 'ada@example.org', 0x1000: 'Synthetic', ...properties },
  });

const files: Readonly<Record<string, () => Uint8Array>> = {
  'a subject of NULs from Outlook': () => outlook({ 0x0037: `${'\0'.repeat(3 * MB)}x` }),
  'words of NULs from Outlook': () => outlook({ 0x1000: `${'\0'.repeat(3 * MB)}x` }),
  'a sender’s name of spaces': () => outlook({ 0x0042: `a${' '.repeat(3 * MB)}b` }),
  'tags that never end': () => html(fill('<', 9 * MB)),
  'scripts that never end': () => html(fill('<script>', 9 * MB)),
  'half-closed scripts': () => html(fill('<script></script', 9 * MB)),
  'comments that never end': () => html(fill('<!--', 9 * MB)),
  'one long line of spaces': () => html(`a${' '.repeat(9 * MB)}b`),
  'many picture names': () => html(fill('cid:', 9 * MB)),
  'brackets in a list of addresses': () => eml(`To: ${fill('(', 9 * MB)}\r\n`, 'x'),
  'full stops in an address': () => eml(`To: a@${fill('.', 9 * MB)}@\r\n`, 'x'),
  'angle brackets in an address': () => eml(`To: ${fill('<', 9 * MB)}\r\n`, 'x'),
  'a subject of encoded words': () => eml(`Subject: ${fill('=?utf-8?q?a?= ', 9 * MB)}\r\n`, 'x'),
  'encoded words that never end': () => eml(`To: ${fill('=?a?q?', 9 * MB)}\r\n`, 'x'),
  'a date of brackets': () => eml(`Date: ${fill('(', 9 * MB)}\r\n`, 'x'),
  'a type of semicolons': () => eml(`Content-Type: text/plain${fill('; a', 9 * MB)}\r\n`, 'x'),
  'folded headers': () => eml(fill(' a\r\n', 9 * MB), 'x'),
  'header lines in the words': () => eml('', fill('From: (((\r\nTo: <<<\r\n', 9 * MB)),
  'quotes and rules': () => eml('', fill('> - * _ ', 9 * MB)),
  attributions: () => eml('', fill('On 3 May a@b wrote: \r\n', 9 * MB)),
  colons: () => eml('', fill(':', 9 * MB)),
};

/** What becomes of a file that is read: everything the API does with its words. */
function handle(bytes: Uint8Array) {
  const email = readEmailFile(bytes);
  quotedMailboxes(email.text);
  replyText(email.text);
  newWords(email.text);
  wholeText(email.text);
  return loggedColumns(email, email.from ?? { name: null, address: 'nobody' }, new Date());
}

describe('a file of repeated characters', () => {
  it.each(Object.entries(files))('is read in good time: %s', (_, make) => {
    const bytes = make();
    const started = performance.now();
    handle(bytes);
    expect(performance.now() - started).toBeLessThan(ALLOWED_MS);
  });

  it('is refused when its attachments all say they hold the same bytes', () => {
    const bytes = outlookMessage({
      properties: { 0x0042: 'Ada', 0x5d02: 'ada@example.org', 0x1000: 'Synthetic' },
      attachments: Array.from({ length: 40 }, (_, index) => ({
        0x3707: `${index}.bin`,
        0x3701: Buffer.alloc(index === 0 ? 400_000 : 5000, 'a'),
      })),
    });
    expect(readEmailFile(bytes).attachments).toHaveLength(40);
    expect(() => readEmailFile(allTheFirst(bytes))).toThrow('the file is damaged');
  });
});

/** The file with every attachment's bytes said to be the first one's. */
function allTheFirst(bytes: Uint8Array): Buffer {
  const file = Buffer.from(bytes);
  const name = Buffer.from('__substg1.0_37010102', 'utf16le');
  const entries: number[] = [];
  for (let at = file.indexOf(name); at !== -1; at = file.indexOf(name, at + 1)) entries.push(at);
  const [first = 0] = entries;
  for (const at of entries) file.copy(file, at + 116, first + 116, first + 124);
  return file;
}

describe('folders inside folders', () => {
  it('are read only so deep', () => {
    let folder: Record<string, Uint8Array | object> = { end: new Uint8Array(1) };
    for (let depth = 0; depth < 200; depth++) folder = { inner: folder };
    expect(() => readEmailFile(compoundFile(folder as never))).toThrow('the file is damaged');
  });
});

describe('characters that are not there', () => {
  it('become the mark for one, and never an error', () => {
    expect(htmlToText('a&#99999999;b&#xD800;c&#0;d&#x1F600;')).toBe('a\ufffdb\ufffdc\ufffdd😀');
  });

  it('are taken out of the addresses the records keep', () => {
    const email = readEmailFile(outlook({ 0x0042: 'Ada\u202e\0Reed', 0x5d02: '' }));
    const columns = loggedColumns(email, email.from ?? { name: null, address: '' }, new Date());
    expect(columns.from_address).toBe('Ada Reed');
  });
});

describe('the words of an HTML email', () => {
  it('keep a table’s cells apart, and leave out what is not words', () => {
    expect(
      htmlToText(
        '<head><title>T</title><style>p{}</style></head><header>Hello</header><!-- <b>no</b> -->' +
          '<table><tr><td>Equipment</td><td>£500</td></tr><tr><td>Travel</td><td>£40</td></tr></table>' +
          '<script>alert(1)</script >3 < 4 &amp; 5',
      ),
    ).toBe('HelloEquipment  £500\nTravel  £40\n3 < 4 & 5');
  });
});
