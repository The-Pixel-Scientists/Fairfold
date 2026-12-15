// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { dayIn, daysFrom, stagesReached } from './dashboards.ts';

describe('round dashboard figures', () => {
  it('counts an application at every stage up to the furthest it has reached', () => {
    const stages = [
      { id: 'review', name: 'Review', position: 2 },
      { id: 'intake', name: 'Intake', position: 1 },
      { id: 'panel', name: 'Panel', position: 3 },
    ];
    const sent = [
      { id: 'a', stage_id: 'intake' },
      // Moved to panel and back to review: it still reached the panel.
      { id: 'b', stage_id: 'review' },
      { id: 'c', stage_id: null },
    ];
    const moves = [
      { application_id: 'b', to_stage_id: 'panel' },
      // A draft that never went out is not counted.
      { application_id: 'z', to_stage_id: 'panel' },
    ];
    expect(stagesReached(stages, sent, moves)).toEqual([
      { id: 'intake', name: 'Intake', reached: 2 },
      { id: 'review', name: 'Review', reached: 1 },
      { id: 'panel', name: 'Panel', reached: 1 },
    ]);
  });

  it('lists every day of a round, and the day an instant falls on where the round is', () => {
    expect(daysFrom('2027-02-27', '2027-03-02')).toEqual([
      '2027-02-27',
      '2027-02-28',
      '2027-03-01',
      '2027-03-02',
    ]);
    expect(daysFrom('2027-03-02', '2027-03-01')).toEqual([]);
    expect(daysFrom('2020-01-01', '2030-01-01', 5)).toHaveLength(5);
    // 11pm in London on the last day of British Summer Time is already the next day in Tokyo.
    const instant = new Date('2027-10-30T22:30:00Z');
    expect(dayIn(instant, 'Europe/London')).toBe('2027-10-30');
    expect(dayIn(instant, 'Asia/Tokyo')).toBe('2027-10-31');
  });
});
