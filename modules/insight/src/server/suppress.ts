// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Disclosure control for equality monitoring tables (ADR 0032, rules 1 to 4
// and 8): the only path from counts to a report's figures. It is a pure
// function over unsuppressed counts, which are special category data: they
// come in, and only suppressed tables leave. Nothing here logs, stores or
// returns a count that is not safe to show. The run log (rule 7) needs a
// store, and says which figures earlier runs have already shown.
//
// One question over one round has up to three tables: its answers alone, by
// outcome and by stage reached. They are about the same people, so they are
// worked out together, whichever is asked for, and setting one beside another
// shows nothing this did not allow.
//
// Each table is a grid of cells with a total for each row, each column and
// the whole. Every row and column "line" is held to the same test: its hidden
// cells, with its total, must never leave exactly one thing unknown, or fewer
// people than the threshold. Then the shown figures of all three tables are
// read together, as a reader with every report could (algebra.ts): no hidden
// figure may follow from them, and no group smaller than the threshold.

import type {
  AppliedDisclosureRule,
  MonitoringBreakdown,
  MonitoringReport,
} from '../contracts/index.ts';
import { readerOf } from './algebra.ts';

/**
 * A question's counts. With no columns each row's one number is the answers
 * counted for that option; with columns each row has a number for each column.
 */
export interface CountTable {
  readonly breakdown: MonitoringBreakdown | null;
  readonly columns: readonly string[];
  readonly rows: readonly { readonly option: string; readonly cells: readonly number[] }[];
  /** The responses counted. A table over fewer than the minimum group is withheld. */
  readonly respondents: number;
}

/** A question's counts by the stage and the outcome of each response's application. */
export interface JointCounts {
  /** The columns of the options' cells: each stage and outcome some response has. */
  readonly groups: readonly { readonly stage: string; readonly outcome: string }[];
  readonly rows: readonly { readonly option: string; readonly cells: readonly number[] }[];
  /** The columns of the table by stage, and of the one by outcome; none for a table not made. */
  readonly stages: readonly string[];
  readonly outcomes: readonly string[];
  readonly respondents: number;
}

export type Disclosed = MonitoringReport['result'];

type Rule = Pick<AppliedDisclosureRule, 'threshold' | 'minimumGroup'>;

/** One table with small numbers hidden, or withheld whole when it cannot be made safe. */
export function disclose(table: CountTable, rule: Rule): Disclosed {
  const { breakdown, columns, rows, respondents } = table;
  const codes = columns.length === 0 ? [''] : columns;
  const tables = discloseTogether(
    {
      groups: codes.map((code) => ({ stage: code, outcome: code })),
      rows,
      stages: breakdown === 'stage_reached' ? columns : [],
      outcomes: breakdown === 'outcome' ? columns : [],
      respondents,
    },
    rule,
  );
  return tables[columns.length === 0 ? 'none' : (breakdown ?? 'none')];
}

/** The name of a cell in every table that shows it: its option (null for all) and column (null for the total). */
export const cellKey = (option: string | null, column: string | null): string =>
  JSON.stringify([option, column]);

/** Every figure of the three tables as counted, before any is hidden, by its cellKey(). */
export function countedFigures(counts: JointCounts): ReadonlyMap<string, number> {
  const { groups, rows, stages, outcomes } = counts;
  const columns: [string | null, (group: number) => boolean][] = [
    [null, () => true],
    ...outcomes.map((code): [string, (group: number) => boolean] => [
      code,
      (group) => groups[group]?.outcome === code,
    ]),
    ...stages.map((code): [string, (group: number) => boolean] => [
      code,
      (group) => groups[group]?.stage === code,
    ]),
  ];
  const found = new Map<string, number>();
  for (const [column, has] of columns) {
    let total = 0;
    for (const { option, cells } of rows) {
      const count = sum(cells.filter((_, group) => has(group)));
      found.set(cellKey(option, column), count);
      total += count;
    }
    found.set(cellKey(null, column), total);
  }
  return found;
}

/** One column of the three tables laid side by side: the groups it counts, and the code it goes by in each. */
interface Column {
  readonly groups: ReadonlySet<number>;
  readonly codes: (string | null)[];
}

interface Line {
  readonly cells: readonly number[];
  readonly total: number;
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, n) => total + n, 0);
const range = (length: number): number[] => Array.from({ length }, (_, index) => index);

