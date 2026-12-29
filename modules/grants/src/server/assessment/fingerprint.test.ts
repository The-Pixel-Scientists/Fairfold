// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { Criterion } from '../../contracts/index.ts';
import { rubricMark } from './fingerprint.ts';

const criterion: Criterion = {
  id: '00000000-0000-4000-8000-000000000001',
  label: 'Need',
  guidance: '',
  weight: 2,
  scaleMin: 1,
  scaleMax: 3,
  scoreWords: ['Weak', 'Good', 'Strong'],
};
const question = {
  id: '00000000-0000-4000-8000-000000000002',
  label: 'What would you ask?',
  guidance: '',
  required: false,
};

describe('the mark of a rubric', () => {
  it('is the same for the same rubric', () => {
    const mark = rubricMark([criterion], [question]);
    expect(mark).toMatch(/^[0-9a-f]{16}$/);
    expect(rubricMark([{ ...criterion }], [{ ...question }])).toBe(mark);
  });

  it('differs when anything a reviewer reads does', () => {
    const marks = [
      rubricMark([criterion], [question]),
      rubricMark([criterion], []),
      rubricMark([], [question]),
      rubricMark([{ ...criterion, label: 'Needs' }], [question]),
      rubricMark([{ ...criterion, weight: 3 }], [question]),
      rubricMark([{ ...criterion, scaleMin: 0 }], [question]),
      rubricMark([{ ...criterion, scoreWords: ['Weak', 'Strong', 'Good'] }], [question]),
      rubricMark([criterion], [{ ...question, required: true }]),
    ];
    expect(new Set(marks).size).toBe(marks.length);
  });
});
