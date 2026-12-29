// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { decisionTimes, type DecisionTiming } from './decision-times.ts';

const NOW = new Date('2027-06-01T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const sentAt = new Date('2027-01-01T12:00:00.000Z');
const after = (days: number) => new Date(sentAt.getTime() + days * DAY);

const decidedIn = (days: number, toldIn: number | null = null): DecisionTiming => ({
  sentAt,
  decidedAt: after(days),
  toldAt: toldIn === null ? null : after(toldIn),
});
const waiting: DecisionTiming = { sentAt: after(100), decidedAt: null, toldAt: null };

describe('how long decisions take', () => {
  it('takes the middle, so one slow decision does not speak for the rest', () => {
    const times = decisionTimes([decidedIn(10, 12), decidedIn(300), decidedIn(20, 30)], NOW);
    expect(times).toMatchObject({
      decided: 3,
      medianDays: 20,
      longestDays: 300,
      told: 2,
      toldMedianDays: 21,
      waiting: 0,
      longestWaitDays: null,
      // Too few for nine in ten to mean anything.
      mostDays: null,
    });
  });

  it('says how long nine in ten took, once there are ten', () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 200].map((days) => decidedIn(days));
    expect(decisionTimes(ten, NOW)).toMatchObject({ mostDays: 9, medianDays: 6 });
  });

  it('counts those waiting apart, by how long they have waited so far', () => {
    expect(decisionTimes([decidedIn(5), waiting], NOW)).toMatchObject({
      decided: 1,
      waiting: 1,
      longestWaitDays: 51,
    });
  });

  it('puts each decision in one band, and leaves out one recorded before it was sent', () => {
    const { bands, decided } = decisionTimes(
      [decidedIn(0), decidedIn(28), decidedIn(29), decidedIn(182), decidedIn(183), decidedIn(-4)],
      NOW,
    );
    expect(decided).toBe(5);
    expect(bands).toEqual([
      { weeks: 2, decided: 1 },
      { weeks: 4, decided: 1 },
      { weeks: 8, decided: 1 },
      { weeks: 12, decided: 0 },
      { weeks: 16, decided: 0 },
      { weeks: 26, decided: 1 },
      { weeks: null, decided: 1 },
    ]);
  });

  it('is empty for a round with nothing sent', () => {
    expect(decisionTimes([], NOW)).toMatchObject({
      decided: 0,
      medianDays: null,
      longestDays: null,
      waiting: 0,
    });
  });
});
