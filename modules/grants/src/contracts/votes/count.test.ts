// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { countBallots } from './count.ts';

const [garden, hall, kitchen] = ['garden', 'hall', 'kitchen'];
const options = [garden, hall, kitchen];

describe('countBallots', () => {
  it('scores one for each ballot that names an option, highest first', () => {
    const counted = countBallots({ kind: 'several', maxChoices: 2 }, options, [
      [hall],
      [hall, kitchen],
      [kitchen, hall],
    ]);
    expect(counted).toEqual([
      { optionId: hall, votes: 3, score: 3, place: 1, tied: false },
      { optionId: kitchen, votes: 2, score: 2, place: 2, tied: false },
      { optionId: garden, votes: 0, score: 0, place: 3, tied: false },
    ]);
  });

  it('scores a ranked ballot by place, the most for a first choice however many are ranked', () => {
    const counted = countBallots({ kind: 'ranked', maxChoices: 3 }, options, [
      [garden, hall, kitchen],
      [kitchen, hall],
      [kitchen],
    ]);
    expect(counted.map(({ optionId, votes, score }) => [optionId, votes, score])).toEqual([
      [kitchen, 3, 7],
      [hall, 2, 4],
      [garden, 1, 3],
    ]);
  });

  it('shares a place between equal scores, says they tie, and skips the next place', () => {
    const counted = countBallots({ kind: 'one', maxChoices: null }, options, [
      [garden],
      [kitchen],
      [garden],
      [kitchen],
      [hall],
    ]);
    expect(counted.map(({ optionId, place, tied }) => [optionId, place, tied])).toEqual([
      [garden, 1, true],
      [kitchen, 1, true],
      [hall, 3, false],
    ]);
  });

  it('counts no ballots as a tie at nothing', () => {
    expect(
      countBallots({ kind: 'budget', maxChoices: null }, options, []).map(({ place }) => place),
    ).toEqual([1, 1, 1]);
  });

  it('refuses a ballot that names something else', () => {
    expect(() => countBallots({ kind: 'one', maxChoices: null }, options, [['pool']])).toThrow(
      'not in the vote',
    );
  });
});
