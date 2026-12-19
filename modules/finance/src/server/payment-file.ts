// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The payment file (ADR 0052): a plain CSV a member uploads to their bank,
// or maps to their bank's bulk payment format. It is made for one download
// and kept nowhere; the run keeps its SHA-256 and the audit log repeats it.
//
// A cell that a spreadsheet would read as a formula is given a leading
// apostrophe, since the name on an account is whatever a payee typed.
//
// The first eight columns are those of a UK payment and keep their order,
// so a bank mapping made before accounts abroad still reads them. The
// columns after them carry what a payment abroad needs (migration 0322):
// the kind of account, the bank's country, the IBAN, the BIC and any
// national bank code. A UK line leaves them empty but for kind and country.

import { minorDigitsOf, type Currency } from '@pixel-scientists/domain/platform';

export interface PaymentLine {
  readonly kind: 'uk' | 'iban' | 'international';
  readonly country: string;
  readonly iban: string;
  readonly bic: string;
  readonly bankCode: string;
  readonly accountName: string;
  readonly sortCode: string;
  readonly accountNumber: string;
  readonly rollNumber: string;
  readonly amountMinor: number;
  readonly reference: string;
  readonly dueOn: string;
}

const HEADER = [
  'account_name',
  'sort_code',
  'account_number',
  'roll_number',
  'amount',
  'currency',
  'reference',
  'due_on',
  'account_kind',
  'bank_country',
  'iban',
  'bic',
  'bank_code',
] as const;

const FORMULA = /^[=+\-@\t\r]/;

function cell(value: string): string {
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Pence as pounds with two decimal places, with no rounding to go wrong. */
export function pounds(amountMinor: number): string {
  return majorText(amountMinor, 'GBP');
}

/** Minor units as major units with the currency's decimal places (#144): none for yen. */
export function majorText(amountMinor: number, currency: Currency): string {
  const digits = minorDigitsOf(currency);
  if (digits === 0) return String(amountMinor);
  const scale = 10 ** digits;
  const whole = Math.trunc(amountMinor / scale);
  return `${String(whole)}.${String(amountMinor % scale).padStart(digits, '0')}`;
}

/** A reference a bank statement can carry: 12 characters from the request's id. */
export const referenceOf = (requestId: string): string =>
  `FF${requestId.replaceAll('-', '').slice(0, 10).toUpperCase()}`;

/** The file's text, which the platform hashes. A run pays one currency. */
export function paymentFile(lines: readonly PaymentLine[], currency: Currency = 'GBP'): string {
  const rows = lines.map((line) =>
    [
      line.accountName,
      line.sortCode,
      line.accountNumber,
      line.rollNumber,
      majorText(line.amountMinor, currency),
      currency,
      line.reference,
      line.dueOn,
      line.kind,
      line.country,
      line.iban,
      line.bic,
      line.bankCode,
    ]
      .map(cell)
      .join(','),
  );
  return `${[HEADER.join(','), ...rows].join('\r\n')}\r\n`;
}
