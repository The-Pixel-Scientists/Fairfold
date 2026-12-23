// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What filling in an assessment asks of its questions and answers. Every
// decision is the form engine's, the one the server runs.

import {
  countCharacters,
  countWords,
  isNoAnswer,
  questionsOf,
  tableTotals,
  validateAnswers,
  visibleFields,
} from '@pixel-scientists/domain/forms';
import type { Answers, FormDefinition } from '@pixel-scientists/domain/forms';
import { formatMoney } from '@pixel-scientists/domain/platform';
import type { FormHelpers } from '@pixel-scientists/ui';

export const helpers: FormHelpers = { countWords, countCharacters, formatMoney, tableTotals };

/**
 * What is sent to be saved: the answers to the questions shown. One that
 * cannot be saved yet, such as a date half typed, keeps the answer saved
 * before, and `held` names its question.
 */
export function savable(
  definition: FormDefinition,
  answers: Answers,
  saved: Answers,
): { body: Answers; held: string[] } {
  const shown = new Set(visibleFields(definition, answers).map(({ id }) => id));
  const given = Object.fromEntries(
    questionsOf(definition)
      .filter((question) => shown.has(question.id) && !isNoAnswer(question, answers[question.id]))
      .map(({ id }) => [id, answers[id]]),
  );
  const held = [
    ...new Set(
      validateAnswers(definition, given, 'draft').map(({ field }) => field.split('.')[0] ?? field),
    ),
  ];
  const body: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(given)) {
    if (!held.includes(id)) body[id] = value;
    else if (Object.hasOwn(saved, id)) body[id] = saved[id];
  }
  return { body, held };
}
