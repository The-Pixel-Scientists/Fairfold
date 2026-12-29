// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What somebody wrote in a reply, told apart from the email it answers, for
// the ways common mail programs quote it (ADR 0096).

import { REPLY_MARKER } from '@pixel-scientists/grants/contracts';
import { MAX_STORED_MESSAGE_LENGTH } from '@pixel-scientists/domain/notes';
import { describe, expect, it } from 'vitest';

import { isAutomaticReply, newWords, replyText, wholeText } from './reply-text.ts';

const lines = (...text: string[]) => text.join('\n');
const WRITTEN = lines('Thank you.', '', 'We can send it on Friday.');
const ORIGINAL = lines(REPLY_MARKER, '', 'When can you send the report?', '', '--', 'Riverside');
const quoted = ORIGINAL.split('\n')
  .map((line) => `> ${line}`.trimEnd())
  .join('\n');

describe('replyText', () => {
  it.each([
    ['with nothing quoted', WRITTEN],
    [
      'above a Gmail quote',
      lines(
        WRITTEN,
        '',
        'On Fri, 3 Mar 2027 at 10:12, Riverside Trust <grants@example.org> wrote:',
        '',
        quoted,
      ),
    ],
    [
      'above an attribution over two lines',
      lines(
        WRITTEN,
        '',
        'On Fri, 3 Mar 2027 at 10:12, Riverside Trust via Fairfold',
        '<records+abc@log.example.org> wrote:',
        '',
        quoted,
      ),
    ],
    [
      'above an attribution in another language',
      lines(
        WRITTEN,
        '',
        'Le 3 mars 2027 à 10:12, Riverside <grants@example.org> a écrit :',
        quoted,
      ),
    ],
    [
      'above an Outlook header block',
      lines(
        WRITTEN,
        '',
        '________________________________',
        'From: Riverside Trust <grants@example.org>',
        'Sent: 03 March 2027 10:12',
        'To: Priya Shah <priya@example.org>',
        'Subject: Your report',
        '',
        ORIGINAL,
      ),
    ],
    ['above an old Outlook separator', lines(WRITTEN, '', '-----Original Message-----', ORIGINAL)],
    [
      'above a marker that was wrapped',
      lines(WRITTEN, '', '> ----- Write your reply above', '> this line -----', '> When?'),
    ],
    ['with Windows line endings', lines(WRITTEN, '', quoted).replaceAll('\n', '\r\n')],
  ])('keeps only what was written %s', (_, email) => {
    expect(replyText(email)).toBe(WRITTEN);
  });

  it('keeps a last line that ends in a colon and quotes nobody', () => {
    const email = lines('Our new address:', '', quoted);
    expect(replyText(email)).toBe('Our new address:');
  });

  it("keeps a sentence of the person's own that ends in a colon and gives an address", () => {
    const sentence = 'Please write to me at jordan@example.org or my colleague:';
    expect(replyText(lines(sentence, '', quoted))).toBe(sentence);
    expect(replyText(lines(WRITTEN, '', sentence, '', quoted))).toBe(lines(WRITTEN, '', sentence));
  });

  it.each([
    'On 03/03/2027 10:12, Riverside Trust wrote:',
    'grants@example.org wrote:',
    'Am 03.03.2027 um 10:12 schrieb Riverside Trust <grants@example.org>:',
    'El vie, 3 mar 2027 a las 10:12, Riverside Trust (<grants@example.org>) escribi\u00f3:',
    'Il giorno 3 mar 2027, alle ore 10.12, grants@example.org ha scritto:',
    'Riverside Trust <grants@example.org> schrieb:',
  ])(`takes "%s" as the mail program's line`, (attribution) => {
    expect(replyText(lines(WRITTEN, '', attribution, quoted))).toBe(WRITTEN);
    expect(replyText(lines(attribution, quoted))).toBeNull();
  });

  it('keeps the whole email when it was answered below or between the quoted lines', () => {
    const email = lines(quoted, '', 'On Friday, I hope.');
    expect(replyText(email)).toBe(wholeText(email));
    expect(replyText(email)).toContain('On Friday, I hope.');
  });

  it('finds nothing in a reply that only quotes', () => {
    expect(replyText(quoted)).toBeNull();
    expect(replyText('  \n\n')).toBeNull();
  });
});

