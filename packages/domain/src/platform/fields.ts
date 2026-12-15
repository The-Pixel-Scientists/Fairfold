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
// `public` may go out with the funder's published data. Neither is for
// personal data: a field holds facts about an organisation or a grant, never
// about a person, and its label and help say so to the staff who fill it.
//
// Removing a field keeps the values already recorded, unread, so adding it
// back with the same key brings them back.

import { z } from 'zod';

/** The kinds of value a field holds, with the words the settings page shows. */
export const customFieldTypes = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  choice: 'One choice from a list',
  multi_choice: 'Any choices from a list',
  yes_no: 'Yes or no',
} as const;

export type CustomFieldType = keyof typeof customFieldTypes;

/** The records a field can be on. */
export const customFieldRecords = {
  organisation: 'Organisations',
  grant: 'Applications and grants',
} as const;

export type CustomFieldRecord = keyof typeof customFieldRecords;

export const customFieldClassifications = {
  internal: 'Internal only',
  public: 'May be published',
} as const;

export const MAX_CUSTOM_FIELDS = 40;
export const MAX_CUSTOM_OPTIONS = 30;
export const MAX_CUSTOM_TEXT = 500;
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
});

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
      .max(2),
    classification: z.enum(['internal', 'public']),
    options: z.array(optionSchema).max(MAX_CUSTOM_OPTIONS).default([]),
  })
  .superRefine((field, issue) => {
    const listed = field.type === 'choice' || field.type === 'multi_choice';
    if (listed && field.options.length < 2) {
      issue.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Give a list field at least two choices',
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
  z.string().max(MAX_CUSTOM_TEXT),
  z.number(),
  z.boolean(),
  z.array(customFieldKeySchema).max(MAX_CUSTOM_OPTIONS),
  z.null(),
]);

export type CustomValue = z.infer<typeof customValueSchema>;

export const customValuesSchema = z.record(customFieldKeySchema, customValueSchema);

export type CustomValues = z.infer<typeof customValuesSchema>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Why a value does not suit its field, or null when it does. Null always does: it clears the field. */
export function customValueProblem(field: CustomField, value: CustomValue): string | null {
  if (value === null) return null;
  const options = new Set(field.options.map(({ key }) => key));
  switch (field.type) {
    case 'text':
      return typeof value === 'string' && value.trim().length > 0
        ? null
        : `${field.label} must be text`;
    case 'number':
      return typeof value === 'number' ? null : `${field.label} must be a number`;
    case 'date':
      return typeof value === 'string' &&
        DAY.test(value) &&
        !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
        ? null
        : `${field.label} must be a real date`;
    case 'yes_no':
      return typeof value === 'boolean' ? null : `${field.label} must be yes or no`;
    case 'choice':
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
 * for the record's fields, nulls dropped. Values of fields no longer
 * defined are kept as they were, unread. Throws the first problem found.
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
    const problem = customValueProblem(field, value);
    if (problem !== null) throw new CustomValueError(problem);
    if (value === null || (Array.isArray(value) && value.length === 0)) next.delete(key);
    else next.set(key, typeof value === 'string' ? value.trim() : value);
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

/** A value in words, as a list or an export shows it. */
export function customValueWords(field: CustomField, value: CustomValue | undefined): string {
  if (value === undefined || value === null) return '';
  const label = (key: string) => field.options.find((option) => option.key === key)?.label ?? key;
  if (field.type === 'yes_no') return value === true ? 'Yes' : 'No';
  if (field.type === 'choice' && typeof value === 'string') return label(value);
  if (field.type === 'multi_choice' && Array.isArray(value)) return value.map(label).join(', ');
  return String(value);
}

/** A record's fields with their values, as a record's page reads and changes them. */
export const customFieldValuesSchema = z.object({
  fields: z.array(customFieldSchema),
  values: customValuesSchema,
});

export type CustomFieldValues = z.infer<typeof customFieldValuesSchema>;

/** A change to a record's values: a value for each field changed, null to clear it. */
export const customValuesChangeSchema = z.strictObject({ values: customValuesSchema });
