// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Allowing for harsh and generous assessors (ADR 0129). An assessor is
// compared only with the others who scored the same applications, so being
// given weak applications never reads as being harsh. The sum is a standard
// one: a review's total is its application's own level, plus how high or low
// its assessor marks, plus chance. The applications' levels are fixed
// effects and the assessors' a random one, fitted by restricted maximum
// likelihood, which is what lme4 fits for `total ~ 0 + application + (1 |
// assessor)`; docs/adr/0129 has the comparison. The random effect pulls an
// adjustment towards nothing when there is little to go on.
//
// It shifts an assessor's scores up or down and never stretches them: with a
// handful of reviews each, how widely someone marks cannot be told from
// which applications they were given.
//
// Totals are whole hundredths, as in totals.ts, and so are the adjustments,
// so a score as given less its adjustment is exactly the score shown.

/**
 * The fewest of an assessor's reviews that must be of applications another
 * assessor also scored, before their scores are adjusted. ADR 0129 has the
 * trials behind it.
 */
export const FEWEST_SHARED = 5;

/** The fewest assessors with that many, before anybody's scores are adjusted. */
export const FEWEST_ASSESSORS = 3;

/**
 * The most assessors one stage's adjustments are worked out for. The work
 * grows with the cube of them and is done while the request waits, so a
 * panel past this is left as it was given.
 */
export const MOST_ASSESSORS = 150;

/** One submitted review: who scored which application, and its weighted total in unrounded hundredths. */
export interface GivenTotal {
  readonly id: string;
  readonly assessor: string;
  readonly application: string;
  readonly total: number;
}

export interface AssessorPattern {
  readonly assessor: string;
  readonly reviews: number;
  /** Their reviews of applications someone else also scored. */
  readonly shared: number;
  /**
   * How far their totals sit above (or, when negative, below) the average
   * of the others on the same applications, in hundredths. Null with none.
   */
  readonly gap: number | null;
  /** What is taken from each of their totals, in hundredths; negative adds. Null when there is too little to go on. */
  readonly adjustment: number | null;
}

export interface Evened {
  /** False when no adjustment can be worked out, and every one of them is null. */
  readonly enough: boolean;
  /** Whether that is for having too many assessors, and not too few scores. */
  readonly tooMany: boolean;
  readonly assessors: readonly AssessorPattern[];
  /**
   * Groups of adjusted assessors with no application linking one group to
   * another. Above one, scores are evened out inside each group alone.
   */
  readonly groups: number;
  /**
   * Whether every application was scored by the same assessors, so an
   * adjustment moves them all alike and cannot change their order.
   */
  readonly sameForAll: boolean;
}

function grouped<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(key(item));
    if (list === undefined) groups.set(key(item), [item]);
    else list.push(item);
  }
  return groups;
}

/** Each assessor's reviews of applications that another of these assessors also scored. */
function sharedOf(reviews: readonly GivenTotal[]): Map<string, GivenTotal[]> {
  const byApplication = grouped(reviews, (review) => review.application);
  const shared = reviews.filter(
    (review) => (byApplication.get(review.application)?.length ?? 0) > 1,
  );
  return grouped(shared, (review) => review.assessor);
}

/**
 * The reviews the sum is worked out from: those by assessors with enough
 * shared reviews. Leaving one assessor out can leave another with too few,
 * so it repeats until nobody else goes.
 */
function withEnough(reviews: readonly GivenTotal[], fewest: number): GivenTotal[] {
  let kept = [...reviews];
  for (;;) {
    const shared = sharedOf(kept);
    const next = kept.filter((review) => (shared.get(review.assessor)?.length ?? 0) >= fewest);
    if (next.length === kept.length) return next;
    kept = next;
  }
}

/**
 * The eigenvalues and eigenvectors of a symmetric matrix, by Jacobi's
 * method. `vectors[k]` goes with `values[k]`.
 */