/**
 * A question's three tables with small numbers hidden, worked out together.
 * `shown` holds the figures earlier runs showed of these same counts: they
 * cannot be taken back, so the rest is hidden around them, and when that is
 * not enough the tables are withheld.
 */
export function discloseTogether(
  counts: JointCounts,
  { threshold, minimumGroup }: Rule,
  shown: ReadonlySet<string> = new Set(),
): Readonly<Record<MonitoringBreakdown | 'none', Disclosed>> {
  const withheld = { status: 'withheld' } as const;
  const nothing = { none: withheld, outcome: withheld, stage_reached: withheld };
  const { groups, rows, stages, outcomes } = counts;
  if (rows.some((row) => row.cells.length !== groups.length)) {
    throw new Error('A row has a cell for each column.');
  }
  if (rows.some(({ cells }) => cells.some((count) => !Number.isSafeInteger(count) || count < 0))) {
    throw new Error('A count is a whole number of people, never negative.');
  }

  // The columns: the total, then each outcome and each stage. An outcome that
  // only goes with one stage, and that stage only with it, are one column
  // under two codes, so hiding it in one table hides it in the other.
  const columns: Column[] = [{ groups: new Set(groups.keys()), codes: [null] }];
  const columnAt = (code: string, has: (group: number) => boolean): number => {
    const members = new Set([...groups.keys()].filter(has));
    const same = columns.findIndex(
      (column, index) =>
        index > 0 &&
        column.groups.size === members.size &&
        [...members].every((group) => column.groups.has(group)),
    );
    if (same < 0) return columns.push({ groups: members, codes: [code] }) - 1;
    columns[same]?.codes.push(code);
    return same;
  };
  const outcomeAt = outcomes.map((code) => columnAt(code, (g) => groups[g]?.outcome === code));
  const stageAt = stages.map((code) => columnAt(code, (g) => groups[g]?.stage === code));

  const width = columns.length;
  const last = rows.length;
  const values = rows.flatMap(({ cells }) =>
    columns.map((column) => sum(cells.filter((_, group) => column.groups.has(group)))),
  );
  for (const column of range(width)) {
    values.push(sum(range(last).map((row) => values[row * width + column] ?? 0)));
  }
  const population = values[last * width] ?? 0;
  if (counts.respondents < minimumGroup || population < minimumGroup) return nothing;

  const known = new Set(
    [...values.keys()].filter((index) =>
      columns[index % width]?.codes.some((code) =>
        shown.has(cellKey(rows[Math.floor(index / width)]?.option ?? null, code)),
      ),
    ),
  );
  // Rule 1: counts below the threshold are hidden; zero is shown.
  const hidden = values.map((value) => value > 0 && value < threshold);
  // Rule 2: on a breakdown by outcome, a cell holding all or none of its group is hidden.
  for (const row of range(last)) {
    const group = values[row * width] ?? 0;
    for (const column of outcomeAt) {
      const value = values[row * width + column];
      if (group > 0 && (value === 0 || value === group)) hidden[row * width + column] = true;
    }
  }

  // Rule 3's lines: across each row by outcome and by stage, and down each column.
  const line = (row: number, at: readonly number[]): Line => ({
    cells: at.map((column) => row * width + column),
    total: row * width,
  });
  const across = [outcomeAt, stageAt].filter((at) => at.length > 0);
  const lines: Line[] = [
    ...across.flatMap((at) => range(last + 1).map((row) => line(row, at))),
    ...range(width).map((column) => ({
      cells: range(last).map((row) => row * width + column),
      total: last * width + column,
    })),
  ];
  const stageColumns = new Set(stageAt.filter((column) => !outcomeAt.includes(column)));
  const open = (index: number) => hidden[index] !== true && !known.has(index);
  const smallest = (cells: readonly number[]) =>
    cells
      .filter((cell) => open(cell) && values[cell] !== 0)
      .reduce<number | undefined>(
        (best, cell) =>
          best === undefined || (values[cell] ?? 0) < (values[best] ?? 0) ? cell : best,
        undefined,
      );

  for (;;) {
    // What a reader cannot see: what is hidden, less what an earlier run showed.
    const unseen = hidden.map((isHidden, index) => isHidden && !known.has(index));
    const failing =
      lines.find((candidate) => fails(candidate, values, hidden, threshold)) ??
      lines.find((candidate) => fails(candidate, values, unseen, threshold));
    let next: number | undefined;
    if (failing !== undefined) {
      next = smallest(failing.cells) ?? [failing.total].find(open);
    } else {
      const row = givenAway(counts, columns, values, unseen, threshold);
      if (row === undefined) break;
      // The table by outcome is the one people come for, so a stage gives way first.
      const cells = range(width - 1).map((column) => row * width + column + 1);
      const isStage = (cell: number) => stageColumns.has(cell % width);
      next =
        smallest(cells.filter(isStage)) ??
        smallest(cells) ??
        cells.find(open) ??
        [row * width].find(open);
    }
    next ??= smallest([...values.keys()]) ?? [...values.keys()].find(open);
    if (next === undefined) return nothing;
    hidden[next] = true;
  }

  const present = (codes: readonly string[], at: readonly number[]): Disclosed => {
    const cell = (index: number) =>
      hidden[index] === true
        ? ({ suppressed: true } as const)
        : ({ suppressed: false, count: values[index] ?? 0 } as const);
    const figures = (row: number) => ({
      cells: at.map((column) => cell(row * width + column)),
      total: cell(row * width),
    });
    return {
      status: 'shown',
      table: {
        columns: [...codes],
        rows: rows.map(({ option }, row) => ({ option, ...figures(row) })),
        totals: figures(last),
      },
    };
  };
  return {
    none: present([], []),
    outcome: outcomes.length === 0 ? withheld : present(outcomes, outcomeAt),
    stage_reached: stages.length === 0 ? withheld : present(stages, stageAt),
  };
}

