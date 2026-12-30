// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The answers one filled-in form can give another, so somebody who has
// answered a question before does not type it again. A question is the same
// one when it has the same id, comes from the same question in the bank, or
// asks for the same thing in the same words; and it must take the same type
// of answer. An answer goes only where there is none, and only if the new
// question takes it as it stands: nothing is cut short to fit.

import { isNoAnswer } from './clean.ts';
import { questionsOf, type Question } from './definition.ts';
import type { FormDefinition } from './rules.ts';
import { validateAnswers } from './validate.ts';
import { visibleFields, type Answers } from './visibility.ts';

/** A form and what somebody answered on it. */
export interface Answered {
  readonly definition: FormDefinition;
  readonly answers: Answers;
}

const plain = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase();

/** A label only one question of the form has: two that ask the same thing cannot be told apart. */
function byLabel(questions: readonly Question[]): ReadonlyMap<string, Question | null> {
  const found = new Map<string, Question | null>();
  for (const question of questions) {
    const label = plain(question.label);
    found.set(label, found.has(label) ? null : question);
  }
  return found;
}

const PROMISE = /\b(agree|certify|confirm|consent|declare)\b/i;

/** A question that asks somebody to promise something, such as that every answer is true. */
function isPromise(question: Question): boolean {
  if (question.type !== 'yes_no' && !('options' in question)) return false;
  // "How far do you agree that…" asks for an opinion, not a promise.
  if (question.type === 'single_choice' && question.scale === true) return false;
  if (PROMISE.test(question.label)) return true;
  // One that takes nothing less than every option is a list of things to confirm.
  return (
    question.type === 'multiple_choice' && (question.minSelections ?? 0) >= question.options.length
  );
}

/**
 * Whether an answer to the question can be used again. Files belong to the
 * form they were sent with. What decides whether somebody can apply, and what
 * they promise, is asked afresh each time.
 */
const carries = (question: Question): boolean =>
  question.type !== 'file' &&
  !('eligibility' in question && question.eligibility !== undefined) &&
  !isPromise(question);

/** One of the old question's options as the new question has it: by its value, or else its words. */
function optionFor(from: Question, to: Question, value: unknown): string | undefined {
  if (!('options' in from) || !('options' in to)) return undefined;
  const label = from.options.find((option) => option.value === value)?.label;
  if (label === undefined) return undefined;
  const same = to.options.find((option) => plain(option.label) === plain(label));
  if (same !== undefined) return same.value;
  // The same question, with the option's words put another way since.
  return from.id === to.id ? to.options.find((option) => option.value === value)?.value : undefined;
}

/** The answer as the new question takes it, or undefined where it has no place there. */
function convert(from: Question, to: Question, value: unknown): unknown {
  if ('options' in from) {
    if (!Array.isArray(value)) return optionFor(from, to, value);
    const options = value.map((each) => optionFor(from, to, each));
    return options.includes(undefined) ? undefined : options;
  }
  if (from.type !== 'table' || to.type !== 'table') return value;
  const shape = (field: typeof from) =>
    JSON.stringify(field.columns.map(({ id, type }) => [id, type]).sort());
  return shape(from) === shape(to) ? value : undefined;
}

/**
 * The answers `to` can take from `from`, by the id of its own question. They
 * fill only questions that are shown and not answered, counting the ones an
 * answer taken here brings into view.
 */
export function carriedAnswers(from: Answered, to: Answered): Answers {
  const answered = visibleFields(from.definition, from.answers).filter(
    (field): field is Question =>
      field.type !== 'content' && !isNoAnswer(field, from.answers[field.id]),
  );
  const labels = byLabel(questionsOf(from.definition));
  const newLabels = byLabel(questionsOf(to.definition));
  const sourceOf = (question: Question): Question | undefined => {
    const { id, type, label, bankQuestion } = question;
    const match =
      answered.find((each) => each.id === id) ??
      (bankQuestion === undefined
        ? undefined
        : answered.find((each) => each.bankQuestion === bankQuestion)) ??
      (newLabels.get(plain(label)) === question
        ? answered.find((each) => each === labels.get(plain(label)))
        : undefined);
    return match?.type === type ? match : undefined;
  };

  // In the form's order: whether a question is shown depends only on earlier answers.
  const found: Record<string, unknown> = {};
  for (const question of questionsOf(to.definition).filter(carries)) {
    const { id } = question;
    if (!isNoAnswer(question, to.answers[id])) continue;
    const source = sourceOf(question);
    if (source === undefined) continue;
    const value = convert(source, question, from.answers[source.id]);
    if (value === undefined) continue;
    const problems = validateAnswers(
      to.definition,
      { ...to.answers, ...found, [id]: value },
      'draft',
    );
    if (!problems.some(({ field }) => field.split('.')[0] === id)) found[id] = value;
  }
  return found;
}
