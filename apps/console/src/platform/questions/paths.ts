// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The question bank's addresses, inside the funder's address (issue 196).

export const QUESTION_BANK_PATH = '/question-bank';

export const bankQuestionPath = (questionId: string) => `${QUESTION_BANK_PATH}/${questionId}`;
