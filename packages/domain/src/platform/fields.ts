// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fields a funder defines for itself (issue 180): its own themes, regions,
// sizes and flags on organisations and grants, as typed values its staff
// fill in on each record. The admin defines them under Settings, Custom
// fields; the definitions live on the tenant (`app.tenant.custom_fields`,
// migration 0261) and each record keeps its values in its own `custom`
// column, keyed by the field's stable key.
//
// A field's classification says who may see its values beyond the funder's
// staff: `internal` stays inside Fairfold and its exports to the funder;
// `public` may go out with the funder's published data; `personal` is for a
// field on people (migration 0320), whose values are the person's personal
// data, so they go into the person's subject access export and are cleared
// when the person is erased. A field on organisations, grants or programmes
// holds facts about them, never about a person, and is never `personal`.
//
// A form question can be one of these fields (forms/definition.ts,
// `savesTo`): the builder copies the field's name, kind and choices into the
// question, and the applicant's answer is saved to the record when the
// application or report is sent.
//
// Removing a field keeps the values already recorded, unread, so adding it
// back with the same key brings them back.

import { z } from 'zod';

import { formatMoney, type Currency } from './money.ts';

/** The kinds of value a field holds, with the words the settings page shows. */
export const customFieldTypes = {
  text: 'Short text',
  long_text: 'Long text, in paragraphs',
  number: 'Number',
  money: 'Amount of money',
  date: 'Date',
  yes_no: 'Yes or no',
  choice: 'Radio buttons: pick one',
  select: 'Drop-down list: pick one',
  multi_choice: 'Tick boxes: pick any',
  email: 'Email address',
  url: 'Web address',
  phone: 'Phone number',
} as const;

export type CustomFieldType = keyof typeof customFieldTypes;

/** The kinds whose value is picked from the field's own list of choices. */
export const listedFieldTypes: readonly CustomFieldType[] = ['choice', 'select', 'multi_choice'];

/** Whether a field's value is picked from its own list of choices. */
export const isListed = (type: CustomFieldType) => listedFieldTypes.includes(type);

/** The records a field can be on. */
export const customFieldRecords = {
  organisation: 'Organisations',
  person: 'People',
  grant: 'Applications and grants',
  programme: 'Programmes',
} as const;

export type CustomFieldRecord = keyof typeof customFieldRecords;

export const customFieldClassifications = {
  internal: 'Internal only',
  public: 'May be published',
  personal: 'Personal data about the person',
} as const;

export type CustomFieldClassification = keyof typeof customFieldClassifications;

export const MAX_CUSTOM_FIELDS = 80;
export const MAX_CUSTOM_OPTIONS = 50;
/** The longest short text, web address and so on. */
export const MAX_CUSTOM_TEXT = 500;
/** The longest long text. */
export const MAX_CUSTOM_LONG_TEXT = 2000;
/** The largest amount of money, in pence: a thousand million pounds. */
export const MAX_CUSTOM_MONEY_MINOR = 100_000_000_000;
const MAX_LABEL = 60;
const MAX_HELP = 200;

const words = (max: number, what: string) =>
  z
    .string()
    .trim()
    .min(1, { error: `Enter the ${what}` })
    .max(max, { error: `The ${what} must be ${String(max)} characters or fewer` })
    .regex(/^[^\p{Cc}\p{Cf}]*$/u, { error: `The ${what} must not hold hidden characters` });

/**
 * A key: small letters, digits and underscores. Names the session owns
 * (tenant, actor, user, created_by, updated_by) are refused, so no value
 * map can pass one off as the caller's identity.
 */
export const customFieldKeySchema = z
  .string()
  .regex(/^(?!tenant|actor|user|created_by|updated_by)[a-z][a-z0-9_]{1,39}$/, {
    error:
      'A key starts with a small letter, has 2 to 40 small letters, digits or underscores, and does not start with tenant, actor, user, created_by or updated_by',
  });

const optionSchema = z.strictObject({
  key: customFieldKeySchema,
  label: words(MAX_LABEL, 'choice'),
  /** No longer offered. Records that have it keep it, and it still reads as its label. */
  retired: z.literal(true).optional(),
});

type FieldOption = z.infer<typeof optionSchema>;

/**
 * The choices to offer: those not retired, and any retired one the record
 * already has, so that changing something else never takes it away.
 */
export const offeredOptions = (
  field: { readonly options: readonly FieldOption[] },
  has: readonly string[] = [],
): FieldOption[] =>
  field.options.filter(({ key, retired }) => retired !== true || has.includes(key));

