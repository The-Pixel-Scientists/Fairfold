// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading an email from a file somebody dropped: as it travelled (.eml), and
// as Outlook for Windows saves one (.msg).

import { describe, expect, it } from 'vitest';

import { isCompoundFile, readCompoundFile } from './compound-file.ts';
import { readEmailFile } from './email-file.ts';
import { UnreadableMessage } from './mime.ts';
import { compoundFile, outlookMessage, type FixtureMessage } from './outlook-fixture.ts';
import { expandRichText, richTextWords } from './rich-text.ts';

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(9000, 0x41)]);
const SENT = new Date('2026-12-10T09:30:00.000Z');

const received: FixtureMessage = {
  properties: {
    0x0037: 'Our report will be late \u2013 sorry',
    0x0039: SENT,
    0x0042: 'Ada Lovelace',
    0x0064: 'SMTP',
    0x0065: 'Ada@Charity.test',
    0x007d:
      'Received: from mx.charity.test by mx.funder.test\r\n' +
      'From: Ada Lovelace <ada@charity.test>\r\nDate: Thu, 10 Dec 2026 09:29:58 +0000\r\n' +
      'Message-ID: <late-1@charity.test>\r\n\r\n',
    0x1000: 'Hello Sam,\r\n\r\nCould we send it in January?\r\n',
    0x1035: '<late-1@charity.test>',
  },
  recipients: [
    { 0x0c15: 1, 0x3001: 'Sam Officer', 0x3003: 'sam@funder.test' },
    { 0x0c15: 2, 0x3001: "'zoe@other.test'", 0x39fe: 'zoe@other.test' },
    { 0x0c15: 3, 0x3001: 'Copied in secret', 0x39fe: 'secret@other.test' },
  ],
  attachments: [
    { 0x3705: 1, 0x3707: 'Draft report.pdf', 0x370e: 'application/pdf', 0x3701: PDF },
    { 0x3705: 1, 0x3704: 'NOTE.TXT', 0x3701: Buffer.from('small') },
  ],
};

describe('a message saved from Outlook', () => {
  it('reads who it is between, when, what it says and what is attached', () => {
    const message = readEmailFile(outlookMessage(received));
    expect(message.subject).toBe('Our report will be late – sorry');
    expect(message.messageId).toBe('<late-1@charity.test>');
    expect(message.from).toEqual({ name: 'Ada Lovelace', address: 'ada@charity.test' });
    expect(message.fromInside).toBeUndefined();
    expect(message.to).toEqual([{ name: 'Sam Officer', address: 'sam@funder.test' }]);
    expect(message.cc.map(({ address }) => address)).toEqual(['zoe@other.test']);
    expect(message.date?.toISOString()).toBe('2026-12-10T09:29:58.000Z');
    expect(message.text).toBe('Hello Sam,\n\nCould we send it in January?');
    expect(message.attachments.map(({ name, bytes }) => [name, bytes.length])).toEqual([
      ['Draft report.pdf', PDF.length],
      ['NOTE.TXT', 5],
    ]);
    expect(Buffer.from(message.attachments[0]?.bytes ?? []).equals(PDF)).toBe(true);
  });

  it('reads one written in Outlook, which has no internet headers', () => {
    const message = readEmailFile(
      outlookMessage({
        properties: {
          0x0037: 'Your grant',
          0x0039: SENT,
          0x0042: 'Sam Officer',
          0x0064: 'EX',
          0x0065: '/O=EXCHANGELABS/OU=EXCHANGE/CN=RECIPIENTS/CN=SAM',
          0x5d02: 'sam@funder.test',
          0x1013: Buffer.from('<p>Hello Ada,</p><p>All agreed. Caf\u00e9 at two.</p>', 'utf8'),
          0x3fde: 65001,
        },
        recipients: [{ 0x0c15: 1, 0x3001: 'Ada Lovelace', 0x39fe: 'ada@charity.test' }],
      }),
    );
    expect(message.from).toEqual({ name: 'Sam Officer', address: 'sam@funder.test' });
    expect(message.date).toEqual(SENT);
    expect(message.text).toBe('Hello Ada,\nAll agreed. Café at two.');
  });

  it('says when a sender is known only inside their own organisation', () => {
    const message = readEmailFile(
      outlookMessage({
        properties: { 0x0037: 'Hi', 0x0042: 'Sam Officer', 0x0064: 'EX', 0x0065: '/O=X/CN=SAM' },
      }),
    );
    expect(message.from).toEqual({ name: null, address: 'Sam Officer' });
    expect(message.fromInside).toBe(true);
  });

  it('reads an email attached to it, with its people and its files', () => {
    const message = readEmailFile(
      outlookMessage({
        properties: { 0x0037: 'FW: late', 0x0042: 'Sam', 0x5d02: 'sam@funder.test', 0x1000: 'See' },
        attachments: [{ 0x3705: 5, 0x3001: 'late', 0x3701: received }],
      }),
    );
    expect(message.text).toContain('See\n\n---------- Forwarded message ----------');
    expect(message.text).toContain('Could we send it in January?');
    expect(message.forwarded[0]?.address).toBe('ada@charity.test');
    expect(message.attachments).toHaveLength(2);
  });

  it('refuses another program’s file, a damaged one and one that points at itself', () => {
    expect(() => readEmailFile(compoundFile({ WordDocument: Buffer.from('words') }))).toThrow(
      UnreadableMessage,
    );
    const whole = outlookMessage(received);
    for (const length of [600, 1024, 4000, whole.length - 600]) {
      expect(() => readEmailFile(whole.slice(0, length))).toThrow(UnreadableMessage);
    }
    const circle = Buffer.from(whole);
    const directoryAt = (circle.readUInt32LE(48) + 1) * 512;
    circle.writeUInt32LE(0, directoryAt + 128 + 76);
    circle.writeUInt32LE(1, directoryAt + 128 + 72);
    expect(() => readEmailFile(circle)).toThrow(UnreadableMessage);
  });

  it('never loops or throws anything else, whatever byte of the file is wrong', () => {
    const whole = outlookMessage(received);
    let seed = 7;
    const random = (most: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % most;
    };
    for (let round = 0; round < 1500; round++) {
      const bytes = Buffer.from(whole);
      for (let change = 0; change < 3; change++) bytes[8 + random(bytes.length - 8)] = random(256);
      try {
        readEmailFile(bytes);
      } catch (error) {
        expect(error).toBeInstanceOf(UnreadableMessage);
      }
    }
  });
});

