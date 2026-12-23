// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The table on the map as a CSV file (ADR 0086). Under the rows it says what
// was left out of the money and gives each source's credit and licence, which
// the licences ask to travel with the figures.

import { currencyOf, majorUnits } from '@pixel-scientists/domain/platform';

import type { Dimension, Facts, FactsFile } from '../contracts/index.ts';

const headings: Record<Dimension, string> = {
  place: 'Place',
  theme: 'Theme',
  funder: 'Funder',
  size: 'Size of grant',
  year: 'Financial year',
};

/** One cell. A value a spreadsheet would run as a formula starts with an apostrophe. */
function cell(value: string | number): string {
  const text = typeof value === 'number' ? String(value) : value.replace(/^[=+\-@\t\r]/, "'$&");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvOf(facts: Facts): FactsFile {
  const major = (amountMinor: number) =>
    majorUnits({ amountMinor, currency: currencyOf(facts.currency) });
  const own = facts.hasOwn && facts.by !== 'funder';
  const figures = (row: Facts['total']) => [
    row.grants,
    major(row.amountMinor),
    ...(own ? [row.ownGrants, major(row.ownAmountMinor)] : []),
  ];
  const lines: (string | number)[][] = [
    [
      headings[facts.by],
      "Others' grants",
      `Others' grants (${facts.currency})`,
      ...(own ? ['Your grants', `Your grants (${facts.currency})`] : []),
    ],
    ...facts.rows.map((row) => [row.label, ...figures(row)]),
    [facts.by === 'theme' ? 'All grants, in a theme or not' : 'Total', ...figures(facts.total)],
    [],
    [`Financial years ${facts.from.name} to ${facts.to.name}`],
    ...(facts.moreRows > 0
      ? [[`The total includes ${String(facts.moreRows)} more funders not listed.`]]
      : []),
    ...(facts.otherCurrency > 0
      ? [
          [
            `${String(facts.otherCurrency)} of others' grants are in other currencies: counted, but not in the amounts.`,
          ],
        ]
      : []),
    ...(own && facts.ownOtherCurrency > 0
      ? [
          [
            `${String(facts.ownOtherCurrency)} of your grants are in other currencies: counted, but not in the amounts.`,
          ],
        ]
      : []),
    ...facts.credits.map((credit) => [
      `${credit.title}: ${credit.credit}`,
      credit.licence,
      credit.licenceUrl,
    ]),
  ];
  return {
    name: `funding-map-by-${facts.by}.csv`,
    // The mark at the start tells Excel the file is UTF-8.
    csv: `\uFEFF${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`,
  };
}
