// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow designer's model: what a condition can read and test, a flow to
// start from, where each stage sits on the canvas, and every rule, path and
// action in words. Pure, so the page and its tests share it.

import { formatMoney, type Currency } from '@pixel-scientists/domain/platform';

import {
  actionKinds,
  conditionTests,
  type ConditionTest,
  type Flow,
  type FlowAction,
  type FlowCondition,
  type FlowOptions,
  type FlowPath,
  type Stage,
} from '../../contracts/index.ts';

/** How a condition's value is entered and shown. */
export type ValueKind = 'choice' | 'multi' | 'yes_no' | 'number' | 'money' | 'date' | 'text';

/** Something a condition can read, as the designer offers it. */
export interface Readable {
  /** `source:ref`, the value of the option that picks it. */
  readonly key: string;
  readonly source: FlowCondition['source'];
  readonly ref: string;
  readonly label: string;
  readonly group: string;
  readonly kind: ValueKind;
  readonly choices: readonly { readonly value: string; readonly label: string }[];
  /** The round's currency, which an amount is entered and shown in (#238). */
  readonly currency: Currency;
  /**
   * Why a condition on this can never match in this round, said beside one
   * already there; it is not offered for a new one (#237).
   */
  readonly unavailable?: string;
}

/** Said beside a condition on the budget total in a round that asks for no budget lines. */
export const NO_BUDGET_LINES =
  'This round does not ask for budget lines, so the amount asked for is never known and this never matches. Use the form’s own amount question instead, under Answers on the application form.';

const answerKinds: Record<string, ValueKind> = {
  single_choice: 'choice',
  dropdown: 'choice',
  multiple_choice: 'multi',
  yes_no: 'yes_no',
  number: 'number',
  currency: 'money',
  date: 'date',
};

const fieldKinds: Record<string, ValueKind> = {
  choice: 'choice',
  select: 'choice',
  multi_choice: 'multi',
  yes_no: 'yes_no',
  number: 'number',
  money: 'money',
  date: 'date',
};

export const readableKey = (source: string, ref: string) => `${source}:${ref}`;

/** Everything a condition can read for this round, grouped as the picker shows it. */
export function readables(options: FlowOptions): Readable[] {
  const { currency } = options;
  return [
    {
      key: readableKey('amount', ''),
      source: 'amount',
      ref: '',
      label: 'The amount asked for (budget total)',
      group: 'The application',
      kind: 'money',
      choices: [],
      currency,
      ...(options.budgetLines ? {} : { unavailable: NO_BUDGET_LINES }),
    },
    ...options.questions.map((question): Readable => ({
      key: readableKey('answer', question.id),
      source: 'answer',
      ref: question.id,
      label: question.label,
      group: 'Answers on the application form',
      kind: answerKinds[question.type] ?? 'text',
      choices: question.options,
      currency,
    })),
    ...options.fields.map((field): Readable => ({
      key: readableKey(field.record === 'grant' ? 'grant_field' : 'organisation_field', field.key),
      source: field.record === 'grant' ? 'grant_field' : 'organisation_field',
      ref: field.key,
      label: field.label,
      group:
        field.record === 'grant'
          ? 'Your fields on the application'
          : 'Your fields on the organisation',
      kind: fieldKinds[field.type] ?? 'text',
      choices: field.options.map(({ key, label }) => ({ value: key, label })),
      currency: options.baseCurrency,
    })),
  ];
}

/** The tests that suit what a condition reads. */
export function testsFor(readable: Pick<Readable, 'kind' | 'source'>): ConditionTest[] {
  if (readable.source === 'amount') return ['at_least', 'at_most'];
  switch (readable.kind) {
    case 'choice':
      return ['is', 'is_not', 'answered', 'not_answered'];
    case 'multi':
      return ['includes', 'is_not', 'answered', 'not_answered'];
    case 'yes_no':
    case 'date':
      return ['is', 'answered', 'not_answered'];
    case 'number':
    case 'money':
      return ['at_least', 'at_most', 'is', 'answered', 'not_answered'];
    case 'text':
      return ['is', 'is_not', 'includes', 'answered', 'not_answered'];
  }
}

export const needsValue = (test: ConditionTest) => test !== 'answered' && test !== 'not_answered';

/** A first value for a test of this kind, so a new condition is never empty. */
export function startingValue(readable: Readable, test: ConditionTest): FlowCondition['value'] {
  if (!needsValue(test)) return null;
  switch (readable.kind) {
    case 'yes_no':
      return true;
    case 'number':
    case 'money':
      return 0;
    case 'choice':
    case 'multi':
      return readable.choices[0]?.value ?? '';
    default:
      return '';
  }
}

/** A new condition reading this, with a test and value that suit it. */
export function conditionFor(readable: Readable): FlowCondition {
  const test = testsFor(readable)[0] ?? 'answered';
  return { source: readable.source, ref: readable.ref, test, value: startingValue(readable, test) };
}

