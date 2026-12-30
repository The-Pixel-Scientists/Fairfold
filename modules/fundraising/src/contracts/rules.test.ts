// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the browser and the server both work out: where a promise stands,
// what HMRC takes, and what a file of gifts says.

import { describe, expect, it } from 'vitest';

import {
  basicRateOn,
  benefitLimit,
  declarationInputSchema,
  dueDates,
  fillLetter,
  financialYearOf,
  fundraisingMessages,
  fundraisingSettingsInputSchema,
  giftInputSchema,
  guessColumns,
  monthsAfter,
  promiseInputSchema,
  promiseName,
  promiseStanding,
  readAmount,
  scheduleLines,
  shippedFundraisingSettings,
  taxOn,
  thankInputSchema,
  tidyPostcode,
  type ClaimedGift,
  type PromiseFacts,
} from './index.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** The first message a schema refuses with, and where. */
const refusal = (
  schema: { safeParse: (input: unknown) => { success: boolean; error?: { issues: unknown[] } } },
  input: unknown,
) => {
  const [issue] = schema.safeParse(input).error?.issues ?? [];
  const { path, message } = (issue ?? {}) as { path?: unknown[]; message?: string };
  return issue === undefined ? null : [path?.join('.'), message];
};

const regular: PromiseFacts = {
  kind: 'regular',
  amountMinor: 2_000,
  frequency: 'monthly',
  startsOn: '2026-01-31',
  endsOn: null,
  stoppedOn: null,
  planned: [],
  receivedMinor: 0,
  waivedMinor: 0,
};

describe('a regular gift', () => {
  it('is due on the last day of a shorter month', () => {
    expect(dueDates(regular, '2026-04-30', 7, 12, 0).map(({ dueOn }) => dueOn)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
    ]);
    expect(monthsAfter('2024-02-29', 12)).toBe('2025-02-28');
  });

  it('waits the days it was given before a payment is missed', () => {
    const paid = { ...regular, receivedMinor: 2_000 };
    expect(promiseStanding(paid, '2026-03-07', 7)).toEqual({
      state: 'on_track',
      missedMinor: 0,
      next: { dueOn: '2026-02-28', amountMinor: 2_000 },
    });
    expect(promiseStanding(paid, '2026-03-08', 7)).toEqual({
      state: 'missed',
      missedMinor: 2_000,
      next: { dueOn: '2026-03-31', amountMinor: 2_000 },
    });
  });

  it('no longer waits for a payment someone let go', () => {
    const waived = { ...regular, receivedMinor: 2_000, waivedMinor: 2_000 };
    expect(promiseStanding(waived, '2026-03-20', 7).state).toBe('on_track');
  });

  it('is owed nothing once it stops, and finishes after its last day', () => {
    expect(promiseStanding({ ...regular, stoppedOn: '2026-02-01' }, '2026-06-01', 7)).toEqual({
      state: 'stopped',
      missedMinor: 0,
      next: null,
    });
    const over = { ...regular, endsOn: '2026-02-28', receivedMinor: 4_000 };
    expect(promiseStanding(over, '2026-06-01', 7).state).toBe('finished');
  });

  it('is named by its amount and how often', () => {
    expect(promiseName({ frequency: 'monthly', amountMinor: 2_000, currency: 'GBP' })).toBe(
      '£20 every month',
    );
    expect(promiseName({ frequency: null, amountMinor: 500_000, currency: 'GBP' })).toBe(
      'Pledge of £5,000',
    );
  });
});

describe('a pledge', () => {
  const pledge: PromiseFacts = {
    ...regular,
    kind: 'pledge',
    amountMinor: 30_000,
    frequency: null,
    planned: [
      { dueOn: '2026-07-01', amountMinor: 20_000 },
      { dueOn: '2026-01-01', amountMinor: 10_000 },
    ],
    receivedMinor: 15_000,
  };

  it('counts what came in against its earliest day first', () => {
    expect(dueDates(pledge, '2026-03-01', 7)).toEqual([
      { dueOn: '2026-01-01', amountMinor: 10_000, state: 'paid' },
      { dueOn: '2026-07-01', amountMinor: 20_000, state: 'part' },
    ]);
    expect(promiseStanding(pledge, '2026-08-01', 7)).toMatchObject({
      state: 'missed',
      missedMinor: 15_000,
    });
  });

  it('has days that add up to it, each once', () => {
    const input = {
      kind: 'pledge',
      donorId: id(1),
      amountMinor: 30_000,
      currency: 'GBP',
      frequency: null,
      methodKey: 'transfer',
      startsOn: '2026-01-01',
      endsOn: null,
      dates: pledge.planned,
      campaignId: null,
      fundId: null,
      askId: null,
      note: '',
    };
    const refused = ['dates', fundraisingMessages.pledgeDates];
    expect(refusal(promiseInputSchema, input)).toBeNull();
    expect(refusal(promiseInputSchema, { ...input, amountMinor: 30_001 })).toEqual(refused);
    expect(refusal(promiseInputSchema, { ...input, dates: [] })).toEqual(refused);
    const twice = [10_000, 20_000].map((amountMinor) => ({ dueOn: '2026-01-01', amountMinor }));
    expect(refusal(promiseInputSchema, { ...input, dates: twice })).toEqual(refused);
    expect(refusal(promiseInputSchema, { ...input, frequency: 'monthly' })).toEqual([
      'frequency',
      fundraisingMessages.frequency,
    ]);
  });
});

