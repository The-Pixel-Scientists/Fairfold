// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Attacks on a question's three tables read together (ADR 0032, rules 3 and
// 8). Each named attack sets one report beside another to find a small
// group, and must meet a hidden figure. The property run plays every such
// attack at once: a reader with all three tables who adds and takes away the
// shown figures in any way, checked without the function's own algebra.

import { describe, expect, it } from 'vitest';

import { disclosureFloor, monitoringReportSchema } from '../contracts/index.ts';
import {
  cellKey,
  disclose,
  discloseTogether,
  type Disclosed,
  type JointCounts,
} from './suppress.ts';

const rule = disclosureFloor;
type Tables = ReturnType<typeof discloseTogether>;

const joint = (
  groups: readonly (readonly [stage: string, outcome: string])[],
  ...rows: number[][]
): JointCounts => ({
  groups: groups.map(([stage, outcome]) => ({ stage, outcome })),
  rows: rows.map((cells, index) => ({ option: `option_${String(index)}`, cells })),
  stages: [...new Set(groups.map(([stage]) => stage))],
  outcomes: [...new Set(groups.map(([, outcome]) => outcome))],
  respondents: rows.flat().reduce((total, count) => total + count, 0),
});

/** Every figure the three tables show, by its option and column. */
function figures(tables: Tables): Map<string, number> {
  const found = new Map<string, number>();
  for (const result of Object.values(tables)) {
    if (result.status === 'withheld') continue;
    const { columns, rows, totals } = result.table;
    for (const line of [...rows, { option: null, ...totals }]) {
      for (const [index, cell] of [...line.cells, line.total].entries()) {
        if (!cell.suppressed) found.set(cellKey(line.option, columns[index] ?? null), cell.count);
      }
    }
  }
  return found;
}

/** Whether vectors span another, by taking away its part along each in floating point. */
function spanOf(vectors: readonly number[][]) {
  const basis: number[][] = [];
  const dot = (a: readonly number[], b: readonly number[]) =>
    a.reduce((total, entry, i) => total + entry * (b[i] ?? 0), 0);
  const rest = (vector: readonly number[]) => {
    let left = [...vector];
    // Twice, so that rounding in the first pass does not count as something left.
    for (const direction of [...basis, ...basis]) {
      const along = dot(left, direction);
      left = left.map((entry, i) => entry - along * (direction[i] ?? 0));
    }
    return left;
  };
  for (const vector of vectors) {
    const left = rest(vector);
    const length = Math.sqrt(dot(left, left));
    if (length > 1e-6) basis.push(left.map((entry) => entry / length));
  }
  return (vector: readonly number[]) => {
    const left = rest(vector);
    return Math.sqrt(dot(left, left)) < 1e-6;
  };
}

/** What a reader with all three tables can work out and should not. */
function leaks(input: JointCounts, tables: Tables, threshold: number): string[] {
  const seen = figures(tables);
  const size = input.groups.length;
  const width = input.rows.length * size;
  const sumOf = (option: string | null, has: (group: number) => boolean) =>
    Array.from({ length: width }, (_, at) =>
      has(at % size) && (option === null || input.rows[Math.floor(at / size)]?.option === option)
        ? 1
        : 0,
    );
  const has = (column: string | null) => (group: number) =>
    column === null ||
    input.groups[group]?.stage === column ||
    input.groups[group]?.outcome === column;
  const known = spanOf(
    [...seen.keys()].map((key) => {
      const [option, column] = JSON.parse(key) as [string | null, string | null];
      return sumOf(option, has(column));
    }),
  );
  const found: string[] = [];
  const options = [...input.rows.map(({ option }) => option), null];
  for (const option of options) {
    for (const column of [null, ...input.stages, ...input.outcomes]) {
      if (!seen.has(cellKey(option, column)) && known(sumOf(option, has(column)))) {
        found.push(`the hidden figure ${String(option)}, ${String(column)}`);
      }
    }
  }
  for (const { option, cells } of input.rows) {
    for (let set = 1; set < 2 ** size; set += 1) {
      const inSet = (group: number) => Math.floor(set / 2 ** group) % 2 === 1;
      const people = cells.reduce((total, count, group) => total + (inSet(group) ? count : 0), 0);
      if (people > 0 && people < threshold && known(sumOf(option, inSet))) {
        found.push(`${String(people)} people of ${option}`);
      }
    }
  }
  return found;
}

