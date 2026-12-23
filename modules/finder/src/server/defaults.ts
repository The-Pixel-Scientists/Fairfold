// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a workspace starts with, until it says otherwise: the usual stages, a
// fit check, and its lists. All of it is the organisation's to rename or drop.

import type { ChoiceList, FitQuestionInput, StageInput } from '../contracts/index.ts';

export const usualStages: readonly StageInput[] = [
  { name: 'Planning', kind: 'preparing' },
  { name: 'Writing', kind: 'preparing' },
  { name: 'Checking', kind: 'preparing' },
  { name: 'Sent', kind: 'sent' },
  { name: 'Questions from the funder', kind: 'sent' },
  { name: 'Won', kind: 'won' },
  { name: 'Not successful', kind: 'lost' },
  { name: 'Decided not to send', kind: 'dropped' },
];

export const usualFitQuestions: readonly FitQuestionInput[] = [
  {
    question: 'Are we the kind of organisation they fund?',
    guidance: 'Check our legal form, income and how long we have been running against their rules.',
    weight: 3,
    must: true,
  },
  {
    question: 'Do they fund where we work?',
    guidance: '',
    weight: 3,
    must: true,
  },
  {
    question: 'Is the work something we would do anyway?',
    guidance: 'Money for work we do not want to do is rarely worth having.',
    weight: 3,
    must: false,
  },
  {
    question: 'Will it pay a fair share of our running costs?',
    guidance: '',
    weight: 2,
    must: false,
  },
  {
    question: 'Do we have what they ask us to show?',
    guidance:
      'Figures, stories and policies we already hold, not ones we would have to go and find.',
    weight: 2,
    must: false,
  },
  {
    question: 'Can we write a good bid by the closing date?',
    guidance: 'Think of who is free, and when it would have to be signed off.',
    weight: 2,
    must: false,
  },
  {
    question: 'Could we do the reporting they ask for?',
    guidance: '',
    weight: 1,
    must: false,
  },
];

export const usualChoices: Readonly<Record<ChoiceList, readonly string[]>> = {
  answer_topic: [
    'About us',
    'The need',
    'What we will do',
    'The difference it makes',
    'Money and running costs',
    'How we keep people safe',
  ],
  result_reason: [
    'Strong fit with their aims',
    'They know our work',
    'More good bids than money',
    'Did not fit their aims',
    'The case was not strong enough',
    'The budget raised questions',
    'We ran out of time',
  ],
  budget_heading: [
    'Staff pay',
    'Volunteers',
    'Rent and running costs',
    'Equipment and materials',
    'Travel',
    'Training',
    'Checking what worked',
  ],
};
