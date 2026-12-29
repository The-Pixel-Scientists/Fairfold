// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { ENOUGH_TO_COUNT, ENOUGH_UNSENT, latelyOf } from '../../contracts/index.ts';
import {
  closesWords,
  countedWords,
  daysLeft,
  latelyIn,
  latelyWords,
  nearestWords,
  type RoundUnderWay,
} from './under-way.ts';

const NOW = new Date('2027-02-01T09:00:00.000Z');

const round = (change: Partial<RoundUnderWay> = {}): RoundUnderWay => ({
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Spring 2027',
  programme: { id: '00000000-0000-4000-8000-000000000002', title: 'Community Fund' },
  closesAt: '2027-02-04T17:00:00.000Z',
  timezone: 'Europe/London',
  unsent: 34,
  startedLately: 3,
  changedLately: 6,
  sent: 20,
  sentLately: 5,
  ...change,
});

describe('applications under way, in words', () => {
  it("counts the days left by the round's own clock", () => {
    expect(daysLeft(round(), NOW)).toBe(3);
    // Already the 2nd in Auckland, and the round closes there on the 5th.
    const auckland = round({ timezone: 'Pacific/Auckland' });
    expect(daysLeft(auckland, new Date('2027-02-01T12:00:00.000Z'))).toBe(3);
    expect([0, 1, 12].map(closesWords)).toEqual(['today', 'tomorrow', 'in 12 days']);
  });

  it("leaves a round too small to say out of this week's figures", () => {
    const small = round({ unsent: 2, startedLately: null, changedLately: null });
    expect(latelyWords(small.changedLately)).toBe('Too few to say');
    expect(latelyIn([round(), small, round({ unsent: 0, startedLately: 0 })])).toEqual({
      unsent: 34,
      started: 3,
      changed: 6,
    });
    expect(latelyIn([small])).toBeNull();
    const rough = round({ unsent: 9, startedLately: 'few', changedLately: 'most' });
    expect([rough.startedLately, rough.changedLately].map(latelyWords)).toEqual([
      'Few or none',
      'Most or all',
    ]);
    expect(latelyIn([rough])).toBeNull();
    expect(latelyIn([round(), rough])?.unsent).toBe(34);
    expect(countedWords([round(), rough])).toBe(', in rounds with 20 or more');
    expect(countedWords([round()])).toBe('');
  });

  it('never says that all or none of a small round has stalled', () => {
    for (let unsent = ENOUGH_UNSENT; unsent < ENOUGH_TO_COUNT; unsent += 1) {
      const said = Array.from({ length: unsent + 1 }, (_, figure) => latelyOf(figure, unsent));
      expect(said[0]).toBe('few');
      expect(said[1]).toBe('few');
      expect(said[unsent - 1]).toBe('most');
      expect(said[unsent]).toBe('most');
      expect(said.filter((each) => each === 'some').length).toBeGreaterThan(1);
    }
    expect(latelyOf(0, ENOUGH_UNSENT - 1)).toBeNull();
    expect(latelyOf(6, ENOUGH_TO_COUNT)).toBe(6);
    expect(latelyOf(0, 0)).toBe(0);
  });

  it('points at the round closing soonest with some still to send', () => {
    const later = round({ title: 'Summer 2027', closesAt: '2027-06-01T17:00:00.000Z', unsent: 1 });
    expect(nearestWords([round({ unsent: 0 }), later], NOW)).toBe(
      '1 application is being written, and no round with any closes in the next 14 days.',
    );
    expect(nearestWords([round(), later], NOW)).toBe(
      'Community Fund, Spring 2027 closes in 3 days with 34 still to be sent.',
    );
    expect(nearestWords([round({ unsent: 0 })], NOW)).toBe(
      'Nobody has an application waiting to be sent.',
    );
  });
});
