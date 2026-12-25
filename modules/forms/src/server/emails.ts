// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words of the emails forms sends (issue 423), after
// docs/CONTENT-STYLE.md: to a member who watches a form, that responses have
// come in; to someone who signed in to answer, that theirs has; and to
// someone on a waiting list, that they have a place. None holds an answer. A mailbox is a poorer place for one than the response's
// own page, which each email links to.

import { formatNumber, momentWords, type FormatCountry } from '@pixel-scientists/domain/platform';

export interface Email {
  readonly subject: string;
  readonly text: string;
}

export function newResponsesEmail(input: {
  readonly form: string;
  readonly count: number;
  readonly howOften: 'soon' | 'daily';
  readonly givenName: string | null;
  /** The form's Responses page, or null where the console's address is not set. */
  readonly link: string | null;
  readonly formats?: FormatCountry;
}): Email {
  const count = formatNumber(input.count, {}, input.formats);
  const responses = input.count === 1 ? '1 new response' : `${count} new responses`;
  return {
    subject: `${responses} to ${input.form}`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      `${input.form} has ${responses} since we last wrote to you about it.`,
      '',
      input.link === null
        ? 'Sign in to Fairfold and open the form’s responses from Forms.'
        : `Read ${input.count === 1 ? 'it' : 'them'} here: ${input.link}`,
      '',
      input.howOften === 'daily'
        ? 'You asked for one email each morning about this form. You can change that, or stop it, on the form’s Responses page.'
        : 'You asked to be emailed soon after responses arrive. You can change that to once a day, or stop it, on the form’s Responses page.',
    ].join('\n'),
  };
}

export function receiptEmail(input: {
  readonly form: string;
  readonly funder: string;
  readonly submittedAt: Date;
  readonly timeZone: string;
  readonly givenName: string | null;
  /** The funder's own words of thanks. Empty for none. */
  readonly confirmationMessage: string;
  /** Whether the places were taken, and they wait for one. */
  readonly waiting: boolean;
  /** The person's copy of their response in the portal. */
  readonly link: string;
  readonly formats?: FormatCountry;
}): Email {
  const { day, time } = momentWords(input.submittedAt, input.timeZone, input.formats);
  return {
    subject: input.waiting
      ? `You are on the waiting list: ${input.form}`
      : `We have your response: ${input.form}`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      `${input.funder} has your response to ${input.form}. You sent it on ${day} at ${time}.`,
      ...(input.waiting
        ? [
            '',
            'All the places are taken, so you are on the waiting list. We will email you if we can give you a place.',
          ]
        : input.confirmationMessage === ''
          ? []
          : ['', input.confirmationMessage]),
      '',
      `Sign in to read what you sent: ${input.link}`,
    ].join('\n'),
  };
}

export function placeEmail(input: {
  readonly form: string;
  readonly funder: string;
  readonly givenName: string | null;
  /** The funder's own words, as somebody who had a place at once read them. Empty for none. */
  readonly confirmationMessage: string;
  /** The person's copy of their response in the portal, where they can give the place up. */
  readonly link: string;
}): Email {
  return {
    subject: `You have a place: ${input.form}`,
    text: [
      `Hello ${input.givenName ?? 'there'},`,
      '',
      `${input.funder} has given you a place on ${input.form}.`,
      ...(input.confirmationMessage === '' ? [] : ['', input.confirmationMessage]),
      '',
      `If you cannot use it, sign in and give it up, so that somebody else can have it: ${input.link}`,
    ].join('\n'),
  };
}
