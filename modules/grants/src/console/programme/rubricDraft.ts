// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A rubric as the form holds it, and the request it becomes. The numbers are
// held as typed, so a box can be empty while someone types; a number that is
// not a whole number is refused here, in words about its box. The contract's
// own checks (a label, a weight from 1 to 100, a lowest score under the
// highest) run on the rest.

import type { FieldProblem } from '@pixel-scientists/domain/platform';

import { REVIEW_KIND_PATTERN, reviewKindKey, rubricInputSchema } from '../../contracts/index.ts';
import type { Criterion, ReviewKind, ReviewQuestion } from '../../contracts/index.ts';
import { refuseUnless } from './problems.ts';

export interface Item {
  /** Keeps a row's place while its text changes and the rows move. */
  key: string;
  /** Left out for a criterion that has not been saved yet. */
  id?: string;
  label: string;
  guidance: string;
  weight: string;
  scaleMin: string;
  scaleMax: string;
  /**
   * What each score means, by the score, so that a description stays with its
   * score while someone changes the scale. Empty when none was ever given.
   */
  words: Readonly<Record<number, string>>;
}

export const BOXES = ['label', 'weight', 'scaleMin', 'scaleMax', 'guidance', 'scoreWords'] as const;

/** A question answered in words, as the form holds it. */
export interface QuestionItem {
  key: string;
  /** Left out for a question that has not been saved yet. */
  id?: string;
  label: string;
  guidance: string;
  required: boolean;
}

export const QUESTION_BOXES = ['label', 'guidance', 'required'] as const;

export const questionItemsOf = (questions: readonly ReviewQuestion[] = []): QuestionItem[] =>
  questions.map(({ id, label, guidance, required }) => ({
    key: id,
    id,
    label,
    guidance,
    required,
  }));

export const questionContentOf = (items: readonly QuestionItem[]) =>
  JSON.stringify(items.map(({ id, label, guidance, required }) => [id, label, guidance, required]));

export const questionBoxId = (index: number, box: string) => `question-${String(index)}-${box}`;

/** The kind of review a stage holds and the date its reviews are due, as the form holds them. */
export interface ReviewSettings {
  reviewKind: ReviewKind;
  /**
   * The name typed for a kind of the funder's own, while "Another kind of
   * review" is chosen; null while a listed kind is. The key sent is made
   * from it, and `reviewKind` is then what the stage held before.
   */
  ownKindName: string | null;
  /**
   * The name of the funder's own kind the stage holds, which can be changed
   * here; null while the stage holds a default kind, whose words are the
   * Wording settings'.
   */
  kindName: string | null;
  /** `YYYY-MM-DD`, what was typed when it is not a real date, or null for no date. */
  reviewsDueOn: string | null;
}

/** The ids of the boxes for the kind of review, the name of a funder's own kind, and the due date. */
export const REVIEW_BOXES = ['reviewKind', 'reviewKindName', 'reviewsDueOn'] as const;

/** The name the form would give the kind it saves, or null where it names none. */
export const kindNameOf = ({ ownKindName, kindName }: ReviewSettings): string | null =>
  ownKindName === null ? kindName : ownKindName.trim();

/** The kind of review the form would save: the listed one, or the key of the name typed. */
export const kindOf = ({ reviewKind, ownKindName }: ReviewSettings): string =>
  ownKindName === null ? reviewKind : reviewKindKey(ownKindName);

export const itemsOf = (criteria: readonly Criterion[]): Item[] =>
  criteria.map(({ id, label, guidance, weight, scaleMin, scaleMax, scoreWords = [] }) => ({
    key: id,
    id,
    label,
    guidance,
    weight: String(weight),
    scaleMin: String(scaleMin),
    scaleMax: String(scaleMax),
    words: Object.fromEntries(scoreWords.map((words, index) => [scaleMin + index, words])),
  }));

/** Another stage's criteria as new rows here: the same in every way but their ids, and not saved yet. */
export const copiesOf = (criteria: readonly Criterion[], key: string): Item[] =>
  itemsOf(criteria).map(({ label, guidance, weight, scaleMin, scaleMax, words, ...row }) => ({
    key: `${key}-${row.key}`,
    label,
    guidance,
    weight,
    scaleMin,
    scaleMax,
    words,
  }));

export const questionCopiesOf = (
  questions: readonly ReviewQuestion[],
  key: string,
): QuestionItem[] =>
  questionItemsOf(questions).map(({ label, guidance, required, ...row }) => ({
    key: `${key}-${row.key}`,
    label,
    guidance,
    required,
  }));

/** The scores on a row's scale, lowest first; none while its two ends make no scale. */
export function scoresOf({ scaleMin, scaleMax }: Pick<Item, 'scaleMin' | 'scaleMax'>): number[] {
  const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN);
  const [low, high] = [whole(scaleMin), whole(scaleMax)];
  return low < high && high <= 10
    ? Array.from({ length: high - low + 1 }, (_, index) => low + index)
    : [];
}

/** How many of a row's scores have a description. */
export const describedIn = (item: Item): number =>
  scoresOf(item).filter((score) => (item.words[score] ?? '').trim() !== '').length;

