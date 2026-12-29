// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A reviewer's scores as the workspace holds them while they type: one entry
// per criterion, a score that may not be chosen yet and a comment. The
// server saves only a criterion that has a score, so an entry with a comment
// alone stays here until it is scored.

import type {
  Criterion,
  Reply,
  ReviewQuestion,
  Score,
  ScoresInput,
} from '../../contracts/index.ts';

export interface Entry {
  score: number | null;
  comment: string;
}

export type Entries = Readonly<Record<string, Entry>>;

export const NO_ENTRY: Entry = { score: null, comment: '' };

/**
 * The entries for a rubric, from the scores the server holds. A question
 * answered in words is an entry too, keyed by its id, with its answer as the
 * comment and never a score.
 */
export function startingEntries(
  criteria: readonly Criterion[],
  scores: readonly Score[],
  questions: readonly ReviewQuestion[] = [],
  replies: readonly Reply[] = [],
): Entries {
  const pairs: [string, Entry][] = [
    ...criteria.map((criterion): [string, Entry] => {
      const saved = scores.find((score) => score.criterionId === criterion.id);
      return [criterion.id, saved ? { score: saved.score, comment: saved.comment } : NO_ENTRY];
    }),
    ...questions.map((question): [string, Entry] => {
      const saved = replies.find((reply) => reply.questionId === question.id);
      return [question.id, { score: null, comment: saved?.text ?? '' }];
    }),
  ];
  return Object.fromEntries(pairs);
}

/** The required questions with no answer yet, in order. */
export function unanswered(
  questions: readonly ReviewQuestion[],
  entries: Entries,
): ReviewQuestion[] {
  return questions.filter(
    (question) => question.required && (entries[question.id]?.comment.trim() ?? '') === '',
  );
}

const entryOf = (entries: Entries, criterion: Criterion): Entry =>
  entries[criterion.id] ?? NO_ENTRY;

/** The criteria with no score yet, in the rubric's order. */
export function unscored(criteria: readonly Criterion[], entries: Entries): Criterion[] {
  return criteria.filter((criterion) => entryOf(entries, criterion).score === null);
}

/** What the server is sent: a score for each criterion that has one, in the rubric's order. */
export function toInput(
  criteria: readonly Criterion[],
  entries: Entries,
  questions: readonly ReviewQuestion[] = [],
): ScoresInput {
  const scores = criteria.flatMap((criterion) => {
    const { score, comment } = entryOf(entries, criterion);
    return score === null ? [] : [{ criterionId: criterion.id, score, comment: comment.trim() }];
  });
  if (questions.length === 0) return { scores };
  return {
    scores,
    replies: questions.flatMap((question) => {
      const text = entries[question.id]?.comment.trim() ?? '';
      return text === '' ? [] : [{ questionId: question.id, text }];
    }),
  };
}

/** The weight of each scored criterion times its score, over the weight of those criteria; null when none is scored. Rounded once to two places, in the order the server does it, so that a half goes the same way. */
export function weightedTotal(criteria: readonly Criterion[], entries: Entries): number | null {
  let weights = 0;
  let points = 0;
  for (const criterion of criteria) {
    const { score } = entryOf(entries, criterion);
    if (score === null) continue;
    weights += criterion.weight;
    points += criterion.weight * score;
  }
  return weights === 0 ? null : Math.round((100 * points) / weights) / 100;
}

/** The lowest and highest score any criterion allows. */
export function scaleOf(criteria: readonly Criterion[]): { min: number; max: number } {
  return {
    min: Math.min(...criteria.map((criterion) => criterion.scaleMin)),
    max: Math.max(...criteria.map((criterion) => criterion.scaleMax)),
  };
}

/** The scores a criterion allows, lowest first. */
export function optionsOf({ scaleMin, scaleMax }: Criterion): number[] {
  return Array.from({ length: scaleMax - scaleMin + 1 }, (_, index) => scaleMin + index);
}

/** What a score means in the rubric's words, or empty where nobody has said. */
export const meaningOf = ({ scaleMin, scoreWords }: Criterion, score: number | null): string =>
  score === null ? '' : (scoreWords?.[score - scaleMin] ?? '');

/** The scale's two ends, which is all a scale with no descriptions has to go on. */
export const scaleWords = ({ scaleMin, scaleMax }: Criterion): string =>
  `${String(scaleMin)} is the lowest score and ${String(scaleMax)} is the highest`;