/** One field as the admin defines it. */
export const customFieldSchema = z
  .strictObject({
    key: customFieldKeySchema,
    label: words(MAX_LABEL, 'field name'),
    help: z
      .string()
      .trim()
      .max(MAX_HELP, { error: `The hint must be ${String(MAX_HELP)} characters or fewer` })
      .regex(/^[^\p{Cc}\p{Cf}]*$/u, { error: 'The hint must not hold hidden characters' })
      .default(''),
    type: z.enum(Object.keys(customFieldTypes) as [CustomFieldType, ...CustomFieldType[]]),
    records: z
      .array(z.enum(Object.keys(customFieldRecords) as [CustomFieldRecord, ...CustomFieldRecord[]]))
      .min(1, { error: 'Choose the records the field is on' })
      .max(Object.keys(customFieldRecords).length),
    classification: z.enum(['internal', 'public', 'personal']),
    options: z.array(optionSchema).max(MAX_CUSTOM_OPTIONS).default([]),
  })
  .superRefine((field, issue) => {
    const listed = isListed(field.type);
    const onPeople = field.records.includes('person');
    if (onPeople && (field.records.length > 1 || field.classification !== 'personal')) {
      issue.addIssue({
        code: 'custom',
        path: ['classification'],
        message:
          'A field on people holds personal data: put it on people alone and mark it as personal data',
      });
    }
    if (!onPeople && field.classification === 'personal') {
      issue.addIssue({
        code: 'custom',
        path: ['classification'],
        message: 'Only a field on people holds personal data',
      });
    }
    if (listed && field.options.length < 2) {
      issue.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Give a list field at least two choices',
      });
    } else if (listed && offeredOptions(field).length < 2) {
      issue.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Keep at least two choices that are still offered',
      });
    }
    if (!listed && field.options.length > 0) {
      issue.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Only a list field has choices',
      });
    }
    const keys = field.options.map(({ key }) => key);
    if (new Set(keys).size !== keys.length) {
      issue.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Each choice needs its own key',
      });
    }
    if (new Set(field.records).size !== field.records.length) {
      issue.addIssue({ code: 'custom', path: ['records'], message: 'Name each record once' });
    }
  });

export type CustomField = z.infer<typeof customFieldSchema>;

/** Every field a funder has defined, in the order its records show them. */
export const customFieldsSchema = z
  .strictObject({ fields: z.array(customFieldSchema).max(MAX_CUSTOM_FIELDS) })
  .superRefine(({ fields }, issue) => {
    const keys = fields.map(({ key }) => key);
    if (new Set(keys).size !== keys.length) {
      issue.addIssue({ code: 'custom', path: ['fields'], message: 'Each field needs its own key' });
    }
  });

export type CustomFields = z.infer<typeof customFieldsSchema>;

