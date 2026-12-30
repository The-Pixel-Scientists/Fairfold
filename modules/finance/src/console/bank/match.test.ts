// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { BankLine, BankPayment } from '../../contracts/index.ts';
import { findPayments, names, referencesIn } from './match.ts';
import type { ReadLine } from './rows.ts';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const reference = (n: number) => `FF${n.toString(16).toUpperCase().padStart(10, '0')}`;

const payment = (n: number, more: Partial<BankPayment> = {}): BankPayment => ({
  requestId: uuid(n),
  reference: reference(n),
  payeePartyId: uuid(100 + n),
  payeeName: `Payee ${'ABCDEFGHIJ'.charAt(n)}town Trust`,
  amountMinor: 1000 * n,
  currency: 'GBP',
  source: { module: 'grants', kind: 'instalment', id: uuid(200 + n) },
  // One run each, unless a test says otherwise.
  runId: uuid(300 + n),
  paidOn: '2027-03-04',
  cameBackOn: null,
  lineId: null,
  ...more,
});

let row = 1;
const line = (amountMinor: number, all: string, leftOn = '2027-03-04'): ReadLine => ({
  line: (row += 1),
  leftOn,
  amountMinor,
  words: all,
  all,
});

const kept = (n: number, of: readonly BankPayment[], more: Partial<BankLine> = {}): BankLine => ({
  id: uuid(400 + n),
  leftOn: '2027-03-04',
  amountMinor: of.reduce((sum, { amountMinor }) => sum + amountMinor, 0),
  currency: 'GBP',
  matchedBy: 'Priya',
  matchedAt: '2027-03-05T09:00:00.000Z',
  payments: [...of],
  ...more,
});

/** What was found for each line: its kind, how, and the payments by number. */
const find = (
  lines: readonly ReadLine[],
  payments: readonly BankPayment[],
  before: readonly BankLine[] = [],
) =>
  findPayments(lines, { payments: [...payments], lines: [...before] }, 'GBP').map(({ finding }) => {
    const ids = (of: readonly BankPayment[]) =>
      of.map(({ requestId }) => Number(requestId.slice(-12)));
    if (finding.kind === 'found') return [finding.by, ...ids(finding.payments)];
    if (finding.kind === 'released') return ['released', ...ids(finding.payments)];
    if (finding.kind === 'double') return ['double', ...ids([finding.payment])];
    return [finding.kind];
  });

describe('references', () => {
  it('finds ours however the bank spaces or joins it', () => {
    expect(referencesIn(`BP HARBOUR ${reference(26)}`)).toEqual([reference(26)]);
    expect(referencesIn('ref ff 0000 0000 1a')).toContain(reference(26));
    expect(referencesIn('OFF0000')).toEqual([]);
  });

  it('is found over the amount and the name, and whatever the amount is', () => {
    expect(
      find([line(999, `SOMEONE ELSE ${reference(1)}`, '2027-03-29')], [payment(1), payment(2)]),
    ).toEqual([['reference', 1]]);
  });

  it('goes to the line with the right amount where two show it, and the other is a second payment', () => {
    const [short, right] = [line(500, reference(1)), line(1000, reference(1))];
    const found = findPayments([short, right], { payments: [payment(1)], lines: [] }, 'GBP');
    expect(found.map(({ finding }) => finding)).toMatchObject([
      { kind: 'double', otherLine: right.line },
      { kind: 'found', by: 'reference' },
    ]);
  });

  it('for a payment not yet recorded as paid is not matched', () => {
    expect(find([line(1000, reference(1))], [payment(1, { paidOn: null })])).toEqual([
      ['released', 1],
    ]);
  });
});

