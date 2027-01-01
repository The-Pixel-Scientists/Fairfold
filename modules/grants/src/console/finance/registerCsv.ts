// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants register as a CSV file: every grant the filters match, one row
// each, amounts in the grant's own currency (#144), dates as ISO days where the funder is, and the funder's own fields
// (issue 180) last, in its order, each value in words, then any figures from
// its warehouse (ADR 0130). One of either that holds money is an amount like the others, with its currency in its heading,
// so a spreadsheet adds it up.

import {
  csvDay,
  csvText,
  customValueWords,
  minorDigitsOf,
} from '@pixel-scientists/domain/platform';
import type { Currency } from '@pixel-scientists/domain/platform';

import { grantStatuses, ratingWords } from '../../contracts/index.ts';
import type { GrantRegister } from '../../contracts/index.ts';

/** `1000050` pence as `10000.50`; a currency with no minor unit has no decimals. */
const inMajor = (minor: number, currency: Currency) => {
  const digits = minorDigitsOf(currency);
  return (minor / 10 ** digits).toFixed(digits);
};

/** The register as CSV: every grant the filters match, with the funder's own fields and warehouse figures last. */
export function registerCsv(register: GrantRegister, timeZone: string): string {
  const fields = [...register.fields, ...register.figures];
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
    'Paid back',
    'Still to pay',
    'Starts',
    'Ends',
    'First agreed end',
    'Next payment due',
    'Next payment',
    'Next report due',
    'Reports late',
    'Rating',
    'Rating set by hand',
    'Reasons for the rating',
    'Grant officer',
    'Decided on',
    ...fields.map((field) =>
      field.type === 'money' ? `${field.label} (${register.currency})` : field.label,
    ),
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
      inMajor(row.repaidMinor, row.currency),
      inMajor(row.remainingMinor, row.currency),
      row.terms?.startsOn ?? '',
      row.terms?.endsOn ?? '',
      row.terms?.firstEndsOn ?? '',
      row.nextPayment?.dueOn ?? '',
      row.nextPayment === null ? '' : inMajor(row.nextPayment.amountMinor, row.currency),
      row.nextReport?.dueOn ?? '',
      row.reportsLate,
      row.rating?.rating ? ratingWords[row.rating.rating].name : '',
      // The screen says "set by hand" beside such a rating; its reason is then staff's own words.
      row.rating?.byHand === true ? 'Yes' : '',
      (row.rating?.reasons ?? []).join('; '),
      row.officer?.name ?? '',
      csvDay(row.decidedAt, timeZone),
      ...fields.map((field) => {
        const value = row.custom[field.key];
        return field.type === 'money' && typeof value === 'number'
          ? inMajor(value, register.currency)
          : customValueWords(field, value, register.currency);
      }),
    ]),
  );
}
