// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading a logged email (ADR 0062): the MIME parser, the relay's
// Authentication-Results, the relay's secret and the logging address, and
// the lines the job matches people from.

import { describe, expect, it } from 'vitest';

import { plainLine } from './attachments.ts';
import { readResults, senderVouched } from './authentication.ts';
import { quotedMailboxes } from './matching.ts';
import {
  decodeWords,
  htmlToText,
  messageHeaders,
  parseMessage,
  readMailboxes,
  UnreadableMessage,
} from './mime.ts';
import { addressToken, bearerMatches, vouchedFor } from './receive.ts';

const crlf = (lines: readonly string[]) => Buffer.from(lines.join('\r\n'), 'latin1');

const RELAY = 'mx.fairfold.test';
const signed = (domain: string) =>
  `Authentication-Results: ${RELAY}; dkim=pass header.d=${domain} header.s=s1; spf=pass smtp.mailfrom=${domain}`;

const simple = crlf([
  signed('funder.test'),
  'From: "Sam Officer" <Sam.Officer@funder.test>',
  'To: Ada Lovelace <ada@charity.test>, bob@charity.test',
  'Cc: =?utf-8?q?Zo=C3=AB_Brown?= <zoe@other.test>',
  'Subject: =?utf-8?b?R3JhbnQgdXBkYXRlIOKAkyBzcHJpbmc=?=',
  'Date: Tue, 15 Dec 2026 09:30:00 +0000',
  'Message-ID: <abc123@funder.test>',
  'Content-Type: text/plain; charset=utf-8',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Hello Ada,=0D=0AYour grant is on track. Caf=C3=A9 money agreed.',
  '',
]);

