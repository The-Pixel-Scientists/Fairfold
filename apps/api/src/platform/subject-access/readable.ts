// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A subject access export as a document a person can read. The export file is
// for a computer: every column by its name in the database, and ids for
// everything a row points at. Article 12(1) asks for an answer that is easy
// to understand, and a member of staff has to check it for other people's
// details before it goes, so this writes the same rows as a Word document
// they can read, edit and send.
//
// What means nothing outside the database is left out: ids with no name, who
// on the staff changed a row, and empty columns. The file still holds them.

import { answerWordsSchema } from '@pixel-scientists/domain/forms';
import {
  currencySchema,
  formatDay,
  formatMoney,
  formatNumber,
  majorUnits,
  moduleIds,
  modules as tools,
  momentWords,
  type FormatCountry,
} from '@pixel-scientists/domain/platform';
import type {
  ShownValue,
  SubjectAccessExport,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';

import type { WordBlock } from '../word/document.ts';

export interface ReadableSettings {
  readonly funder: string;
  readonly timeZone: string;
  readonly formats: FormatCountry;
}

type Cell = SubjectDataRow[string];

/** Tables whose name in the database would mislead. Any other is called what it is called there. */
const TABLES: Readonly<Record<string, string>> = {
  'party.party': 'Record',
  'party.person': 'Name and contact details',
  'party.relationship': 'Link to an organisation',
  'party.consent': 'Choice about being contacted',
  'party.suppression': 'Address we do not write to',
  'party.value_history': 'Earlier detail',
  'app.earlier_value': 'What a record said before it was changed',
  'app.membership': 'Account',
  'app.message': 'Message',
  'app.file': 'File',
  'app.job_request': 'Export asked for',
  'platform.notice': 'Kept apart from this document',
};

const COLUMNS: Readonly<Record<string, string>> = {
  given_name: 'First name',
  family_name: 'Last name',
  created_at: 'Added to our records',
  custom: 'Other details',
  text: 'Note',
};

/** Columns that say how Fairfold keeps a row, and nothing about the person. */
const WORKINGS = new Set([
  'tenant_id',
  'id',
  'answers_version',
  'attempts',
  'definition_key',
  'from_kind',
  'object_kind',
  'position',
  'privacy_notice_version_id',
  'retries',
  'step_id',
  'subject_kind',
  'to_kind',
  'updated_at',
]);

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const MIDNIGHT = 'T00:00:00.000Z';
/** A code from a fixed list, such as `in_writing`. */
const CODE = /^[a-z]+(?:_[a-z0-9]+)*$/;
/** The end of a name that holds an amount in pence, such as `amountMinor`. */
const MINOR = /(?:_m|M)inor$/;
/** The most columns that still read well side by side on a page. */
const WIDEST = 7;
/** Longer text than this needs a line of its own, and not a narrow column. */
const LONGEST = 60;

const sentence = (name: string): string => {
  const words = name.replaceAll('_', ' ').trim();
  return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
};

const columnOf = (field: string): string => field.slice(field.lastIndexOf('.') + 1);

const columnWords = (column: string): string =>
  COLUMNS[column] ?? sentence(column.replace(/_(?:id|at|minor)$/, ''));

const ADDED = 'created_at';

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && (DAY.test(value) || MOMENT.test(value));

/** The days and times a row says something happened, but for when it was kept or changed. */
const datesOf = (row: SubjectDataRow): string[] =>
  Object.entries(row).flatMap(([field, { value }]) =>
    isDate(value) && !WORKINGS.has(columnOf(field)) && columnOf(field) !== ADDED ? [value] : [],
  );

/** The day a row belongs to, so that a list reads in the order things happened. */
const dayOf = (table: string, row: SubjectDataRow): string => {
  const [first] = datesOf(row);
  const added = row[`${table}.${ADDED}`]?.value;
  return first ?? (isDate(added) ? added : '');
};

export function readableBlocks(
  file: SubjectAccessExport,
  { funder, timeZone, formats }: ReadableSettings,
): { readonly title: string; readonly blocks: readonly WordBlock[] } {
  const moment = (value: string): string => {
    const { day, time } = momentWords(Date.parse(value), timeZone, formats);
    return `${day} at ${time}`;
  };

  /** A piece of text: a date or a time as people write one, and anything else as it is. */
  const written = (value: string, column = ''): string => {
    if (DAY.test(value)) return formatDay(value, undefined, formats);
    if (!MOMENT.test(value)) return value;
    // The driver gives a day as its midnight.
    return value.endsWith(MIDNIGHT) && !column.endsWith('_at')
      ? formatDay(value, undefined, formats)
      : moment(value);
  };

  const plain = (value: Extract<ShownValue, string | number | boolean | null | object>): string => {
    if (value === null) return '';
    if (typeof value === 'string') return written(value);
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return formatNumber(value, {}, formats);
    return 'amountMinor' in value ? formatMoney(value, formats) : '';
  };

  /** An amount in pence, with its currency where the row says what it is in. */
  const amount = (value: string | number, row: SubjectDataRow, field: string): string => {
    const code = row[field.replace(/[^.]+$/, 'currency')]?.value;
    const currency = currencySchema.safeParse(code);
    const amountMinor = Number(value);
    if (currency.success) return formatMoney({ amountMinor, currency: currency.data }, formats);
    const major = majorUnits({ amountMinor, currency: 'GBP' });
    return formatNumber(major, { minimumFractionDigits: 2 }, formats);
  };

  /** A stored value with no words of its own. Ids in it are left out. */
  const stored = (value: unknown, column: string): string => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return formatNumber(value, {}, formats);
    if (typeof value === 'string') {
      if (UUID.test(value)) return '';
      return CODE.test(value) ? sentence(value) : written(value, column);
    }
    if (Array.isArray(value)) {
      return value
        .map((item) => stored(item, column))
        .filter((text) => text !== '')
        .join('\n');
    }
    return Object.entries(value as Record<string, unknown>)
      .flatMap(([key, held]) => {
        // Inside a stored list an amount is in pence under its own name, and a year is a number.
        const pence = typeof held === 'number' && MINOR.test(key);
        const text = pence
          ? formatNumber(
              majorUnits({ amountMinor: held, currency: 'GBP' }),
              { minimumFractionDigits: 2 },
              formats,
            )
          : typeof held === 'number' && key === 'year'
            ? String(held)
            : stored(held, key);
        if (text === '') return [];
        return [UUID.test(key) ? text : `${sentence(key.replace(MINOR, ''))}: ${text}`];
      })
      .join('\n');
  };

  interface Fact {
    readonly label: string;
    readonly text: string;
    readonly table?: Extract<ShownValue, { columns: string[] }>;
  }

  const shownFacts = (label: string, shown: ShownValue): Fact[] => {
    if (typeof shown !== 'object' || shown === null) return [{ label, text: plain(shown) }];
    if (Array.isArray(shown)) return [{ label, text: shown.join('\n') }];
    if ('answers' in shown) {
      return shown.answers.flatMap(({ question, answer }) => shownFacts(question, answer));
    }
    return 'columns' in shown
      ? [{ label, text: '', table: shown }]
      : [{ label, text: plain(shown) }];
  };

  const facts = (row: SubjectDataRow): Fact[] =>
    Object.entries(row).flatMap(([field, cell]: [string, Cell]) => {
      const column = columnOf(field);
      if (WORKINGS.has(column) || column.endsWith('_by') || cell.value === null) return [];
      // When a row was kept says little beside a date of its own.
      if (column === ADDED && datesOf(row).length > 0) return [];
      const label = cell.question ?? columnWords(column);
      if (cell.shown !== undefined) return shownFacts(label, cell.shown);
      if (column === 'currency') return [];
      const { value } = cell;
      // What someone wrote is theirs, so it is never made to look like a code from a list.
      const own = cell.question === undefined ? undefined : answerWordsSchema.safeParse(value);
      if (own?.success === true) return shownFacts(label, own.data);
      const text =
        column.endsWith('_minor') && (typeof value === 'string' || typeof value === 'number')
          ? amount(value, row, field)
          : stored(value, column);
      return [{ label, text }];
    });

  const hasSomething = ({ text, table }: Fact): boolean =>
    text !== '' || (table !== undefined && table.rows.length > 0);

  const asList = (rows: readonly (readonly Fact[])[]): WordBlock | null => {
    const columns = [...new Set(rows.flatMap((row) => row.map(({ label }) => label)))];
    const fits = rows.every(
      (row) =>
        new Set(row.map(({ label }) => label)).size === row.length &&
        row.every(({ text, table }) => table === undefined && text.length <= LONGEST),
    );
    if (rows.length < 2 || columns.length > WIDEST || !fits) return null;
    return {
      type: 'table',
      columns,
      rows: rows.map((row) =>
        columns.map((column) => row.find(({ label }) => label === column)?.text ?? ''),
      ),
    };
  };

  const oneRecord = (row: readonly Fact[]): WordBlock[] => {
    const simple = row.filter(({ table }) => table === undefined);
    return [
      ...(simple.length === 0
        ? []
        : [
            {
              type: 'table' as const,
              columns: ['Detail', 'What we hold'],
              widths: [1, 2],
              rows: simple.map(({ label, text }) => [label, text]),
            },
          ]),
      ...row.flatMap(({ label, table }) =>
        table === undefined
          ? []
          : [
              { type: 'paragraph' as const, text: label },
              {
                type: 'table' as const,
                columns: table.columns,
                rows: table.rows.map((cells) => cells.map(plain)),
              },
            ],
      ),
    ];
  };

  const tableBlocks = (table: string, held: readonly SubjectDataRow[]): WordBlock[] => {
    const rows = held
      .toSorted((a, b) => dayOf(table, a).localeCompare(dayOf(table, b)))
      .map((row) => facts(row).filter(hasSomething))
      .filter((row) => row.length > 0);
    if (rows.length === 0) return [];
    const words = TABLES[table] ?? sentence(columnOf(table));
    const heading = (text: string) => ({ type: 'heading' as const, level: 2 as const, text });
    const list = asList(rows);
    if (list !== null) return [heading(`${words}: ${String(rows.length)}`), list];
    return rows.flatMap((row, index) => [
      heading(
        rows.length === 1 ? words : `${words} ${String(index + 1)} of ${String(rows.length)}`,
      ),
      ...oneRecord(row),
    ]);
  };

  const person = file.modules.party?.['party.person']?.at(-1) ?? {};
  const nameOf = (column: string): string => {
    const value = person[`party.person.${column}`]?.value;
    return typeof value === 'string' ? value : '';
  };
  const who = [nameOf('given_name'), nameOf('family_name')].filter((name) => name !== '').join(' ');
  const made = formatDay(file.createdAt, undefined, formats);

  const order = [
    'party',
    ...moduleIds.filter((id) => id !== 'party' && id !== 'platform'),
  ] as const;
  const sections = [...order, 'platform' as const].flatMap((id): WordBlock[] => {
    const blocks = Object.entries(file.modules[id] ?? {}).flatMap(([table, rows]) =>
      tableBlocks(table, rows),
    );
    const text = id === 'platform' ? 'Your account and files' : tools[id].label;
    return blocks.length === 0 ? [] : [{ type: 'heading', level: 1, text }, ...blocks];
  });

  return {
    title: `The personal data we hold about ${who === '' ? 'you' : who}`,
    blocks: [
      {
        type: 'paragraph',
        text: `${funder} made this document on ${made}. It is grouped by the part of our records each detail is in.`,
      },
      ...sections,
      { type: 'heading', level: 1, text: 'Changes to these records' },
      {
        type: 'paragraph',
        text:
          file.auditEvents.length === 0
            ? 'We hold no history of changes that names you.'
            : `We also keep a history of when these records were made and changed, with ${
                file.auditEvents.length === 1
                  ? '1 entry that names you'
                  : `${formatNumber(file.auditEvents.length, {}, formats)} entries that name you`
              }. It holds codes and dates and none of what the records say. Ask us if you would like a copy.`,
      },
    ],
  };
}