describe('Gift Aid', () => {
  it('adds the basic rate, rounded down to the penny', () => {
    expect(basicRateOn('2026-12-22')).toBe(20);
    expect(taxOn(100_00, 20)).toBe(25_00);
    expect(taxOn(9_99, 20)).toBe(2_49);
  });

  it('lets a donor get back a quarter of £100, 5% of the rest, and £2,500 at most', () => {
    expect(benefitLimit(40_00)).toBe(10_00);
    expect(benefitLimit(100_00)).toBe(25_00);
    expect(benefitLimit(1_100_00)).toBe(75_00);
    expect(benefitLimit(1_000_000_00)).toBe(2_500_00);
  });

  it('writes a postcode as HMRC wants it', () => {
    expect(tidyPostcode(' sw1a2aa ')).toBe('SW1A 2AA');
  });

  const declaration = {
    donorId: id(1),
    way: 'paper',
    givenOn: '2026-06-01',
    giftId: null,
    fromOn: '2022-06-01',
    wording: 'I want to Gift Aid this.',
    title: '',
    firstName: 'Ada',
    lastName: 'Morgan',
    house: '4',
    address: '',
    postcode: 'nf6 7rs',
    overseas: false,
    confirmedOn: null,
  };

  it('takes a declaration with a home address, or one from abroad with no postcode', () => {
    expect(declarationInputSchema.parse(declaration).postcode).toBe('NF6 7RS');
    const at = (postcode: string | null, overseas: boolean) =>
      refusal(declarationInputSchema, { ...declaration, postcode, overseas });
    expect(at(null, true)).toBeNull();
    expect(at(null, false)).toEqual(['postcode', fundraisingMessages.postcode]);
    expect(at('NF6 7RS', true)).toEqual(['postcode', fundraisingMessages.overseasPostcode]);
    expect(at('12345', false)).toEqual(['postcode', fundraisingMessages.postcode]);
  });

  it('covers one gift or every gift from a day, and only a spoken one is confirmed', () => {
    const wrong = ['fromOn', fundraisingMessages.covers];
    expect(refusal(declarationInputSchema, { ...declaration, giftId: id(2) })).toEqual(wrong);
    expect(refusal(declarationInputSchema, { ...declaration, fromOn: null })).toEqual(wrong);
    const confirmed = { ...declaration, confirmedOn: '2026-06-02' };
    expect(refusal(declarationInputSchema, confirmed)).toEqual([
      'confirmedOn',
      fundraisingMessages.confirmedOn,
    ]);
    expect(refusal(declarationInputSchema, { ...confirmed, way: 'spoken' })).toBeNull();
  });

  const given = (change: Partial<ClaimedGift> = {}): ClaimedGift => ({
    donorId: id(1),
    title: 'Mrs',
    firstName: 'Ada',
    lastName: 'Morgan',
    house: '4',
    postcode: 'NF6 7RS',
    givenOn: '2026-05-06',
    donationMinor: 10_05,
    ...change,
  });
  const yearOf = (day: string) => financialYearOf(day, 4).startsOn;

  it('lays out a line for each gift, with nothing HMRC would refuse', () => {
    expect(
      scheduleLines([given(), given({ title: 'Professor', postcode: null })], 'gift', yearOf),
    ).toEqual([
      {
        title: 'Mrs',
        firstName: 'Ada',
        lastName: 'Morgan',
        house: '4',
        postcode: 'NF6 7RS',
        date: '06/05/26',
        amount: '10.05',
      },
      expect.objectContaining({ title: '', postcode: '' }),
    ]);
  });

  it('puts a donor’s gifts together inside one financial year and at one address', () => {
    const lines = scheduleLines(
      [
        given({ givenOn: '2026-03-31' }),
        given({ givenOn: '2026-07-01' }),
        given({ givenOn: '2026-04-01' }),
        given({ givenOn: '2026-08-01', house: '9' }),
      ],
      'donor',
      yearOf,
    );
    expect(lines.map(({ house, date, amount }) => [house, date, amount])).toEqual([
      ['4', '31/03/26', '10.05'],
      ['4', '01/07/26', '20.10'],
      ['9', '01/08/26', '10.05'],
    ]);
  });
});

