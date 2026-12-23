// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { FieldDefinition, Packet } from '../../contracts/index.ts';
import { badDates, hasWork, missing, newHeld, sendBody, withAnswer } from './held.ts';
import { fitted } from './redraw.ts';
import { passcodeProblem } from './vault.ts';

const field = (id: string, change: Partial<FieldDefinition>): FieldDefinition => ({
  id,
  label: id,
  help: '',
  kind: 'line',
  required: false,
  maxLength: 100,
  options: [],
  ...change,
});
const visitedOn = field('visitedOn', { kind: 'date', required: true });
const followUps = field('followUps', { kind: 'additions' });
const held = newHeld({
  fields: [visitedOn, followUps],
  answers: { visitedOn: '2027-03-02' },
} as unknown as Packet);

describe('a record on a phone', () => {
  it('has no change once an answer is put back', () => {
    const changed = withAnswer(held, visitedOn, '2027-03-03');
    expect(hasWork(changed)).toBe(true);
    expect(hasWork(withAnswer(changed, visitedOn, '2027-03-02'))).toBe(false);
    expect(hasWork(withAnswer(held, followUps, ['', ' ']))).toBe(false);
  });

  it('knows a missing answer and a date that is not one', () => {
    expect(missing(withAnswer(held, visitedOn, ''))).toEqual([visitedOn]);
    expect(badDates(withAnswer(held, visitedOn, '2027-02-30'))).toEqual([visitedOn]);
    expect(badDates(withAnswer(held, visitedOn, '2027-02-28'))).toEqual([]);
  });

  it('leaves empty lines out of what it sends', () => {
    const body = sendBody(withAnswer(held, followUps, ['Fix the ramp', '']), 'id', 'then');
    expect(body.answers).toEqual({ followUps: ['Fix the ramp'] });
  });
});

describe('a passcode', () => {
  it.each(['short', '12345678', '1234 5678 90'])('refuses %s', (passcode) => {
    expect(passcodeProblem(passcode)).not.toBeNull();
  });
  it('takes a phrase', () => {
    expect(passcodeProblem('heron 42 otter')).toBeNull();
  });
});

it('draws a photo no larger than asked, and never larger than it was', () => {
  expect(fitted(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
  expect(fitted(300, 200, 2000)).toEqual({ width: 300, height: 200 });
});
