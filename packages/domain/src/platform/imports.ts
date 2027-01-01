// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bringing data in from another system (ADR 0067). Each tool checks and
// loads its own kinds of file, under its own permission. This is what they
// share: the systems a funder brings data from, the matchings of a file's
// columns kept under a name for the next file, the list of every import, and
// how a cell is read as a date, an amount, a number or one of the funder's
// own fields.
//
// A matching holds column headings and the words a system uses for a choice,
// never a row's value.

import { z } from 'zod';

import { defineRoute } from '../api/route.ts';
import type { Permission } from './access.ts';
import {
  cleanCustomText,
  customFieldSchema,
  isListed,
  type CustomField,
  type CustomValue,
} from './fields.ts';
import { isCurrency, minorDigitsOf, type Currency } from './money.ts';
import type { ModuleId } from './modules.ts';

const idSchema = z.uuid();

/** The kinds of file a funder can bring in, each the tool's that loads it. */
export const importKinds = {
  organisations: { label: 'Organisations', module: 'crm', permission: 'crm.imports.run' },
  people: { label: 'People', module: 'crm', permission: 'crm.imports.run' },
  applications: {
    label: 'Applications and decisions',
    module: 'grants',
    permission: 'grants.history.load',
  },
  payments: { label: 'Payments made', module: 'grants', permission: 'grants.history.load' },
} as const satisfies Record<
  string,
  { readonly label: string; readonly module: ModuleId; readonly permission: Permission }
>;

export type ImportKind = keyof typeof importKinds;

export const importKindIds = Object.keys(importKinds) as [ImportKind, ...ImportKind[]];

/** How a file writes a date that is not in ISO form: 03/04/2020 is 3 April or March 4. */
export const dateOrders = ['day_first', 'month_first'] as const;
export type DateOrder = (typeof dateOrders)[number];

const pad = (value: number) => String(value).padStart(2, '0');

function isoOf(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return `${String(year)}-${pad(month)}-${pad(day)}`;
}

/**
 * The ISO date a cell holds, or null: 2020-04-03, 2020-04-03T10:00:00 and
 * 2020/04/03 always; 03/04/2020, 3-4-2020 and 03.04.2020 by `order`; a
 * two-digit year is not taken, since nobody can say which century it means.
 */
export function readDate(cell: string, order: DateOrder): string | null {
  const text = cell.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
    text,
  );
  if (iso !== null) return isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?: [\d:.]+)?$/.exec(text);
  if (local === null) return null;
  const [first, second, year] = [Number(local[1]), Number(local[2]), Number(local[3])];
  return order === 'day_first' ? isoOf(year, second, first) : isoOf(year, first, second);
}

/** A number as a file writes it, with or without thousands separators; "1 200,00" is refused. */
const PLAIN_NUMBER = /^\d{1,3}(,\d{3})*(\.\d+)?$|^\d+(\.\d+)?$/;

/** The number a cell holds, or null: "1,250", "12.5" and "-3". A comma is a thousands separator only. */
export function readNumber(cell: string): number | null {
  const text = cell.trim();
  const sign = text.startsWith('-') ? -1 : 1;
  const digits = text.replace(/^[+-]/, '');
  if (!PLAIN_NUMBER.test(digits)) return null;
  const value = sign * Number(digits.replaceAll(',', ''));
  return Number.isFinite(value) ? value : null;
}

/**
 * "25.000": twenty-five thousand where a comma is the decimal mark and a full
 * stop sets off thousands, as in a file with semicolons between its columns.
 * No file writes pounds and pence to three places, so for a currency with
 * fewer the amount could be either and is refused, not read as twenty-five.
 */
export const groupedByFullStop = (amount: string, minorDigits: number): boolean =>
  minorDigits < 3 && /^[1-9]\d{0,2}(\.\d{3})+$/.test(amount);

