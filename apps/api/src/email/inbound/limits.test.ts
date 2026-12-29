// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The limits of the email reader: one email costs about as much to read as any
// other of its size, whatever is in it. The time allowed is generous, for a
// busy machine.

import { describe, expect, it } from 'vitest';

import { plainLine } from './attachments.ts';
import { quotedMailboxes } from './matching.ts';
import { htmlToText, parseMessage } from './mime.ts';
import { replyText, wholeText } from './reply-text.ts';

const MB = 1024 * 1024;
const ALLOWED_MS = 5000;

const fill = (piece: string, bytes: number) => piece.repeat(Math.ceil(bytes / piece.length));
const HEADERS = 'From: Ada <ada@example.org>\r\nSubject: Synthetic\r\n';
const eml = (headers: string, body: string) =>
  Buffer.from(`${HEADERS}${headers}\r\n${body}`, 'latin1');
const html = (body: string) => eml('Content-Type: text/html\r\n', body);

const emails: Readonly<Record<string, () => Uint8Array>> = {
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
  'mail links': () => eml('', `From: ${fill('[mailto:', 9 * MB)}`),
  'spaces in the words': () => eml('', `a${' '.repeat(9 * MB)}b`),
  'blank lines': () => eml('', `a${'\r\n'.repeat(4 * MB)}b`),
};

describe('an email of repeated characters', () => {
  it.each(Object.entries(emails))('is read in good time: %s', (_, make) => {
    const bytes = make();
    const started = performance.now();
    const email = parseMessage(bytes);
    quotedMailboxes(email.text);
    replyText(email.text);
    wholeText(email.text);
    plainLine(email.subject, 998);
    expect(performance.now() - started).toBeLessThan(ALLOWED_MS);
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

  it('mark a character that is not there', () => {
    expect(htmlToText('a&#99999999;b&#xD800;c&#0;d&#x1F600;')).toBe('a\ufffdb\ufffdc\ufffdd😀');
  });
});
