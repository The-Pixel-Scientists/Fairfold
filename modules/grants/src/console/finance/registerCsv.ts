// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register as a CSV file: every grant the filters match, one row
// each, amounts in the grant's own currency (#144), dates as ISO days, and the funder's own fields
// (issue 180) last, in its order, each value in words.

import { csvText, customValueWords, minorDigitsOf } from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';

import { grantStatuses, ratingWords } from '../../contracts/index.ts';
import type { GrantRegister } from '../../contracts/index.ts';

const day = (iso: string) => iso.slice(0, 10);
/** `1000050` pence as `10000.50`; a currency with no minor unit has no decimals. */
const inMajor = (minor: number, currency: Currency) => {
  const digits = minorDigitsOf(currency);
  return (minor / 10 ** digits).toFixed(digits);
};

/** The register as CSV: every grant the filters match, with the funder's own fields last. */
export function registerCsv(register: GrantRegister): string {
  const headings = [
    'Grant id',
    'Organisation',
    'Programme',
    'Round',
    'Status',
    'Currency',
    'First awarded',
    'Awarded',
    'Paid',
    'Still to pay',
    'Starts',
    'Ends',
    'First agreed end',
    'Next payment due',
    'Next payment',
    'Next report due',
    'Reports late',
    'Rating',
    'Reasons for the rating',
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
      row.currency,
      row.terms === null ? '' : inMajor(row.terms.firstAwardMinor, row.currency),
      inMajor(row.awardMinor, row.currency),
      inMajor(row.paidMinor, row.currency),
      inMajor(row.remainingMinor, row.currency),
      row.terms?.startsOn ?? '',
      row.terms?.endsOn ?? '',
      row.terms?.firstEndsOn ?? '',
      row.nextPayment?.dueOn ?? '',
      row.nextPayment === null ? '' : inMajor(row.nextPayment.amountMinor, row.currency),
      row.nextReport?.dueOn ?? '',
      row.reportsLate,
      row.rating?.rating ? ratingWords[row.rating.rating].name : '',
      (row.rating?.reasons ?? []).join('; '),
      row.officer?.name ?? '',
      day(row.decidedAt),
      ...register.fields.map((field) =>
        customValueWords(field, row.custom[field.key], register.currency),
      ),
    ]),
  );
}
