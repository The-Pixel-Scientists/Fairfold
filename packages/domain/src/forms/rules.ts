// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The rules that join a definition's parts:
//   - every section and field id is used once;
//   - a condition reads a choice or yes or no question that comes before it,
//     with an answer that question can have, so conditions never form a cycle;
//   - a condition never reveals an answer: everyone who sees a field can see
//     every question that decides whether it shows;
//   - eligibility questions are required, seen by staff, and stop on some but
//     not all of their answers;
//   - options differ, lower limits are not above upper ones, and a form has
//     at most MAX_FIELDS questions;
//   - a table's column ids differ, only number and currency columns have a
//     total, and a table controls no condition (it is no choice question);
//   - a column's total is held only to a question of its own type, and
//     currency, that the same people see;
//   - a file question lists each type once, is never aggregate only, and
//     controls no condition or eligibility rule;
//   - each of the funder's own fields, questions from the bank and indicators
//     is asked once, and an indicator of money in the currency it is counted in;
//   - identity and file questions are personal or above, and a question is
//     special category exactly when it is aggregate only (ADRs 0030, 0032).

import type { z } from 'zod';

import { catalogueParams } from '../platform/messages.ts';
import { canSee, projectionAudiences } from './audience.ts';
import { classificationOf } from './classification.ts';
import {
  classifications,
  definitionShapeSchema,
  fieldsOf,
  type Condition,
  type DefinitionShape,
  type FormField,
  type TableColumn,
} from './definition.ts';
import { formMessages as m, MAX_FIELDS } from './messages.ts';
import { canCompare } from './table.ts';

type Path = (string | number)[];

interface Problem {
  path: Path;
  message: string;
}

/** The earlier question each condition reads, or a problem where it cannot. */
function conditionSources(
  conditions: readonly Condition[],
  earlier: ReadonlyMap<string, FormField>,
  path: Path,
  problems: Problem[],
): FormField[] {
  const sources: FormField[] = [];
  conditions.forEach((condition, index) => {
    const at = [...path, index];
    const source = earlier.get(condition.field);
    if (source === undefined) {
      problems.push({ path: [...at, 'field'], message: m.conditionSource });
      return;
    }
    const valid =
      'includes' in condition
        ? source.type === 'multiple_choice' &&
          source.options.some((option) => option.value === condition.includes)
        : source.type === 'yes_no'
          ? typeof condition.equals === 'boolean'
          : (source.type === 'single_choice' || source.type === 'dropdown') &&
            source.options.some((option) => option.value === condition.equals);
    const choice = ['single_choice', 'dropdown', 'multiple_choice', 'yes_no'].includes(source.type);
    if (!valid) problems.push({ path: at, message: choice ? m.conditionValue : m.conditionType });
    else sources.push(source);
  });
  return sources;
}

/** Problems a question and a table column of the same type share. */
function limitProblems(item: FormField | TableColumn, add: (key: string, message: string) => void) {
  if ('options' in item) {
    const values = item.options.map((option) => option.value);
    if (new Set(values).size !== values.length) add('options', m.optionsUnique);
  }
  if (item.type === 'number' && item.min !== undefined && item.max !== undefined) {
    if (item.min > item.max) add('min', m.limitOrder);
  }
  if (item.type === 'currency' && item.maxMinor !== undefined && item.minMinor > item.maxMinor) {
    add('minMinor', m.limitOrder);
  }
  if (item.type === 'date' && item.earliest !== undefined && item.latest !== undefined) {
    // Both are written year first, so they compare as text.
    if (item.earliest > item.latest) add('earliest', m.dateOrder);
  }
}

function fieldProblems(field: FormField, path: Path): Problem[] {
  const problems: Problem[] = [];
  const at = (where: Path) => (key: string, message: string) =>
    problems.push({ path: [...where, key], message });
  const add = at(path);
  limitProblems(field, add);
  if ('eligibility' in field && field.eligibility !== undefined) {
    if (!field.required) add('required', m.eligibilityRequired);
    if (!canSee(field, 'staff')) add('audiences', m.eligibilityStaff);
    if (field.type === 'single_choice') {
      const stops = field.eligibility.stopValues;
      const values = field.options.map((option) => option.value);
      if (!stops.every((value) => values.includes(value))) add('eligibility', m.eligibilityValues);
      else if (values.every((value) => stops.includes(value))) add('eligibility', m.eligibilityAll);
    }
  }
  if (field.type === 'multiple_choice') {
    const { minSelections = 0, maxSelections = field.options.length } = field;
    if (minSelections > maxSelections) add('minSelections', m.limitOrder);
    if (maxSelections > field.options.length) add('maxSelections', m.selectionsOptions);
  }
  if (field.type === 'table') {
    if (field.minRows > field.maxRows) add('minRows', m.limitOrder);
    const ids = new Set<string>();
    field.columns.forEach((column, c) => {
      const addColumn = at([...path, 'columns', c]);
      if (ids.has(column.id)) addColumn('id', m.columnIdUsedTwice);
      ids.add(column.id);
      if (column.total && column.type !== 'number' && column.type !== 'currency') {
        addColumn('total', m.totalType);
      }
      limitProblems(column, addColumn);
    });
  }
  if (field.type === 'file') {
    if (new Set(field.allowedTypes).size !== field.allowedTypes.length) {
      add('allowedTypes', m.fileTypesUnique);
    }
    if (field.audiences === 'aggregate_only') add('audiences', m.fileAudiences);
  }
  if (field.type !== 'content') {
    const level = classificationOf(field);
    if (classifications.indexOf(level) < classifications.indexOf('personal')) {
      if (field.type === 'file') add('classification', m.fileClassification);
      else if (field.identity) add('classification', m.identityClassification);
    }
    const aggregateOnly = field.audiences === 'aggregate_only';
    if (level === 'special_category' && !aggregateOnly) add('audiences', m.specialAudiences);
    if (aggregateOnly && level !== 'special_category') {
      add('classification', m.aggregateClassification);
    }
  }
  return problems;
}