describe('wholeText', () => {
  it('cuts what is too long to keep, and says so', () => {
    const cut = wholeText('a'.repeat(MAX_STORED_MESSAGE_LENGTH + 5)) ?? '';
    expect(Array.from(cut)).toHaveLength(MAX_STORED_MESSAGE_LENGTH);
    expect(cut).toContain('The rest of this email was too long to keep.');
  });
});

describe('isAutomaticReply', () => {
  it('knows an out-of-office reply by its headers, and a person by theirs', () => {
    for (const header of [
      { name: 'auto-submitted', value: 'auto-replied' },
      { name: 'x-autoreply', value: 'yes' },
      { name: 'precedence', value: 'auto_reply' },
    ]) {
      expect(isAutomaticReply([header]), header.name).toBe(true);
    }
    expect(isAutomaticReply([{ name: 'auto-submitted', value: 'no' }])).toBe(false);
    expect(isAutomaticReply([{ name: 'precedence', value: 'bulk' }])).toBe(false);
  });
});

describe('newWords, in an email that answers none of Fairfold’s', () => {
  const EARLIER = lines('When can you send the report?', '', '--', 'Riverside');
  const marked = EARLIER.split('\n')
    .map((line) => `> ${line}`.trimEnd())
    .join('\n');

  it.each([
    [
      'Outlook',
      lines(
        'From: Mia Hart <mia@example.org>',
        'Sent: 3 March 2027 10:12',
        'To: Tom',
        'Subject: Report',
        '',
        EARLIER,
      ),
    ],
    [
      'Outlook in Welsh',
      lines(
        'Oddi wrth: Mia Hart <mia@example.org>',
        'Anfonwyd: 3 Mawrth 2027 10:12',
        'At: Tom',
        'Pwnc: Adroddiad',
        '',
        EARLIER,
      ),
    ],
    ['Outlook’s rule', lines('-----Original Message-----', 'From: Mia Hart', '', EARLIER)],
    ['Gmail', lines('On Fri, 3 Mar 2027 at 10:12, Mia Hart <mia@example.org> wrote:', '', marked)],
    [
      'Gmail, over two lines',
      lines(
        'On Fri, 3 Mar 2027 at 10:12, Mia Hart of Riverside',
        '<mia@example.org> wrote:',
        '',
        marked,
      ),
    ],
    [
      'Apple Mail',
      lines('> On 3 Mar 2027, at 10:12, Mia Hart <mia@example.org> wrote:', '>', marked),
    ],
  ])('are what is above what %s quotes', (_, under) => {
    expect(newWords(lines(WRITTEN, '', '________________', under))).toBe(WRITTEN);
  });

  it.each([
    ['nothing is quoted', WRITTEN],
    [
      'a list follows a line that ends in a colon',
      lines('We need 3 things from tom@example.org:', '', 'a van', 'a driver', 'some fuel'),
    ],
    [
      'a date and an address lead into a list',
      lines(
        'Hi,',
        '',
        'Please send the forms to tom@example.org by 3 March with the following:',
        '- the accounts',
        '- the policy',
      ),
    ],
    [
      'they give dates of their own',
      lines(
        'We would go:',
        '',
        'From: 1 March 2027',
        'To: 5 March 2027',
        'Cost: £500',
        '',
        'Is that all right?',
      ),
    ],
    ['it is only passed on', lines('-----Original Message-----', 'From: Mia', '', EARLIER)],
    [
      'they answered between the lines',
      lines(
        'See below.',
        '',
        'On 3 Mar 2027, Mia wrote:',
        '> When?',
        'On Friday.',
        '> How much?',
        '£40.',
      ),
    ],
  ])('are not told apart where %s', (_, text) => {
    expect(newWords(text)).toBeNull();
  });
});
