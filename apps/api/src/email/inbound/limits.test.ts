// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The limits of the email reader: one email costs about as much to read as any
// other of its size, whatever is in it. Each of these takes under a fifth of a
// second on a quiet machine, and is allowed a second and a half on a busy one.

import { once } from 'node:events';
import { Worker } from 'node:worker_threads';

import { describe, expect, it } from 'vitest';

import { plainLine } from './attachments.ts';
import { quotedMailboxes } from './matching.ts';
import {
  htmlToText,
  messageHeaders,
  parseMessage,
  readMailboxes,
  UnreadableMessage,
} from './mime.ts';
import { replyText, wholeText } from './reply-text.ts';

const MB = 1024 * 1024;
const ALLOWED_MS = 1500;
/** What the reader may hold beside the email itself. */
const ALLOWED_MB = 160;

const fill = (piece: string, bytes: number) => piece.repeat(Math.ceil(bytes / piece.length));
const HEADERS = 'From: Ada <ada@example.org>\r\nSubject: Synthetic\r\n';
const eml = (headers: string, body: string) =>
  Buffer.from(`${HEADERS}${headers}\r\n${body}`, 'latin1');
const html = (body: string) => eml('Content-Type: text/html\r\n', body);

/** Parts inside parts, as deep as they are read. */
const nested = (inner: string) => {
  let body = `Content-Type: text/plain\r\n\r\n${inner}`;
  for (let level = 8; level > 0; level--) {
    const name = `b${String(level)}`;
    body = `Content-Type: multipart/mixed; boundary=${name}\r\n\r\n--${name}\r\n${body}\r\n--${name}--\r\n`;
  }
  return Buffer.from(HEADERS + body, 'latin1');
};
/** Emails attached to an email, each with the same three lists of addresses. */
const attached = (list: string, bytes: number) => {
  const part = `--b\r\nContent-Type: message/rfc822\r\n\r\nFrom: ${list}\r\nTo: ${list}\r\nCc: ${list}\r\n\r\nx\r\n`;
  return eml('Content-Type: multipart/mixed; boundary=b\r\n', `${fill(part, bytes)}--b--\r\n`);
};
const COLONS = `${'a'.repeat(99_990)}@${':'.repeat(100_000)}`;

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
  'parts inside parts around blank lines': () => nested('\n'.repeat(9 * MB)),
  'parts inside parts around short lines': () => nested(fill('x\r\n', 9 * MB)),
  'attached emails from many colons': () => attached(COLONS.slice(60_000, 140_000), 900_000),
  'attached emails to many full stops': () =>
    attached(Array.from({ length: 50 }, () => `a@${'.'.repeat(996)}@`).join(','), 900_000),
  'a subject in no known character set': () =>
    eml(`Subject: ${fill('=?a?q?a?=', 200_000)}\r\n`, 'x'),
  'addresses in no known character set': () => eml(`To: ${fill('=?a?q?a?=', 200_000)}\r\n`, 'x'),
  'accents beside encoded words': () => attached(fill('=?a?q?a?= \xe9 ', 80_000), 900_000),
  'encoded words that each change character set': () =>
    attached(Array.from({ length: 5500 }, (_, i) => `=?x${String(i)}?q?a?=`).join(' '), 900_000),
  'encoded words that make one long run': () =>
    attached(fill('=?utf-8?q?=C3?= =?utf-8?q?=A9?= ', 80_000), 900_000),
  'character references': () => html(fill('&#1;', 9 * MB)),
  'short lines': () => eml('', fill('a\r\n', 9 * MB)),
  'lines that go on': () =>
    eml('Content-Transfer-Encoding: quoted-printable\r\n', fill('=\r\n', 9 * MB)),
  'blank lines': () => eml('', `a${'\r\n'.repeat(4 * MB)}b`),
};

/** Reads it, or refuses it, as the jobs do. */
function read(bytes: Uint8Array): void {
  let email;
  try {
    email = parseMessage(bytes);
  } catch (error) {
    if (error instanceof UnreadableMessage) return;
    throw error;
  }
  quotedMailboxes(email.text);
  replyText(email.text);
  wholeText(email.text);
  plainLine(email.subject, 998);
}

