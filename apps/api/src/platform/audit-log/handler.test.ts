// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { isStaff } from './handler.ts';

describe('who the audit log names as staff', () => {
  it.each([
    [['programme_manager'], true],
    [['custom_front_desk'], true],
    // On the team and on the board.
    [['programme_manager', 'trustee'], true],
    [['trustee'], false],
    [['applicant'], false],
    [['reviewer', 'applicant'], false],
    [['applicant', 'trustee'], false],
    [['a_role_long_gone'], false],
  ])('%j: %s', (roles, staff) => {
    expect(isStaff(roles)).toBe(staff);
  });
});
