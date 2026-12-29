// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The adjustment for harsh and generous assessors against a sum done by
// hand, and against lme4 in R and statsmodels in Python (ADR 0129).

import { describe, expect, it } from 'vitest';

import { eigen, evenOut, leniencies, MOST_ASSESSORS, type GivenTotal } from './even-out.ts';

/** Reviews from a grid: each assessor's total for each application, or null where they have none. */
const grid = (rows: Readonly<Record<string, readonly (number | null)[]>>): GivenTotal[] =>
  Object.entries(rows).flatMap(([assessor, totals]) =>
    totals.flatMap((total, index) =>
      total === null
        ? []
        : [
            {
              id: `${assessor}${String(index)}`,
              assessor,
              application: `a${String(index)}`,
              total,
            },
          ],
    ),
  );

const by = (result: ReturnType<typeof evenOut>, assessor: string) =>
  result.assessors.find((item) => item.assessor === assessor);

describe('leniencies', () => {
  it('matches a worked example where everybody scored everything', () => {
    // With no gaps in the grid there is a formula to do by hand. The assessors' averages are 250,
    // 300 and 350, so 50 below, level and 50 above.
    const reviews = grid({
      harsh: [160, 250, 340, 260, 240],
      level: [210, 310, 380, 290, 310],
      kind: [260, 340, 450, 350, 350],
    });
    // Between assessors: 5 × (50² + 0 + 50²) / (3 - 1) = 12,500.
    const between = 12_500;
    // Left over, once each application's average (210, 300, 390, 300, 300) and each assessor's are
    // taken out: 0, 0, 0, 10, -10 / 0, 10, -10, -10, 10 / 0, -10, 10, 0, 0. Their squares add up
    // to 800, over (3 - 1) × (5 - 1) = 8.
    const leftover = 100;
    // So 1 - 100 / 12,500 = 99.2% of each difference is kept.
    const kept = 1 - leftover / between;
    const found = leniencies(reviews);
    expect(found.get('harsh')).toBeCloseTo(-49.6, 4);
    expect(found.get('level')).toBeCloseTo(0, 4);
    expect(found.get('kind')).toBeCloseTo(50 * kept, 4);
  });

  it('gives what lme4 and statsmodels give where assessors scored different applications', () => {
    const _ = null;
    const reviews = grid({
      //    a1   a2   a3   a4   a5   a6   a7   a8   a9   a10
      ada: [320, 410, 275, _, 350, _, _, 300, _, _],
      ben: [260, _, _, 310, 240, 380, 205, _, _, _],
      cal: [_, 460, 390, 425, _, 470, _, _, 360, 440],
      dee: [_, _, 330, _, _, 430, 300, 340, 295, _],
      eve: [310, _, _, _, 335, _, 280, _, 325, 370],
    });
    const found = leniencies(reviews);
    // lmer(total ~ 0 + application + (1 | assessor), REML = TRUE), lme4 on R 4.3.3.
    expect(found.get('ada')).toBeCloseTo(-6.559259, 4);
    expect(found.get('ben')).toBeCloseTo(-63.179333, 4);
    expect(found.get('cal')).toBeCloseTo(55.945899, 4);
    expect(found.get('dee')).toBeCloseTo(11.338767, 4);
    expect(found.get('eve')).toBeCloseTo(2.453926, 4);
  });

  it('adjusts nothing when reviewers differ no more than chance would have them', () => {
    const found = leniencies(
      grid({ x: [300, 400, 200, 300], y: [400, 300, 300, 200], z: [200, 200, 400, 400] }),
    );
    expect([...found.values()]).toEqual([0, 0, 0]);
  });

  it('is the same whatever order the reviews come in', () => {
    const reviews = grid({ x: [300, 420, 210], y: [360, 460, 290], z: [250, 380, 190] });
    expect(leniencies([...reviews].reverse())).toEqual(leniencies(reviews));
  });
});