export function eigen(matrix: readonly (readonly number[])[]): {
  values: number[];
  vectors: number[][];
} {
  const size = matrix.length;
  // Each matrix as one run of numbers, a row after another: this is the slow part of the sum.
  const a = Float64Array.from(matrix.flat());
  // Rows of `v` are the eigenvectors.
  const v = new Float64Array(size * size);
  for (let i = 0; i < size; i++) v[i * size + i] = 1;
  /** Turns two rows or columns towards each other: the numbers `step` apart from `x` and from `y`. */
  const turn = (of: Float64Array, x: number, y: number, step: number, c: number, s: number) => {
    for (let k = 0; k < size; k++) {
      const i = x + k * step;
      const j = y + k * step;
      const at = of[i] ?? 0;
      const to = of[j] ?? 0;
      of[i] = c * at - s * to;
      of[j] = s * at + c * to;
    }
  };
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    let all = 0;
    a.forEach((value, index) => {
      all += value ** 2;
      if (index % (size + 1) !== 0) off += value ** 2;
    });
    if (off <= 1e-26 * all) break;
    for (let p = 0; p < size - 1; p++) {
      for (let q = p + 1; q < size; q++) {
        const apq = a[p * size + q] ?? 0;
        if (apq === 0) continue;
        const theta = ((a[q * size + q] ?? 0) - (a[p * size + p] ?? 0)) / (2 * apq);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.hypot(theta, 1));
        const c = 1 / Math.hypot(t, 1);
        const s = t * c;
        turn(a, p, q, size, c, s);
        turn(a, p * size, q * size, 1, c, s);
        turn(v, p * size, q * size, 1, c, s);
      }
    }
  }
  return {
    values: matrix.map((_, i) => a[i * size + i] ?? 0),
    vectors: matrix.map((_, i) => [...v.subarray(i * size, (i + 1) * size)]),
  };
}

/** The largest ratio of assessors' variance to chance that is tried: past it, nothing is held back. */
const LARGEST_RATIO = 1e4;

/**
 * Each assessor's leniency, unrounded: how much higher than their fellow
 * assessors they mark, held back towards nothing when there is little to go
 * on. The best linear unbiased predictions of the model above.
 */
export function leniencies(reviews: readonly GivenTotal[]): Map<string, number> {
  const assessors = [...new Set(reviews.map((review) => review.assessor))].sort();
  const place = new Map(assessors.map((assessor, index) => [assessor, index]));
  const byApplication = [...grouped(reviews, (review) => review.application).values()];

  // Taking each application's own average away leaves only what assessors and
  // chance add. `link` and `pull` are that system for the assessors alone.
  const link = assessors.map(() => assessors.map(() => 0));
  const pull = assessors.map(() => 0);
  let left = 0;
  const add = (i: number, j: number, value: number) => {
    const row = link[i];
    if (row !== undefined) row[j] = (row[j] ?? 0) + value;
  };
  for (const group of byApplication) {
    const mean = group.reduce((sum, review) => sum + review.total, 0) / group.length;
    for (const review of group) {
      const i = place.get(review.assessor) ?? 0;
      const over = review.total - mean;
      left += over ** 2;
      pull[i] = (pull[i] ?? 0) + over;
      add(i, i, 1);
      for (const other of group) add(i, place.get(other.assessor) ?? 0, -1 / group.length);
    }
  }
  const freedom = reviews.length - byApplication.length;
  // Totals that all agree can leave a trace of a computer's fractions, far below any real difference.
  if (freedom <= 0 || left < 1e-6) return new Map(assessors.map((assessor) => [assessor, 0]));

  const { values, vectors } = eigen(link);
  const parts = vectors.map((vector) =>
    vector.reduce((sum, share, i) => sum + share * (pull[i] ?? 0), 0),
  );
  // Twice the negative restricted log likelihood, less what does not change with the ratio.
  const unlikely = (ratio: number) => {
    let rest = left;
    let logs = 0;
    values.forEach((value, k) => {
      const grown = 1 + ratio * Math.max(value, 0);
      rest -= ((parts[k] ?? 0) ** 2 * ratio) / grown;
      logs += Math.log(grown);
    });
    return freedom * Math.log(Math.max(rest, left * 1e-12)) + logs;
  };

  const ratio = lowest(unlikely);
  const shares = values.map(
    (value, k) => ((parts[k] ?? 0) * ratio) / (1 + ratio * Math.max(value, 0)),
  );
  return new Map(
    assessors.map((assessor, i) => [
      assessor,
      vectors.reduce((sum, vector, k) => sum + (vector[i] ?? 0) * (shares[k] ?? 0), 0),
    ]),
  );
}

