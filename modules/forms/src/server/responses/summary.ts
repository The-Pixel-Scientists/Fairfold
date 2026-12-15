// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form's answers, counted and downloaded (issue 187). Both read the newest
// responses that match the filters and are not marked as spam, up to
// MAX_SUMMARY_RESPONSES, and both see answers only through the staff
// projection of the version each response pinned (rule 7), so aggregate-only
// questions, which are all the special category ones, are never counted or
// downloaded here: their figures go through the disclosure control in
// reports (ADR 0032). Counting gives numbers only and is not a read of any
// one response. A download carries the answers themselves, so it is a
// sensitive read of the form: `forms.form.responses_exported`.

import { projectedAnswers, type ProjectedAnswers } from '@pixel-scientists/domain/api';
import {
  answersSchema,
  canSee,
  formDefinitionSchema,
  questionsOf,
  type Question,
} from '@pixel-scientists/domain/forms';

import {
  MAX_SUMMARY_RESPONSES,
  type AnswerSummary,
  type ChartedFieldType,
  type QuestionSummary,
  type ResponseExport,
} from '../../contracts/index.ts';
import type { Args, DetailRow, ResponseDependencies } from './context.ts';
import { filtersOf, toSummary, type TotalsQuery } from './staff.ts';

type Definition = ReturnType<typeof formDefinitionSchema.parse>;

interface Parsed {
  readonly row: DetailRow;
  readonly definition: Definition;
  readonly answers: ProjectedAnswers<'staff'>;
}

function parse(row: DetailRow): Parsed {
  const definition = formDefinitionSchema.safeParse(row.definition);
  const answers = answersSchema.safeParse(row.answers);
  // The errors are not passed on: they could repeat a stored value.
  if (!definition.success || !answers.success) throw new Error('A stored response does not parse.');
  return {
    row,
    definition: definition.data,
    answers: projectedAnswers(definition.data, answers.data, 'staff'),
  };
}

/**
 * The questions staff may read, each once, worded as the newest version
 * asking it has it: the newest version's order first, then questions only
 * older versions ask, in the order they first appear.
 */
function questionsAcross(parsed: readonly Parsed[]): Question[] {
  const byVersion = new Map<string, { version: number; definition: Definition }>();
  for (const { row, definition } of parsed) {
    byVersion.set(row.formVersionId, { version: row.version, definition });
  }
  const versions = [...byVersion.values()].sort((a, b) => b.version - a.version);
  const questions = new Map<string, Question>();
  for (const { definition } of versions) {
    for (const question of questionsOf(definition)) {
      if (!canSee(question, 'staff') || questions.has(question.id)) continue;
      questions.set(question.id, question);
    }
  }
  return [...questions.values()];
}

const charted = new Set<string>([
  'single_choice',
  'dropdown',
  'multiple_choice',
  'yes_no',
  'number',
  'currency',
] satisfies ChartedFieldType[]);

type Charted = Extract<Question, { type: ChartedFieldType }>;

const isCharted = (question: Question): question is Charted => charted.has(question.type);

function median(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

function numbersOf(values: readonly number[]): QuestionSummary['numbers'] {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    min: sorted[0] ?? 0,
    max: sorted.at(-1) ?? 0,
    mean: total / sorted.length,
    median: median(sorted),
    total,
  };
}

/** An amount answer's minor units, when it is in the currency asked for. */
function minorIn(value: unknown, currency: string): number[] {
  if (typeof value !== 'object' || value === null) return [];
  if (!('amountMinor' in value) || !('currency' in value)) return [];
  return value.currency === currency && typeof value.amountMinor === 'number'
    ? [value.amountMinor]
    : [];
}

/** One question's answers over the responses, counted. */
function summarise(question: Charted, parsed: readonly Parsed[]): QuestionSummary {
  const base = {
    fieldId: question.id,
    label: question.label,
    type: question.type,
  };
  const given = parsed.flatMap(({ answers }) => {
    const value = answers[question.id];
    return value === undefined || value === null ? [] : [value];
  });

  if (question.type === 'number') {
    const values = given.filter((value): value is number => typeof value === 'number');
    return {
      ...base,
      answered: values.length,
      options: [],
      numbers: numbersOf(values),
      currency: null,
    };
  }
  if (question.type === 'currency') {
    const values = given.flatMap((value) => minorIn(value, question.currency));
    return {
      ...base,
      answered: values.length,
      options: [],
      numbers: numbersOf(values),
      currency: question.currency,
    };
  }
  if (question.type === 'yes_no') {
    const yes = given.filter((value) => value === true).length;
    const no = given.filter((value) => value === false).length;
    return {
      ...base,
      answered: yes + no,
      options: [
        { value: 'yes', label: 'Yes', count: yes },
        { value: 'no', label: 'No', count: no },
      ],
      numbers: null,
      currency: null,
    };
  }

  // A choice: an option an older version offered and the newest does not still counts, under its value.
  const counts = new Map<string, number>(question.options.map((option) => [option.value, 0]));
  let answered = 0;
  for (const value of given) {
    const chosen = Array.isArray(value) ? value : [value];
    const options = chosen.filter((option): option is string => typeof option === 'string');
    if (options.length === 0) continue;
    answered += 1;
    for (const option of options) counts.set(option, (counts.get(option) ?? 0) + 1);
  }
  const labels = new Map(question.options.map((option) => [option.value, option.label]));
  return {
    ...base,
    answered,
    options: [...counts].map(([value, count]) => ({
      value,
      label: labels.get(value) ?? value,
      count,
    })),
    numbers: null,
    currency: null,
  };
}

export function summaryResponseHandlers<Tx>(deps: ResponseDependencies<Tx>) {
  /** The newest responses that match, one more than a summary reads, so `more` can be told. */
  async function newest(tx: Tx, formId: string, query: TotalsQuery) {
    const store = deps.store(tx);
    if (!(await store.formExists(formId))) throw deps.notFound();
    const rows = await store.received(formId, filtersOf(query), MAX_SUMMARY_RESPONSES + 1);
    return {
      parsed: rows.slice(0, MAX_SUMMARY_RESPONSES).map(parse),
      more: rows.length > MAX_SUMMARY_RESPONSES,
    };
  }

  async function getAnswerSummary({
    tx,
    input,
  }: Args<Tx, { params: { formId: string }; query: TotalsQuery }>): Promise<AnswerSummary> {
    const { parsed, more } = await newest(tx, input.params.formId, input.query);
    return {
      responses: parsed.length,
      more,
      questions: questionsAcross(parsed)
        .filter(isCharted)
        .map((question) => summarise(question, parsed)),
    };
  }

  async function exportResponses({
    tx,
    context,
    input,
  }: Args<Tx, { params: { formId: string }; query: TotalsQuery }>): Promise<ResponseExport> {
    const { parsed, more } = await newest(tx, input.params.formId, input.query);
    await context.audit.read({
      action: 'forms.form.responses_exported',
      entityId: input.params.formId,
    });
    return {
      fields: questionsAcross(parsed).map((question) => ({
        fieldId: question.id,
        label: question.label,
        type: question.type,
        options: 'options' in question ? question.options : [],
      })),
      responses: parsed.map(({ row, answers }) => ({ ...toSummary(row), answers })),
      more,
    };
  }

  return { getAnswerSummary, exportResponses };
}
