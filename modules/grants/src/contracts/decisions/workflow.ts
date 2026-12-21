// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approval an award goes through when the organisation's delegated
// authority asks for one (#334, ADR 0038, ADR 0053). Governance's `award`
// rules say who may approve an amount and how many of them it takes; the
// request keeps that authority, so only its holders decide it, in the
// approvals inbox. Whoever recorded the award never approves it. The step's
// own count applies only where no rule sets one.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const AWARD_WORKFLOW = 'grants.award_decision';
export const AWARD_STEP = 'approve_award';

/** An award recorded by one member and approved by those who hold the authority for its amount. */
export const awardWorkflow = defineWorkflow({
  key: AWARD_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'recorded', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'recorded',
  transitions: [
    {
      from: 'recorded',
      to: 'approved',
      label: 'Approve award',
      permission: 'grants.decisions.release',
      approval: AWARD_STEP,
    },
  ],
  approvalSteps: [
    {
      id: AWARD_STEP,
      label: 'Approve an award',
      approveLabel: 'Approve award',
      rejectLabel: 'Reject award',
      permission: 'grants.decisions.release',
      approvers: 1,
      movesMoney: true,
    },
  ],
});
