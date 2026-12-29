// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The limits of the reader for emails somebody drops, beside those of every
// email (limits.test.ts): a file from Outlook costs about as much to read as
// any other of its size, and one that says it holds more than it does is
// refused. The time allowed is several times what each takes on a quiet machine.

import { describe, expect, it } from 'vitest';

import { compoundFile, outlookMessage } from './outlook-fixture.ts';
import { readEmailFile } from './email-file.ts';
import { loggedColumns, quotedMailboxes } from './matching.ts';
import { newWords, replyText, wholeText } from './reply-text.ts';

const MB = 1024 * 1024;
const ALLOWED_MS = 1500;

const fill = (piece: string, bytes: number) => piece.repeat(Math.ceil(bytes / piece.length));
const HEADERS = 'From: Ada <ada@example.org>\r\nSubject: Synthetic\r\n';
const eml = (headers: string, body: string) =>
  Buffer.from(`${HEADERS}${headers}\r\n${body}`, 'latin1');
const outlook = (properties: Record<number, string>) =>
  outlookMessage({
    properties: { 0x0042: 'Ada', 0x5d02: 'ada@example.org', 0x1000: 'Synthetic', ...properties },
  });

/** Rich text as Outlook keeps it when it has not compressed it, saying it is `size` bytes long. */
const richText = (text: string, size = text.length) => {
  const head = Buffer.alloc(16);
  head.writeUInt32LE(size, 4);
  head.writeUInt32LE(0x414c454d, 8);
  return Buffer.concat([head, Buffer.from(text, 'latin1')]);
};
/** An email with `count` others attached to it, whose words are this rich text. */
const withOthers = (count: number, rich: Uint8Array) =>
  outlookMessage({
    properties: { 0x0042: 'Ada', 0x5d02: 'ada@example.org', 0x1000: 'Synthetic' },
    attachments: Array.from({ length: count }, () => ({
      0x3705: 5,
      0x3701: { properties: { 0x1009: rich } },
    })),
  });

const files: Readonly<Record<string, () => Uint8Array>> = {
  'a subject of NULs from Outlook': () => outlook({ 0x0037: `${'\0'.repeat(3 * MB)}x` }),
  'words of NULs from Outlook': () => outlook({ 0x1000: `${'\0'.repeat(3 * MB)}x` }),
  'a sender’s name of spaces': () => outlook({ 0x0042: `a${' '.repeat(3 * MB)}b` }),
  'rich text of groups': () => withOthers(1, richText(fill('{}', 5 * MB))),
  'emails attached with more rich text than they hold': () =>
    withOthers(400, richText('{}', 20 * MB)),
  'header lines in the words': () => eml('', fill('From: (((\r\nTo: <<<\r\n', 9 * MB)),
  'quotes and rules': () => eml('', fill('> - * _ ', 9 * MB)),
  attributions: () => eml('', fill('On 3 May a@b wrote: \r\n', 9 * MB)),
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

  it('has the first fifty emails attached to it read, and says there were more', () => {
    const some = readEmailFile(withOthers(50, richText('{\\rtf1 Hello}')));
    expect([some.text.match(/Hello/g)?.length, some.attachmentsCut]).toEqual([50, false]);
    const more = readEmailFile(withOthers(60, richText('{\\rtf1 Hello}')));
    expect([more.text.match(/Hello/g)?.length, more.attachmentsCut]).toEqual([50, true]);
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

describe('characters nobody can see', () => {
  it('are taken out of the addresses the records keep', () => {
    const email = readEmailFile(outlook({ 0x0042: 'Ada\u202e\0Reed', 0x5d02: '' }));
    const columns = loggedColumns(email, email.from ?? { name: null, address: '' }, new Date());
    expect(columns.from_address).toBe('Ada Reed');
  });
});
