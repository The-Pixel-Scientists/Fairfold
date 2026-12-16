// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the question bank's pages read and change. Defined once, here, so a
// hook reads again only when a page asks it to.

import {
  changeBankQuestion,
  getBankQuestion,
  listBankQuestions,
  restoreBankQuestion,
  retireBankQuestion,
  type ChangeBankQuestion,
} from '@pixel-scientists/domain/platform/questions';

import { callApi } from '../../api.ts';

export const loadQuestionBank = () => callApi(listBankQuestions, {});

export const loadBankQuestion = (questionId: string) =>
  callApi(getBankQuestion, { params: { questionId } });

export const changeQuestion = (questionId: string, body: ChangeBankQuestion) =>
  callApi(changeBankQuestion, { params: { questionId }, body });

export const retireQuestion = (questionId: string) =>
  callApi(retireBankQuestion, { params: { questionId } });

export const restoreQuestion = (questionId: string) =>
  callApi(restoreBankQuestion, { params: { questionId } });