describe('evenOut', () => {
  const enoughToGoOn = grid({
    x: [300, 420, 210, 330, 250, null],
    y: [360, 460, 290, 400, 330, 410],
    z: [250, 380, 190, 260, 230, 300],
  });

  it('takes nothing from how high an application was scored, only from how its reviews differ', () => {
    // The decisions page rests on this: it adjusts by reviews its reader may not see (#899).
    const scored = (level: number) =>
      evenOut(
        grid({
          a: [300, 200, 400, 300, 250, level],
          b: [350, 260, 430, 350, 310, level + 80],
          c: [250, 190, 330, 260, 200, level - 30],
        }),
      );
    expect(scored(100).assessors).toEqual(scored(400).assessors);
    expect(scored(100).assessors.map(({ adjustment }) => adjustment)).not.toContain(0);
  });

  it('is quick for one application that everybody scored', () => {
    const many = Array.from({ length: 20_000 }, (_, index) => ({
      id: String(index),
      assessor: `r${String(index)}`,
      application: 'one',
      total: 300 + (index % 3),
    }));
    const from = performance.now();
    expect(evenOut(many).assessors).toHaveLength(20_000);
    // Comparing each with every other took minutes.
    expect(performance.now() - from).toBeLessThan(5_000);
  });

  it('says how each assessor compares, and rounds what is taken to hundredths', () => {
    const result = evenOut(enoughToGoOn);
    expect(result).toMatchObject({ enough: true, groups: 1, sameForAll: false });
    // y against the mean of x and z on each shared one: 85, 60, 90, 105, 90, 110, on average 90.
    expect(by(result, 'y')).toMatchObject({ reviews: 6, shared: 6, gap: 90 });
    for (const { adjustment } of result.assessors) expect(Number.isInteger(adjustment)).toBe(true);
    expect(by(result, 'y')?.adjustment).toBeGreaterThan(0);
    expect(by(result, 'z')?.adjustment).toBeLessThan(0);
  });

  it('is not fooled by a reviewer who was given the weaker applications', () => {
    // `low` and `peer` agree wherever they meet, and `low` alone also read three poor ones.
    const result = evenOut(
      grid({
        low: [400, 380, 410, 390, 400, 150, 120, 140],
        peer: [400, 390, 400, 390, 410, null, null, null],
        third: [410, 380, 400, 400, 400, null, null, null],
      }),
    );
    expect(Math.abs(by(result, 'low')?.gap ?? 99)).toBeLessThan(5);
    expect(Math.abs(by(result, 'low')?.adjustment ?? 99)).toBeLessThan(3);
  });

  it('leaves a reviewer with too few shared reviews as they are, and still adjusts the rest', () => {
    const result = evenOut([
      ...enoughToGoOn,
      { id: 'n0', assessor: 'new', application: 'a0', total: 100 },
      { id: 'n1', assessor: 'new', application: 'alone', total: 100 },
    ]);
    expect(result.enough).toBe(true);
    expect(by(result, 'new')).toMatchObject({ reviews: 2, shared: 1, adjustment: null });
    // Their two scores change nobody else's adjustment.
    const without = evenOut(enoughToGoOn);
    for (const name of ['x', 'y', 'z']) {
      expect(by(result, name)?.adjustment).toBe(by(without, name)?.adjustment);
    }
  });

  it('adjusts nobody with fewer than three reviewers, or fewer than five shared reviews each', () => {
    const two = evenOut(grid({ x: [300, 420, 210, 330, 250], y: [360, 460, 290, 400, 330] }));
    const short = evenOut(
      grid({ x: [300, 420, 210, 330], y: [360, 460, 290, 400], z: [1, 2, 3, 4] }),
    );
    for (const result of [two, short]) {
      expect(result).toMatchObject({ enough: false, groups: 0 });
      expect(result.assessors.every(({ adjustment }) => adjustment === null)).toBe(true);
      expect(result.assessors.every(({ gap }) => gap !== null)).toBe(true);
    }
    expect(evenOut([])).toEqual({
      enough: false,
      tooMany: false,
      assessors: [],
      groups: 0,
      sameForAll: false,
    });
  });

  it('says when reviewers fall into groups that never meet', () => {
    const other = enoughToGoOn.map((review) => ({
      ...review,
      id: `other ${review.id}`,
      assessor: `other ${review.assessor}`,
      application: `other ${review.application}`,
      total: review.total + 100,
    }));
    const result = evenOut([...enoughToGoOn, ...other]);
    expect(result.groups).toBe(2);
    // Each group is evened out inside itself, so its adjustments add up to nothing.
    const sum = ['x', 'y', 'z'].reduce((t, name) => t + (by(result, name)?.adjustment ?? 0), 0);
    expect(Math.abs(sum)).toBeLessThanOrEqual(2);
    expect(by(result, 'x')?.adjustment).toBe(by(result, 'other x')?.adjustment);
  });

  it('says when everybody scored everything, so the order cannot change', () => {
    expect(
      evenOut(
        grid({
          x: [300, 420, 210, 330, 250],
          y: [360, 460, 290, 400, 330],
          z: [250, 380, 190, 1, 2],
        }),
      ).sameForAll,
    ).toBe(true);
  });
});

