// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, it } from 'vitest';

import { finderAuditActions } from '../contracts/index.ts';
import { finderSubjectRules } from './audit.ts';

it('gives every action a rule, and names a person only for somebody at a funder', () => {
  expect(Object.keys(finderSubjectRules).sort()).toEqual([...finderAuditActions].sort());
  for (const [action, rule] of Object.entries(finderSubjectRules)) {
    expect(rule, action).toHaveProperty(
      action.startsWith('finder.funder_contact.') ? 'subject' : 'none',
    );
  }
});