/** The definitions, and how many records have each choice, so that taking one off is no surprise. */
export const customFieldsResponseSchema = z.strictObject({
  fields: customFieldsSchema.shape.fields,
  inUse: z
    .array(z.strictObject({ field: z.string(), option: z.string(), records: z.int().positive() }))
    .optional(),
  /** When any of the organisation's own settings last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type CustomFieldsResponse = z.infer<typeof customFieldsResponseSchema>;

/** The definitions as stored, or none where the stored value does not pass. */
export function readCustomFields(stored: unknown): CustomField[] {
  const parsed = customFieldsSchema.safeParse(
    stored !== null && typeof stored === 'object' && 'fields' in stored ? stored : { fields: [] },
  );
  return parsed.success ? parsed.data.fields : [];
}

/** The fields on one kind of record. */
export const fieldsFor = (fields: readonly CustomField[], record: CustomFieldRecord) =>
  fields.filter((field) => field.records.includes(record));

/** A value as stored and sent: text, a number, a date, a choice's key, choices' keys or yes/no. */
export const customValueSchema = z.union([
  z.string().max(MAX_CUSTOM_LONG_TEXT),
  z.number(),
  z.boolean(),
  z.array(customFieldKeySchema).max(MAX_CUSTOM_OPTIONS),
  z.null(),
]);

export type CustomValue = z.infer<typeof customValueSchema>;

export const customValuesSchema = z.record(customFieldKeySchema, customValueSchema);

export type CustomValues = z.infer<typeof customValuesSchema>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const URL_ADDRESS = /^https?:\/\/[^\s/$.?#][^\s]*$/i;
const PHONE = /^\+?[0-9 ()-]{6,30}$/;

/** The field types whose value is words someone typed or pasted. */
const typedTypes: ReadonlySet<CustomFieldType> = new Set([
  'text',
  'long_text',
  'email',
  'url',
  'phone',
]);

/**
 * Characters a pasted value can carry that no one means to keep: control
 * characters (a line break aside), lone surrogates and the marks that turn
 * text direction, which can make words read differently from how they are
 * stored.
 */
const HIDDEN = /(?!\n)[\p{Cc}\p{Cs}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/**
 * Typed words as they are kept: composed (NFC), with line endings made `\n`,
 * tabs made spaces and hidden characters taken out, then trimmed. Only long
 * text keeps its line breaks; elsewhere each becomes a space.
 */
export function cleanCustomText(text: string, type: CustomFieldType): string {
  const lines = text
    .normalize('NFC')
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replaceAll('\t', ' ');
  const flat = type === 'long_text' ? lines : lines.replace(/\n+/g, ' ');
  return flat.replace(HIDDEN, '').trim();
}

const textOf = (value: CustomValue, max: number) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;

/** Why a value does not suit its field, or null when it does. Null always does: it clears the field. */
export function customValueProblem(field: CustomField, value: CustomValue): string | null {
  if (value === null) return null;
  const options = new Set(field.options.map(({ key }) => key));
  switch (field.type) {
    case 'text':
      return textOf(value, MAX_CUSTOM_TEXT)
        ? null
        : `${field.label} must be text of ${String(MAX_CUSTOM_TEXT)} characters or fewer`;
    case 'long_text':
      return textOf(value, MAX_CUSTOM_LONG_TEXT)
        ? null
        : `${field.label} must be text of ${String(MAX_CUSTOM_LONG_TEXT)} characters or fewer`;
    case 'email':
      return textOf(value, 254) && typeof value === 'string' && EMAIL.test(value.trim())
        ? null
        : `${field.label} must be an email address, such as name@example.org`;
    case 'url':
      return textOf(value, MAX_CUSTOM_TEXT) &&
        typeof value === 'string' &&
        URL_ADDRESS.test(value.trim())
        ? null
        : `${field.label} must be a web address starting https://`;
    case 'phone':
      return typeof value === 'string' && PHONE.test(value.trim())
        ? null
        : `${field.label} must be a phone number, such as 0161 496 0000`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
        ? null
        : `${field.label} must be a number`;
    case 'money':
      return Number.isSafeInteger(value) &&
        typeof value === 'number' &&
        value >= 0 &&
        value <= MAX_CUSTOM_MONEY_MINOR
        ? null
        : `${field.label} must be an amount of money, such as 1200.50`;
    case 'date':
      return typeof value === 'string' &&
        DAY.test(value) &&
        !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
        ? null
        : `${field.label} must be a real date`;
    case 'yes_no':
      return typeof value === 'boolean' ? null : `${field.label} must be yes or no`;
    case 'choice':
    case 'select':
      return typeof value === 'string' && options.has(value)
        ? null
        : `${field.label} must be one of its choices`;
    case 'multi_choice':
      return Array.isArray(value) && value.every((key) => options.has(key))
        ? null
        : `${field.label} must be among its choices`;
  }
}

/**
 * The values to store after a change: `stored` with `change` applied, only
 * for the record's fields, nulls dropped. Typed words are cleaned first
 * (cleanCustomText), so what is checked is what is kept. Values of fields no longer
 * defined are kept as they were, unread. A stored value the field no longer
 * takes, such as a choice since removed, shows as not recorded, so clearing
 * it is nobody's decision: it is kept too. Throws the first problem found.
 */
export function mergeCustomValues(
  fields: readonly CustomField[],
  record: CustomFieldRecord,
  stored: unknown,
  change: CustomValues,
): CustomValues {
  const own = new Map(fieldsFor(fields, record).map((field) => [field.key, field]));
  const next = new Map(Object.entries(readCustomValues(stored)));
  for (const [key, value] of Object.entries(change)) {
    const field = own.get(key);
    if (field === undefined) throw new CustomValueError(`There is no field ${key} on this record`);
    const kept =
      typeof value === 'string' && typedTypes.has(field.type)
        ? cleanCustomText(value, field.type)
        : value;
    const problem = customValueProblem(field, kept);
    if (problem !== null) throw new CustomValueError(problem);
    const had = next.get(key);
    if (kept === null && had !== undefined && customValueProblem(field, had) !== null) continue;
    if (kept === null || (Array.isArray(kept) && kept.length === 0)) next.delete(key);
    else next.set(key, typeof kept === 'string' ? kept.trim() : kept);
  }
  return Object.fromEntries(next);
}

export class CustomValueError extends Error {}

/** A record's stored values, or none where they do not pass. */
export function readCustomValues(stored: unknown): CustomValues {
  const parsed = customValuesSchema.safeParse(stored ?? {});
  return parsed.success ? parsed.data : {};
}

/** The record's values for its own fields only, as the console shows them. */
export function shownCustomValues(
  fields: readonly CustomField[],
  record: CustomFieldRecord,
  stored: unknown,
): CustomValues {
  const values = readCustomValues(stored);
  return Object.fromEntries(
    fieldsFor(fields, record).flatMap((field) => {
      const value = values[field.key];
      return value === undefined || customValueProblem(field, value) !== null
        ? []
        : [[field.key, value]];
    }),
  );
}

/**
 * A value in words, as a list or an export shows it. A money field is in the
 * funder's base currency (#238), which the record's answer carries.
 */
export function customValueWords(
  field: CustomField,
  value: CustomValue | undefined,
  currency: Currency = 'GBP',
): string {
  if (value === undefined || value === null) return '';
  const label = (key: string) => field.options.find((option) => option.key === key)?.label ?? key;
  if (field.type === 'yes_no') return value === true ? 'Yes' : 'No';
  if (field.type === 'money' && typeof value === 'number') {
    return formatMoney({ amountMinor: value, currency });
  }
  if ((field.type === 'choice' || field.type === 'select') && typeof value === 'string') {
    return label(value);
  }
  if (field.type === 'multi_choice' && Array.isArray(value)) return value.map(label).join(', ');
  return String(value);
}

/** A change to a record's values: a value for each field changed, null to clear it. */
export const customValuesChangeSchema = z.strictObject({ values: customValuesSchema });
