// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approval Membership ships (ADR 0038, ADR 0078): whether to accept
// someone. An organisation that wants two people to agree switches it on in
// the tool's settings: one member of staff checks the application and asks,
// and another decides. One approver as shipped, which an organisation may
// raise in its own version.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const APPLICATION_WORKFLOW = 'membership.application';
export const APPLICATION_STEP = 'approve_member';

export const applicationWorkflow = defineWorkflow({
  key: APPLICATION_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'asked', label: 'Waiting for approval' },
    { id: 'accepted', label: 'Accepted', terminal: true },
  ],
  initial: 'asked',
  transitions: [
    {
      from: 'asked',
      to: 'accepted',
      label: 'Accept',
      permission: 'membership.applications.decide',
      approval: APPLICATION_STEP,
    },
  ],
  approvalSteps: [
    {
      id: APPLICATION_STEP,
      label: 'Approve a membership application',
      approveLabel: 'Accept',
      rejectLabel: 'Do not accept',
      permission: 'membership.applications.decide',
      approvers: 1,
      minApprovers: 1,
      movesMoney: false,
    },
  ],
});