const shown = (tables: Tables, name: keyof Tables) => {
  const result: Disclosed = tables[name];
  if (result.status !== 'shown') throw new Error(`The ${name} table was withheld.`);
  return result.table;
};
const anyInside = (tables: Tables, name: 'outcome' | 'stage_reached') =>
  shown(tables, name).rows.some(({ cells }) => cells.some((cell) => !cell.suppressed));

describe('setting one report beside another', () => {
  /** Two of the 17 who reached the panel were turned down there. */
  const panel = joint(
    [
      ['sift', 'declined'],
      ['panel', 'accepted'],
      ['panel', 'declined'],
    ],
    [30, 15, 2],
    [40, 25, 20],
    [35, 30, 25],
  );

  it('would show who was turned down at a stage, if each table were made on its own', () => {
    const apart: Tables = {
      none: { status: 'withheld' },
      outcome: disclose(
        {
          breakdown: 'outcome',
          columns: ['declined', 'accepted'],
          rows: panel.rows.map(({ option, cells: [a = 0, b = 0, c = 0] }) => ({
            option,
            cells: [a + c, b],
          })),
          respondents: panel.respondents,
        },
        rule,
      ),
      stage_reached: disclose(
        {
          breakdown: 'stage_reached',
          columns: ['sift', 'panel'],
          rows: panel.rows.map(({ option, cells: [a = 0, b = 0, c = 0] }) => ({
            option,
            cells: [a, b + c],
          })),
          respondents: panel.respondents,
        },
        rule,
      ),
    };

    expect(leaks(panel, apart, rule.threshold)).toContain('2 people of option_0');
  });

  it('cannot find the few turned down at a stage by taking outcomes from stages', () => {
    const tables = discloseTogether(panel, rule);

    expect(leaks(panel, tables, rule.threshold)).toEqual([]);
    expect(anyInside(tables, 'outcome')).toBe(true);
    // The stages gave way, and the outcomes are whole.
    expect(shown(tables, 'outcome').rows[0]?.cells).toEqual([
      { suppressed: false, count: 32 },
      { suppressed: false, count: 15 },
    ]);
  });

  it('cannot find that everyone at a stage had the same outcome', () => {
    const input = joint(
      [
        ['sift', 'declined'],
        ['panel', 'accepted'],
        ['panel', 'declined'],
      ],
      [30, 15, 0],
      [40, 25, 20],
      [35, 30, 25],
    );
    const tables = discloseTogether(input, rule);
    const cell = (name: 'outcome' | 'stage_reached', code: string) => {
      const { columns, rows } = shown(tables, name);
      return rows[0]?.cells[columns.indexOf(code)];
    };

    expect(
      [cell('outcome', 'accepted'), cell('stage_reached', 'panel')].filter(
        (figure) => figure?.suppressed === false,
      ).length,
    ).toBeLessThan(2);
  });

  it('cannot read a hidden outcome from a stage that means the same', () => {
    // Everyone accepted left at the panel, and nobody else did.
    const input = joint(
      [
        ['sift', 'declined'],
        ['panel', 'accepted'],
      ],
      [40, 4],
      [30, 25],
      [30, 35],
    );
    const tables = discloseTogether(input, rule);

    expect(leaks(input, tables, rule.threshold)).toEqual([]);
    expect(shown(tables, 'stage_reached').rows[0]?.cells).toEqual([
      { suppressed: true },
      { suppressed: true },
    ]);
  });

  it('cannot read a hidden total from the report with no breakdown', () => {
    const input = joint(
      [
        ['sift', 'declined'],
        ['panel', 'accepted'],
        ['panel', 'declined'],
      ],
      [4, 3, 2],
      [40, 25, 20],
      [35, 30, 25],
    );
    const tables = discloseTogether(input, rule);
    const totals = (['none', 'outcome', 'stage_reached'] as const).map(
      (name) => shown(tables, name).rows[0]?.total,
    );

    expect(totals).toEqual([{ suppressed: true }, { suppressed: true }, { suppressed: true }]);
    expect(leaks(input, tables, rule.threshold)).toEqual([]);
  });
});