/** The condition with a different test, its value kept where it still makes sense. */
export function withTest(
  condition: FlowCondition,
  readable: Readable | undefined,
  test: ConditionTest,
) {
  if (!needsValue(test)) return { ...condition, test, value: null };
  if (condition.value !== null || readable === undefined) return { ...condition, test };
  return { ...condition, test, value: startingValue(readable, test) };
}

/** A condition's value in words. */
function valueWords(condition: FlowCondition, readable: Readable | undefined): string {
  const { value } = condition;
  if (value === null) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (readable?.kind === 'money' && typeof value === 'number') {
    return formatMoney({ amountMinor: value, currency: readable.currency });
  }
  if (typeof value === 'string') {
    const choice = readable?.choices.find((item) => item.value === value);
    return choice?.label ?? `“${value}”`;
  }
  return String(value);
}

/** A condition in words, such as "Region is North". */
export function conditionWords(condition: FlowCondition, all: readonly Readable[]): string {
  const readable = all.find((item) => item.key === readableKey(condition.source, condition.ref));
  const name = readable?.label ?? 'A question or field that is no longer there';
  const value = valueWords(condition, readable);
  return [name, conditionTests[condition.test], value].filter((part) => part !== '').join(' ');
}

/** Every condition in words, joined as they all must hold. */
export const conditionsWords = (conditions: readonly FlowCondition[], all: readonly Readable[]) =>
  conditions.map((condition) => conditionWords(condition, all)).join(', and ');

/** An id for a new rule, path or action, unique enough within one flow. */
export function newItemId(prefix: 'rule' | 'path' | 'act', taken: ReadonlySet<string>): string {
  for (;;) {
    const random = Math.random()
      .toString(36)
      .slice(2, 10)
      .replace(/[^a-z0-9]/g, 'x');
    const id = `${prefix}_${random}`;
    if (!taken.has(id)) return id;
  }
}

/** Every id the flow uses. */
export const takenIds = (flow: Flow) =>
  new Set([
    ...flow.arrival.map(({ id }) => id),
    ...flow.paths.map(({ id }) => id),
    ...flow.actions.map(({ id }) => id),
  ]);

/** The canvas. Stages are cards of this size, in a row under the start. */
export const CARD = { width: 168, height: 100 } as const;
export const START = { x: 24, y: 8, width: 128, height: 52 } as const;
const FIRST_X = 24;
const GAP_X = 256;
const ROW_Y = 152;

/** Where a stage sits: where the manager put it, or in a row in stage order. */
export function placeOf(flow: Flow, stages: readonly Stage[], stageId: string) {
  const placed = flow.layout[stageId];
  if (placed !== undefined) return placed;
  const index = Math.max(
    0,
    stages.findIndex(({ id }) => id === stageId),
  );
  return { x: FIRST_X + index * GAP_X, y: ROW_Y };
}

/** The canvas's size, with room round the furthest card. */
export function canvasSize(flow: Flow, stages: readonly Stage[]) {
  let width = 640;
  let height = 320;
  for (const stage of stages) {
    const { x, y } = placeOf(flow, stages, stage.id);
    width = Math.max(width, x + CARD.width + 48);
    height = Math.max(height, y + CARD.height + 160);
  }
  return { width, height };
}

/** A flow to start from: each stage leads to the next, and nothing else moves. */
export function startingFlow(stages: readonly Stage[]): Flow {
  const paths: FlowPath[] = stages.slice(1).map((stage, index) => ({
    id: `path_${String(index + 1)}`,
    from: stages[index]?.id ?? stage.id,
    to: stage.id,
    label: '',
    when: [],
    signOff: 'never',
    signOffWhen: [],
  }));
  return { open: false, arrival: [], paths, actions: [], layout: {} };
}

/** A path's button words: its own label, or "Move to" the stage. */
export function pathWords(path: FlowPath, stages: readonly Stage[]): string {
  if (path.label !== '') return path.label;
  const to = stages.find(({ id }) => id === path.to)?.name ?? 'a removed stage';
  return `Move to ${to}`;
}

/** Where a path comes from, in words. */
export const fromWords = (path: FlowPath, stages: readonly Stage[]) =>
  path.from === 'any'
    ? 'Any stage'
    : (stages.find(({ id }) => id === path.from)?.name ?? 'A removed stage');

/** An action in words, such as "Add the label Urgent". */
export function actionWords(action: FlowAction, options: FlowOptions): string {
  switch (action.do) {
    case 'owner': {
      const name = options.members.find(({ id }) => id === action.member)?.name;
      return `Make ${name ?? 'someone no longer here'} the owner`;
    }
    case 'team': {
      const name = options.teams.find(({ id }) => id === action.team)?.name;
      return `Share it out among ${name ?? 'a removed team'}`;
    }
    case 'label': {
      const name = options.labels.find(({ id }) => id === action.label)?.name;
      return `Add the label ${name ?? 'that was removed'}`;
    }
    case 'field': {
      const field = options.fields.find(
        ({ record, key }) => record === 'grant' && key === action.key,
      );
      return `Set ${field?.label ?? action.key}`;
    }
  }
}

export { actionKinds };
