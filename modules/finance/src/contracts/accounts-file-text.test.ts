// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { fileRows, fileText, type Journal } from './accounts-file-text.ts';
import { accountsCodesSchema } from './accounts-file.ts';
import {
  fileColumnSchema,
  fileLayoutSchema,
  fileStartKeys,
  sameLayout,
  startingLayout,
  type FileColumn,
  type FileLayout,
} from './accounts-layout.ts';
import { financeMessages } from './messages.ts';

const categories = [
  { id: 'department', name: 'Department' },
  { id: 'place', name: 'Place' },
];

const journal: Journal = {
  number: 'FF-ABCDEFGHJK',
  dated: '2027-03-05',
  dueOn: null,
  what: 'Payment',
  detail: 'Warm Rooms',
  payee: 'Mill Lane Arts, Ltd',
  payeeReference: 'SUP-12',
  bankReference: 'FFE202783647',
  currency: 'GBP',
  lines: [
    {
      accountCode: '4000',
      accountName: 'Grants',
      amountMinor: 125_005,
      options: [{ categoryId: 'department', category: 'Department', code: '10', name: 'Arts' }],
    },
    { accountCode: '1200', accountName: 'Bank', amountMinor: -125_005, options: [] },
  ],
};

const columns = (...some: Partial<FileColumn>[]): FileColumn[] =>
  some.map((one) => ({
    holds: 'text',
    heading: '',
    text: '',
    categoryId: null,
    most: null,
    first: false,
    ...one,
  }));
const layout = (some: FileColumn[], change: Partial<FileLayout> = {}): FileLayout => ({
  ...startingLayout('plain'),
  header: false,
  columns: some,
  ...change,
});

describe('the layouts to start from', () => {
  it.each(fileStartKeys)('%s can be saved as it is, with categories and without', (key) => {
    for (const some of [[], categories]) {
      expect(fileLayoutSchema.safeParse(startingLayout(key, some)).success).toBe(true);
    }
  });

  it('writes a journal for Sage 50 as a JD and a JC', () => {
    expect(fileText([journal], startingLayout('sage50', categories))).toBe(
      [
        'Type,Account Reference,Nominal A/C Code,Department Code,Date,Reference,Details,Net Amount,Tax Code,Tax Amount',
        'JD,,4000,10,05/03/2027,FF-ABCDEFGHJK,"Payment, Mill Lane Arts, Ltd, Warm Rooms",1250.05,T9,0.00',
        'JC,,1200,,05/03/2027,FF-ABCDEFGHJK,"Payment, Mill Lane Arts, Ltd, Warm Rooms",1250.05,T9,0.00',
        '',
      ].join('\r\n'),
    );
  });

  it('writes one for Xero as one amount with a sign, with its tracking', () => {
    expect(fileRows([journal], startingLayout('xero', categories))).toEqual([
      [
        'FF-ABCDEFGHJK Payment, Mill Lane Arts, Ltd, Warm Rooms',
        '05/03/2027',
        'Warm Rooms',
        '4000',
        'No VAT',
        '1250.05',
        'Department',
        'Arts',
        '',
        '',
      ],
      [
        'FF-ABCDEFGHJK Payment, Mill Lane Arts, Ltd, Warm Rooms',
        '05/03/2027',
        'Warm Rooms',
        '1200',
        'No VAT',
        '-1250.05',
        '',
        '',
        '',
        '',
      ],
    ]);
  });

  it('says what is about the whole journal once for Sage Intacct', () => {
    const [first, second] = fileRows([journal], startingLayout('intacct'));
    expect(first?.slice(0, 5)).toEqual([
      'GJ',
      '03/05/2027',
      'Payment, Mill Lane Arts, Ltd, Warm Rooms',
      'FF-ABCDEFGHJK',
      '1',
    ]);
    expect(second?.slice(0, 6)).toEqual(['', '', '', '', '2', '1200']);
  });
});

