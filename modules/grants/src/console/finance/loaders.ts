// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import {
  getBudget,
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
  BudgetInput,
  CommitmentQuery,
  PaymentsInput,
  SubmissionCountriesInput,
} from '../../contracts/index.ts';

export const loadCountries = (submissionId: string) =>
  call(getSubmissionCountries, { params: { submissionId } });

export const saveCountries = (submissionId: string, body: SubmissionCountriesInput) =>
  call(setSubmissionCountries, { params: { submissionId }, body });

export const loadBudget = (submissionId: string) => call(getBudget, { params: { submissionId } });

export const saveBudget = (submissionId: string, body: BudgetInput) =>
  call(setBudget, { params: { submissionId }, body });

export const loadPayments = (submissionId: string) =>
  call(getPayments, { params: { submissionId } });

export const savePayments = (submissionId: string, body: PaymentsInput) =>
  call(setPayments, { params: { submissionId }, body });

export const sendToPayments = (submissionId: string, paymentId: string) =>
  call(sendPayment, { params: { submissionId, paymentId } });

export const takeBackFromPayments = (submissionId: string, paymentId: string) =>
  call(takeBackPayment, { params: { submissionId, paymentId } });

export const loadCommitments = (query: CommitmentQuery = {}) => call(getCommitments, { query });