/**
 * A line fails when exactly one thing in it is hidden, the total counting as
 * a cell when it is hidden, or when its hidden cells sit beside a shown total
 * and hold fewer people between them than the threshold.
 */
function fails(
  { cells, total }: Line,
  values: readonly number[],
  hidden: readonly boolean[],
  threshold: number,
): boolean {
  const hiddenCells = cells.filter((cell) => hidden[cell] === true);
  if (hidden[total] === true) return hiddenCells.length === 0;
  if (hiddenCells.length === 0) return false;
  return hiddenCells.length === 1 || sum(hiddenCells.map((cell) => values[cell] ?? 0)) < threshold;
}

/**
 * The row in which the shown figures, put together in any way, give away a
 * hidden figure, a group of 1 to 9 people (the threshold less one), or that
 * nobody who left at a stage had one of its outcomes. The last row is the
 * totals. Undefined when none does.
 */
function givenAway(
  { groups, rows, outcomes, stages }: JointCounts,
  columns: readonly Column[],
  values: readonly number[],
  unseen: readonly boolean[],
  threshold: number,
): number | undefined {
  const width = columns.length;
  const size = groups.length;
  // The people behind the tables: a number for each option and group.
  const counted = rows.flatMap(({ cells }) => cells);
  const last = rows.length;
  const figure = (index: number): number[] => {
    const row = Math.floor(index / width);
    const members = columns[index % width]?.groups;
    return counted.map((_, at) =>
      members?.has(at % size) === true && (row === last || Math.floor(at / size) === row) ? 1 : 0,
    );
  };
  const reader = readerOf(
    [...values.keys()].filter((index) => unseen[index] !== true).map(figure),
    counted.length,
  );

  const fixed = [...values.keys()].find(
    (index) => unseen[index] === true && reader.knows(figure(index)),
  );
  if (fixed !== undefined) return Math.floor(fixed / width);

  // Groups are finer than a table's columns only when there are two tables.
  if (outcomes.length === 0 || stages.length === 0) return undefined;
  return [...rows.keys()].find((row) => {
    const at = range(size).map((group) => row * size + group);
    const people = (members: readonly number[]) =>
      sum(members.map((member) => counted[at[member] ?? 0] ?? 0));
    return reader.setsKnown(at).some((members) => {
      const count = people(members);
      if (count > 0) return count < threshold;
      // Nobody: says something only where the option had people at the stage.
      return members.some((member) => {
        const stage = groups[member]?.stage;
        const left = range(size).filter((group) => groups[group]?.stage === stage);
        return people(left) > 0;
      });
    });
  });
}
