// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { riskLevel, verdictOf } from './verdict.ts';

const questions = ['q_a', 'q_b', 'q_c'];
const risk = (likelihood: string, severity: string, mitigation = '') => ({
  likelihood,
  severity,
  mitigation,
});

describe('what a DPIA says so far', () => {
  it('scores a risk as the ICO sample does', () => {
    expect(riskLevel('remote', 'minimal')).toBe('low');
    expect(riskLevel('remote', 'significant')).toBe('low');
    expect(riskLevel('possible', 'significant')).toBe('medium');
    expect(riskLevel('remote', 'severe')).toBe('medium');
    expect(riskLevel('possible', 'severe')).toBe('high');
    expect(riskLevel('probable', 'significant')).toBe('high');
  });

  it('says what is missing, then what the answers mean, most pressing first', () => {
    const verdict = verdictOf(
      {
        screening: { q_a: 'yes', q_b: 'unsure' },
        risks: [risk('possible', 'severe'), risk('remote', 'minimal', 'Shred it.')],
        dpoAdvice: '',
      },
      questions,
      'ICO',
    );
    expect(verdict.screening).toEqual({ yes: 1, unsure: 1, unanswered: 1 });
    expect(verdict.levels).toEqual({ low: 1, medium: 0, high: 1 });
    expect(verdict.says).toEqual([
      '1 screening question has no answer yet.',
      '1 screening answer is Not sure. Settle it with your data protection officer.',
      'The processing is likely to be high risk to people (1 screening answer Yes), so a DPIA is required before it starts.',
      '1 high risk says nothing about how it will be reduced.',
      'If a risk stays high after the steps you take, you must consult the ICO before the processing starts (GDPR, Article 36).',
      'Your data protection officer’s advice is not recorded yet.',
    ]);
  });

  it('says when nothing points to high risk', () => {
    const verdict = verdictOf(
      {
        screening: { q_a: 'no', q_b: 'no', q_c: 'no' },
        risks: [risk('remote', 'significant', 'Train staff.')],
        dpoAdvice: 'Fine as it is.',
      },
      questions,
      'ICO',
    );
    expect(verdict.says).toEqual([
      'No screening answer points to high risk. Keeping this DPIA is still good practice.',
    ]);
  });
});