describe('the text of a file', () => {
  it('quotes what holds the separator chosen, and nothing else', () => {
    const payee = columns({ holds: 'payee' });
    expect(fileText([journal], layout(payee))).toContain('"Mill Lane Arts, Ltd"\r\n');
    expect(fileText([journal], layout(payee, { separator: 'tab' }))).toBe(
      'Mill Lane Arts, Ltd\r\nMill Lane Arts, Ltd\r\n',
    );
  });

  it('never lets a name run as a formula, and leaves a negative amount a number', () => {
    const odd = { ...journal, payee: '=HYPERLINK("x")' };
    const [line] = fileText(
      [odd],
      layout(columns({ holds: 'payee' }, { holds: 'amount' }, { holds: 'credit' })),
    )
      .split('\r\n')
      .slice(1);
    expect(line).toBe('"\'=HYPERLINK(""x"")",-1250.05,1250.05');
  });

  it('says what each line is for, unless the words are written once', () => {
    const [cost, bank] = journal.lines;
    const payout = {
      ...journal,
      lines: [{ ...cost, about: 'Payment fees, Warm Rooms' }, bank],
    } as Journal;
    const described = (first: boolean) =>
      fileRows([payout], layout(columns({ holds: 'description', first }, { holds: 'numbered' })));
    const whole = 'Payment, Mill Lane Arts, Ltd, Warm Rooms';
    const numbered = `FF-ABCDEFGHJK ${whole}`;
    expect(described(false)).toEqual([
      ['Payment, Mill Lane Arts, Ltd, Payment fees, Warm Rooms', numbered],
      [whole, numbered],
    ]);
    expect(described(true)).toEqual([
      [whole, numbered],
      ['', numbered],
    ]);
  });

  it('cuts words to the most the package takes', () => {
    expect(fileRows([journal], layout(columns({ holds: 'description', most: 14 })))[0]).toEqual([
      'Payment, Mill',
    ]);
  });

  it.each(['size', 'debit', 'date', 'number', 'account_code', 'account_name', 'text'] as const)(
    'has no limit for %s, which would be wrong cut short',
    (holds) => {
      const [free, limited] = columns({ holds }, { holds, most: 6 });
      expect(fileColumnSchema.safeParse(free).success).toBe(true);
      expect(fileColumnSchema.safeParse(limited).error?.issues).toMatchObject([
        { path: ['most'], message: financeMessages.fileCut },
      ]);
    },
  );

  it('writes an amount in a currency with no pence whole', () => {
    const [row] = fileRows([{ ...journal, currency: 'JPY' }], layout(columns({ holds: 'size' })));
    expect(row).toEqual(['125005']);
  });
});

describe('whether two layouts are the same', () => {
  it('is not about the order of their keys', () => {
    const plain = startingLayout('plain');
    const turned = Object.fromEntries(Object.entries(plain).toReversed()) as FileLayout;
    expect(sameLayout(plain, turned)).toBe(true);
    expect(sameLayout(plain, { ...plain, header: false })).toBe(false);
  });
});

describe('what a layout has to have', () => {
  const plain = startingLayout('plain');
  it.each([
    ['no account', plain.columns.filter(({ holds }) => !holds.startsWith('account'))],
    ['a debit and no credit', plain.columns.filter(({ holds }) => holds !== 'credit')],
    ['no columns', []],
  ])('is refused with %s', (_, some) => {
    expect(
      fileLayoutSchema
        .safeParse({ ...plain, columns: some })
        .error?.issues.map((one) => one.message),
    ).toContain(financeMessages.fileColumns);
  });

  it('is refused with one word for both sides', () => {
    const same = { ...plain, debitWord: 'X', creditWord: 'X' };
    expect(fileLayoutSchema.safeParse(same).error?.issues[0]?.path).toEqual(['creditWord']);
  });
});

describe('a list of codes', () => {
  const list = {
    currency: 'GBP',
    accounts: [{ code: '4000', name: 'Grants' }],
    banks: [],
    categories: [],
  };
  it('takes a code once, whatever its capitals, in each list', () => {
    expect(accountsCodesSchema.safeParse(list).success).toBe(true);
    expect(
      accountsCodesSchema.safeParse({
        ...list,
        accounts: [
          { code: 'gr', name: 'Grants' },
          { code: 'GR', name: 'Grants again' },
        ],
      }).error?.issues[0]?.path,
    ).toEqual(['accounts', 1, 'code']);
    expect(
      accountsCodesSchema.safeParse({ ...list, banks: [{ code: '4000', name: 'Bank' }] }).success,
    ).toBe(true);
  });
});