describe('the MIME parser', () => {
  it('reads the headers, the people and a quoted-printable body', () => {
    const message = parseMessage(simple);
    expect(message.subject).toBe('Grant update – spring');
    expect(message.messageId).toBe('<abc123@funder.test>');
    expect(message.from).toEqual({ name: 'Sam Officer', address: 'sam.officer@funder.test' });
    expect(message.to.map(({ address }) => address)).toEqual([
      'ada@charity.test',
      'bob@charity.test',
    ]);
    expect(message.cc).toEqual([{ name: 'Zoë Brown', address: 'zoe@other.test' }]);
    expect(message.date?.toISOString()).toBe('2026-12-15T09:30:00.000Z');
    expect(message.text).toContain('Café money agreed.');
    expect(message.attachments).toEqual([]);
  });

  it('keeps the plain part of an alternative, and reads attachments and forwarded messages', () => {
    const pdf = Buffer.from('%PDF-1.7\n%synthetic\n').toString('base64');
    const message = parseMessage(
      crlf([
        'From: sam@funder.test',
        'To: log+abcdefghijklmnop@log.fairfold.test',
        'Subject: Fwd: report',
        'Content-Type: multipart/mixed; boundary="outer"',
        '',
        '--outer',
        'Content-Type: multipart/alternative; boundary="inner"',
        '',
        '--inner',
        'Content-Type: text/plain',
        '',
        'See below.',
        '--inner',
        'Content-Type: text/html',
        '',
        '<p>See <b>below</b>.</p>',
        '--inner--',
        '--outer',
        'Content-Type: application/pdf; name="report.pdf"',
        "Content-Disposition: attachment; filename*=utf-8''q3%20report.pdf",
        'Content-Transfer-Encoding: base64',
        '',
        pdf,
        '--outer',
        'Content-Type: message/rfc822',
        '',
        'From: Ada <ada@charity.test>',
        'To: sam@funder.test',
        'Subject: Our report',
        '',
        'Report attached.',
        '--outer--',
        '',
      ]),
    );
    expect(message.text).toContain('See below.');
    expect(message.text).not.toContain('<b>');
    expect(message.text).toContain('Report attached.');
    expect(message.forwarded.map(({ address }) => address)).toContain('ada@charity.test');
    expect(message.attachments).toHaveLength(1);
    expect(message.attachments[0]?.name).toBe('q3 report.pdf');
    expect(Buffer.from(message.attachments[0]?.bytes ?? []).toString()).toContain('%PDF-1.7');
  });

  it('refuses what is not an email', () => {
    expect(() => parseMessage(Buffer.from('not an email at all'))).toThrow(UnreadableMessage);
  });

  it('decodes encoded words and turns HTML into text', () => {
    expect(decodeWords('=?iso-8859-1?q?caf=E9?= time')).toBe('café time');
    expect(htmlToText('<style>p{}</style><p>One&nbsp;&amp; two</p><br>three')).toMatch(
      /One\s& two\s+three/,
    );
  });

  it('reads accents, pound signs and curly marks however the mail program wrote them', () => {
    // Bare UTF-8 in the headers (RFC 6532), which several mail programs send.
    const bare = parseMessage(
      Buffer.from(
        [
          'From: Zoë Müller <zoe@charity.test>',
          'Subject: Café – it’s £50',
          'Content-Type: multipart/mixed; boundary=b',
          '',
          '--b',
          'Content-Type: text/plain; charset=utf-8',
          '',
          'Hello',
          '--b',
          'Content-Type: application/pdf',
          'Content-Disposition: attachment; filename="résumé €.pdf"',
          '',
          'x',
          '--b--',
          '',
        ].join('\r\n'),
        'utf8',
      ),
    );
    expect(bare.subject).toBe('Café – it’s £50');
    expect(bare.from).toEqual({ name: 'Zoë Müller', address: 'zoe@charity.test' });
    expect(bare.attachments.map(({ name }) => name)).toEqual(['résumé €.pdf']);

    // Windows-1252 bytes with no label, in a header and in a body.
    const unlabelled = parseMessage(
      Buffer.concat([
        Buffer.from('From: a@charity.test\r\nSubject: Caf', 'latin1'),
        Buffer.from([0xe9, 0x20, 0x96, 0x20, 0xa3, 0x35]),
        Buffer.from('\r\nContent-Type: text/plain\r\n\r\nIt', 'latin1'),
        Buffer.from([0x92, 0x73, 0x20, 0x80, 0x35]),
      ]),
    );
    expect(unlabelled.subject).toBe('Café – £5');
    expect(unlabelled.text).toBe('It’s €5');

    // A character cut in two between encoded words, and a filename that is already text.
    const cut = [Buffer.from([0x43, 0x61, 0x66, 0xc3]), Buffer.from([0xa9, 0x20, 0x6f, 0x6b])]
      .map((bytes) => `=?UTF-8?B?${bytes.toString('base64')}?=`)
      .join('\r\n ');
    expect(decodeWords(cut.replace('\r\n', ''))).toBe('Café ok');
    expect(decodeWords('=?UTF-8?Q?caf=C3=A9?= =?ISO-8859-1?Q?_caf=E9?= plain')).toBe(
      'café café plain',
    );
    // Text that has been read already is left as it is, whatever its letters would be as bytes.
    expect(decodeWords('CAFÉ\u00a0menu €.pdf')).toBe('CAFÉ\u00a0menu €.pdf');
    expect(quotedMailboxes('From: JOSÉ\u00a0B <jose@charity.test>').from).toEqual([
      { name: 'JOSÉ\u00a0B', address: 'jose@charity.test' },
    ]);
    const named = parseMessage(
      crlf([
        'From: a@charity.test',
        'Content-Type: application/pdf',
        "Content-Disposition: attachment; filename*=UTF-8''CAF%C3%89%C2%A0menu.pdf",
        '',
        'x',
      ]),
    );
    expect(named.attachments.map(({ name }) => name)).toEqual(['CAFÉ\u00a0menu.pdf']);
  });

  it('reads the named characters of HTML, and one that names nothing', () => {
    expect(
      htmlToText('<p>It&rsquo;s &pound;50 &ndash; caf&eacute; &Eacute;cole&hellip; &euro;5</p>'),
    ).toBe('It’s £50 – café École… €5');
    expect(htmlToText('&#163;5 &#x20AC;5 &#x110000; &#99999999999; &#0; &unknown;')).toBe(
      '£5 €5 \ufffd \ufffd \ufffd &unknown;',
    );
  });

  it('keeps the words of a part with no headers, and of HTML beside plain text that says nothing', () => {
    const bare = parseMessage(
      crlf([
        'From: a@charity.test',
        'Content-Type: multipart/mixed; boundary=b',
        '',
        '--b',
        '',
        'The words',
        '--b--',
        '',
      ]),
    );
    expect(bare.text).toBe('The words');
    const html = parseMessage(
      crlf([
        'From: a@charity.test',
        'Content-Type: multipart/alternative; boundary=b',
        '',
        '--b',
        'Content-Type: text/plain',
        '',
        ' ',
        '--b',
        'Content-Type: text/html',
        '',
        '<p>The real words</p>',
        '--b--',
        '',
      ]),
    );
    expect(html.text).toBe('The real words');
  });

  it('reads a name with a line break encoded in it', () => {
    expect(readMailboxes('=?utf-8?q?Ada=0D=0AReed?= <ada@charity.test>')).toEqual([
      { name: 'Ada Reed', address: 'ada@charity.test' },
    ]);
    expect(readMailboxes('Ada <ada=?utf-8?q?=0A?=x@charity.test>')).toEqual([]);
  });

  it('starts a line where a paragraph opens, and not twice where one has just closed (#845)', () => {
    expect(htmlToText('<a href="#x">Your bank</a><p>Line one<br>Line two</p>')).toBe(
      'Your bank\nLine one\nLine two',
    );
    expect(htmlToText('First line<div>Second line</div><div><div>Third</div></div>')).toBe(
      'First line\nSecond line\nThird',
    );
    expect(htmlToText('<ul>To bring:<li>Passport</li><li>Bank letter</li></ul>')).toBe(
      'To bring:\nPassport\nBank letter',
    );
    // A cell that holds a paragraph stays on its row.
    expect(htmlToText('<table><tr><td>Name</td><td><p>Ada</td></tr></table>')).toBe('Name  Ada');
  });

  it('keeps the web address a link points to, unless its words give it (#772)', () => {
    expect(
      htmlToText('<p>See <a class="b" href="https://charity.test/a?b=1&amp;c=2">our plan</a>.</p>'),
    ).toBe('See our plan <https://charity.test/a?b=1&c=2>.');
    for (const same of [
      '<a href="https://www.charity.test/">charity.test</a>',
      "<a href='http://charity.test'>https://charity.test</a>",
      '<a href="mailto:ada@charity.test">Ada</a>',
      '<a href="javascript:alert(1)">Ada</a>',
      '<a href="#top">Ada</a>',
      `<a href="https://track.test/${'x'.repeat(400)}">Ada</a>`,
      '<a name="top">Ada</a>',
    ]) {
      expect(htmlToText(same), same).not.toContain('<');
    }
    // A picture with no words, such as a logo in a signature, says nothing of its own.
    expect(htmlToText('<a href="https://charity.test"><img src="cid:logo"></a>Ada')).toBe('Ada');
  });

  it('keeps a comma, a bracket or an angle bracket that is encoded in a name (#772)', () => {
    expect(
      readMailboxes(
        '=?utf-8?q?Lovelace=2C_Ada?= <ada@charity.test>, =?utf-8?b?Qm9iIChUcmVhc3VyZXIp?= <bob@charity.test>',
      ),
    ).toEqual([
      { name: 'Lovelace, Ada', address: 'ada@charity.test' },
      { name: 'Bob (Treasurer)', address: 'bob@charity.test' },
    ]);
    expect(readMailboxes('=?utf-8?q?Sam_=3Csam=40funder.test=3E=2C?= <eve@charity.test>')).toEqual([
      { name: 'Sam <sam@funder.test>,', address: 'eve@charity.test' },
    ]);
  });

  it('reads groups and quoted names in address lists', () => {
    expect(readMailboxes('"Lovelace, Ada" <ada@charity.test>, team: bob@charity.test;')).toEqual([
      { name: 'Lovelace, Ada', address: 'ada@charity.test' },
      { name: null, address: 'bob@charity.test' },
    ]);
  });
});

