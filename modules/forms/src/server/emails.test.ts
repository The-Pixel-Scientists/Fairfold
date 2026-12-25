// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { newResponsesEmail, placeEmail, receiptEmail } from './emails.ts';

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
  waiting: false,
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

  it('says they are waiting, and keeps the thanks for those with a place', () => {
    const waits = receiptEmail({
      ...receipt,
      waiting: true,
      confirmationMessage: 'See you on the day.',
    });
    expect(waits.subject).toBe('You are on the waiting list: Open day sign-up');
    expect(waits.text).toContain('All the places are taken');
    expect(waits.text).not.toContain('See you on the day.');
  });
});

describe('the email about a place', () => {
  it('gives the thanks they missed, and says how to give the place up', () => {
    const { subject, text } = placeEmail({
      ...receipt,
      givenName: 'Ada',
      confirmationMessage: 'See you on the day.',
    });
    expect(subject).toBe('You have a place: Open day sign-up');
    expect(text).toContain('Hello Ada,');
    expect(text).toContain('See you on the day.');
    expect(text).toContain(`give it up, so that somebody else can have it: ${receipt.link}`);
  });
});
