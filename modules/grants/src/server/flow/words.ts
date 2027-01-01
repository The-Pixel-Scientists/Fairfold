// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A round's flow in plain lines, as the round's history keeps the one a save
// replaced (ADR 0141): who or what it names may be renamed or gone by the
// time anybody reads it, so names are written in full.

import type { Question } from '@pixel-scientists/domain/forms';
import {
  customValueWords,
  fieldsFor,
  formatMoney,
  type Currency,
  type CustomField,
} from '@pixel-scientists/domain/platform';

import {
  conditionTests,
  type Flow,
  type FlowAction,
  type FlowCondition,
} from '../../contracts/index.ts';

interface Named {
  readonly id: string;
  readonly name: string | null;
}

export interface FlowNames {
  readonly stages: readonly Named[];
  readonly members: readonly Named[];
  readonly teams: readonly Named[];
  readonly labels: readonly Named[];
  readonly questions: readonly Question[];
  readonly fields: readonly CustomField[];
  readonly currency: Currency;
  readonly baseCurrency: Currency;
}

const nameOf = (list: readonly Named[], id: string) =>
  list.find((item) => item.id === id)?.name ?? 'one no longer there';

function conditionWords(condition: FlowCondition, names: FlowNames): string {
  const { source, ref, test, value } = condition;
  const said = (subject: string, words: string) =>
    [subject, conditionTests[test], words].filter((part) => part !== '').join(' ');
  const plain =
    value === null ? '' : value === true ? 'Yes' : value === false ? 'No' : String(value);
  if (source === 'amount') {
    return said(
      'the amount asked for',
      typeof value === 'number'
        ? formatMoney({ amountMinor: value, currency: names.currency })
        : plain,
    );
  }
  if (source === 'answer') {
    const question = names.questions.find(({ id }) => id === ref);
    const options = question !== undefined && 'options' in question ? question.options : undefined;
    const option = options?.find((item) => item.value === value);
    return said(question?.label ?? ref, option?.label ?? plain);
  }
  const record = source === 'grant_field' ? 'grant' : 'organisation';
  const field = fieldsFor(names.fields, record).find((item) => item.key === ref);
  // A field with many choices is tested for one of them.
  const tested = field?.type === 'multi_choice' && typeof value === 'string' ? [value] : value;
  return said(
    field?.label ?? ref,
    field === undefined ? plain : customValueWords(field, tested, names.baseCurrency),
  );
}

const allOf = (conditions: readonly FlowCondition[], names: FlowNames) =>
  conditions.map((condition) => conditionWords(condition, names)).join(', and ');

function actionWords(action: FlowAction, names: FlowNames): string {
  if (action.do === 'owner') return `make ${nameOf(names.members, action.member)} the owner`;
  if (action.do === 'team') return `share it out among ${nameOf(names.teams, action.team)}`;
  if (action.do === 'label') return `add the label ${nameOf(names.labels, action.label)}`;
  const field = fieldsFor(names.fields, 'grant').find((item) => item.key === action.key);
  const words =
    field === undefined
      ? String(action.value)
      : customValueWords(field, action.value, names.baseCurrency);
  return `set ${field?.label ?? action.key} to ${words}`;
}

/** The flow, a line for each rule, move and action. */
export function flowWords(flow: Flow, names: FlowNames): string {
  const stage = (id: string) => nameOf(names.stages, id);
  return [
    flow.open ? 'Staff may also make other moves.' : 'Staff may make only these moves.',
    ...flow.arrival.map(({ when, to }) => `Starts in ${stage(to)} when ${allOf(when, names)}.`),
    ...flow.paths.map(({ from, to, label, when, signOff, signOffWhen }) =>
      [
        `From ${from === 'any' ? 'any stage' : stage(from)} to ${stage(to)}`,
        label === '' ? '' : ` ("${label}")`,
        when.length === 0 ? '' : ` when ${allOf(when, names)}`,
        signOff === 'always' ? ', with sign-off' : '',
        signOff === 'when' ? `, with sign-off when ${allOf(signOffWhen, names)}` : '',
        '.',
      ].join(''),
    ),
    ...flow.actions.map(
      (action) => `On arriving in ${stage(action.stage)}, ${actionWords(action, names)}.`,
    ),
  ].join('\n');
}
