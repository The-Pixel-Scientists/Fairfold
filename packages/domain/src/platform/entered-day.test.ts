// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { enteredDay, isEnteredDay, isRestatedDay, restatedDay } from './entered-day.ts';
import { messages } from './messages.ts';

const said = (schema: ReturnType<typeof enteredDay>, value: unknown) => {
  const parsed = schema.safeParse(value);
  return parsed.success ? null : parsed.error.issues.map(({ message }) => message);
};

describe('a day somebody enters', () => {
  it('takes any day from 1900 to 2200', () => {
    const day = enteredDay();
    for (const value of ['1900-01-01', '2026-12-29', '2028-02-29', '2200-12-31']) {
      expect(said(day, value), value).toBeNull();
    }
  });

  it('refuses a year typed short or long, and a day that is no date, in the same words', () => {
    const day = enteredDay();
    for (const value of ['0026-12-29', '0000-01-01', '1899-12-31', '2201-01-01', '9999-12-31']) {
      expect(said(day, value), value).toEqual([messages.enterValidDate]);
    }
    for (const value of ['2026-02-30', '29/12/2026', '', null, 20261229]) {
      expect(said(day, value), String(value)).toEqual([messages.enterValidDate]);
    }
  });

  it('says what it is told to, and starts later where the column that keeps it does', () => {
    const day = enteredDay('Enter the day the money arrived.', '2000-01-01');
    expect(said(day, '1999-12-31')).toEqual(['Enter the day the money arrived.']);
    expect(said(day, '2000-01-01')).toBeNull();
    expect(said(day, 'soon')).toEqual(['Enter the day the money arrived.']);
  });

  it('takes any date where a row restates what is stored, and says which schemas those are', () => {
    const day = restatedDay('Enter the date the payment is due.');
    expect(day.safeParse('0026-04-01').success).toBe(true);
    expect(day.safeParse('soon').error?.issues.map(({ message }) => message)).toEqual([
      'Enter the date the payment is due.',
    ]);
    expect(isRestatedDay(day)).toBe(true);
    expect(isRestatedDay(enteredDay())).toBe(false);
    expect(isRestatedDay(undefined)).toBe(false);
    // The handler holds a new or changed day to the same range.
    expect(
      ['1899-12-31', '1900-01-01', '2200-12-31', '2201-01-01'].map((value) => isEnteredDay(value)),
    ).toEqual([false, true, true, false]);
    expect(isEnteredDay('1999-12-31', '2000-01-01')).toBe(false);
  });
});
