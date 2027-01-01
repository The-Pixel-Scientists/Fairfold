// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures that come back from a funder's own warehouse (ADR 0130): a risk
// score, a deprivation decile or a forecast its analysts work out there,
// shown on the organisation, application or grant it is about. Each is
// described much as one of the funder's own fields is (fields.ts), so lists,
// segments and reports treat the two alike. The differences are that nobody
// types a figure, it always says where it came from and what day it is for,
// and it is only ever about an organisation or a grant, never a person.
//
// A figure informs. No code path may use one to move, decide, award or pay.

import { z } from 'zod';

import {
  cleanCustomText,
  customFieldKeySchema,
  customFieldSchema,
  customValueSchema,
  customValuesSchema,
  MAX_CUSTOM_MONEY_MINOR,
  MAX_CUSTOM_TEXT,
  type CustomField,
  type CustomValue,
} from './fields.ts';
import { currencySchema, minorDigitsOf, type Currency } from './money.ts';

/** The kinds of value a figure holds, with the words the set-up form shows. */
export const figureTypes = {
  number: 'Number',
  money: 'Amount of money',
  select: 'One of a list, such as High, Medium and Low',
  yes_no: 'Yes or no',
  date: 'Date',
  text: 'Short text',
} as const;

export type FigureType = keyof typeof figureTypes;

/** What a source's rows are about. */
export const figureRecords = {
  organisation: 'Organisations',
  grant: 'Applications and grants',
} as const;

export type FigureRecord = keyof typeof figureRecords;

/** A colour for a choice, always beside its words. */
export const figureTones = ['green', 'amber', 'red'] as const;
export type FigureTone = (typeof figureTones)[number];

export const figureOptionSchema = z.strictObject({
  key: customFieldKeySchema,
  label: z.string(),
  tone: z.enum(figureTones).nullable(),
});

/** One figure as kept with its source: the column it is read from, and how it is shown. */
export const figureSchema = z.strictObject({
  key: customFieldKeySchema,
  label: z.string(),
  help: z.string(),
  type: z.enum(Object.keys(figureTypes) as [FigureType, ...FigureType[]]),
  column: z.string(),
  options: z.array(figureOptionSchema),
});

export type Figure = z.infer<typeof figureSchema>;

/** The figures as stored, or none where the stored value does not pass. */
export function readFigures(stored: unknown): Figure[] {
  const parsed = z.array(figureSchema).safeParse(stored);
  return parsed.success ? parsed.data : [];
}

/** Every figure's key starts so, which keeps them apart from most of the funder's own fields. */
const PREFIX = 'wh_';

const slug = (words: string) =>
  words
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

function unused(base: string, taken: ReadonlySet<string>): string {
  let key = base;
  for (let index = 2; taken.has(key); index += 1) key = `${base}_${String(index)}`;
  return key;
}

/** `Risk_Score` → `wh_risk_score`, unlike any key in `taken`. */
export const figureKey = (column: string, taken: ReadonlySet<string>): string =>
  unused(`${PREFIX}${slug(column) || 'figure'}`.slice(0, 36), taken);

/** `High` → `c_high`, unlike any key in `taken`. */
export const choiceKey = (label: string, taken: ReadonlySet<string>): string =>
  unused(`c_${slug(label) || 'choice'}`.slice(0, 36), taken);

/** A figure in the shape of one of the funder's own fields, for lists, segments and reports. */
export const figureField = (figure: Figure, record: FigureRecord): CustomField => ({
  key: figure.key,
  label: figure.label,
  help: figure.help,
  type: figure.type,
  records: [record],
  classification: 'internal',
  options: figure.options.map(({ key, label }) => ({ key, label })),
});

const NUMBER = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const DAY_FIRST = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/;
const YES = new Set(['true', 't', 'yes', 'y', '1']);
const NO = new Set(['false', 'f', 'no', 'n', '0']);
/** The largest number a figure holds, so every warehouse can take it back. */
const MAX_NUMBER = 1e15;

