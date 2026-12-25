// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a form's answers come to for each of the organisation's indicators it
// asks for (Impact). A question the builder made from an indicator says which
// one it measures (packages/domain/src/forms/measures.ts), so the same
// indicator is counted across the versions of a form even where its question
// was made again. Only answers staff may read are counted (rule 7), and only
// numbers leave here: never a response, or who sent it.

import {
  answersSchema,
  canSee,
  formDefinitionSchema,
  measuresOf,
  questionsOf,
  type Question,
} from '@pixel-scientists/domain/forms';

type Definition = ReturnType<typeof formDefinitionSchema.parse>;

export interface StoredVersion {
  readonly id: string;
  readonly version: number;
  readonly definition: unknown;
}

export interface StoredAnswers {
  readonly formVersionId: string;
  readonly answers: unknown;
}

export interface MeasuredQuestion {
  readonly frameworkId: string;
  readonly indicatorId: string;
  /** The question, as the newest version asking it words it. */
  readonly question: string;
  /** How many responses answered it. */
  readonly answered: number;
  /** Their answers added up; money is in minor units. */
  readonly total: number;
  /** What an amount of money is in; null for any other number. */
  readonly currency: string | null;
}

/** What a question's answers are in: money in two currencies is never added up. */
const currencyAsked = (question: Question) =>
  question.type === 'currency' ? question.currency : null;

const asking = (definition: Definition) =>
  questionsOf(definition).flatMap((question) => {
    const measures = measuresOf(question);
    return measures === undefined || !canSee(question, 'staff') ? [] : [{ question, measures }];
  });

function numberIn(answer: unknown): number | null {
  if (typeof answer === 'number') return answer;
  return answer !== null &&
    typeof answer === 'object' &&
    'amountMinor' in answer &&
    typeof answer.amountMinor === 'number'
    ? answer.amountMinor
    : null;
}

/** Reads a form's published versions once, to add up any of its answers. */
export function measuredForm(versions: readonly StoredVersion[]) {
  const read = [...versions]
    .sort((a, b) => b.version - a.version)
    .map(({ id, definition }) => {
      const parsed = formDefinitionSchema.safeParse(definition);
      // The error is not passed on: it could repeat what a form asks.
      if (!parsed.success) throw new Error('A published form does not parse.');
      return { id, asked: asking(parsed.data) };
    });
  const byVersion = new Map(read.map(({ id, asked }) => [id, asked]));

  /** Whether any version asks for an indicator. */
  const asksForAny = read.some(({ asked }) => asked.length > 0);

  /** Each indicator asked for, the newest version's first, with what the answers come to. */
  function addUp(responses: readonly StoredAnswers[]): MeasuredQuestion[] {
    const found = new Map<string, MeasuredQuestion>();
    for (const { asked } of read) {
      for (const { question, measures } of asked) {
        if (found.has(measures.indicatorId)) continue;
        found.set(measures.indicatorId, {
          frameworkId: measures.frameworkId,
          indicatorId: measures.indicatorId,
          question: question.label,
          answered: 0,
          total: 0,
          currency: currencyAsked(question),
        });
      }
    }
    for (const { formVersionId, answers } of responses) {
      const parsed = answersSchema.safeParse(answers);
      if (!parsed.success) throw new Error('A stored response does not parse.');
      for (const { question, measures } of byVersion.get(formVersionId) ?? []) {
        const so = found.get(measures.indicatorId);
        const value = numberIn(parsed.data[question.id]);
        if (so === undefined || value === null || so.currency !== currencyAsked(question)) continue;
        found.set(measures.indicatorId, {
          ...so,
          answered: so.answered + 1,
          total: so.total + value,
        });
      }
    }
    return [...found.values()];
  }

  return { asksForAny, addUp };
}
