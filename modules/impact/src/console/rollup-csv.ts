// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The roll-up page as one CSV file (#296): a line for each indicator across
// the programmes shown, then, when no one programme is chosen, a line for
// each programme under it. The figures are the ones the page shows, already
// combined by each indicator's rule; the platform's CSV writer escapes any
// cell that could start a formula.

import { csvText, type CsvCell } from '@pixel-scientists/domain/platform';

import { figureText, unitWord } from '../contracts/index.ts';
import type { Framework, FrameworkRollup } from '../contracts/index.ts';
import { progressPercent } from './words.ts';

const heading = [
  'Outcome',
  'Indicator',
  'Unit',
  'Programme',
  'Combined figure',
  'Target',
  'Counts towards the target',
  'Baseline',
  'Progress (%)',
  'Grants reporting',
  'Results',
] as const;

interface Figures {
  readonly value: number | null;
  readonly target: number | null;
  readonly towardsTarget: number | null;
  readonly baseline: number | null;
  readonly grantCount: number;
  readonly resultCount: number;
}

/** A programme's title on the roll-up; null is results the funder recorded for none. */
export const programmeName = (rollup: FrameworkRollup, id: string | null): string =>
  id === null
    ? 'The funder’s own'
    : (rollup.programmes.find((programme) => programme.id === id)?.title ?? 'A programme');

/** The roll-up's file, for every programme or for the one named in `scope`. */
export function rollupCsv(
  framework: Framework,
  rollup: FrameworkRollup,
  scope: string | undefined,
): string {
  const lines: CsvCell[][] = [];
  for (const entry of rollup.indicators) {
    const indicator = framework.indicators[entry.indicatorId];
    if (indicator === undefined) continue;
    const outcome = framework.outcomes[indicator.outcomeId]?.name ?? '';
    const figure = (value: number | null) => (value === null ? null : figureText(indicator, value));
    const line = (programme: string, figures: Figures): CsvCell[] => {
      const percent = progressPercent(figures, indicator.direction);
      return [
        outcome,
        indicator.name,
        unitWord(indicator),
        programme,
        figure(figures.value),
        figure(figures.target),
        figure(figures.towardsTarget),
        figure(figures.baseline),
        percent === null ? null : Math.round(percent),
        figures.grantCount,
        figures.resultCount,
      ];
    };
    lines.push(line(scope ?? 'All programmes', entry));
    if (scope !== undefined) continue;
    for (const programme of entry.byProgramme) {
      lines.push(line(programmeName(rollup, programme.programmeId), programme));
    }
  }
  return csvText(heading, lines);
}

/** The file's name: the framework's name in plain letters. */
export function rollupFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug === '' ? 'framework' : slug}-roll-up.csv`;
}
