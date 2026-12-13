// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approval a variation of an award goes through (ADR 0038). One approver
// as shipped, besides whoever asked, who never approves their own request.
// An organisation may ask for more in its own version. Who may approve is a
// permission, which an organisation gives to whichever of its roles it
// chooses.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const VARIATION_WORKFLOW = 'grants.variation';
export const VARIATION_STEP = 'approve_variation';

/** A change to an agreed award, asked for by one member and approved by another. */
export const variationWorkflow = defineWorkflow({
  key: VARIATION_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'requested', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'requested',
  transitions: [
    {
      from: 'requested',
      to: 'approved',
      label: 'Approve variation',
      permission: 'grants.variations.approve',
      approval: VARIATION_STEP,
    },
  ],
  approvalSteps: [
    {
      id: VARIATION_STEP,
      label: 'Approve a variation of an award',
      approveLabel: 'Approve variation',
      rejectLabel: 'Reject variation',
      permission: 'grants.variations.approve',
      approvers: 1,
      movesMoney: true,
    },
  ],
});

export const grantsWorkflows = [variationWorkflow] as const;
