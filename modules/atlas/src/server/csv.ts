// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The table on the map as a CSV file (ADR 0086). Under the rows it says what
// was left out of the money and gives each source's credit and licence, which
// the licences ask to travel with the figures.

import {
  CSV_BYTE_ORDER_MARK,
  csvLine,
  currencyOf,
  majorUnits,
} from '@pixel-scientists/domain/platform';

import {
  regionName,
  type Credit,
  type Dimension,
  type Facts,
  type FactsFile,
  type OpenGrantSummary,
} from '../contracts/index.ts';

const headings: Record<Dimension, string> = {
  place: 'Place',
  theme: 'Theme',
  funder: 'Funder',
  size: 'Size of grant',
  year: 'Financial year',
};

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
    // The mark at the start tells Excel the file is UTF-8. Each cell is written by the
    // platform's CSV writer, as every other list is.
    csv: CSV_BYTE_ORDER_MARK + lines.map(csvLine).join(''),
  };
}

/** A published grant with what its licence asks to go with it. */
export interface GrantInFile extends OpenGrantSummary {
  readonly reference: string;
  readonly recipientReference: string | null;
  readonly source: string;
  readonly licence: string | null;
  readonly licenceUrl: string | null;
}

/** The grants others have published to one organisation, each with its licence. */
export function grantsFile(
  organisation: string,
  grants: readonly GrantInFile[],
  cut: boolean,
  credits: readonly Credit[],
): FactsFile {
  const lines: (string | number)[][] = [
    [
      'Grant',
      'Funder',
      'Amount',
      'Currency',
      'Awarded',
      'Published as',
      "Recipient's published id",
      'Place',
      "Funder's reference",
      'Source',
      'Licence',
      'Licence address',
    ],
    ...grants.map((grant) => [
      grant.title ?? '',
      grant.funder,
      majorUnits({ amountMinor: grant.amountMinor, currency: currencyOf(grant.currency) }),
      grant.currency,
      grant.awardedOn,
      grant.recipient ?? '',
      grant.recipientReference ?? '',
      regionName(grant.place),
      grant.reference,
      grant.source,
      grant.licence ?? '',
      grant.licenceUrl ?? '',
    ]),
    [],
    [`Grants other funders have published to ${organisation}. Not every funder publishes.`],
    ...(cut ? [['There were too many for one file. These are the newest.']] : []),
    ...credits.map((credit) => [
      `${credit.title}: ${credit.credit} Loaded on ${credit.loadedAt.slice(0, 10)}.`,
      credit.licence,
      credit.licenceUrl,
    ]),
  ];
  return {
    name: 'grants-from-others.csv',
    csv: CSV_BYTE_ORDER_MARK + lines.map(csvLine).join(''),
  };
}
