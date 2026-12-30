// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { programmeAreaInputSchema } from '../programme/area.ts';
import {
  checkFit,
  publicRoundCheckSchema,
  questionKey,
  type FitAnswers,
  type PublicCheckQuestion,
  type PublicRoundCheck,
} from './checks.ts';
import { isInPlaces, postcodeDistrict, placesTyped } from './postcodes.ts';

const pounds = (amount: number) => ({ amountMinor: amount * 100, currency: 'GBP' as const });
const round = { awardMinimum: pounds(1_000), awardMaximum: pounds(25_000) };

const charity: PublicCheckQuestion = {
  label: 'Are you a registered charity?',
  explanation: 'Only registered charities can apply.',
  answers: [
    { label: 'Yes', stops: false },
    { label: 'No', stops: true },
  ],
};

const check: PublicRoundCheck = {
  roundId: '0b8f3a52-6c1d-4e7a-9f20-3d5c8e1b7a64',
  applicants: 'organisations',
  area: { words: 'The North East', postcodes: ['NE', 'DH1'] },
  questions: [charity],
};

const said = (change: Partial<FitAnswers> = {}): FitAnswers => ({
  applicant: 'organisations',
  amountMinor: 500_000,
  outward: 'NE1',
  questions: new Map([[questionKey(charity), 0]]),
  ...change,
});

describe('postcodes', () => {
  it.each([
    ['NE1 4LP', 'NE1'],
    ['ne14lp', 'NE1'],
    ['NE14', 'NE14'],
    ['EC1A 1BB', 'EC1A'],
    [' W1 ', 'W1'],
    ['Newcastle', null],
    ['NE', null],
    ['', null],
  ])('reads the first half of %j as %j', (typed, outward) => {
    expect(postcodeDistrict(typed)).toBe(outward);
  });

  it.each([
    ['NE1', ['NE'], true],
    ['NE1', ['NE1'], true],
    ['NE10', ['NE1'], false],
    ['EC1A', ['EC1'], true],
    ['EC1A', ['EC1A'], true],
    ['EC1', ['EC1A'], false],
    ['N1', ['NE'], false],
    ['NE1', ['N'], false],
    ['NE1', [], false],
  ])('says whether %s is in %j: %j', (outward, places, inside) => {
    expect(isInPlaces(outward, places)).toBe(inside);
  });

  it('reads a list typed with commas, spaces or new lines, each once', () => {
    expect(placesTyped('ne, SR\nDH1 ;ne,,')).toEqual(['NE', 'SR', 'DH1']);
  });
});

describe('checkFit()', () => {
  it('fits when nothing stops and nothing is left', () => {
    expect(checkFit(round, check, said())).toEqual({ status: 'yes' });
  });

  it('counts what is left, but never the amount', () => {
    const nothing = { applicant: null, amountMinor: null, outward: null, questions: new Map() };
    expect(checkFit(round, check, nothing)).toEqual({ status: 'unknown', left: 3 });
    expect(checkFit(round, check, said({ amountMinor: null }))).toEqual({ status: 'yes' });
    expect(checkFit(round, check, said({ amountMinor: 'unclear' }))).toEqual({
      status: 'unknown',
      left: 1,
    });
  });

  it('gives every reason it does not fit, even with answers still to come', () => {
    expect(
      checkFit(round, check, {
        applicant: 'individuals',
        amountMinor: 2_500_001,
        outward: 'SW1A',
        questions: new Map([[questionKey(charity), 1]]),
      }),
    ).toEqual({
      status: 'no',
      why: [
        { kind: 'applicants', takes: 'organisations' },
        { kind: 'area', words: 'The North East' },
        { kind: 'tooMuch', most: round.awardMaximum },
        { kind: 'question', explanation: charity.explanation },
      ],
    });
    expect(checkFit(round, check, said({ amountMinor: 99_999, questions: new Map() }))).toEqual({
      status: 'no',
      why: [{ kind: 'tooLittle', least: round.awardMinimum }],
    });
  });

  it('takes the smallest and largest award as within the range', () => {
    for (const { amountMinor } of [round.awardMinimum, round.awardMaximum]) {
      expect(checkFit(round, check, said({ amountMinor })).status).toBe('yes');
    }
  });

  it('asks for no postcode where the programme lists none', () => {
    const anywhere = { ...check, area: { words: 'Mostly the north', postcodes: [] } };
    expect(checkFit(round, anywhere, said({ outward: null }))).toEqual({ status: 'yes' });
    expect(checkFit(round, anywhere, said({ outward: 'SW1A' }))).toEqual({ status: 'yes' });
  });

  it('shares an answer between rounds that ask the same thing and stop on different answers', () => {
    const other = {
      ...charity,
      explanation: 'This one is for groups that are not charities.',
      answers: charity.answers.map(({ label, stops }) => ({ label, stops: !stops })),
    };
    expect(questionKey(other)).toBe(questionKey(charity));
    expect(checkFit(round, { ...check, questions: [other] }, said())).toEqual({
      status: 'no',
      why: [{ kind: 'question', explanation: other.explanation }],
    });
    expect(questionKey({ ...charity, label: 'Are you a charity?' })).not.toBe(questionKey(charity));
  });
});

describe('what is published', () => {
  it('is strict: nothing from the form but the words, the answers and which stop', () => {
    expect(publicRoundCheckSchema.parse(check)).toEqual(check);
    for (const extra of [{ tenantId: check.roundId }, { form: {} }, { programmeId: '1' }]) {
      expect(publicRoundCheckSchema.safeParse({ ...check, ...extra }).success).toBe(false);
    }
    for (const extra of [{ fieldId: 'f' }, { hint: 'h' }, { type: 'yes_no' }]) {
      const questions = [{ ...charity, ...extra }];
      expect(publicRoundCheckSchema.safeParse({ ...check, questions }).success).toBe(false);
    }
  });
});

describe('a programme’s area', () => {
  const messagesFor = (value: unknown) =>
    programmeAreaInputSchema.safeParse(value).error?.issues.map((issue) => issue.message) ?? [];

  it('takes words, with or without postcode areas and districts', () => {
    expect(messagesFor({ words: 'The North East', postcodes: ['NE', 'DH1', 'EC1A'] })).toEqual([]);
    expect(messagesFor({ words: '', postcodes: [] })).toEqual([]);
  });

  it('refuses a whole postcode, a list with no words, and a repeat', () => {
    expect(messagesFor({ words: 'Here', postcodes: ['NE1 4LP', 'Leeds'] })).toHaveLength(1);
    expect(messagesFor({ words: '', postcodes: ['NE'] })).toEqual([
      'Say in words where these postcodes are, for applicants to read.',
    ]);
    expect(messagesFor({ words: 'Here', postcodes: ['NE', 'NE'] })).toHaveLength(1);
  });
});
