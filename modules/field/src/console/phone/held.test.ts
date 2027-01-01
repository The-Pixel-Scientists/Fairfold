// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { FieldDefinition, Packet } from '../../contracts/index.ts';
import {
  askedFields,
  badDates,
  daysNotCome,
  hasWork,
  missing,
  newHeld,
  sendBody,
  withAnswer,
} from './held.ts';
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

  it('asks for the day a visit was made once it has been, and takes none after today (#1204)', () => {
    const made = field('made', { kind: 'choice' });
    const madeOn = field('madeOn', {
      kind: 'date',
      askedWhen: { fieldId: 'made', value: 'yes' },
      past: true,
    });
    const booked = field('visitedOn', {
      kind: 'date',
      required: true,
      askedWhen: { fieldId: 'made', value: 'no' },
    });
    const taken = newHeld({
      fields: [made, madeOn, booked],
      answers: { made: 'no', madeOn: '', visitedOn: '2027-01-09' },
      takenOutAt: '2027-01-01T09:00:00.000Z',
    } as unknown as Packet);
    const now = Date.parse('2027-01-01T12:00:00.000Z');
    expect(askedFields(taken)).toEqual([made, booked]);
    expect(daysNotCome(taken, now)).toEqual([]);

    const yes = withAnswer(taken, made, 'yes');
    expect(askedFields(yes)).toEqual([made, madeOn]);
    expect(daysNotCome(yes, now)).toEqual([madeOn]);
    expect(daysNotCome(withAnswer(yes, madeOn, '2027-01-09'), now)).toEqual([madeOn]);
    const dated = withAnswer(yes, madeOn, '2027-01-01');
    expect(daysNotCome(dated, now)).toEqual([]);
    expect(sendBody(dated, 'id', 'then').answers).toEqual({ made: 'yes', madeOn: '2027-01-01' });
    // A phone set to a year long gone still takes the day, and the server checks it.
    expect(daysNotCome(dated, Date.parse('1999-01-01T12:00:00.000Z'))).toEqual([]);

    // Answered by mistake: with the visit not made after all, its day is not sent.
    const undone = withAnswer(dated, made, 'no');
    expect(hasWork(undone)).toBe(false);
    expect(sendBody(undone, 'id', 'then').answers).toEqual({});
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
