// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { DEFAULT_LEDGER_LAYOUT, ledgerLayoutSchema } from '../contracts/index.ts';
import type { LedgerRow } from '../contracts/index.ts';
import { csvField, ledgerCsv } from './ledger-csv.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const payment: LedgerRow = {
  kind: 'payment',
  dueOn: '2027-03-01',
  paidOn: '2027-03-04',
  amountMinor: 125_000,
  currency: 'GBP',
  payeeId: id(1),
  payeeName: 'Riverside Trust, Ltd',
  payeeReference: 'SUP-0042',
  grantId: id(2),
  grantReference: 'PRJ/2027/7',
  instalmentId: id(3),
  paymentId: id(4),
  paymentReference: null,
  paymentReferenceUpdatedAt: null,
  basis: null,
  status: 'paid',
};

const commitment: LedgerRow = {
  ...payment,
  kind: 'commitment',
  dueOn: '2027-06-30',
  paidOn: null,
  amountMinor: 5,
  payeeName: '=HYPERLINK("http://example.org")',
  paymentId: null,
  basis: 'contingent',
  status: 'not_sent',
};

describe('the ledger export file', () => {
  it('writes the shipped layout with a heading row and CRLF line ends', () => {
    expect(ledgerCsv([payment], DEFAULT_LEDGER_LAYOUT)).toBe(
      'Date,Type,Amount,Currency,Payee,Payee reference,Grant reference,Payment reference,Payment id\r\n' +
        `2027-03-04,Payment,1250.00,GBP,"Riverside Trust, Ltd",SUP-0042,PRJ/2027/7,,${id(4)}\r\n`,
    );
  });

  it('writes a repayment as a negative amount on the day it arrived, never as a formula', () => {
    const repayment: LedgerRow = {
      ...payment,
      kind: 'repayment',
      dueOn: '2027-05-02',
      paidOn: '2027-05-02',
      amountMinor: -2_505,
      instalmentId: null,
      paymentId: null,
      paymentReference: 'RTN 1',
      paymentReferenceUpdatedAt: null,
      status: 'received',
    };
    const layout = ledgerLayoutSchema.parse({
      columns: ['date', 'kind', 'amount', 'payment_reference', 'status'],
      dateFormat: 'iso',
      amountFormat: 'pounds',
      header: false,
    });
    expect(ledgerCsv([repayment], layout)).toBe('2027-05-02,Repayment,-25.05,RTN 1,Received\r\n');
    expect(ledgerCsv([repayment], { ...layout, amountFormat: 'pence', columns: ['amount'] })).toBe(
      '-2505\r\n',
    );
  });

  it('follows the chosen columns, dates in UK order, amounts in pence and no heading', () => {
    const layout = ledgerLayoutSchema.parse({
      columns: ['kind', 'date', 'amount', 'basis', 'status', 'payee_name'],
      dateFormat: 'uk',
      amountFormat: 'pence',
      header: false,
    });
    expect(ledgerCsv([commitment], layout)).toBe(
      `Commitment,30/06/2027,5,Contingent,Not sent,"'=HYPERLINK(""http://example.org"")"\r\n`,
    );
  });

  it('keeps a spreadsheet from running any field as a formula', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
      expect(csvField(`${lead}1+1`).replace(/^"/, '').startsWith("'")).toBe(true);
    }
    for (const lead of [' =', '\uFF1D', '\uFF0B', '\uFF0D', '\uFF20']) {
      expect(csvField(`${lead}1+1`).startsWith("'")).toBe(true);
    }
    expect(csvField('-12.50', true)).toBe('-12.50');
    expect(csvField('-1+1', true)).toBe("'-1+1");
    expect(csvField('Plain')).toBe('Plain');
  });

  it('writes an amount with the decimals its currency has, and nothing at all for no rows and no heading', () => {
    const pounds = ledgerLayoutSchema.parse({ ...DEFAULT_LEDGER_LAYOUT, columns: ['amount'] });
    expect(ledgerCsv([{ ...payment, amountMinor: 7 }], pounds)).toBe('Amount\r\n0.07\r\n');
    expect(ledgerCsv([{ ...payment, amountMinor: 125_000, currency: 'JPY' }], pounds)).toBe(
      'Amount\r\n125000\r\n',
    );
    expect(ledgerCsv([], { ...pounds, header: false })).toBe('');
  });

  it('refuses a layout that names a column twice or none', () => {
    expect(
      ledgerLayoutSchema.safeParse({ ...DEFAULT_LEDGER_LAYOUT, columns: ['date', 'date'] }).success,
    ).toBe(false);
    expect(ledgerLayoutSchema.safeParse({ ...DEFAULT_LEDGER_LAYOUT, columns: [] }).success).toBe(
      false,
    );
  });
});
