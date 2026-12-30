// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { bankReferenceOf } from '../contracts/index.ts';
import { paymentFile, pounds } from './payment-file.ts';

const line = {
  kind: 'uk' as const,
  country: 'GB',
  iban: '',
  bic: '',
  bankCode: '',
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
      'account_name,sort_code,account_number,roll_number,amount,currency,reference,due_on,account_kind,bank_country,iban,bic,bank_code\r\n' +
        'Example Trust,123456,00123456,,2500.00,GBP,FF0123456789,2027-04-01,uk,GB,,,\r\n' +
        'Example Trust,123456,00123456,AB/12,0.05,GBP,FF0123456789,2027-04-01,uk,GB,,,\r\n',
    );
  });

  it('carries an IBAN and an account abroad in the columns after the UK ones', () => {
    const csv = paymentFile(
      [
        {
          ...line,
          kind: 'iban',
          country: 'DE',
          sortCode: '',
          accountNumber: '',
          iban: 'DE89370400440532013000',
          bic: 'COBADEFFXXX',
        },
        {
          ...line,
          kind: 'international',
          country: 'US',
          sortCode: '',
          accountNumber: '000123456789',
          bic: 'CHASUS33',
          bankCode: '021000021',
        },
      ],
      'EUR',
    );
    const [, first, second] = csv.split('\r\n');
    expect(first).toBe(
      'Example Trust,,,,2500.00,EUR,FF0123456789,2027-04-01,iban,DE,DE89370400440532013000,COBADEFFXXX,',
    );
    expect(second).toBe(
      'Example Trust,,000123456789,,2500.00,EUR,FF0123456789,2027-04-01,international,US,,CHASUS33,021000021',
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

describe('bankReferenceOf', () => {
  it('is 12 characters a bank statement can carry', () => {
    expect(bankReferenceOf('0d0f6f0e-1a2b-4111-8111-000000000001')).toBe('FF0D0F6F0E1A');
  });
});