/** The currencies each sign can stand for, the likeliest first. */
const SIGNS: Readonly<Record<string, readonly Currency[]>> = {
  '£': ['GBP', 'EGP'],
  '€': ['EUR'],
  '¥': ['JPY', 'CNY'],
  $: ['USD', 'CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'TWD', 'MXN', 'ARS', 'CLP', 'COP'],
};

/** Whether a sign on its own, or after its country as in "US$", can stand for `currency`. */
export function isSignOf(text: string, currency: Currency): boolean {
  const [, country = '', sign = ''] = /^([A-Z]{0,2})([£$€¥])$/.exec(text.trim()) ?? [];
  return (
    (SIGNS[sign]?.includes(currency) ?? false) &&
    (country === '' || country === currency.slice(0, 2))
  );
}

/** Three letters straight before, and straight after, the figures of an amount. */
const BEFORE_FIGURE = /^\s*[+-]?\s*([a-z]{3})\s*[+-]?[\d.]/i;
const AFTER_FIGURE = /\d\s*([a-z]{3})\s*$/i;

/** The currency an amount says it is in where that is not `currency`, as its code, or null. */
export function otherCurrencyIn(cell: string, currency: Currency): string | null {
  const code = [
    ...(cell.match(/[A-Z]{3}/g) ?? []),
    // In small letters only beside the figure: "12.50 try" is lira, and "try again" is not.
    ...[BEFORE_FIGURE, AFTER_FIGURE].map((beside) => beside.exec(cell)?.[1]?.toUpperCase() ?? ''),
  ].find((word) => isCurrency(word));
  if (code !== undefined) return code === currency ? null : code;
  const meant = SIGNS[/[£$€¥]/.exec(cell)?.[0] ?? ''];
  return meant === undefined || meant.includes(currency) ? null : (meant[0] ?? null);
}

/** An amount in `currency`'s minor units, zero included, or null. One in another currency is null. */
function minorOf(cell: string, currency: Currency): number | null {
  if (otherCurrencyIn(cell, currency) !== null) return null;
  const trimmed = cell.trim();
  const isOurs = (code: string) => code.toUpperCase() === currency;
  const { length } = currency;
  const after = isOurs(trimmed.slice(0, length)) ? trimmed.slice(length) : trimmed;
  const text = (isOurs(after.slice(-length)) ? after.slice(0, -length) : after)
    .trim()
    .replace(/^[£$€¥]\s*/, '');
  if (!PLAIN_NUMBER.test(text)) return null;
  const [whole = '0', fraction = ''] = text.replaceAll(',', '').split('.');
  const digits = minorDigitsOf(currency);
  if (groupedByFullStop(text, digits)) return null;
  if (fraction.length > digits && /[1-9]/.test(fraction.slice(digits))) return null;
  const minor = Number(whole + fraction.slice(0, digits).padEnd(digits, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

/**
 * The amount a cell holds in `currency`'s minor units, or null: "£25,000",
 * "25000.50", and "EUR 1,200" where the currency is EUR. "1 200,00" is refused
 * (a comma is a thousands separator only), and so is "25.000", which another
 * country reads as twenty-five thousand. Never negative or zero.
 */
export function readAmount(cell: string, currency: Currency): number | null {
  const minor = minorOf(cell, currency);
  return minor !== null && minor >= 1 ? minor : null;
}

const YES: ReadonlySet<string> = new Set(['yes', 'y', 'true', 't', '1', 'on']);
const NO: ReadonlySet<string> = new Set(['no', 'n', 'false', 'f', '0', 'off']);

/** Yes or no as other systems write it, or null. */
export function readYesNo(cell: string): boolean | null {
  const word = cell.trim().toLowerCase();
  return YES.has(word) ? true : NO.has(word) ? false : null;
}

/** What one of a file's words means for a field, once someone has said. */
export const importChoiceSchema = z.strictObject({
  field: z.string().regex(/^[a-z][a-z0-9_.]{1,59}$/),
  /** The word, or nothing for a cell that is blank or a column the file does not have. */
  value: z.string().trim().max(200),
  /** Fairfold's own code for it: a legal form, an outcome or a choice's key. */
  means: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,59}$/),
});

export type ImportChoice = z.infer<typeof importChoiceSchema>;

const sameWord = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What a cell means for a field by the matching, or the cell itself where nobody has said. */
export function meaningOf(choices: readonly ImportChoice[], field: string, cell: string): string {
  return (
    choices.find((choice) => choice.field === field && sameWord(choice.value, cell))?.means ?? cell
  );
}

/** What a field is when the file does not say, or undefined where nobody has said. */
export const meaningOfBlank = (choices: readonly ImportChoice[], field: string) =>
  choices.find((choice) => choice.field === field && choice.value === '')?.means;

/** Where a file has a heading, whatever its case, counting from 0, or -1. */
export const headingAt = (headings: readonly string[], heading: string): number =>
  headings.findIndex((each) => sameWord(each, heading));

/** How a matching reads the funder's own fields. */
export interface OwnFieldReading {
  /** The name the matching gives the field, as in `importChoiceSchema`. */
  readonly as: string;
  readonly choices: readonly ImportChoice[];
  readonly dates: DateOrder;
  readonly currency: Currency;
}

/**
 * The value a cell holds for one of the funder's own fields, or undefined
 * when it cannot be read as the field's kind. A choice is taken by the word
 * the matching gives it, its name or its key; several are split on `;`. The
 * caller still checks the value with customValueProblem.
 */
export function readOwnField(
  field: CustomField,
  cell: string,
  { as, choices, dates, currency }: OwnFieldReading,
): CustomValue | undefined {
  const keyOf = (word: string): string | undefined => {
    const wanted = meaningOf(choices, as, word);
    return field.options.find(({ key, label }) => sameWord(key, wanted) || sameWord(label, wanted))
      ?.key;
  };
  if (isListed(field.type)) {
    if (field.type !== 'multi_choice') return keyOf(cell);
    const keys = cell
      .split(';')
      .filter((word) => word.trim() !== '')
      .map(keyOf);
    const found = keys.filter((key) => key !== undefined);
    return found.length === keys.length ? [...new Set(found)] : undefined;
  }
  switch (field.type) {
    case 'number':
      return readNumber(cell) ?? undefined;
    case 'money':
      return minorOf(cell, currency) ?? undefined;
    case 'date':
      return readDate(cell, dates) ?? undefined;
    case 'yes_no':
      return readYesNo(cell) ?? undefined;
    default:
      return cleanCustomText(cell, field.type);
  }
}

/** The most systems, and the most matchings of one kind, a funder keeps. */
export const MAX_IMPORT_SOURCES = 50;
export const MAX_IMPORT_MATCHINGS = 100;
const NAME_MAX = 60;

const nameSchema = (what: string) =>
  z
    .string()
    .trim()
    .min(1, { error: `Enter the ${what}` })
    .max(NAME_MAX, { error: `The ${what} must be ${String(NAME_MAX)} characters or fewer` })
    .regex(/^[^\p{Cc}\p{Cf}]*$/u, { error: `The ${what} must not hold hidden characters` });

/** A system the funder brings data from, by the funder's own name for it. */
export const importSourceSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  /** Whether a record or an import names it. One that is used is renamed, not removed. */
  used: z.boolean(),
  /** When it was last renamed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type ImportSource = z.infer<typeof importSourceSchema>;

export const importSourceInputSchema = z.strictObject({ name: nameSchema('name of the system') });

export const matchedColumnSchema = z.strictObject({
  field: z.string().regex(/^[a-z][a-zA-Z0-9_.]{1,59}$/),
  heading: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\n\r\t]+$/),
});

export type MatchedColumn = z.infer<typeof matchedColumnSchema>;

const matchingFields = {
  kind: z.enum(importKindIds),
  columns: z.array(matchedColumnSchema).min(1).max(150),
  choices: z.array(importChoiceSchema).max(500),
  dates: z.enum(dateOrders),
} as const;

export const importMatchingInputSchema = z.strictObject({
  name: nameSchema('name of the matching'),
  sourceId: idSchema.nullable(),
  ...matchingFields,
});

export type ImportMatchingInput = z.input<typeof importMatchingInputSchema>;

export const importMatchingSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  source: z.strictObject({ id: idSchema, name: z.string() }).nullable(),
  ...matchingFields,
  /** When it was last saved, which a save over it is checked against (ADR 0089). */
  savedAt: z.iso.datetime(),
  savedBy: z.string().nullable(),
});