/**
 * Totals held to another answer (#733), which may be asked before the table or
 * after it. Whoever sees one could work out the other, so both have the same
 * audiences.
 */
function comparedProblems(
  definition: DefinitionShape,
  fields: ReadonlyMap<string, FormField>,
): Problem[] {
  const problems: Problem[] = [];
  definition.sections.forEach((section, s) => {
    section.fields.forEach((field, f) => {
      if (field.type !== 'table') return;
      field.columns.forEach((column, c) => {
        if (!('mustEqual' in column) || column.mustEqual === undefined) return;
        const add = (message: string) =>
          problems.push({
            path: ['sections', s, 'fields', f, 'columns', c, 'mustEqual'],
            message,
          });
        const source = fields.get(column.mustEqual);
        if (!column.total) add(m.mustEqualTotal);
        else if (source === undefined || !canCompare(column, source)) add(m.mustEqualSource);
        else if (projectionAudiences.some((who) => canSee(field, who) !== canSee(source, who))) {
          add(m.mustEqualReveals);
        }
      });
    });
  });
  return problems;
}

/** Everything wrong between a definition's parts, with where it is. */
export function definitionProblems(definition: DefinitionShape): Problem[] {
  const problems: Problem[] = [];
  const ids = new Set<string>();
  const earlier = new Map<string, FormField>();
  const saved = new Set<string>();
  const measured = new Set<string>();
  const useId = (id: string, path: Path) => {
    if (ids.has(id)) problems.push({ path: [...path, 'id'], message: m.idUsedTwice });
    ids.add(id);
  };
  const banked = new Set<string>();
  definition.sections.forEach((section, s) => {
    const at = ['sections', s];
    useId(section.id, at);
    const sectionSources = conditionSources(
      section.conditions,
      earlier,
      [...at, 'conditions'],
      problems,
    );
    section.fields.forEach((field, f) => {
      const here = [...at, 'fields', f];
      useId(field.id, here);
      if (field.type !== 'content' && field.bankQuestion !== undefined) {
        if (banked.has(field.bankQuestion)) {
          problems.push({ path: [...here, 'bankQuestion'], message: m.bankQuestionTwice });
        }
        banked.add(field.bankQuestion);
      }
      const fieldSources = conditionSources(
        field.conditions,
        earlier,
        [...here, 'conditions'],
        problems,
      );
      for (const source of [...sectionSources, ...fieldSources]) {
        if (projectionAudiences.some((who) => canSee(field, who) && !canSee(source, who))) {
          problems.push({ path: [...here, 'conditions'], message: m.conditionReveals });
        }
      }
      problems.push(...fieldProblems(field, here));
      if (field.type !== 'content' && field.savesTo !== undefined) {
        const target = `${field.savesTo.record}.${field.savesTo.key}`;
        if (saved.has(target))
          problems.push({ path: [...here, 'savesTo'], message: m.savesToTwice });
        saved.add(target);
      }
      if ((field.type === 'number' || field.type === 'currency') && field.measures !== undefined) {
        if (measured.has(field.measures.indicatorId)) {
          problems.push({ path: [...here, 'measures'], message: m.measuresTwice });
        }
        measured.add(field.measures.indicatorId);
        if (field.type === 'currency' && field.currency !== (field.measures.currency ?? 'GBP')) {
          problems.push({ path: [...here, 'currency'], message: m.measuresCurrency });
        }
      }
      earlier.set(field.id, field);
    });
  });
  problems.push(...comparedProblems(definition, earlier));
  if (fieldsOf(definition).length > MAX_FIELDS) {
    problems.push({ path: ['sections'], message: m.tooManyFields });
  }
  return problems;
}

/** A whole definition: its shape, then the rules between its parts. */
export const formDefinitionSchema = definitionShapeSchema.superRefine((definition, context) => {
  for (const problem of definitionProblems(definition)) {
    context.addIssue({
      code: 'custom',
      path: problem.path,
      message: problem.message,
      params: catalogueParams,
    });
  }
});

export type FormDefinition = z.output<typeof formDefinitionSchema>;

export function parseDefinition(input: unknown) {
  return formDefinitionSchema.safeParse(input);
}

/**
 * Field ids that a new version gives another type, against the latest of the
 * earlier versions (in order) that had each id, and table columns likewise,
 * named `<field id>.<column id>`. An id always means the same question, and
 * a column id the same column, so publishing refuses a version with any.
 */
export function changedFieldTypes(
  earlier: readonly FormDefinition[],
  next: FormDefinition,
): string[] {
  const typesOf = (version: FormDefinition): [string, string][] =>
    fieldsOf(version).flatMap((field) => [
      [field.id, field.type],
      ...(field.type === 'table'
        ? field.columns.map((column): [string, string] => [`${field.id}.${column.id}`, column.type])
        : []),
    ]);
  const types = new Map<string, string>();
  for (const version of earlier) {
    for (const [id, type] of typesOf(version)) types.set(id, type);
  }
  return typesOf(next)
    .filter(([id, type]) => types.has(id) && types.get(id) !== type)
    .map(([id]) => id);
}
