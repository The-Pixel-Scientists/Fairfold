// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approval Volunteers ships (ADR 0038, ADR 0076). A member checks a
// volunteer's expense claim and asks for approval; another member approves
// it. One approver as shipped, which an organisation may raise in its own
// version. Whoever asked can never approve, so a claim always has two
// people's eyes on it besides the volunteer's.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const EXPENSE_WORKFLOW = 'volunteers.expense_claim';
export const EXPENSE_STEP = 'approve_claim';

export const expenseClaimWorkflow = defineWorkflow({
  key: EXPENSE_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'asked', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'asked',
  transitions: [
    {
      from: 'asked',
      to: 'approved',
      label: 'Approve claim',
      permission: 'volunteers.expenses.approve',
      approval: EXPENSE_STEP,
    },
  ],
  approvalSteps: [
    {
      id: EXPENSE_STEP,
      label: 'Approve a volunteer’s expense claim',
      approveLabel: 'Approve claim',
      rejectLabel: 'Refuse claim',
      permission: 'volunteers.expenses.approve',
      approvers: 1,
      minApprovers: 1,
      // It approves a payment someone makes outside Fairfold.
      movesMoney: true,
    },
  ],
});
