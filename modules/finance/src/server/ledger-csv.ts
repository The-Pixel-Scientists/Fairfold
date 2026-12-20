// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The ledger export's file (issue 206): RFC 4180 CSV, with CRLF line ends,
// a field quoted when it holds a comma, a quote or a line break, and a text
// field that starts with =, +, -, @, a tab or a carriage return led by an
// apostrophe, so no spreadsheet runs it as a formula. Each column's meaning
// is in docs/admin/ledger-export.md.

import { csvCell } from '@pixel-scientists/domain/platform';

import { ledgerColumns } from '../contracts/index.ts';
import type { LedgerColumn, LedgerLayout, LedgerRow } from '../contracts/index.ts';

const statusWords: Record<LedgerRow['status'], string> = {
  paid: 'Paid',
  came_back: 'Came back',
  received: 'Received',
  not_sent: 'Not sent',
  waiting: 'Waiting',
  in_run: 'In a payment run',
};

const kindWords: Record<LedgerRow['kind'], string> = {
  payment: 'Payment',
  returned: 'Returned',
  repayment: 'Repayment',
  commitment: 'Commitment',
};
const basisWords = { liability: 'Liability', contingent: 'Contingent' } as const;

function day(value: string | null, format: LedgerLayout['dateFormat']): string {
  if (value === null) return '';
  if (format === 'iso') return value;
  const [year, month, date] = value.split('-');
  return `${date ?? ''}/${month ?? ''}/${year ?? ''}`;
}

function amount(minor: number, format: LedgerLayout['amountFormat']): string {
  if (format === 'pence') return String(minor);
  const sign = minor < 0 ? '-' : '';
  const whole = Math.abs(minor);
  return `${sign}${String(Math.floor(whole / 100))}.${String(whole % 100).padStart(2, '0')}`;
}

/** One cell's text, before quoting. */
function cell(row: LedgerRow, column: LedgerColumn, layout: LedgerLayout): string {
  switch (column) {
    case 'date':
      return day(row.kind === 'commitment' ? row.dueOn : row.paidOn, layout.dateFormat);
    case 'kind':
      return kindWords[row.kind];
    case 'due_on':
      return day(row.dueOn, layout.dateFormat);
    case 'paid_on':
      return day(row.paidOn, layout.dateFormat);
    case 'amount':
      return amount(row.amountMinor, layout.amountFormat);
    case 'currency':
      return row.currency;
    case 'payee_name':
      return row.payeeName;
    case 'payee_id':
      return row.payeeId;
    case 'payee_reference':
      return row.payeeReference ?? '';
    case 'grant_id':
      return row.grantId ?? '';
    case 'grant_reference':
      return row.grantReference ?? '';
    case 'instalment_id':
      return row.instalmentId ?? '';
    case 'payment_id':
      return row.paymentId ?? '';
    case 'payment_reference':
      return row.paymentReference ?? '';
    case 'basis':
      return row.basis === null ? '' : basisWords[row.basis];
    case 'status':
      return statusWords[row.status];
  }
}

/** A field as it goes in the file: safe from formulas, and quoted where it must be. */
export function csvField(text: string, numeric = false): string {
  // An amount the export wrote itself, such as -12.50, stays a number for the spreadsheet.
  return numeric && /^-?\d+(\.\d+)?$/.test(text) ? text : csvCell(text);
}

/** The export's rows, laid out as the funder chose. */
export function ledgerCsv(rows: readonly LedgerRow[], layout: LedgerLayout): string {
  const lines: string[] = [];
  if (layout.header) {
    lines.push(layout.columns.map((column) => csvField(ledgerColumns[column].heading)).join(','));
  }
  for (const row of rows) {
    lines.push(
      layout.columns
        .map((column) => csvField(cell(row, column, layout), column === 'amount'))
        .join(','),
    );
  }
  return lines.length === 0 ? '' : `${lines.join('\r\n')}\r\n`;
}