describe('a line matched before', () => {
  const matched = payment(1, { lineId: uuid(401) });

  it('is known by its reference, day and amount', () => {
    expect(find([line(1000, reference(1))], [matched], [kept(1, [matched])])).toEqual([['before']]);
  });

  it('is known by its day, its amount and the payee it names, and only once', () => {
    const named = () => line(1000, 'PAYEE BTOWN TRUST');
    expect(find([named(), named()], [matched], [kept(1, [matched])])).toEqual([
      ['before'],
      ['double', 1],
    ]);
  });

  it('is not said to be one that only has its day and amount (#796)', () => {
    const other = payment(2, { amountMinor: 1000 });
    const nameless = line(1000, 'BACS REF 99');
    expect(find([nameless], [matched, other], [kept(1, [matched])])).toEqual([['alike']]);
    // Nor is it, once the line that was matched is in the same file.
    expect(
      find([nameless, line(1000, 'PAYEE BTOWN TRUST')], [matched, other], [kept(1, [matched])]),
    ).toEqual([['amount', 2], ['before']]);
  });

  it('is not taken for another payment of the same amount on the same day', () => {
    const other = payment(2, { amountMinor: 1000 });
    expect(find([line(1000, 'PAYEE CTOWN TRUST')], [matched, other], [kept(1, [matched])])).toEqual(
      [['name', 2]],
    );
  });

  it('paid again on another day is a second payment', () => {
    expect(find([line(1000, reference(1), '2027-03-20')], [matched], [kept(1, [matched])])).toEqual(
      [['double', 1]],
    );
  });
});

describe('a run taken as one sum', () => {
  const runId = uuid(300);
  const run = [payment(1, { runId }), payment(2, { runId }), payment(3, { runId })];

  it('is found by its total', () => {
    expect(find([line(6000, 'BACS PAYMENT FILE', '2027-03-05')], run)).toEqual([['run', 1, 2, 3]]);
  });

  it('is not found once one of its payments has a line of its own', () => {
    expect(find([line(1000, reference(1)), line(6000, 'BACS')], run)).toEqual([
      ['reference', 1],
      ['none'],
    ]);
  });

  it('is not found too long after it was paid', () => {
    expect(find([line(6000, 'BACS', '2027-03-20')], run)).toEqual([['none']]);
  });

  it('goes to the nearest day where two runs come to the same', () => {
    const later = [4, 5].map((n) =>
      payment(n, { runId: uuid(301), amountMinor: 3000, paidOn: '2027-03-09' }),
    );
    expect(find([line(6000, 'BACS', '2027-03-09')], [...run, ...later])).toEqual([['run', 4, 5]]);
  });

  it('gives way to a payee named on the line, and leaves the run its own lines', () => {
    const two = [1, 2].map((n) => payment(n, { runId, amountMinor: 2500 }));
    const other = payment(5, { paidOn: '2027-03-06' });
    expect(
      find(
        [
          line(2500, 'FP PAYEE BTOWN TRUST'),
          line(2500, 'FP PAYEE CTOWN TRUST'),
          line(5000, 'FP PAYEE FTOWN TRUST', '2027-03-06'),
        ],
        [...two, other],
      ),
    ).toEqual([
      ['name', 1],
      ['name', 2],
      ['name', 5],
    ]);
  });

  it('is left for a person where one payment comes to the same', () => {
    expect(find([line(6000, 'BACS')], [...run, payment(6)])).toEqual([['none']]);
  });

  it('released and not recorded as paid says so', () => {
    expect(
      find(
        [line(6000, 'BACS')],
        run.map((each) => ({ ...each, paidOn: null })),
      ),
    ).toEqual([['released', 1, 2, 3]]);
  });
});