/** What the API keeps of the rows, to tell whether they have changed. */
export const contentOf = (items: readonly Item[]) =>
  JSON.stringify(
    items.map((item) => [
      item.id,
      item.label,
      item.guidance,
      item.weight,
      item.scaleMin,
      item.scaleMax,
      scoresOf(item).map((score) => item.words[score] ?? ''),
    ]),
  );

/** The criteria whose name or guidance is not what was saved, with the name before and now. */
export const rewordedIn = (saved: readonly Item[], items: readonly Item[]) =>
  items.flatMap(({ key, label, guidance }) => {
    const before = saved.find((item) => item.key === key);
    return before === undefined ||
      (before.label.trim() === label.trim() && before.guidance.trim() === guidance.trim())
      ? []
      : [{ key, was: before.label.trim(), now: label.trim() }];
  });

/** A weight or score typed in a box, or 0 for text that is not a whole number. */
export const numberOf = (text: string): number => (/^\d+$/.test(text.trim()) ? Number(text) : 0);

export const boxId = (index: number, box: string) => `criterion-${String(index)}-${box}`;

/** `body.criteria.1.weight` is the box for the second criterion's weight. */
export function boxFor(field: string): string {
  const own = REVIEW_BOXES.find((box) => field === `body.${box}`);
  if (own !== undefined) return own;
  const [, question, questionBox = ''] = /^body\.questions\.(\d+)\.(\w+)/.exec(field) ?? [];
  if (question !== undefined) {
    return questionBoxId(Number(question), questionBox === 'id' ? 'label' : questionBox);
  }
  if (field.startsWith('body.questions')) return 'add-question';
  const [, index, box = ''] = /^body\.criteria\.(\d+)\.(\w+)/.exec(field) ?? [];
  if (index === undefined) return 'add-criterion';
  return boxId(Number(index), box === 'id' ? 'label' : box);
}

/** The place of a field in the form: criterion by criterion, box by box. */
function rank(field: string): number {
  const own = REVIEW_BOXES.findIndex((box) => field === `body.${box}`);
  if (own !== -1) return own - REVIEW_BOXES.length;
  const [, question = '', questionBox = ''] = /^body\.questions\.(\d+)\.(\w+)/.exec(field) ?? [];
  if (question !== '') {
    return (
      1000 + Number(question) * 10 + Math.max(QUESTION_BOXES.indexOf(questionBox as 'label'), 0)
    );
  }
  const [, index = '0', box = ''] = /^body\.criteria\.(\d+)\.(\w+)/.exec(field) ?? [];
  return Number(index) * 10 + Math.max(BOXES.indexOf(box === 'id' ? 'label' : (box as 'label')), 0);
}

function whole(text: string, field: string, message: string, problems: FieldProblem[]): number {
  if (!/^\d+$/.test(text.trim())) problems.push({ field, message });
  return numberOf(text);
}

/** The request for a rubric, or a refusal naming everything wrong with it. */
export function rubricBody(
  items: readonly Item[],
  review: ReviewSettings,
  questionItems: readonly QuestionItem[] = [],
) {
  const problems: FieldProblem[] = [];
  const criteria = items.map((item, index) => {
    const at = (box: string) => `body.criteria.${String(index)}.${box}`;
    return {
      ...(item.id === undefined ? {} : { id: item.id }),
      label: item.label,
      guidance: item.guidance,
      weight: whole(item.weight, at('weight'), 'Enter a weight from 1 to 100.', problems),
      scaleMin: whole(item.scaleMin, at('scaleMin'), 'Enter a lowest score from 0 to 9.', problems),
      scaleMax: whole(
        item.scaleMax,
        at('scaleMax'),
        'Enter a highest score from 1 to 10.',
        problems,
      ),
      // Sent once a criterion has had any, so that emptying them all takes them away.
      ...(Object.keys(item.words).length === 0
        ? {}
        : {
            scoreWords:
              describedIn(item) === 0 ? [] : scoresOf(item).map((score) => item.words[score] ?? ''),
          }),
    };
  });
  const reviewKind = kindOf(review);
  const named = REVIEW_KIND_PATTERN.test(reviewKind);
  if (!named) {
    problems.push({
      field: 'body.reviewKindName',
      message:
        'Enter a name for this kind of review. Start it with a letter and use up to 40 letters, numbers and spaces.',
    });
  }
  const name = kindNameOf(review);
  if (named && review.ownKindName === null && name !== null && name.trim() === '') {
    problems.push({
      field: 'body.reviewKindName',
      message: 'Enter a name for this kind of review.',
    });
  }
  const questions = questionItems.map((item) => ({
    ...(item.id === undefined ? {} : { id: item.id }),
    label: item.label,
    guidance: item.guidance,
    required: item.required,
  }));
  const body = { reviewKind, reviewsDueOn: review.reviewsDueOn, criteria, questions };
  refuseUnless(rubricInputSchema, body, problems, rank, [
    ...problems.map(({ field }) => field),
    ...(named ? [] : ['body.reviewKind']),
  ]);
  return body;
}
