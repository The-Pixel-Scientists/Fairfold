// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every governance audit action either finds its subject or says why it
// has none (ADR 0027). A new action fails here until someone decides which.

import { expect, it } from 'vitest';

import { governanceAuditActions } from '../contracts/index.ts';
import { governanceSubjectRules } from './audit.ts';

it('each governance audit action has a rule, and no other is listed', () => {
  expect(Object.keys(governanceSubjectRules).sort()).toEqual([...governanceAuditActions].sort());
  for (const rule of Object.values(governanceSubjectRules)) {
    if ('none' in rule) expect(rule.none.length).toBeGreaterThan(0);
  }
});

it("only a seat, an interest and its confirmation, an answer to a proposal, a comment, and access to the trustees' pages are about a person", () => {
  const about = Object.entries(governanceSubjectRules)
    .filter(([, rule]) => 'subject' in rule)
    .map(([action]) => action.split('.')[1]);
  expect([...new Set(about)].sort()).toEqual([
    'board_member',
    'declared_interest',
    'interest_confirmation',
    'meeting_comment',
    'proposal_answer',
    'proposal_comment',
    'trustee_access',
  ]);
});