describe('the amount and the name', () => {
  it('finds a payment by both, nearest day first', () => {
    const [early, late] = [payment(1, { paidOn: '2027-03-01' }), payment(1)];
    const second = { ...late, requestId: uuid(9), reference: reference(9) };
    expect(find([line(1000, 'PAYEE BTOWN TRUST')], [early, second])).toEqual([['name', 9]]);
  });

  it('pairs two payments to one payee in the order they left', () => {
    const [first, second] = [
      payment(1, { paidOn: '2027-03-05' }),
      payment(1, { requestId: uuid(9), reference: reference(9), paidOn: '2027-03-12' }),
    ];
    expect(
      find(
        [
          line(1000, 'PAYEE BTOWN TRUST', '2027-03-08'),
          line(1000, 'PAYEE BTOWN TRUST', '2027-03-01'),
        ],
        [first, second],
      ),
    ).toEqual([
      ['name', 9],
      ['name', 1],
    ]);
  });

  it('tells apart two payees whose names start the same, or leaves the line', () => {
    const friends = ['Library', 'Parks'].map((of, index) =>
      payment(index + 1, { amountMinor: 1000, payeeName: `Friends of Hackney ${of}` }),
    );
    expect(find([line(1000, 'FRIENDS OF HACKNEY PARKS')], friends)).toEqual([['name', 2]]);
    expect(find([line(1000, 'FRIENDS OF HACKNEY')], friends)).toEqual([['none']]);
  });

  // #983: a bank that keeps 18 characters cuts the long name, and the short one is whole.
  it('knows a payee whose cut name begins with another payee’s whole name', () => {
    const short = payment(1, { amountMinor: 1000, payeeName: 'Harbour' });
    const long = payment(2, { amountMinor: 1000, payeeName: 'Harbour Housing Aid Trust' });
    const cut = () => line(1000, 'HARBOUR HOUSING AI');
    expect(find([cut()], [{ ...short, amountMinor: 700 }, long])).toEqual([['name', 2]]);
    expect(find([cut()], [short, long])).toEqual([['name', 2]]);
    expect(find([line(1000, 'HARBOUR')], [short, long])).toEqual([['name', 1]]);
    const matched = { ...long, lineId: uuid(401) };
    expect(find([cut()], [short, matched], [kept(1, [matched])])).toEqual([['before']]);
    expect(
      find(
        [line(1000, 'HARBOUR HOUSING AI', '2027-03-08')],
        [{ ...short, amountMinor: 700 }, matched],
      ),
    ).toEqual([['double', 2]]);
  });

  it('does not take a line that names one payee in full for another, matched before, whose name starts the same', () => {
    const [library, parks] = ['Library', 'Parks'].map((of, index) =>
      payment(index + 1, { amountMinor: 1000, payeeName: `Friends of Hackney ${of}` }),
    );
    if (library === undefined || parks === undefined) throw new Error('two payments');
    const matched = { ...library, lineId: uuid(401) };
    // A line kept from before names its payments as the server does, with no payee's id.
    const before = [kept(1, [matched])].map((line) => ({
      ...line,
      payments: line.payments.map(
        ({ requestId, reference, payeeName, amountMinor, currency, paidOn }) => ({
          requestId,
          reference,
          payeeName,
          amountMinor,
          currency,
          paidOn,
        }),
      ),
    }));
    // The other payee's line is not the line matched before.
    expect(find([line(1000, 'FRIENDS OF HACKNEY PARKS')], [matched, parks], before)).toEqual([
      ['name', 2],
    ]);
    expect(
      find(
        [line(1000, 'FRIENDS OF HACKNEY PARKS'), line(1000, 'FRIENDS OF HACKNEY LIBRARY')],
        [matched, parks],
        before,
      ),
    ).toEqual([['name', 2], ['before']]);
    // A second line for the payee matched before is theirs, not the other payee's.
    expect(
      find([line(1000, 'FRIENDS OF HACKNEY LIBRARY', '2027-03-08')], [matched, parks], before),
    ).toEqual([['double', 1]]);
    // A line for the other payee at an amount they were not paid is nobody's.
    expect(
      find(
        [line(1000, 'FRIENDS OF HACKNEY PARKS', '2027-03-08')],
        [matched, { ...parks, amountMinor: 5000 }],
        before,
      ),
    ).toEqual([['none']]);
    // A name cut short may be the payment that has no line yet, so it is not a second payment.
    expect(
      find(
        [line(1000, 'FRIENDS OF HACKNEY'), line(1000, 'FRIENDS OF HACKNEY LIBRARY')],
        [library, parks],
      ),
    ).toEqual([
      ['amount', 2],
      ['name', 1],
    ]);
  });

  it('does not name a payment for a line that names another payee more fully, or that is far out', () => {
    const [library, parks] = ['Library', 'Parks'].map((of, index) =>
      payment(index + 1, { amountMinor: 1000, payeeName: `Friends of Hackney ${of}` }),
    );
    if (library === undefined || parks === undefined) throw new Error('two payments');
    // £1 more than the library's payment, with the other payee's whole name on it.
    const more = line(1100, 'FRIENDS OF HACKNEY PARKS');
    expect(find([more], [library, { ...parks, amountMinor: 900_000 }])).toEqual([['none']]);
    expect(find([more], [library, parks])).toEqual([['close']]);
    // £4 more than a payment of £10 is a little out, and £6 more is not.
    expect(find([line(1400, 'FRIENDS OF HACKNEY PARKS')], [parks])).toEqual([['close']]);
    expect(find([line(1600, 'FRIENDS OF HACKNEY PARKS')], [parks])).toEqual([['none']]);
  });

  it('finds a payment by the amount alone only where nothing else has it', () => {
    expect(find([line(1000, 'TRANSFER')], [payment(1)])).toEqual([['amount', 1]]);
    expect(find([line(1000, 'TRANSFER')], [payment(1), payment(2, { amountMinor: 1000 })])).toEqual(
      [['none']],
    );
    expect(find([line(1000, 'A'), line(1000, 'B')], [payment(1)])).toEqual([['none'], ['none']]);
  });

  it('finds nothing at quite another amount, or another time', () => {
    expect(find([line(9001, 'PAYEE BTOWN TRUST')], [payment(1)])).toEqual([['none']]);
    expect(find([line(1000, 'PAYEE BTOWN TRUST', '2027-06-15')], [payment(1)])).toEqual([['none']]);
  });

  it('names a payment of nearly the amount to the payee, once, and never without the name (#799)', () => {
    expect(find([line(1001, 'PAYEE BTOWN TRUST')], [payment(1)])).toEqual([['close']]);
    expect(
      find([line(1001, 'PAYEE BTOWN TRUST'), line(1002, 'PAYEE BTOWN TRUST')], [payment(1)]),
    ).toEqual([['close'], ['none']]);
    expect(find([line(1001, 'OFFICE RENT')], [payment(1)])).toEqual([['none']]);
  });

  it('names a payment of the right payee and amount on a day far off, up to 60 days (#799)', () => {
    expect(find([line(1000, 'PAYEE BTOWN TRUST', '2027-03-25')], [payment(1)])).toEqual([
      ['close'],
    ]);
    expect(find([line(1000, 'PAYEE BTOWN TRUST', '2027-06-25')], [payment(1)])).toEqual([['none']]);
    expect(find([line(1000, 'OFFICE RENT', '2027-03-25')], [payment(1)])).toEqual([['none']]);
  });

  it('flags the same amount to the same payee a second time', () => {
    expect(
      find(
        [line(1000, 'PAYEE BTOWN'), line(1000, 'PAYEE BTOWN TRUST', '2027-03-06')],
        [payment(1)],
      ),
    ).toEqual([['none'], ['name', 1]]);
    expect(
      find(
        [line(1000, 'PAYEE BTOWN TRUST'), line(1000, 'PAYEE BTOWN TRUST', '2027-03-06')],
        [payment(1)],
      ),
    ).toEqual([
      ['name', 1],
      ['double', 1],
    ]);
  });

  it('leaves out payments in another currency', () => {
    expect(find([line(1000, 'PAYEE BTOWN TRUST')], [payment(1, { currency: 'EUR' })])).toEqual([
      ['none'],
    ]);
  });
});

describe('names', () => {
  it.each([
    ['BP THE HARBOUR FOOD BANK LTD', 'Harbour Food Bank Limited'],
    ['HARBOUR FOOD BANK S', 'Harbour Food Bank Services CIC'],
    ['THE HARBOUR FOOD B', 'The Harbour Food Bank Services'],
    ['SMITH J', 'Jane Smith'],
    ['MS JANE SMITH', 'Jane Smith'],
    ['CAFE DES ARTS', 'Café des Arts'],
  ])('%s is %s', (text, payee) => {
    expect(names(text, payee)).toBe(true);
  });

  it.each([
    ['ANOTHER CHARITY', 'Harbour Food Bank'],
    ['KENT ARTS TRUST', 'Kent Youth Trust'],
    ['SMITHSON J', 'Jane Smith'],
    ['SMITH P', 'Jane Smith'],
    ['MAIDSTONE COUNCIL', 'Aid'],
    ['', ''],
  ])('%s is not %s', (text, payee) => {
    expect(names(text, payee)).toBe(false);
  });
});
