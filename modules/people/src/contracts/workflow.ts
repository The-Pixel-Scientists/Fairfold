// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The approval Recruitment ships (ADR 0038, ADR 0077): whether to recruit at
// all. A member writes the vacancy and why it is needed, and asks; another
// approves it. One approver as shipped, which an organisation may raise in
// its own version. An organisation that wants no approval switches it off in
// the tool's settings.

import { defineWorkflow } from '@pixel-scientists/domain/workflow';

export const VACANCY_WORKFLOW = 'people.vacancy';
export const VACANCY_STEP = 'approve_vacancy';

export const vacancyWorkflow = defineWorkflow({
  key: VACANCY_WORKFLOW,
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
      label: 'Approve vacancy',
      permission: 'people.vacancies.approve',
      approval: VACANCY_STEP,
    },
  ],
  approvalSteps: [
    {
      id: VACANCY_STEP,
      label: 'Approve recruiting for a post',
      approveLabel: 'Approve vacancy',
      rejectLabel: 'Do not approve',
      permission: 'people.vacancies.approve',
      approvers: 1,
      minApprovers: 1,
      movesMoney: false,
    },
  ],
});