describe('a compound file', () => {
  it('reads small and large streams, in folders', () => {
    const large = Buffer.alloc(70_000, 7);
    const file = compoundFile({ a: Buffer.from('one'), b: { c: large } });
    expect(isCompoundFile(file)).toBe(true);
    const root = readCompoundFile(file);
    expect(Buffer.from(root.children.get('a')?.read() ?? []).toString()).toBe('one');
    const read = root.children.get('b')?.children.get('c')?.read() ?? new Uint8Array();
    expect(large.equals(read)).toBe(true);
  });
});

describe('rich text', () => {
  // The two examples in Microsoft's own description of the format (MS-OXRTFCP, 4.1).
  it.each([
    [
      '2d0000002b0000004c5a4675f1c5c7a703000a007263706731323542320af32068656c090020627705b06c647d0a800fa0',
      '{\\rtf1\\ansi\\ansicpg1252\\pard hello world}\r\n',
    ],
    [
      '1a0000001c0000004c5a4675e2d44b51410004205758595a0d6e7d010eb0',
      '{\\rtf1 WXYZWXYZWXYZWXYZWXYZ}',
    ],
  ])('undoes the compression', (hex, expected) => {
    expect(expandRichText(Buffer.from(hex, 'hex'), 1000)).toBe(expected);
  });

  it('gives the words, in any character set', () => {
    expect(
      richTextWords(
        "{\\rtf1\\ansi\\ansicpg1250{\\fonttbl{\\f0 Arial;}}\\pard Za\\u380?\\'f3\\par two\\tab x\\~y}",
      ),
    ).toBe('Zażó\ntwo\tx\u00a0y');
  });

  it('takes back out the HTML it was made from', () => {
    expect(
      richTextWords(
        '{\\rtf1\\ansi\\fromhtml1 {\\*\\htmltag64 <p>}\\htmlrtf {\\htmlrtf0 Hello {\\*\\htmltag84 <b>}' +
          '\\htmlrtf {\\b\\htmlrtf0 Ada\\htmlrtf }\\htmlrtf0 {\\*\\htmltag92 </b>}' +
          '\\htmlrtf\\par}\\htmlrtf0 {\\*\\htmltag72 </p>}{\\*\\htmltag64 <p>}Bye{\\*\\htmltag72 </p>}}',
      ),
    ).toBe('Hello Ada\nBye');
  });
});

describe('a message as it travelled', () => {
  const plain = 'From: ada@charity.test\r\nTo: sam@funder.test\r\nSubject: Hi\r\n\r\nWords\r\n';

  it('reads it, past a mark or an mbox line some programs start with', () => {
    for (const start of ['', '\u00ef\u00bb\u00bf', 'From ada@charity.test Thu Dec 10 2026\r\n']) {
      const message = readEmailFile(Buffer.from(`${start}${plain}`, 'latin1'));
      expect(message.from?.address).toBe('ada@charity.test');
      expect(message.text).toBe('Words');
    }
  });

  it('refuses a file that is not an email', () => {
    expect(() => readEmailFile(PDF)).toThrow(UnreadableMessage);
    expect(() => readEmailFile(new Uint8Array())).toThrow(UnreadableMessage);
  });
});
