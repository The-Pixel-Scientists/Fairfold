// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { leavingFigures } from './platform.ts';

const month = {
  referred: 12,
  opened: 5,
  closed: 0,
  declined: 0,
  waiting: 7,
  open: 30,
  waited: 5,
  wait_days: '9.5',
};

describe('the figures that leave for the warehouse', () => {
  it('are themselves when every one is about nobody or at least five people', () => {
    expect(leavingFigures(month)).toEqual({
      referred: 12,
      opened: 5,
      closed: 0,
      declined: 0,
      waiting: 7,
      open: 30,
      wait_days: 9.5,
      withheld: false,
    });
  });

  it('leave out a number from 1 to 4, and say so', () => {
    expect(leavingFigures({ ...month, closed: 1 })).toMatchObject({ closed: null, withheld: true });
  });

  it('leave out the usual wait when it is of fewer than five, however many were opened again', () => {
    expect(leavingFigures({ ...month, waited: 1 })).toMatchObject({ opened: 5, wait_days: null });
  });
});