describe('an email of repeated characters', () => {
  it.each(Object.entries(emails))('is read or refused in good time: %s', (_, make) => {
    const bytes = make();
    const started = performance.now();
    read(bytes);
    expect(performance.now() - started).toBeLessThan(ALLOWED_MS);
  });

  it('has its sender read in good time', () => {
    const bytes = Buffer.from(`From: ${COLONS}\r\n\r\nx`, 'latin1');
    const started = performance.now();
    readMailboxes(messageHeaders(bytes)[0]?.value);
    expect(performance.now() - started).toBeLessThan(ALLOWED_MS);
  });

  it('is read in little more memory than it takes up', async () => {
    const code = `
      const { workerData } = require('node:worker_threads');
      import(workerData.reader).then(({ parseMessage }) => {
        for (const bytes of workerData.emails) parseMessage(bytes);
      });`;
    const reader = new Worker(code, {
      eval: true,
      workerData: {
        reader: new URL('mime.ts', import.meta.url).href,
        emails: [
          nested('\n'.repeat(9 * MB)),
          nested(fill('x\r\n', 9 * MB)),
          html(fill('&#1;', 9 * MB)),
        ],
      },
      resourceLimits: { maxOldGenerationSizeMb: ALLOWED_MB },
    });
    const [exitCode] = (await once(reader, 'exit')) as [number];
    expect(exitCode).toBe(0);
  });
});

describe('the headers of an email', () => {
  it('are refused when there is more of them than any mail server passes on', () => {
    const long = Buffer.from(`${HEADERS}${fill('X-Note: a\r\n', 300_000)}\r\nx`, 'latin1');
    expect(() => parseMessage(long)).toThrow(UnreadableMessage);
    expect(() => messageHeaders(long)).toThrow(UnreadableMessage);
    const usual = Buffer.from(`${HEADERS}${fill('X-Note: a\r\n', 100_000)}\r\nx`, 'latin1');
    expect(parseMessage(usual).text).toBe('x');
    expect(messageHeaders(usual)).toHaveLength(parseMessage(usual).headers.length);
  });
});

describe('the parts of an email', () => {
  it('are cut between two characters where they are longer than is read', () => {
    for (const before of ['', 'a', 'ab']) {
      const words = Buffer.from(`${before}${'€'.repeat(400_000)}`);
      const plain = Buffer.concat([Buffer.from(`${HEADERS}\r\n`), words]);
      const packed = eml('Content-Transfer-Encoding: base64\r\n', words.toString('base64'));
      const quoted = eml(
        'Content-Transfer-Encoding: quoted-printable\r\n',
        before + '=E2=82=AC'.repeat(400_000),
      );
      for (const email of [plain, packed, quoted]) {
        expect(parseMessage(email).text).toMatch(new RegExp(`^${before}€{349000,}$`));
      }
    }
  });

  it('are found by their boundary at the start of a line, and nowhere else', () => {
    const body = [
      'Before the first part.--b',
      '--b',
      'Content-Type: text/plain',
      '',
      'Not a boundary: --b',
      'Nor this --b--',
      '',
      '--b',
      'Content-Type: application/pdf; name=a.pdf',
      'Content-Transfer-Encoding: base64',
      '',
      'SGVs',
      'bG8=',
      '--b--',
      'After the last.',
    ];
    for (const end of ['\n', '\r\n']) {
      const email = parseMessage(
        eml('Content-Type: multipart/mixed; boundary=b\r\n', body.join(end)),
      );
      expect(email.text).toBe('Not a boundary: --b\nNor this --b--');
      expect(
        email.attachments.map(({ name, bytes }) => [name, Buffer.from(bytes).toString()]),
      ).toEqual([['a.pdf', 'Hello']]);
    }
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
    ).toBe('Hello\nEquipment  £500\nTravel  £40\n3 < 4 & 5');
  });

  it('have the pounds and quotation marks an email program writes by name', () => {
    expect(htmlToText('&pound;500 &ndash; Ada&rsquo;s &ldquo;van&rdquo; &frac12; &unknown;')).toBe(
      '£500 \u2013 Ada\u2019s \u201cvan\u201d ½ &unknown;',
    );
  });

  it('mark a character that is not there', () => {
    expect(htmlToText('a&#99999999;b&#xD800;c&#0;d&#x1F600;')).toBe('a\ufffdb\ufffdc\ufffdd😀');
  });
});
