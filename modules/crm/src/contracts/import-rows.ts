// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading one row of an import (ADR 0025, ADR 0067): the cells a mapping
// picked out, as the record they would make or change, and everything wrong
// with them by field and code. Party's own schemas decide. For a record that
// is already here the row is laid over the record's values, and a blank cell
// leaves the value alone. A cell's value never reaches an error.

import { emailSchema } from '@pixel-scientists/domain/auth';
import {
  countryCodeOf,
  customValueProblem,
  meaningOf,
  meaningOfBlank,
  readOwnField,
  type Currency,
  type CustomField,
  type CustomValues,
  type DateOrder,
  type ImportChoice,
} from '@pixel-scientists/domain/platform';
import {
  legalForms,
  organisationInputSchema,
  partyMessages,
  profileInputSchema,
  type NewParty,
  type PartyKind,
} from '@pixel-scientists/party/contracts';
import type { z } from 'zod';

import {
  importFields,
  isOwnImportField,
  ownImportField,
  REFERENCE_FIELD,
  requiredImportFields,
  type ImportColumnField,
  type ImportField,
  type ImportRowError,
  type ImportRowErrorCode,
} from './imports.ts';
import { EXTERNAL_ID } from './references.ts';

/**
 * Whether a spreadsheet would run a cell as a formula: one starting with
 * `=`, `@`, a tab or a carriage return, or with `+` or `-` and anything
 * but digits, spaces, brackets and hyphens, so `+44 7700 900982` is kept.
 */
export function isFormulaCell(value: string): boolean {
  if (/^[\t\r]/.test(value)) return true;
  const text = value.trimStart();
  return /^[=@]/.test(text) || (/^[+-]/.test(text) && !/^[+-][0-9][0-9 ()-]*$/.test(text));
}

export type ImportCells = Partial<Record<ImportColumnField, string>>;

/** How a file's cells are read: what its words mean, its dates and the funder's own fields. */
export interface ImportRules {
  readonly choices: readonly ImportChoice[];
  readonly dates: DateOrder;
  readonly currency: Currency;
  /** The funder's own fields on this kind of record. */
  readonly fields: readonly CustomField[];
}

export const plainRules: ImportRules = {
  choices: [],
  dates: 'day_first',
  currency: 'GBP',
  fields: [],
};

export interface ReadImportRow {
  readonly errors: ImportRowError[];
  /** The record as the row would leave it; null when the row has an error. */
  readonly party: NewParty | null;
  /** The funder's own fields the row fills. */
  readonly own: CustomValues;
  readonly reference: string | null;
}

/** A cell with something in it, or undefined. */
export const filled = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value;

/** A legal form as its code or its words, in any case. */
function legalForm(value: string | undefined): string | undefined {
  const wanted = value?.trim().toLowerCase();
  const match = Object.entries(legalForms).find(
    ([code, label]) => code === wanted || label.toLowerCase() === wanted,
  );
  return match?.[0] ?? value;
}

/** A web address with no scheme, as many systems keep it, is taken as an https one. */
const website = (value: string | undefined) =>
  value === undefined || /^[a-z][a-z0-9+.-]*:/i.test(value.trim())
    ? value
    : `https://${value.trim()}`;

type Values = Partial<Record<ImportField, string>>;

function organisationInput(values: Values) {
  const scheme = filled(values.identifier_scheme);
  const identifier = filled(values.identifier);
  const country = filled(values.country_code);
  return {
    name: values.name ?? '',
    legalForm: legalForm(values.legal_form),
    identifiers:
      scheme === undefined && identifier === undefined
        ? []
        : [{ scheme: scheme?.trim().toUpperCase(), identifier: identifier ?? '' }],
    registeredAddress: {
      line1: values.address_line1 ?? '',
      line2: filled(values.address_line2),
      town: values.town ?? '',
      postcode: values.postcode ?? '',
      countryCode: country === undefined ? undefined : (countryCodeOf(country) ?? country),
    },
    website: website(filled(values.website)),
  };
}

const personInputSchema = profileInputSchema.extend({ email: emailSchema.nullable() });

function personInput(values: Values) {
  return {
    givenName: values.given_name ?? '',
    familyName: values.family_name ?? '',
    email: filled(values.email) ?? null,
    phone: filled(values.phone),
  };
}

/** Where each import field sits in party's input schemas. */
const partyPaths = new Map<string, ImportField>([
  ['name', 'name'],
  ['legalForm', 'legal_form'],
  ['website', 'website'],
  ['registeredAddress.line1', 'address_line1'],
  ['registeredAddress.line2', 'address_line2'],
  ['registeredAddress.town', 'town'],
  ['registeredAddress.postcode', 'postcode'],
  ['registeredAddress.countryCode', 'country_code'],
  ['identifiers.0.identifier', 'identifier'],
  ['givenName', 'given_name'],
  ['familyName', 'family_name'],
  ['email', 'email'],
  ['phone', 'phone'],
]);

