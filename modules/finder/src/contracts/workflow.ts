// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approval Bid Manager ships (ADR 0038, ADR 0087): somebody other than
// whoever asked signs a bid off before it is sent. One approver is enough as
// shipped, and an organisation may ask for more. Whoever asked can never sign
// off their own bid. Which bids need it is the organisation's own setting.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const BID_WORKFLOW = 'finder.bid';
export const BID_STEP = 'sign_off';

export const bidWorkflow = defineWorkflow({
  key: BID_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'put_forward', label: 'Waiting to be signed off' },
    { id: 'signed_off', label: 'Signed off', terminal: true },
  ],
  initial: 'put_forward',
  transitions: [
    {
      from: 'put_forward',
      to: 'signed_off',
      label: 'Sign off bid',
      permission: 'finder.bids.sign_off',
      approval: BID_STEP,
    },
  ],
  approvalSteps: [
    {
      id: BID_STEP,
      label: 'Sign off a bid',
      approveLabel: 'Sign off bid',
      rejectLabel: 'Turn bid back',
      permission: 'finder.bids.sign_off',
      approvers: 1,
      minApprovers: 1,
      movesMoney: false,
    },
  ],
});
