// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words for each approval step the tools ship, so the inbox and a
// request's page say "Approve a change to bank details" rather than the
// step's id. A request names its step by id alone; a step no tool here
// ships reads as its id in words.

import { purchaseWorkflow } from '@pixel-scientists/dca/contracts';
import type {
  ApprovalRequest,
  ApprovalStep,
  WorkflowDefinition,
} from '@pixel-scientists/domain/workflow';
import {
  bankDetailsWorkflow,
  paymentRunWorkflow,
  writeOffWorkflow,
} from '@pixel-scientists/finance/contracts';
import { bidWorkflow } from '@pixel-scientists/finder/contracts';
import { budgetMoveWorkflow } from '@pixel-scientists/funds/contracts';
import {
  awardWorkflow,
  programmeCaseWorkflow,
  stageMoveWorkflow,
  variationWorkflow,
} from '@pixel-scientists/grants/contracts';
import { applicationWorkflow } from '@pixel-scientists/membership/contracts';
import { vacancyWorkflow } from '@pixel-scientists/people/contracts';
import { stepLabel } from '@pixel-scientists/ui';
import { expenseClaimWorkflow } from '@pixel-scientists/volunteers/contracts';

const shipped: readonly Pick<WorkflowDefinition, 'key' | 'approvalSteps'>[] = [
  applicationWorkflow,
  awardWorkflow,
  bankDetailsWorkflow,
  budgetMoveWorkflow,
  bidWorkflow,
  expenseClaimWorkflow,
  paymentRunWorkflow,
  programmeCaseWorkflow,
  purchaseWorkflow,
  stageMoveWorkflow,
  vacancyWorkflow,
  variationWorkflow,
  writeOffWorkflow,
];

const steps = new Map(
  shipped.flatMap(({ key, approvalSteps }) =>
    approvalSteps.map((step) => [`${key}/${step.id}`, step] as const),
  ),
);

/** The shipped step a request is for, where a tool here ships it. */
export function shippedStep(
  request: Pick<ApprovalRequest, 'definitionKey' | 'stepId'>,
): ApprovalStep | undefined {
  return steps.get(`${request.definitionKey}/${request.stepId}`);
}

/** What the request asks for, in the step's own words where they are known. */
export function requestLabel(request: Pick<ApprovalRequest, 'definitionKey' | 'stepId'>): string {
  return shippedStep(request)?.label ?? stepLabel(request);
}

/** Where a request's subject lives, for the link that shows what is being approved. */
export interface SubjectPage {
  readonly to: string;
  readonly label: string;
  /**
   * The permission that opens the page, where one alone does. An approver
   * without it is told the page is not theirs to open, not sent to a refusal.
   */
  readonly needs?: string;
  /**
   * Why the request is decided there and not here, where deciding also does
   * the tool's part. Deciding here would record the decision alone.
   */
  readonly decidedThere?: string;
}

// Most workflows are decided in their own tool, whose route also does the
// tool's part, so the platform's decide route refuses those requests (ADR
// 0038) and each one sends the approver to the tool. An award is approved
// here: approving is all there is to it (#334).
const subjectPages: Readonly<Record<string, (subjectId: string) => SubjectPage>> = {
  [applicationWorkflow.key]: (id) => ({
    to: `/membership/applications/${id}`,
    label: 'Open the membership application',
    needs: 'membership.records.read',
    decidedThere:
      'Accept or turn down the application on its own page in Membership, which makes them a member once it is approved.',
  }),
  [awardWorkflow.key]: (id) => ({
    to: `/submissions/${id}`,
    label: 'Open the application',
    needs: 'grants.applications.read',
  }),
  // A bank details request names the version, not the payee, so it opens
  // the payees with a change under way.
  [bankDetailsWorkflow.key]: () => ({
    to: '/payments/payees?change=yes',
    label: 'Open payees with a change under way',
    decidedThere:
      'Each approver records how they checked new bank details, so approve or reject this on the payee’s page in Payments.',
  }),
  [budgetMoveWorkflow.key]: (id) => ({
    to: `/funds/moves/${id}`,
    label: 'Open the move',
    decidedThere:
      'Approve or reject this on the move’s page in Fund Accounting, which changes both budgets once it is approved.',
  }),
  [bidWorkflow.key]: (id) => ({
    to: `/bid-manager/bids/${id}`,
    label: 'Open the bid',
    decidedThere: 'Sign off or turn back the bid on its own page in Bid Manager.',
  }),
  [expenseClaimWorkflow.key]: (id) => ({
    to: `/volunteers/expenses/${id}`,
    label: 'Open the expense claim',
    needs: 'volunteers.records.read',
    decidedThere:
      'Approve or refuse the claim on its own page in Volunteers, beside what it is for.',
  }),
  [paymentRunWorkflow.key]: (id) => ({
    to: `/payments/runs/${id}`,
    label: 'Open the payment run',
    decidedThere: 'Approve or reject this on the payment run’s page in Payments.',
  }),
  [programmeCaseWorkflow.key]: (id) => ({
    to: `/programmes/${id}/case`,
    label: 'Open the business case',
    needs: 'grants.programmes.manage',
    decidedThere: 'Approve or reject this on the business case’s own page.',
  }),
  [purchaseWorkflow.key]: (id) => ({
    to: `/activities/buying/${id}`,
    label: 'Open the purchase',
    decidedThere:
      'Approve or reject the supplier on the purchase’s page in Activities, beside the quotes that came in.',
  }),
  [stageMoveWorkflow.key]: (id) => ({
    to: `/submissions/${id}`,
    label: 'Open the application',
    needs: 'grants.applications.read',
    decidedThere:
      'Approve or reject the move on the application’s page, which makes the move once it is approved.',
  }),
  [vacancyWorkflow.key]: (id) => ({
    to: `/recruitment/vacancies/${id}`,
    label: 'Open the vacancy',
    needs: 'people.vacancies.read',
    decidedThere:
      'Approve or turn down the vacancy on its own page in Recruitment, beside why the post is needed.',
  }),
  // A variation is reached through its grant's application.
  [variationWorkflow.key]: (id) => ({
    // The tab that shows what would change (#1168).
    to: `/submissions/${id}#finance`,
    label: 'Open the application',
    needs: 'grants.applications.read',
    decidedThere:
      'Approve or reject the variation on the application’s page, where its changes are applied.',
  }),
  // A write-off is named by itself, not by the money it gives up, so it
  // opens the records with one waiting.
  [writeOffWorkflow.key]: () => ({
    to: '/payments/owed?show=write_off',
    label: 'Open money owed with a write-off waiting',
    decidedThere:
      'Approve or reject this on the page of the money owed, in Payments, which writes it off once it is approved.',
  }),
};

/** The page that shows a request's subject, where a tool here has one. */
export function subjectPage(
  request: Pick<ApprovalRequest, 'definitionKey' | 'subjectId'>,
): SubjectPage | undefined {
  return subjectPages[request.definitionKey]?.(request.subjectId);
}