export type ImportMatching = z.infer<typeof importMatchingSchema>;

/** Where an import stands, in the words every tool's imports share. */
export const importStages = {
  checking: 'Checking',
  ready: 'Ready to bring in',
  part_done: 'Part done',
  nothing: 'Nothing to bring in',
  done: 'Done',
  failed: 'Could not be read',
} as const;

export type ImportStage = keyof typeof importStages;

/** One past import of any tool, as the page lists it. */
export const importSummarySchema = z.strictObject({
  id: idSchema,
  kind: z.enum(importKindIds),
  /** What the person called it, where the tool asks. */
  title: z.string().nullable(),
  source: z.string().nullable(),
  stage: z.enum(Object.keys(importStages) as [ImportStage, ...ImportStage[]]),
  startedAt: z.iso.datetime(),
  startedBy: z.string().nullable(),
  rows: z.int().nonnegative(),
  added: z.int().nonnegative(),
  changed: z.int().nonnegative(),
  refused: z.int().nonnegative(),
});

export type ImportSummary = z.infer<typeof importSummarySchema>;

/** An import as its tool lists it, by the member who started it. */
export type ImportEntry = Omit<ImportSummary, 'startedBy'> & { readonly startedBy: string };

/** Which of a tool's imports to list: the newest `limit` of `kinds` that started before `before`. */
export interface ImportPage {
  readonly kinds: readonly ImportKind[];
  readonly before: { readonly startedAt: string; readonly id: string } | null;
  readonly limit: number;
}

