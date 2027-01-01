// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';
import type { rejectionReasons } from '@pixel-scientists/domain/workflow';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  applyVariation,
  approveVariation,
  closeAward,
  decideCondition,
  getAward,
  offerAgreement,
  recordRepayment,
  rejectVariation,
  reopenCondition,
  requestVariation,
  setAgreement,
  setConditions,
  setGrantFinanceReference,
  takeBackAgreement,
  voidRepayment,
  withdrawVariation,
  getBudget,
  getSpendHistory,
  getCommitmentMonth,
  getCommitments,
  getPayments,
  getSubmissionCountries,
  setSubmissionCountries,
  sendPayment,
  setBudget,
  setPayments,
  takeBackPayment,
} from '../../contracts/index.ts';
import type {
  AgreementInput,
  CloseInput,
  RepaymentInput,
  ConditionDecision,
  ConditionsInput,
  VariationInput,
  BudgetInput,
  CommitmentMonthQuery,
  CommitmentQuery,
  PaymentsInput,
  SubmissionCountriesInput,
} from '../../contracts/index.ts';

export const loadCountries = (submissionId: string) =>
  call(getSubmissionCountries, { params: { submissionId } });

export const saveCountries = (
  submissionId: string,
  body: SubmissionCountriesInput,
  options: OpenedAt,
) => call(setSubmissionCountries, { params: { submissionId }, body }, options);

export const loadBudget = (submissionId: string) => call(getBudget, { params: { submissionId } });

/** A submission's budget with the grantee's spending reports, for spending over time. */
export const loadSpendHistory = async (submissionId: string) => {
  const params = { submissionId };
  const [budget, history] = await Promise.all([
    call(getBudget, { params }),
    call(getSpendHistory, { params }),
  ]);
  return { budget, work: history.work, reports: history.reports };
};

export const saveBudget = (submissionId: string, body: BudgetInput, options: OpenedAt) =>
  call(setBudget, { params: { submissionId }, body }, options);

export const loadPayments = (submissionId: string) =>
  call(getPayments, { params: { submissionId } });

export const savePayments = (submissionId: string, body: PaymentsInput, options: OpenedAt) =>
  call(setPayments, { params: { submissionId }, body }, options);

export const sendToPayments = (
  submissionId: string,
  paymentId: string,
  { withoutAgreement }: { withoutAgreement: boolean },
) =>
  call(sendPayment, {
    params: { submissionId, paymentId },
    query: withoutAgreement ? { withoutAgreement: 'yes' } : {},
  });

export const takeBackFromPayments = (submissionId: string, paymentId: string) =>
  call(takeBackPayment, { params: { submissionId, paymentId } });

export const loadCommitments = (query: CommitmentQuery = {}) => call(getCommitments, { query });

export const loadCommitmentMonth = (query: CommitmentMonthQuery) =>
  call(getCommitmentMonth, { query });

export const loadAward = (submissionId: string) => call(getAward, { params: { submissionId } });

export const saveAgreement = (submissionId: string, body: AgreementInput, options: OpenedAt) =>
  call(setAgreement, { params: { submissionId }, body }, options);

export const offerTheAgreement = (submissionId: string) =>
  call(offerAgreement, { params: { submissionId } });

export const takeBackTheAgreement = (submissionId: string) =>
  call(takeBackAgreement, { params: { submissionId } });

export const saveConditions = (submissionId: string, body: ConditionsInput, options: OpenedAt) =>
  call(setConditions, { params: { submissionId }, body }, options);

export const decideTheCondition = (
  submissionId: string,
  conditionId: string,
  body: ConditionDecision,
) => call(decideCondition, { params: { submissionId, conditionId }, body });

export const reopenTheCondition = (submissionId: string, conditionId: string) =>
  call(reopenCondition, { params: { submissionId, conditionId } });

export const askForVariation = (submissionId: string, body: VariationInput) =>
  call(requestVariation, { params: { submissionId }, body });

type RejectionReason = (typeof rejectionReasons)[number];

type VariationAction = 'approve' | 'withdraw' | 'apply';
const variationRoutes = {
  approve: approveVariation,
  withdraw: withdrawVariation,
  apply: applyVariation,
} as const;

export const actOnVariation = (
  submissionId: string,
  variationId: string,
  action: VariationAction,
) => call(variationRoutes[action], { params: { submissionId, variationId } });

export const rejectTheVariation = (
  submissionId: string,
  variationId: string,
  reasonCode: RejectionReason,
) => call(rejectVariation, { params: { submissionId, variationId }, body: { reasonCode } });

export const closeTheAward = (submissionId: string, body: CloseInput) =>
  call(closeAward, { params: { submissionId }, body });

export const recordTheRepayment = (submissionId: string, body: RepaymentInput) =>
  call(recordRepayment, { params: { submissionId }, body });

export const voidTheRepayment = (submissionId: string, repaymentId: string) =>
  call(voidRepayment, { params: { submissionId, repaymentId } });

export const saveFinanceReference = (
  submissionId: string,
  reference: string | null,
  options: OpenedAt,
) => call(setGrantFinanceReference, { params: { submissionId }, body: { reference } }, options);
