// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The report on charitable activities as one CSV file, for whoever prepares
// the accounts: a line for each activity, then the total, for the year and
// the one before. The platform's CSV writer escapes any cell that could
// start a formula.

import { csvText, minorDigitsOf, type CsvCell } from '@pixel-scientists/domain/platform';

import type { ActivityReport, ReportFigures } from '../contracts/index.ts';

const heading = [
  'Year from',
  'Year to',
  'Charitable activity',
  'Own work',
  'Grants to organisations',
  'Grants to people',
  'Support costs',
  'Total',
  'Currency',
] as const;

export function reportCsv(report: ActivityReport): string {
  const digits = minorDigitsOf(report.currency);
  const amount = (minor: number) => (minor / 10 ** digits).toFixed(digits);
  const lines = (['now', 'before'] as const).flatMap((when) => {
    const { startsOn, endsOn } = when === 'now' ? report.year : report.before;
    const line = (label: string, figures: ReportFigures): CsvCell[] => [
      startsOn,
      endsOn,
      label,
      amount(figures.directMinor),
      amount(figures.institutionsMinor),
      amount(figures.individualsMinor),
      amount(figures.supportMinor),
      amount(figures.totalMinor),
      report.currency,
    ];
    return [
      ...report.activities.map((activity) => line(activity.label, activity[when])),
      line('Total', report.totals[when]),
    ];
  });
  return csvText(heading, lines);
}
