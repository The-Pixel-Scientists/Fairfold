// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Questions that are one of the funder's own fields (platform/fields.ts). The
// form builder makes such a question from the field, copying its name, hint,
// kind and choices, and marks it `savesTo` the field. When the form is sent,
// the answer is saved to the record as that field's value: an application
// form saves to the application and to the applicant's organisation, a
// progress report form to the grant. The answer stays in the form's answers
// as well, so the form reads the same whatever later happens to the field.
//
// A question keeps working if the field later changes kind or loses a
// choice: an answer that no longer suits the field is left out of the record,
// never refused, so a change in settings can never stop an applicant sending.

import {
  customValueProblem,
  fieldsFor,
  MAX_CUSTOM_LONG_TEXT,
  MAX_CUSTOM_TEXT,
  offeredOptions,
  type CustomField,
  type CustomFieldRecord,
  type CustomValue,
  type CustomValues,
} from '../platform/fields.ts';
import type { Currency } from '../platform/money.ts';
import {
  fieldAudiences,
  type FormField,
  type Question,
  type SavedRecord,
  type SavesTo,
} from './definition.ts';
import type { FormDefinition } from './rules.ts';
import { visibleFields, type Answers } from './visibility.ts';

/** The question type each kind of field is asked as. */
const questionType = {
  text: 'short_text',
  long_text: 'long_text',
  number: 'number',
  money: 'currency',
  date: 'date',
  yes_no: 'yes_no',
  choice: 'single_choice',
  select: 'dropdown',
  multi_choice: 'multiple_choice',
  email: 'email',
  url: 'url',
  phone: 'phone',
} as const satisfies Record<CustomField['type'], Question['type']>;

/** The fields a form for these records can ask, each with the record its answer goes to. */
export function askableFields(
  fields: readonly CustomField[],
  records: readonly SavedRecord[],
): { field: CustomField; record: SavedRecord }[] {
  return records.flatMap((record) =>
    fieldsFor(fields, record as CustomFieldRecord).map((field) => ({ field, record })),
  );
}

/**
 * A new question asking the field, saved to `record`. Its id is the caller's,
 * because ids are made once, by the builder. Personal fields are classified
 * personal; the rest internal. `base` is the funder's base currency, which
 * its money fields are in (#238).
 */
export function questionFromField(
  field: CustomField,
  record: SavedRecord,
  id: string,
  base: Currency,
): Question {
  const common = {
    id,
    label: field.label,
    ...(field.help === '' ? {} : { hint: field.help }),
    required: false,
    identity: false,
    audiences: [...fieldAudiences],
    classification:
      field.classification === 'personal' ? ('personal' as const) : ('internal' as const),
    conditions: [],
    savesTo: { record, key: field.key },
  };
  const options = offeredOptions(field).map(({ key, label }) => ({ value: key, label }));
  switch (questionType[field.type]) {
    case 'short_text':
      return { ...common, type: 'short_text', maxCharacters: MAX_CUSTOM_TEXT };
    case 'long_text':
      return { ...common, type: 'long_text', maxCharacters: MAX_CUSTOM_LONG_TEXT };
    case 'number':
      return { ...common, type: 'number', wholeNumber: false };
    case 'currency':
      return { ...common, type: 'currency', currency: base, minMinor: 0 };
    case 'single_choice':
      return { ...common, type: 'single_choice', options };
    case 'dropdown':
      return { ...common, type: 'dropdown', options };
    case 'multiple_choice':
      return { ...common, type: 'multiple_choice', options };
    case 'date':
      return { ...common, type: 'date' };
    case 'yes_no':
      return { ...common, type: 'yes_no' };
    case 'email':
      return { ...common, type: 'email' };
    case 'url':
      return { ...common, type: 'url' };
    case 'phone':
      return { ...common, type: 'phone' };
  }
}

/** The answer as the field's value, or undefined when it cannot be one. */
function valueOf(answer: unknown): CustomValue | undefined {
  if (typeof answer === 'string') return answer.trim() === '' ? undefined : answer.trim();
  if (typeof answer === 'number' || typeof answer === 'boolean') return answer;
  if (Array.isArray(answer) && answer.every((item) => typeof item === 'string')) {
    return answer.length === 0 ? undefined : answer;
  }
  if (
    answer !== null &&
    typeof answer === 'object' &&
    'amountMinor' in answer &&
    typeof answer.amountMinor === 'number'
  ) {
    return answer.amountMinor;
  }
  return undefined;
}

/** The question's link to a field, where it has one. */
export function savesToOf(field: FormField): SavesTo | undefined {
  return field.type === 'content' ? undefined : field.savesTo;
}

/**
 * The values a sent form saves to each record: one per question that is a
 * field, is shown for these answers and was answered, and whose answer suits
 * the field as defined now. Fields the funder has since removed are skipped,
 * and so is an amount in another currency than `base`, the funder's own, which
 * its money fields are in: saved, it would read as another amount.
 */
export function savedValues(
  definition: FormDefinition,
  answers: Answers,
  fields: readonly CustomField[],
  base: Currency,
): Record<SavedRecord, CustomValues> {
  const saved: Record<SavedRecord, CustomValues> = { organisation: {}, person: {}, grant: {} };
  const shown = visibleFields(definition, answers);
  for (const question of shown) {
    const link = savesToOf(question);
    if (link === undefined) continue;
    if (question.type === 'currency' && question.currency !== base) continue;
    const field = fieldsFor(fields, link.record).find(({ key }) => key === link.key);
    const value = valueOf(answers[question.id]);
    if (field === undefined || value === undefined) continue;
    if (customValueProblem(field, value) !== null) continue;
    saved[link.record][field.key] = value;
  }
  return saved;
}