describe('figures an earlier run showed', () => {
  const input = joint(
    [
      ['sift', 'declined'],
      ['panel', 'accepted'],
      ['panel', 'declined'],
    ],
    [30, 15, 2],
    [40, 25, 20],
    [35, 30, 25],
  );

  it('are counted as seen, so the rest is hidden around them', () => {
    // The stage table went out first, whole: only the outcomes are left to give way.
    const seen = new Map(
      [
        [['option_0', 'sift'], 30],
        [['option_0', 'panel'], 17],
        [['option_0', null], 47],
      ].map(([key, count]) => [cellKey(...(key as [string, string | null])), count as number]),
    );
    const tables = discloseTogether(input, rule, new Set(seen.keys()));
    const accepted = shown(tables, 'outcome').rows[0]?.cells.filter((cell) => !cell.suppressed);

    expect(accepted).toEqual([]);
  });

  it('withhold a table when nothing is left to hide', () => {
    const everything = [null, ...input.rows.map(({ option }) => option)].flatMap((option) =>
      [null, ...input.stages, ...input.outcomes].map((column) => cellKey(option, column)),
    );

    expect(discloseTogether(input, rule, new Set(everything))).toMatchObject({
      outcome: { status: 'withheld' },
    });
  });
});

/** A small deterministic generator, so a failure repeats. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return (state >>> 8) % below;
  };
}

const RUNS = 600;

describe('random questions', () => {
  it('give nothing small away to a reader with all three tables, and validate as responses', () => {
    const next = random(20_261_222);
    const stages = ['s1', 's2', 's3'];
    const outcomes = ['accepted', 'declined', 'other'];
    let useful = 0;
    for (let run = 0; run < RUNS; run += 1) {
      const groups = stages
        .flatMap((stage) => outcomes.map((outcome) => [stage, outcome] as const))
        // Usually nobody is accepted before the last stage, as in most funders' rounds.
        .filter(([stage, outcome]) =>
          outcome === 'accepted' ? stage === 's3' || next(4) === 0 : next(3) > 0,
        );
      if (groups.length < 2) continue;
      const input = joint(
        groups,
        ...Array.from({ length: 2 + next(4) }, () =>
          groups.map(() => (next(3) === 0 ? next(13) : next(90))),
        ),
      );

      const tables = discloseTogether(input, rule);

      expect(leaks(input, tables, rule.threshold), JSON.stringify(input)).toEqual([]);
      for (const [name, result] of Object.entries(tables)) {
        const parsed = monitoringReportSchema.safeParse({
          runId: crypto.randomUUID(),
          reportId: crypto.randomUUID(),
          reportVersion: 1,
          question: 'f_group',
          breakdown: name === 'none' ? null : name,
          filter: null,
          disclosureRule: { version: null, ...rule },
          columnNames: [],
          result,
        });
        expect(parsed.error?.issues ?? [], JSON.stringify(input)).toEqual([]);
      }
      if (tables.outcome.status === 'shown' && anyInside(tables, 'outcome')) useful += 1;
    }
    // Safe is easy when nothing is shown: most of these still show some outcomes.
    expect(useful).toBeGreaterThan(RUNS / 2);
  }, 60_000);
});