describe("the relay's Authentication-Results", () => {
  const headers = messageHeaders(simple);

  it('reads the methods and their properties, without comments', () => {
    const { authservId, results } = readResults(
      `${RELAY} (a comment); dkim=pass (good) header.d=funder.test; dmarc=fail header.from=x.test`,
    );
    expect(authservId).toBe(RELAY);
    expect(results.map(({ method, result }) => `${method}=${result}`)).toEqual([
      'dkim=pass',
      'dmarc=fail',
    ]);
  });

  it('vouches for a From domain the relay saw signed, or a domain under it', () => {
    expect(senderVouched(headers, RELAY, 'sam.officer@funder.test')).toBe(true);
    expect(senderVouched(headers, RELAY, 'sam@mail.funder.test')).toBe(true);
    expect(senderVouched(headers, RELAY, 'sam@notfunder.test')).toBe(false);
  });

  it("trusts only its own relay's header, and only the topmost", () => {
    expect(senderVouched(headers, 'mx.someone-else.test', 'sam.officer@funder.test')).toBe(false);
    const forged = messageHeaders(
      crlf([
        `Authentication-Results: ${RELAY}; dkim=fail header.d=funder.test`,
        signed('funder.test'),
        'From: sam@funder.test',
        '',
        'x',
      ]),
    );
    expect(senderVouched(forged, RELAY, 'sam@funder.test')).toBe(false);
  });

  it('does not take SPF alone', () => {
    const spf = messageHeaders(
      crlf([
        `Authentication-Results: ${RELAY}; spf=pass smtp.mailfrom=funder.test`,
        'From: a@funder.test',
        '',
        'x',
      ]),
    );
    expect(senderVouched(spf, RELAY, 'a@funder.test')).toBe(false);
  });

  it('takes DMARC passing for the From domain', () => {
    const dmarc = messageHeaders(
      crlf([
        `Authentication-Results: ${RELAY}; dmarc=pass header.from=funder.test`,
        'From: a@funder.test',
        '',
        'x',
      ]),
    );
    expect(senderVouched(dmarc, RELAY, 'a@funder.test')).toBe(true);
    expect(
      vouchedFor(
        crlf([
          `Authentication-Results: ${RELAY}; dmarc=pass header.from=funder.test`,
          'From: a@funder.test',
          '',
          'x',
        ]),
        RELAY,
      ),
    ).toBe(true);
    expect(vouchedFor(Buffer.from('nonsense'), RELAY)).toBe(false);
  });
});

