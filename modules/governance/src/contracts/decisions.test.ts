// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { decisionApproves } from './decisions.ts';

describe('whether a decision approves what it is about', () => {
  it.each([
    'Approved',
    'Approved, but not before April',
    'Agreed',
    'Carried',
    'Agreed unanimously',
  ])('takes “%s” as approval', (outcome) => {
    expect(decisionApproves(outcome, null)).toBe(true);
  });

  it.each([
    'Not approved',
    'not agreed',
    'Agreed not to fund',
    'Deferred',
    'Deferred to March',
    'Noted',
    'Rejected',
    'Declined',
    'Refused',
    'No',
    'Withdrawn',
  ])('does not take “%s” as approval', (outcome) => {
    expect(decisionApproves(outcome, null)).toBe(false);
  });

  it('goes by the vote where the words and the count disagree, and leaves a tie to the chair', () => {
    expect(decisionApproves('Approved', { for: 1, against: 4 })).toBe(false);
    expect(decisionApproves('Approved', { for: 3, against: 3 })).toBe(true);
    expect(decisionApproves('Approved', { for: 0, against: 0 })).toBe(true);
  });
});
