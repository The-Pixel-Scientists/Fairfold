// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The two approvals Payments ships (ADR 0038, ADR 0041, ADR 0043, ADR 0052).
// Each needs two approvers as shipped. An organisation may raise that number
// in its own version, or lower it to one and no further: whoever asked can
// never approve their own request, so one approver still means two people.
// Who may approve is a permission, which an organisation gives to whichever
// of its roles it chooses.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const BANK_DETAILS_WORKFLOW = 'finance.bank_details';
export const BANK_DETAILS_STEP = 'approve_change';
export const PAYMENT_RUN_WORKFLOW = 'finance.payment_run';
export const PAYMENT_RUN_STEP = 'approve_run';

/** A change to a payee's bank details, entered by one member and approved by others. */
export const bankDetailsWorkflow = defineWorkflow({
  key: BANK_DETAILS_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'proposed', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'proposed',
  transitions: [
    {
      from: 'proposed',
      to: 'approved',
      label: 'Approve bank details',
      permission: 'finance.bank_details.approve',
      approval: BANK_DETAILS_STEP,
    },
  ],
  approvalSteps: [
    {
      id: BANK_DETAILS_STEP,
      label: 'Approve a change to bank details',
      approveLabel: 'Approve bank details',
      rejectLabel: 'Reject bank details',
      permission: 'finance.bank_details.approve',
      approvers: 2,
      minApprovers: 1,
      movesMoney: true,
    },
  ],
});

/** A payment run, made by one member and approved by others before its file is released. */
export const paymentRunWorkflow = defineWorkflow({
  key: PAYMENT_RUN_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'submitted', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'submitted',
  transitions: [
    {
      from: 'submitted',
      to: 'approved',
      label: 'Approve payment run',
      permission: 'finance.payment_runs.approve',
      approval: PAYMENT_RUN_STEP,
    },
  ],
  approvalSteps: [
    {
      id: PAYMENT_RUN_STEP,
      label: 'Approve a payment run',
      approveLabel: 'Approve payment run',
      rejectLabel: 'Reject payment run',
      permission: 'finance.payment_runs.approve',
      approvers: 2,
      minApprovers: 1,
      movesMoney: true,
    },
  ],
});

export const financeWorkflows = [bankDetailsWorkflow, paymentRunWorkflow] as const;