/** What a tool that brings data in gives the page that lists every import. */
export interface ImportContribution<Tx> {
  readonly module: ModuleId;
  /** Newest first, by the millisecond it started and then its id, both descending. */
  readonly list: (tx: Tx, page: ImportPage) => Promise<readonly ImportEntry[]>;
  /** The ids of the systems the tool's own records and imports name. */
  readonly sourcesUsed?: (tx: Tx) => Promise<readonly string[]>;
}

export const importListQuerySchema = z.strictObject({
  /** The last answer's `nextCursor`. */
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,200}$/)
    .optional(),
});

export const importListSchema = z.strictObject({
  /** The kinds the member may bring in: their permission, with the tool switched on. */
  kinds: z.array(z.enum(importKindIds)),
  imports: z.array(importSummarySchema),
  nextCursor: z.string().nullable(),
  sources: z.array(importSourceSchema),
  matchings: z.array(importMatchingSchema),
});

export type ImportList = z.infer<typeof importListSchema>;

/** What the first step of an import of one kind offers. */
export const importSetupSchema = z.strictObject({
  sources: z.array(importSourceSchema),
  matchings: z.array(importMatchingSchema),
  /** The funder's own fields the file can fill, for organisations and people. */
  fields: z.array(customFieldSchema),
});

export type ImportSetup = z.infer<typeof importSetupSchema>;

const imports = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.imports.use',
  scope: 'tenant',
} as const;

export const listImports = defineRoute({
  ...imports,
  method: 'GET',
  path: '/console/imports',
  summary: 'List every import of data from another system, the systems and the saved matchings',
  query: importListQuerySchema,
  responses: { 200: importListSchema },
});

export const getImportSetup = defineRoute({
  ...imports,
  method: 'GET',
  path: '/console/import-setup',
  summary: 'Read the systems, saved matchings and own fields for one kind of file',
  query: z.strictObject({ kind: z.enum(importKindIds) }),
  responses: { 200: importSetupSchema },
});

export const addImportSource = defineRoute({
  ...imports,
  method: 'POST',
  idempotent: true,
  path: '/console/import-sources',
  summary: 'Name a system the funder brings data from',
  body: importSourceInputSchema,
  responses: { 201: importSourceSchema },
});

export const renameImportSource = defineRoute({
  ...imports,
  method: 'PUT',
  refusesStale: true,
  path: '/console/import-sources/:sourceId',
  summary: 'Rename a system the funder brings data from',
  params: z.strictObject({ sourceId: idSchema }),
  body: importSourceInputSchema,
  responses: { 200: importSourceSchema },
});

export const removeImportSource = defineRoute({
  ...imports,
  method: 'DELETE',
  path: '/console/import-sources/:sourceId',
  summary: 'Remove a system that no record, import or matching names',
  params: z.strictObject({ sourceId: idSchema }),
  responses: { 204: null },
});

export const saveImportMatching = defineRoute({
  ...imports,
  method: 'PUT',
  refusesStale: true,
  path: '/console/import-matchings',
  summary: "Save how a file's columns match under a name, over any of that kind and name",
  body: importMatchingInputSchema,
  responses: { 200: importMatchingSchema },
});

export const removeImportMatching = defineRoute({
  ...imports,
  method: 'DELETE',
  path: '/console/import-matchings/:matchingId',
  summary: 'Remove a saved matching',
  params: z.strictObject({ matchingId: idSchema }),
  responses: { 204: null },
});

export const importRoutes = {
  listImports,
  getImportSetup,
  addImportSource,
  renameImportSource,
  removeImportSource,
  saveImportMatching,
  removeImportMatching,
} as const;
