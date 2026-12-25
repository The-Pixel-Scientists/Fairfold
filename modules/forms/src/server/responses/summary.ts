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
//
// Issue 423 adds responses over time, and answers split by the answers to one
// question, which holds back groups too small to say anything about.

import { projectedAnswers, type ProjectedAnswers } from '@pixel-scientists/domain/api';
import {
  answersSchema,
  canSee,
  formDefinitionSchema,
  questionsOf,
  type Question,
} from '@pixel-scientists/domain/forms';

import { messages } from '@pixel-scientists/domain/platform';

import {
  comparedFieldTypes,
  formsMessages,
  MAX_SUMMARY_RESPONSES,
  MIN_COMPARISON_GROUP,
  type AnswerComparison,
  type AnswerSummary,
  type ChartedFieldType,
  type QuestionSummary,
  type ResponseExport,
  type ResponseTrend,
  type TrendUnit,
} from '../../contracts/index.ts';
import type { Args, DetailRow, ResponseDependencies, Span } from './context.ts';
import { filtersOf, respondentsOf, toSummary, type TotalsQuery } from './staff.ts';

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

const DAY = 86_400_000;

const dayOf = (day: string): number => Date.parse(`${day}T00:00:00Z`);

const asDay = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** Up to a month and a half reads best by day, and up to a year by week. */
export function trendUnit({ first, last }: Span): TrendUnit {
  const days = (dayOf(last) - dayOf(first)) / DAY;
  if (days <= 45) return 'day';
  return days <= 366 ? 'week' : 'month';
}

/** The first day of the unit a day falls in: itself, its Monday, or the first of its month. */
export function unitStart(day: string, unit: TrendUnit): string {
  if (unit === 'day') return day;
  if (unit === 'month') return `${day.slice(0, 7)}-01`;
  const time = dayOf(day);
  return asDay(time - ((new Date(time).getUTCDay() + 6) % 7) * DAY);
}

function nextStart(start: string, unit: TrendUnit): string {
  if (unit !== 'month') return asDay(dayOf(start) + (unit === 'day' ? 1 : 7) * DAY);
  const time = new Date(dayOf(start));
  return asDay(Date.UTC(time.getUTCFullYear(), time.getUTCMonth() + 1, 1));
}

/** Every unit from the first response's to the last's, with 0 where none came in. */
export function trendPoints(span: Span, unit: TrendUnit, counts: ReadonlyMap<string, number>) {
  const points: ResponseTrend['points'] = [];
  const end = unitStart(span.last, unit);
  for (let from = unitStart(span.first, unit); from <= end; from = nextStart(from, unit)) {
    points.push({ from, received: counts.get(from) ?? 0 });
  }
  return points;
}

const compared = new Set<string>(comparedFieldTypes);

type Compared = Extract<Question, { type: (typeof comparedFieldTypes)[number] }>;

const isCompared = (question: Question): question is Compared => compared.has(question.type);

/** The option a response chose, as its value, or undefined where it did not answer. */
function choiceOf(question: Compared, answers: ProjectedAnswers<'staff'>): string | undefined {
  const value = answers[question.id];
  if (question.type === 'yes_no') {
    return typeof value === 'boolean' ? (value ? 'yes' : 'no') : undefined;
  }
  return typeof value === 'string' ? value : undefined;
}

const optionsOf = (question: Compared): readonly { value: string; label: string }[] =>
  question.type === 'yes_no'
    ? [
        { value: 'yes', label: 'Yes' },
        { value: 'no', label: 'No' },
      ]
    : question.options;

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
    if ((await store.form(formId)) === undefined) throw deps.notFound();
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
    const names = await deps.memberNames(
      tx,
      parsed.flatMap(({ row }) => (row.assignedTo === null ? [] : [row.assignedTo])),
    );
    const known = await respondentsOf(
      deps,
      tx,
      context.membership.id,
      parsed.map(({ row }) => row),
    );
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
      responses: parsed.map(({ row, answers }) => ({
        ...toSummary(row, names),
        respondent: known.get(row.id) ?? null,
        answers,
      })),
      more,
    };
  }

  async function getResponseTrend({
    tx,
    input,
  }: Args<Tx, { params: { formId: string }; query: TotalsQuery }>): Promise<ResponseTrend> {
    const store = deps.store(tx);
    const { formId } = input.params;
    if ((await store.form(formId)) === undefined) throw deps.notFound();
    const filters = filtersOf(input.query);
    const span = await store.span(formId, filters);
    if (span === null) return { unit: 'day', points: [] };
    const unit = trendUnit(span);
    return { unit, points: trendPoints(span, unit, await store.trend(formId, filters, unit)) };
  }

  /**
   * The counted questions split by one with a single answer. An option an
   * older version offered still makes a group, after the newest version's.
   */
  async function compareAnswers({
    tx,
    input,
  }: Args<
    Tx,
    { params: { formId: string }; query: TotalsQuery & { by: string } }
  >): Promise<AnswerComparison> {
    const { by, ...query } = input.query;
    const { parsed, more } = await newest(tx, input.params.formId, query);
    const questions = questionsAcross(parsed);
    const split = questions.find(({ id }) => id === by);
    if (split === undefined || !isCompared(split)) {
      throw deps.refuse(400, messages.fixFields, [
        { field: 'query.by', message: formsMessages.compareBy },
      ]);
    }
    const options = optionsOf(split);
    const chosen = new Map<string, Parsed[]>(options.map(({ value }) => [value, []]));
    let unanswered = 0;
    for (const one of parsed) {
      const value = choiceOf(split, one.answers);
      if (value === undefined) unanswered += 1;
      else chosen.set(value, [...(chosen.get(value) ?? []), one]);
    }
    const others = questions.filter(isCharted).filter(({ id }) => id !== by);
    const labels = new Map(options.map(({ value, label }) => [value, label]));
    const groups = [...chosen].filter(([, members]) => members.length > 0);
    const small = groups.filter(([, members]) => members.length < MIN_COMPARISON_GROUP);
    return {
      by: { fieldId: split.id, label: split.label },
      responses: parsed.length,
      more,
      groups: groups
        .filter(([, members]) => members.length >= MIN_COMPARISON_GROUP)
        .map(([value, members]) => ({
          value,
          label: labels.get(value) ?? value,
          responses: members.length,
          questions: others.map((question) => summarise(question, members)),
        })),
      heldBack: {
        groups: small.length,
        responses: small.reduce((sum, [, members]) => sum + members.length, 0),
      },
      unanswered,
    };
  }

  return { getAnswerSummary, getResponseTrend, compareAnswers, exportResponses };
}
