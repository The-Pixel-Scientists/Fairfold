// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register as a CSV file: every grant the filters match, one row
// each, amounts in pounds, dates as ISO days, and the funder's own fields
// (issue 180) last, in its order, each value in words.

import { csvText, customValueWords } from '@pixel-scientists/domain/platform';

import { grantStatuses } from '../../contracts/index.ts';
import type { GrantRegister } from '../../contracts/index.ts';

const day = (iso: string) => iso.slice(0, 10);
const inPounds = (minor: number) => (minor / 100).toFixed(2);

/** The register as CSV: every grant the filters match, with the funder's own fields last. */
export function registerCsv(register: GrantRegister): string {
  const headings = [
    'Grant id',
    'Organisation',
    'Programme',
    'Round',
    'Status',
    'Awarded (£)',
    'Paid (£)',
    'Still to pay (£)',
    'Next payment due',
    'Next payment (£)',
    'Next report due',
    'Reports late',
    'Grant officer',
    'Decided on',
    ...register.fields.map((field) => field.label),
  ];
  return csvText(
    headings,
    register.grants.map((row) => [
      row.id,
      row.organisation.name,
      row.programme.title,
      row.round.title,
      grantStatuses[row.status],
      inPounds(row.awardMinor),
      inPounds(row.paidMinor),
      inPounds(row.remainingMinor),
      row.nextPayment?.dueOn ?? '',
      row.nextPayment === null ? '' : inPounds(row.nextPayment.amountMinor),
      row.nextReport?.dueOn ?? '',
      row.reportsLate,
      row.officer?.name ?? '',
      day(row.decidedAt),
      ...register.fields.map((field) => customValueWords(field, row.custom[field.key])),
    ]),
  );
}
