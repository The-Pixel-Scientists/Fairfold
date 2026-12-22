// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Counting a community vote (#119, ADR 0068): one published function, so
// anybody can check a count from the same ballots.
//
// - One, several or a shared budget: an option scores one for each ballot
//   that names it.
// - Ranked: a first choice scores the most a ballot may rank, a second one
//   fewer, and so on, whether or not the voter used every place.
// - Equal scores share a place and are a tie. People break it, never this.

export const voteKinds = {
  one: 'Choose one',
  several: 'Choose several',
  ranked: 'Put in order',
  budget: 'Share out a budget',
} as const;
export type VoteKind = keyof typeof voteKinds;

export interface CountedOption {
  readonly optionId: string;
  /** Ballots that name this option anywhere. */
  readonly votes: number;
  /** What it is placed by: points on a ranked ballot, and the votes on any other. */
  readonly score: number;
  /** 1 for the highest score. Options with the same score share a place. */
  readonly place: number;
  readonly tied: boolean;
}

/** The totals, highest first; a tie keeps the order of the ballot paper. */
export function countBallots(
  vote: { readonly kind: VoteKind; readonly maxChoices: number | null },
  optionIds: readonly string[],
  ballots: Iterable<readonly string[]>,
): CountedOption[] {
  const totals = new Map(optionIds.map((id) => [id, { votes: 0, score: 0 }]));
  const most = vote.maxChoices ?? optionIds.length;
  for (const ballot of ballots) {
    for (const [index, id] of ballot.entries()) {
      const total = totals.get(id);
      if (total === undefined) throw new Error('A ballot names an option that is not in the vote.');
      total.votes += 1;
      total.score += vote.kind === 'ranked' ? most - index : 1;
    }
  }
  const scores = [...totals.values()].map(({ score }) => score);
  return [...totals]
    .map(([optionId, { votes, score }]) => ({
      optionId,
      votes,
      score,
      place: 1 + scores.filter((other) => other > score).length,
      tied: scores.filter((other) => other === score).length > 1,
    }))
    .sort((a, b) => a.place - b.place);
}

/**
 * The options passed over: not going forward while one placed below them
 * does. Each needs a reason, since it departs from the count.
 */
export function passedOver(
  results: readonly Pick<CountedOption, 'optionId' | 'place'>[],
  forward: ReadonlySet<string>,
): string[] {
  const last = Math.max(
    0,
    ...results.filter(({ optionId }) => forward.has(optionId)).map(({ place }) => place),
  );
  return results
    .filter(({ optionId, place }) => !forward.has(optionId) && place < last)
    .map(({ optionId }) => optionId);
}

/** Below this, a count can show how somebody voted, so the console says so. */
export const FEW_BALLOTS = 10;
