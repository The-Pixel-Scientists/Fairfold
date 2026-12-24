// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { endedIn } from './figures.ts';

const term = (member: string, grade: string, from: string, until: string | null) => ({
  id: `${member}-${from}`,
  member_id: member,
  grade_id: grade,
  from,
  until,
  ended_on: null,
});

describe('endedIn', () => {
  const terms = [
    // Moved from Student to Full part way through a year.
    term('a', 'student', '2026-01-01', '2026-06-30'),
    term('a', 'full', '2026-07-01', '2026-12-31'),
    // Renewed as a student.
    term('b', 'student', '2025-09-01', '2026-08-31'),
    term('b', 'student', '2026-09-01', '2027-08-31'),
    // Did not renew.
    term('c', 'student', '2025-10-01', '2026-09-30'),
  ];
  const year = ['2026-01-01', '2026-12-30'] as const;

  it('does not count a change of grade as an ending', () => {
    expect(endedIn(terms, ...year)).toEqual({ ended: 2, renewed: 1 });
  });

  it('nor when only the grade they left is counted', () => {
    expect(endedIn(terms, ...year, 'student')).toEqual({ ended: 2, renewed: 1 });
    expect(endedIn(terms, ...year, 'full')).toEqual({ ended: 0, renewed: 0 });
  });
});