describe('a gift', () => {
  const gift = {
    donorId: null,
    receivedOn: '2026-06-01',
    amountMinor: 5_000,
    currency: 'GBP',
    methodKey: 'cash',
    reference: null,
    campaignId: null,
    fundId: null,
    restriction: '',
    promiseId: null,
    legacyId: null,
    askId: null,
    benefitMinor: 0,
    giftAidBar: null,
    thanksWanted: true,
    note: '',
  };

  it('counts towards one thing at most, and is worth more than what came back', () => {
    expect(refusal(giftInputSchema, gift)).toBeNull();
    expect(refusal(giftInputSchema, { ...gift, askId: id(1), legacyId: id(2) })).toEqual([
      'askId',
      fundraisingMessages.oneSource,
    ]);
    expect(refusal(giftInputSchema, { ...gift, benefitMinor: 5_001 })).toEqual([
      'benefitMinor',
      fundraisingMessages.benefit,
    ]);
  });
});

describe('a file of gifts', () => {
  it('has its columns guessed from their headings', () => {
    expect(guessColumns(['Donation_Date', 'E-mail', 'Something else', ' AMOUNT '])).toEqual({
      receivedOn: 0,
      email: 1,
      amount: 3,
    });
  });

  it('has amounts to the penny, and never guesses at one it cannot read', () => {
    expect(readAmount('£1,040.5')).toBe(104_050);
    expect(readAmount('GBP 12.00')).toBe(1_200);
    expect(readAmount('500', 0)).toBe(500);
    for (const amount of ['', '-5.00', '1.005', '(5.00)', 'ten']) {
      expect(readAmount(amount)).toBeNull();
    }
  });

  it('reads a comma as thousands only, never as a decimal point', () => {
    expect(readAmount('1,234.50')).toBe(123_450);
    expect(readAmount('£12,345,678')).toBe(1_234_567_800);
    // "12,50" is twelve and a half where a comma is the decimal point: not 1,250.
    for (const amount of ['12,50', '1,5', '1.234,50', '1 234,50', '1,2,3', '12,3456', ',500']) {
      expect(readAmount(amount)).toBeNull();
    }
  });

  // #864: "25.000" is twenty-five thousand where a full stop sets off thousands.
  it('never reads a full stop that could be setting off thousands as a decimal point', () => {
    for (const amount of ['25.000', '£25.000', '+25.000', '1.250.000', '250.000']) {
      expect(readAmount(amount)).toBeNull();
    }
    expect(readAmount('25.000', 0)).toBeNull();
    expect(readAmount('25.000', 3)).toBe(25_000);
    expect(readAmount('0.500')).toBe(50);
    expect(readAmount('25.00')).toBe(2_500);
    expect(readAmount('2500.000')).toBe(250_000);
  });
});

describe('a thank-you', () => {
  it('fills in what it knows and leaves the rest', () => {
    const values = {
      donor: 'Ada Morgan',
      greeting: 'Ada',
      amount: '£5',
      gifts: '',
      campaign: '',
      organisation: 'Northfield',
    };
    expect(fillLetter('Dear {{ greeting }}, {{amount}} {{nonsense}} {{constructor}}', values)).toBe(
      'Dear Ada, £5 {{nonsense}} {{constructor}}',
    );
  });

  it('needs someone to email, and words unless it was said another way', () => {
    const letter = { donorId: id(1), giftIds: [id(2)], personId: null, subject: null, body: null };
    const thank = (way: string, change = {}) =>
      refusal(thankInputSchema, { way, templateKey: null, letters: [{ ...letter, ...change }] });
    expect(thank('noted')).toBeNull();
    expect(thank('email')).toEqual(['letters.0.personId', fundraisingMessages.thankPerson]);
    expect(thank('print')).toEqual(['letters.0.body', fundraisingMessages.letterBody]);
    expect(thank('print', { body: 'Thank you.' })).toEqual([
      'letters.0.subject',
      fundraisingMessages.letterSubject,
    ]);
  });
});

describe('the settings', () => {
  const shipped = shippedFundraisingSettings;

  it('ship as something that can be saved', () => {
    expect(refusal(fundraisingSettingsInputSchema, shipped)).toBeNull();
  });

  it('keep a stage to start from, and each name once', () => {
    const closed = shipped.words.askStages.filter(({ outcome }) => outcome !== 'open');
    expect(
      refusal(fundraisingSettingsInputSchema, {
        ...shipped,
        words: { ...shipped.words, askStages: closed },
      }),
    ).toEqual(['words.askStages', fundraisingMessages.stageOpen]);
    const [first] = shipped.letters;
    expect(
      refusal(fundraisingSettingsInputSchema, {
        ...shipped,
        letters: [first, { ...first, key: 'another' }],
      }),
    ).toEqual(['letters.1.name', fundraisingMessages.wordOnce]);
  });
});
