// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { memberEventInputSchema } from './events.ts';
import { membershipMessages } from './messages.ts';

const event = {
  title: 'Winter lecture',
  kind: 'briefing',
  startsOn: '2027-02-03',
  endsOn: null,
  startsTime: '18:30',
  endsTime: '20:00',
  place: 'The hall',
  description: 'A lecture and a talk after it.',
  capacity: null,
  open: true,
  closesOn: null,
  priceMinor: 0,
  prices: [],
  joiningWords: '',
};

/** What the form is told about an event changed by `change`: each field and its message. */
const said = (change: object): [string, string][] => {
  const read = memberEventInputSchema.safeParse({ ...event, ...change });
  return read.success
    ? []
    : read.error.issues.map(({ path, message }) => [path.join('.'), message]);
};

describe('the times of an event (#729)', () => {
  it('takes an end after the start, a start alone, and no times at all', () => {
    expect(said({})).toEqual([]);
    expect(said({ endsTime: null })).toEqual([]);
    expect(said({ startsTime: null, endsTime: null })).toEqual([]);
  });

  it('refuses an end that is not after the start on the one day', () => {
    const refused = [['endsTime', membershipMessages.eventEndsTime]];
    expect(said({ endsTime: '17:00' })).toEqual(refused);
    expect(said({ endsTime: '18:30' })).toEqual(refused);
    expect(said({ endsOn: '2027-02-03', endsTime: '01:00' })).toEqual(refused);
  });

  it('takes an earlier time of day where the event ends on a later day', () => {
    expect(said({ endsOn: '2027-02-04', endsTime: '01:00' })).toEqual([]);
  });

  it('asks when it starts where only an end is given', () => {
    expect(said({ startsTime: null })).toEqual([
      ['startsTime', membershipMessages.eventStartsTime],
    ]);
  });
});
