// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a reader can work out from sums (ADR 0032, rules 3 and 8). Each figure
// a report shows is a sum of counts the reader cannot see. A sum can be
// worked out exactly when it is made up of the shown ones, added and taken
// away in any proportion, which is a question of linear algebra: whether it
// lies in the space they fill.
//
// The arithmetic is modulo a prime, which keeps it exact and quick over the
// few hundred counts there can be. Every sum counts each number once or not
// at all, so a mistake would need the prime to divide a determinant of ones
// and noughts by chance.

/** The largest prime below 2^26, so a product of two numbers below it is exact. */
const PRIME = 67_108_859;

const modulo = (value: number): number => ((value % PRIME) + PRIME) % PRIME;

/** The number that `value` times gives 1, modulo PRIME. */
function inverse(value: number): number {
  let [a, b, x, y] = [value, PRIME, 1, 0];
  while (b !== 0) {
    const quotient = Math.floor(a / b);
    [a, b, x, y] = [b, a - quotient * b, y, x - quotient * y];
  }
  return modulo(x);
}

interface Reduced {
  /** The rows left, each with a 1 in its own pivot column and 0 in every other's. */
  readonly rows: readonly (readonly number[])[];
  readonly pivots: readonly number[];
}

/** Takes `factor` times `from` away from `row`, from `start` on. */
function takeAway(row: number[], from: readonly number[], factor: number, start = 0): void {
  for (let i = start; i < row.length; i += 1) {
    const entry = from[i] ?? 0;
    if (entry !== 0) row[i] = modulo((row[i] ?? 0) - ((entry * factor) % PRIME));
  }
}

/** Reduced row echelon form. */
function reduce(matrix: readonly (readonly number[])[], width: number): Reduced {
  const rows = matrix.map((row) => row.map(modulo));
  const pivots: number[] = [];
  for (let column = 0; column < width && pivots.length < rows.length; column += 1) {
    const done = pivots.length;
    const at = rows.findIndex((row, index) => index >= done && row[column] !== 0);
    const found = rows[at];
    if (found === undefined) continue;
    const scale = inverse(found[column] ?? 1);
    const pivot = found.map((entry) => (entry * scale) % PRIME);
    rows[at] = rows[done] ?? pivot;
    rows[done] = pivot;
    for (const [index, row] of rows.entries()) {
      const factor = row[column] ?? 0;
      if (index !== done && factor !== 0) takeAway(row, pivot, factor, column);
    }
    pivots.push(column);
  }
  return { rows: rows.slice(0, pivots.length), pivots };
}

/** The vectors that every row of the matrix takes to zero: how the unseen counts could differ. */
function nullSpace({ rows, pivots }: Reduced, width: number): number[][] {
  const isPivot = new Set(pivots);
  return Array.from({ length: width }, (_, column) => column)
    .filter((column) => !isPivot.has(column))
    .map((free) => {
      const vector = new Array<number>(width).fill(0);
      vector[free] = 1;
      for (const [index, pivot] of pivots.entries()) {
        vector[pivot] = modulo(-(rows[index]?.[free] ?? 0));
      }
      return vector;
    });
}

export interface Reader {
  /** Whether this sum follows from the shown ones. */
  readonly knows: (sum: readonly number[]) => boolean;
  /** Every set of these counts whose total follows from the shown sums, as positions in `counts`. */
  readonly setsKnown: (counts: readonly number[]) => number[][];
}

/** A reader shown these sums, each a 1 or a 0 for each of `width` counts. */
export function readerOf(shown: readonly (readonly number[])[], width: number): Reader {
  const reduced = reduce(shown, width);
  const free = nullSpace(reduced, width);
  return {
    knows: (sum) => {
      const left = sum.map(modulo);
      for (const [index, pivot] of reduced.pivots.entries()) {
        const factor = left[pivot] ?? 0;
        if (factor !== 0) takeAway(left, reduced.rows[index] ?? [], factor);
      }
      return left.every((entry) => entry === 0);
    },
    setsKnown: (counts) => {
      // The sums over these counts alone that no difference in the unseen ones
      // would change, reduced so that each is settled by its pivots.
      const differences = free.map((vector) => counts.map((count) => vector[count] ?? 0));
      const steady = reduce(
        nullSpace(reduce(differences, counts.length), counts.length),
        counts.length,
      );
      const sets: number[][] = [];
      for (let choice = 1; choice < 2 ** steady.rows.length; choice += 1) {
        const total = new Array<number>(counts.length).fill(0);
        for (const [index, row] of steady.rows.entries()) {
          if (Math.floor(choice / 2 ** index) % 2 === 1) takeAway(total, row, PRIME - 1);
        }
        if (total.every((entry) => entry === 0 || entry === 1)) {
          sets.push(total.flatMap((entry, position) => (entry === 1 ? [position] : [])));
        }
      }
      return sets;
    },
  };
}
