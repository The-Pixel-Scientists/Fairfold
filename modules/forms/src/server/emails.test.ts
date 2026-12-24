// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { newResponsesEmail, receiptEmail } from './emails.ts';

const notice = {
  form: 'Open day sign-up',
  count: 1,
  howOften: 'soon',
  givenName: 'Ada',
  link: 'https://staff.example.org/north/forms/1/responses',
} as const;

const receipt = {
  form: 'Open day sign-up',
  funder: 'Northfield Trust',
  submittedAt: new Date('2027-07-02T13:05:00Z'),
  timeZone: 'Europe/London',
  givenName: null,
  confirmationMessage: '',
  link: 'https://apply.example.org/north/form-responses/1',
};

describe('the email about new responses', () => {
  it('counts one in words that fit one, and several in the funder’s way of writing numbers', () => {
    const one = newResponsesEmail(notice);
    expect(one.subject).toBe('1 new response to Open day sign-up');
    expect(one.text).toContain('Hello Ada,');
    expect(one.text).toContain(`Read it here: ${notice.link}`);

    const many = newResponsesEmail({ ...notice, count: 1200 });
    expect(many.subject).toBe('1,200 new responses to Open day sign-up');
    expect(many.text).toContain('Read them here:');
  });

  it('says how to stop it, as they asked for it, and where to look with no link', () => {
    expect(newResponsesEmail(notice).text).toContain('soon after responses arrive');
    const daily = newResponsesEmail({ ...notice, howOften: 'daily', givenName: null, link: null });
    expect(daily.text).toContain('one email each morning');
    expect(daily.text).toContain('Hello there,');
    expect(daily.text).toContain('open the form’s responses from Forms');
  });
});

describe('the receipt', () => {
  it('says when it was sent where the funder is, with their thanks when they wrote some', () => {
    const plain = receiptEmail(receipt);
    expect(plain.subject).toBe('We have your response: Open day sign-up');
    expect(plain.text).toContain('You sent it on 2 July 2027 at 2:05pm.');
    expect(plain.text).not.toContain('\n\n\n');

    const thanked = receiptEmail({ ...receipt, confirmationMessage: 'See you on the day.' });
    expect(thanked.text).toContain('\n\nSee you on the day.\n\n');
  });
});