/** A date a warehouse gave, as `YYYY-MM-DD`, or null when it is not a real one. */
export function warehouseDay(cell: string): string | null {
  const day = DAY_FIRST.exec(cell.trim())?.[1];
  if (day === undefined) return null;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day) ? day : null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * One cell of the warehouse's table as the figure's value: null for an empty
 * cell, `undefined` for one that is not of the figure's kind. Every cell comes
 * as text. Money is in whole units of the funder's currency, `1200.50`.
 */
export function figureValue(
  figure: Figure,
  cell: string | null,
  currency: Currency,
): CustomValue | undefined {
  const text = cell?.trim() ?? '';
  if (text === '') return null;
  switch (figure.type) {
    case 'number':
    case 'money': {
      if (!NUMBER.test(text)) return undefined;
      const number = Number(text);
      if (figure.type === 'number') {
        // Twelve figures are kept, which drops what floating point adds: 0.30000000000000004.
        return Math.abs(number) < MAX_NUMBER ? Number(number.toPrecision(12)) : undefined;
      }
      const minor = Math.round(Number((number * 10 ** minorDigitsOf(currency)).toPrecision(15)));
      return Math.abs(minor) <= MAX_CUSTOM_MONEY_MINOR ? minor + 0 : undefined;
    }
    case 'date':
      return warehouseDay(text) ?? undefined;
    case 'yes_no':
      return YES.has(text.toLowerCase()) ? true : NO.has(text.toLowerCase()) ? false : undefined;
    case 'select':
      return figure.options.find(({ key, label }) => same(label, text) || key === text)?.key;
    case 'text': {
      const words = cleanCustomText(text, 'text');
      if (words === '') return null;
      return words.length <= MAX_CUSTOM_TEXT ? words : undefined;
    }
  }
}

/** Whether a kept value still suits its figure, which may have changed since it was read. */
function suits(figure: Figure, value: CustomValue): boolean {
  switch (figure.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'money':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'yes_no':
      return typeof value === 'boolean';
    case 'date':
      return typeof value === 'string' && warehouseDay(value) !== null;
    case 'select':
      return figure.options.some(({ key }) => key === value);
    case 'text':
      return typeof value === 'string';
  }
}

/** The kept values that still suit their figures, by key. A null or a figure since removed is left out. */
export function shownFigures(
  figures: readonly Figure[],
  stored: unknown,
): Record<string, CustomValue> {
  const values = z.record(z.string(), customValueSchema).safeParse(stored);
  if (!values.success) return {};
  return Object.fromEntries(
    figures.flatMap((figure) => {
      const value = values.data[figure.key];
      return value === undefined || value === null || !suits(figure, value)
        ? []
        : [[figure.key, value]];
    }),
  );
}

/** One source's figures for a record, as its page shows them. */
export const figureGroupSchema = z.object({
  /** The source's name, such as "Risk model". */
  source: z.string(),
  /** What they are about: on a grant's page, some are about the organisation. */
  about: z.enum(['organisation', 'grant']),
  /** The day the warehouse says they are for, or null when it does not say. */
  asOf: z.iso.date().nullable(),
  readAt: z.iso.datetime(),
  figures: z.array(
    z.object({
      field: customFieldSchema,
      value: customValueSchema,
      tone: z.enum(figureTones).nullable(),
    }),
  ),
});

export type FigureGroup = z.infer<typeof figureGroupSchema>;

/** A record's fields with their values, as a record's page reads and changes them. */
export const customFieldValuesSchema = z.object({
  fields: z.array(customFieldSchema),
  values: customValuesSchema,
  /** The funder's base currency, which money fields are in (#238). */
  currency: currencySchema,
  /** Figures about the record from the funder's own warehouse, which nobody types. */
  figures: z.array(figureGroupSchema).default([]),
  /** When the record last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type CustomFieldValues = z.infer<typeof customFieldValuesSchema>;