describe("the relay's route", () => {
  const settings = { domain: 'log.fairfold.test', localPart: 'log' };

  it('takes only the bearer secret it was given', () => {
    expect(bearerMatches('Bearer s3cret-value', 's3cret-value')).toBe(true);
    expect(bearerMatches('Bearer s3cret-valuf', 's3cret-value')).toBe(false);
    expect(bearerMatches('s3cret-value', 's3cret-value')).toBe(false);
    expect(bearerMatches(undefined, 's3cret-value')).toBe(false);
  });

  it("reads a logging address's token, and nothing from any other address", () => {
    expect(addressToken('Log+ABCDEFGHIJKLMN23@Log.Fairfold.test', settings)).toBe(
      'abcdefghijklmn23',
    );
    expect(addressToken('<log+abcdefghijklmn23@log.fairfold.test>', settings)).toBe(
      'abcdefghijklmn23',
    );
    expect(addressToken('log+abcdefghijklmn23@elsewhere.test', settings)).toBeNull();
    expect(addressToken('other+abcdefghijklmn23@log.fairfold.test', settings)).toBeNull();
    expect(addressToken('log+short@log.fairfold.test', settings)).toBeNull();
  });
});

describe('what the job matches and keeps', () => {
  it('finds the people in the From, To and Cc lines a mail program writes above a quote', () => {
    const { from, others } = quotedMailboxes(
      [
        'Thanks, see below.',
        '',
        '-----Original Message-----',
        'From: Ada Lovelace [mailto:ada@charity.test]',
        'Sent: 14 December 2026 10:00',
        'To: Sam <sam@funder.test>',
        'Cc: bob@charity.test',
        '> From: Zoe <zoe@other.test>',
      ].join('\n'),
    );
    expect(from.map(({ address }) => address)).toEqual(['ada@charity.test', 'zoe@other.test']);
    expect(others.map(({ address }) => address)).toEqual(['sam@funder.test', 'bob@charity.test']);
  });

  it('makes one clean line of text the timeline takes', () => {
    expect(plainLine('  Re:\tgrant​ update\n ', 100)).toBe('Re: grant update');
    expect(plainLine('x'.repeat(50), 10)).toBe('x'.repeat(10));
  });
});