/** The ratio, from 0 to LARGEST_RATIO, where `of` is lowest: a coarse look along it, then a close one. */
function lowest(of: (ratio: number) => number): number {
  const from = Math.log(1e-6);
  const step = (Math.log(LARGEST_RATIO) - from) / 200;
  let best = { ratio: 0, value: of(0), index: -1 };
  for (let index = 0; index <= 200; index++) {
    const ratio = Math.exp(from + index * step);
    const value = of(ratio);
    if (value < best.value - 1e-9) best = { ratio, value, index };
  }
  if (best.index === -1) return 0;
  const golden = (Math.sqrt(5) - 1) / 2;
  let low = from + (best.index - 1) * step;
  let high = from + Math.min(best.index + 1, 200) * step;
  for (let turn = 0; turn < 80; turn++) {
    const a = high - golden * (high - low);
    const b = low + golden * (high - low);
    if (of(Math.exp(a)) < of(Math.exp(b))) high = b;
    else low = a;
  }
  return Math.exp((low + high) / 2);
}

/** How many groups the assessors fall into, where sharing an application puts two in one group. */
function groupsOf(reviews: readonly GivenTotal[]): number {
  const parent = new Map<string, string>();
  const root = (assessor: string): string => {
    const above = parent.get(assessor) ?? assessor;
    return above === assessor ? assessor : root(above);
  };
  for (const group of grouped(reviews, (review) => review.application).values()) {
    const [first] = group;
    if (first === undefined) continue;
    for (const { assessor } of group) parent.set(root(assessor), root(first.assessor));
  }
  return new Set(reviews.map(({ assessor }) => root(assessor))).size;
}

/** How far each assessor's totals sit from the average of the others on the same applications. */
function gapsOf(reviews: readonly GivenTotal[]): Map<string, number> {
  const sums = new Map(
    [...grouped(reviews, (review) => review.application)].map(([application, all]) => [
      application,
      { of: all.reduce((sum, { total }) => sum + total, 0), count: all.length },
    ]),
  );
  return new Map(
    [...sharedOf(reviews)].map(([assessor, own]) => {
      const gaps = own.map(({ application, total }) => {
        const all = sums.get(application) ?? { of: total, count: 2 };
        return total - (all.of - total) / (all.count - 1);
      });
      return [assessor, Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)];
    }),
  );
}

/** What to take from each assessor's totals at one stage, and whether there is enough to go on. */
export function evenOut(
  reviews: readonly GivenTotal[],
  fewestShared: number = FEWEST_SHARED,
  fewestAssessors: number = FEWEST_ASSESSORS,
): Evened {
  const used = withEnough(reviews, fewestShared);
  const count = new Set(used.map(({ assessor }) => assessor)).size;
  const tooMany = count > MOST_ASSESSORS;
  const enough = count >= fewestAssessors && !tooMany;
  const lenient = enough ? leniencies(used) : new Map<string, number>();
  const shared = sharedOf(reviews);
  const gaps = gapsOf(reviews);
  const panels = [...grouped(reviews, (review) => review.application).values()].map((group) =>
    group
      .map(({ assessor }) => assessor)
      .sort()
      .join(' '),
  );
  return {
    enough,
    tooMany,
    assessors: [...grouped(reviews, (review) => review.assessor)]
      .map(([assessor, own]): AssessorPattern => {
        const adjustment = lenient.get(assessor);
        return {
          assessor,
          reviews: own.length,
          shared: shared.get(assessor)?.length ?? 0,
          gap: gaps.get(assessor) ?? null,
          // `+ 0` turns a rounded -0 into 0.
          adjustment: adjustment === undefined ? null : Math.round(adjustment) + 0,
        };
      })
      .sort((a, b) => a.assessor.localeCompare(b.assessor)),
    groups: enough ? groupsOf(used) : 0,
    sameForAll: panels.length > 0 && new Set(panels).size === 1,
  };
}
