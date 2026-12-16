// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's question bank (migration 0288): questions it asks in
// every form. The ids are made once per seed run, so the archive's twenty
// rounds can ask three of them (`bankQuestion`) and the bank, written later
// by depth.ts, lists the same questions with their answers compared across
// five years.

import { randomUUID } from 'node:crypto';

const options = (pairs: readonly (readonly [string, string])[]) =>
  pairs.map(([value, label]) => ({ value, label }));

export const BANK = [
  {
    id: randomUUID(),
    topic: 'About your organisation',
    question: {
      id: 'f_bankincome',
      type: 'number',
      label: 'What was your organisation’s total income in its last financial year, in pounds?',
      required: true,
      classification: 'internal',
      wholeNumber: true,
      min: 0,
      max: 100_000_000,
    },
  },
  {
    id: randomUUID(),
    topic: 'About your organisation',
    question: {
      id: 'f_bankvolunteers',
      type: 'number',
      label: 'How many volunteers give their time to your organisation each month?',
      required: false,
      classification: 'internal',
      wholeNumber: true,
      min: 0,
      max: 100_000,
    },
  },
  {
    id: randomUUID(),
    topic: 'Who benefits',
    question: {
      id: 'f_bankarea',
      type: 'single_choice',
      label: 'Where do most of the people you work with live?',
      required: true,
      classification: 'internal',
      options: options([
        ['hollinsea', 'Hollinsea town'],
        ['coast', 'The coastal villages'],
        ['fells', 'The fell villages'],
        ['across', 'Across the whole area'],
      ]),
    },
  },
  {
    id: randomUUID(),
    topic: 'Safeguarding',
    question: {
      id: 'f_banksafeguarding',
      type: 'yes_no',
      label: 'Do you have a safeguarding policy your trustees have reviewed in the last year?',
      required: true,
      classification: 'internal',
    },
  },
  {
    id: randomUUID(),
    topic: 'Learning',
    question: {
      id: 'f_banklearning',
      type: 'long_text',
      label: 'What is one thing that did not go to plan, and what did you change because of it?',
      required: true,
      classification: 'internal',
      maxWords: 250,
    },
  },
] as const;

/** A banked question as a form asks it: the bank's question, linked back to the bank. */
export function bankedField(questionId: string) {
  const banked = BANK.find(({ question }) => question.id === questionId);
  if (banked === undefined) throw new Error(`No banked question ${questionId}.`);
  return { ...banked.question, bankQuestion: banked.id };
}
