// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the question bank's pages say counts.

import type { BankQuestion } from '@pixel-scientists/domain/platform/questions';
import { formatNumber } from '@pixel-scientists/domain/platform';

const counted = (count: number, one: string, other: string) =>
  `${formatNumber(count)} ${count === 1 ? one : other}`;

/** How many forms ask the question, of every kind. */
export const usesOf = (question: Pick<BankQuestion, 'uses'>) =>
  question.uses.applicationForms + question.uses.reportForms + question.uses.surveys;

/** "2 application forms and 1 survey", or "Not asked yet". */
export function usesText(uses: BankQuestion['uses']): string {
  const parts = [
    uses.applicationForms > 0 &&
      counted(uses.applicationForms, 'application form', 'application forms'),
    uses.reportForms > 0 && counted(uses.reportForms, 'report form', 'report forms'),
    uses.surveys > 0 && counted(uses.surveys, 'survey', 'surveys'),
  ].filter((part): part is string => part !== false);
  if (parts.length === 0) return 'Not asked yet';
  const last = parts.pop();
  return parts.length === 0 ? `${last}` : `${parts.join(', ')} and ${last}`;
}

export const formsCount = (count: number) =>
  count === 0 ? 'None yet' : `Ask at least one banked question`;

export const answeredText = (count: number) => counted(count, 'answer', 'answers');