/** The import field an issue is about; any other identifier issue is about its scheme. */
function fieldAt(path: readonly PropertyKey[]): ImportField {
  const key = path.map(String).join('.');
  return partyPaths.get(key) ?? (key.startsWith('identifiers') ? 'identifier_scheme' : 'name');
}

function codeFor(issue: z.core.$ZodIssue): ImportRowErrorCode {
  if (issue.code === 'too_big') return 'too_long';
  if (issue.code === 'invalid_value' || issue.code === 'invalid_union') return 'not_in_list';
  // The type of organisation is refused in its own words, as a custom issue.
  if (issue.code === 'custom' && issue.message === partyMessages.legalForm) return 'not_in_list';
  if (issue.code === 'custom' && issue.message === partyMessages.hiddenCharacters) {
    return 'hidden_characters';
  }
  return 'not_valid';
}

/** The fields whose words a matching can give a meaning, and which it can fill where the file is blank. */
export const listedImportFields = ['legal_form', 'identifier_scheme', 'country_code'] as const;

export type ListedImportField = (typeof listedImportFields)[number];

const isListedField = (field: ImportField): field is ListedImportField =>
  (listedImportFields as readonly string[]).includes(field);

/** What a blank cell stands for: the record's own value, then what the matching says. */
function blankValue(field: ImportField, cells: ImportCells, choices: readonly ImportChoice[]) {
  if (!isListedField(field)) return undefined;
  // A register means nothing without a number from it.
  if (field === 'identifier_scheme' && filled(cells.identifier) === undefined) return undefined;
  return meaningOfBlank(choices, field);
}

/**
 * A row read by the file's rules, with at most one error a field: a formula,
 * a missing required field, then what party's schema or the funder's own
 * field refuses. `existing` is the record the row matches, as cells.
 */
export function readImportRow(
  target: PartyKind,
  cells: ImportCells,
  rules: ImportRules = plainRules,
  existing?: Values,
): ReadImportRow {
  const errors = new Map<ImportColumnField, ImportRowErrorCode>();
  const values: Values = {};
  for (const field of importFields[target]) {
    const cell = cells[field];
    if (cell !== undefined && isFormulaCell(cell)) errors.set(field, 'formula');
    const own = filled(cell);
    const value =
      own === undefined
        ? (existing?.[field] ?? blankValue(field, cells, rules.choices))
        : isListedField(field)
          ? meaningOf(rules.choices, field, own)
          : own;
    if (value !== undefined) values[field] = value;
    if (
      !errors.has(field) &&
      (requiredImportFields[target] as readonly string[]).includes(field) &&
      filled(value) === undefined
    ) {
      errors.set(field, 'required');
    }
  }

  const reference = filled(cells[REFERENCE_FIELD])?.trim() ?? null;
  if (reference !== null && !EXTERNAL_ID.test(reference)) {
    errors.set(REFERENCE_FIELD, isFormulaCell(reference) ? 'formula' : 'not_valid');
  }

  const own: CustomValues = {};
  for (const [name, raw] of Object.entries(cells)) {
    const cell = filled(raw);
    if (!isOwnImportField(name) || cell === undefined) continue;
    const field = rules.fields.find(({ key }) => ownImportField(key) === name);
    if (field === undefined) errors.set(name, 'unknown_field');
    else if (isFormulaCell(cell)) errors.set(name, 'formula');
    else {
      const value = readOwnField(field, cell, { ...rules, as: name });
      if (value === undefined) {
        errors.set(name, field.options.length > 0 ? 'not_in_list' : 'not_valid');
      } else if (customValueProblem(field, value) !== null) {
        errors.set(
          name,
          typeof value === 'string' && value.length > 500 ? 'too_long' : 'not_valid',
        );
      } else own[field.key] = value;
    }
  }

  const input =
    target === 'organisation'
      ? organisationInputSchema.safeParse(organisationInput(values))
      : personInputSchema.safeParse(personInput(values));
  for (const issue of input.error?.issues ?? []) {
    const field = fieldAt(issue.path);
    if (!errors.has(field)) errors.set(field, codeFor(issue));
  }
  return {
    errors: [...errors].map(([field, code]) => ({ field, code })),
    party:
      errors.size > 0 || !input.success ? null : ({ kind: target, input: input.data } as NewParty),
    own,
    reference,
  };
}

/** Everything wrong with one row of new records, at most one error a field. Never a value. */
export const importRowErrors = (
  target: PartyKind,
  cells: ImportCells,
  rules?: ImportRules,
): ImportRowError[] => readImportRow(target, cells, rules).errors;
