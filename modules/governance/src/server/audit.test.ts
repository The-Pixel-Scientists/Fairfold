// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every governance audit action says why it carries no subject (ADR 0027).
// A new action fails here until someone decides whether it has one.

import { expect, it } from 'vitest';

import { governanceAuditActions } from '../contracts/index.ts';
import { governanceSubjectRules } from './audit.ts';

it('each governance audit action gives a reason for having no subject, and no other is listed', () => {
  expect(Object.keys(governanceSubjectRules).sort()).toEqual([...governanceAuditActions].sort());
  for (const rule of Object.values(governanceSubjectRules)) {
    expect(rule.none.length).toBeGreaterThan(0);
  }
});
