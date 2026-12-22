// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approvals Payments ships (ADR 0038, ADR 0041, ADR 0043, ADR 0052, ADR
// 0073). Bank details and payment runs need two approvers as shipped, and
// writing off money owed needs one. An organisation may raise that number
// in its own version, or lower it to one and no further: whoever asked can
// never approve their own request, so one approver still means two people.
// Who may approve is a permission, which an organisation gives to whichever
// of its roles it chooses.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const BANK_DETAILS_WORKFLOW = 'finance.bank_details';
export const BANK_DETAILS_STEP = 'approve_change';
export const PAYMENT_RUN_WORKFLOW = 'finance.payment_run';
export const PAYMENT_RUN_STEP = 'approve_run';
export const WRITE_OFF_WORKFLOW = 'finance.owed_write_off';
export const WRITE_OFF_STEP = 'approve_write_off';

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

/** Giving up money owed, asked for by one member and approved by another. */
export const writeOffWorkflow = defineWorkflow({
  key: WRITE_OFF_WORKFLOW,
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
      label: 'Approve write-off',
      permission: 'finance.write_offs.approve',
      approval: WRITE_OFF_STEP,
    },
  ],
  approvalSteps: [
    {
      id: WRITE_OFF_STEP,
      label: 'Approve writing off money owed',
      approveLabel: 'Approve write-off',
      rejectLabel: 'Reject write-off',
      permission: 'finance.write_offs.approve',
      approvers: 1,
      movesMoney: true,
    },
  ],
});

export const financeWorkflows = [
  bankDetailsWorkflow,
  paymentRunWorkflow,
  writeOffWorkflow,
] as const;
