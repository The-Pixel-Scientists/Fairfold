// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { paymentFile, pounds, referenceOf } from './payment-file.ts';

const line = {
  accountName: 'Example Trust',
  sortCode: '123456',
  accountNumber: '00123456',
  rollNumber: '',
  amountMinor: 250_000,
  reference: 'FF0123456789',
  dueOn: '2027-04-01',
};

describe('paymentFile', () => {
  it('writes a header and a line for each payment', () => {
    const csv = paymentFile([line, { ...line, amountMinor: 5, rollNumber: 'AB/12' }]);
    expect(csv).toBe(
      'account_name,sort_code,account_number,roll_number,amount,currency,reference,due_on\r\n' +
        'Example Trust,123456,00123456,,2500.00,GBP,FF0123456789,2027-04-01\r\n' +
        'Example Trust,123456,00123456,AB/12,0.05,GBP,FF0123456789,2027-04-01\r\n',
    );
  });

  it('quotes commas and quotes, and disarms a name a spreadsheet would run', () => {
    const csv = paymentFile([
      { ...line, accountName: 'Smith, Jones & "Co"' },
      { ...line, accountName: '=HYPERLINK("https://example.org")' },
      { ...line, accountName: '+44 Trust' },
    ]);
    const [, first, second, third] = csv.split('\r\n');
    expect(first?.startsWith('"Smith, Jones & ""Co""",')).toBe(true);
    expect(second?.startsWith('"\'=HYPERLINK(""https://example.org"")",')).toBe(true);
    expect(third?.startsWith("'+44 Trust,")).toBe(true);
  });
});

describe('pounds', () => {
  it.each([
    [1, '0.01'],
    [100, '1.00'],
    [123_456_789, '1234567.89'],
    [100_000_000_000, '1000000000.00'],
  ])('%i pence', (pence, text) => {
    expect(pounds(pence)).toBe(text);
  });
});

describe('referenceOf', () => {
  it('is 12 characters a bank statement can carry', () => {
    expect(referenceOf('0d0f6f0e-1a2b-4111-8111-000000000001')).toBe('FF0D0F6F0E1A');
  });
});