describe('eigen', () => {
  it('takes a symmetric matrix apart and puts it back together', () => {
    const matrix = [
      [4, 1, -2],
      [1, 3, 0.5],
      [-2, 0.5, 5],
    ];
    const { values, vectors } = eigen(matrix);
    matrix.forEach((row, i) => {
      row.forEach((entry, j) => {
        const back = values.reduce(
          (sum, value, k) => sum + value * (vectors[k]?.[i] ?? 0) * (vectors[k]?.[j] ?? 0),
          0,
        );
        expect(back).toBeCloseTo(entry, 10);
      });
    });
  });
});

describe('a large panel', () => {
  /** A repeatable stand-in for chance, from 0 up to 1. */
  const chance = (seed: number) => {
    let state = seed;
    return () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  };
  /** Three of the assessors on each application, going round the panel so that every one has twelve. */
  const panel = (assessors: number): GivenTotal[] => {
    const next = chance(11);
    return Array.from({ length: assessors * 4 }, (_, application) =>
      [0, 1, 7].map((step) => {
        const assessor = `r${String((application + step) % assessors)}`;
        return {
          id: `${String(application)}-${assessor}`,
          assessor,
          application: `a${String(application)}`,
          total: Math.round(200 + next() * 200),
        };
      }),
    ).flat();
  };

  it('is adjusted up to the most, and past it is left as given and said to be too many', () => {
    expect(evenOut(panel(MOST_ASSESSORS))).toMatchObject({ enough: true, tooMany: false });
    const past = evenOut(panel(MOST_ASSESSORS + 1));
    expect(past).toMatchObject({ enough: false, tooMany: true, groups: 0 });
    expect(past.assessors.every(({ adjustment }) => adjustment === null)).toBe(true);
  });

  it('settles on eigenvectors that put the matrix back together', () => {
    const next = chance(5);
    for (const size of [2, 9, 40]) {
      // Mostly nothing, as few pairs of assessors share an application.
      const matrix = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
      matrix.forEach((row, i) => {
        for (let j = 0; j <= i; j++) {
          const value = i === j || next() < 0.2 ? next() * 10 - 5 : 0;
          row[j] = value;
          const other = matrix[j];
          if (other !== undefined) other[i] = value;
        }
      });
      const { values, vectors } = eigen(matrix);
      matrix.forEach((row, i) => {
        row.forEach((value, j) => {
          const back = values.reduce(
            (sum, scale, k) => sum + scale * (vectors[k]?.[i] ?? 0) * (vectors[k]?.[j] ?? 0),
            0,
          );
          expect(back).toBeCloseTo(value, 9);
        });
      });
    }
  });
});
