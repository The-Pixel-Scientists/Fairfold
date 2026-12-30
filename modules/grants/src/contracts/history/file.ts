// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A history file in the browser (#215): read once, its columns matched to
// Fairfold's fields by their headings (or by an earlier import's mapping),
// and sent in pages that carry only the columns the mapping names.

import {
  csvRecords,
  distinctCells,
  otherSeparator,
  type ImportMatching,
  type ImportMatchingInput,
  type MatchedColumn,
} from '@pixel-scientists/domain/platform';

import {
  HISTORY_PAGE,
  HISTORY_PAGE_BYTES,
  historyOutcomes,
  MAX_HISTORY_LINE,
  type HistoryKind,
  type HistoryMapping,
  type HistoryOutcome,
  type HistoryPage,
} from './routes.ts';

export interface HistoryFile {
  readonly headings: readonly string[];
  /** Each row's cells in heading order; row n of the file is rows[n - 1]. */
  readonly rows: readonly (readonly string[])[];
  /**
   * The row a spreadsheet shows each of them on, the headings being row 1 and
   * blank lines counted. Rows are sent and kept by their place among the rows
   * with something in them, which an import begun earlier relies on, so this
   * is only for showing a person where to look. It is sent with each row and
   * kept, so the page can show it later without the file.
   */
  readonly lines: readonly number[];
}

/** The file's headings and rows, or why it cannot be read. Blank lines are left out. */
export function readHistoryFile(text: string): HistoryFile | { readonly refusal: string } {
  // Commas, or the semicolons or tabs a spreadsheet set up for another country saves.
  const records = csvRecords(text, otherSeparator(text) ?? ',')
    .map((record, index) => ({ record, line: index + 1 }))
    .filter(({ record }) => record.some((cell) => cell.trim() !== ''));
  const [header, ...rows] = records.map(({ record }) => record);
  const lines = records.slice(1).map(({ line }) => line);
  if (header === undefined) return { refusal: 'The file is empty.' };
  // A heading a spreadsheet wrapped over two lines is still one heading, on one line.
  const headings = header.map((heading) => heading.replace(/\s+/g, ' ').trim());
  if (headings.some((heading) => heading === '')) {
    return { refusal: 'Every column needs a heading in the first row.' };
  }
  if (new Set(headings).size !== headings.length) {
    return { refusal: 'Two columns have the same heading. Give each column its own heading.' };
  }
  if (rows.length === 0) return { refusal: 'The file has headings but no rows.' };
  return { headings, rows, lines };
}

/** Every heading the mapping names, once each, in a fixed order. */
export function mappedHeadings(mapping: HistoryMapping): string[] {
  const columns =
    mapping.kind === 'applications'
      ? [
          mapping.columns.reference,
          mapping.columns.round,
          mapping.columns.organisation,
          mapping.columns.organisationName,
          mapping.columns.contactEmail,
          mapping.columns.submittedOn,
          mapping.columns.outcome,
          mapping.columns.awarded,
          mapping.columns.decidedOn,
          ...mapping.columns.answers,
        ]
      : [
          mapping.columns.reference,
          mapping.columns.application,
          mapping.columns.paidOn,
          mapping.columns.amount,
          mapping.columns.currency,
        ];
  return [...new Set(columns.filter((heading): heading is string => heading !== null))];
}

/**
 * The file's rows from `from` (counting from 1) in pages the API takes:
 * at most HISTORY_PAGE rows, and well under the size it allows.
 */
export function* historyPages(
  file: HistoryFile,
  mapping: HistoryMapping,
  from = 1,
): Generator<HistoryPage> {
  const headings = mappedHeadings(mapping);
  const positions = headings.map((heading) => file.headings.indexOf(heading));
  const budget = Math.floor(HISTORY_PAGE_BYTES * 0.6);
  let rows: HistoryPage['rows'][number][] = [];
  let size = 0;
  for (let index = from - 1; index < file.rows.length; index += 1) {
    const record = file.rows[index] ?? [];
    const cells = positions.map((position) => (position < 0 ? '' : (record[position] ?? '')));
    const bytes = cells.reduce((total, value) => total + value.length * 3 + 8, 16);
    if (rows.length > 0 && (rows.length === HISTORY_PAGE || size + bytes > budget)) {
      yield { headings, rows };
      rows = [];
      size = 0;
    }
    const line = file.lines[index];
    rows.push(
      line !== undefined && line >= 2 && line <= MAX_HISTORY_LINE
        ? { row: index + 1, line, cells }
        : { row: index + 1, cells },
    );
    size += bytes;
  }
  if (rows.length > 0) yield { headings, rows };
}

/** The values a column holds, each once, in the order they first appear. */
export function distinctValues(file: HistoryFile, heading: string, limit = 500): string[] {
  const position = file.headings.indexOf(heading);
  if (position < 0) return [];
  return distinctCells(file.rows, position, limit);
}

/** Words an earlier system may use for each outcome, in lower case. */
const outcomeWords: readonly [RegExp, HistoryOutcome][] = [
  [/withdr|cancel|retract/, 'withdrawn'],
  [/reserve|waiting|wait.?list|held/, 'waitlisted'],
  [/declin|reject|unsuccess|refus|not (funded|approved|awarded)|ineligible/, 'declined'],
  [/approv|award|fund|success|accept|grant(ed)?$|paid|complete|closed/, 'accepted'],
  [/pending|open|submitted|received|review|undecided|in progress/, 'undecided'],
];

/** The outcome a value most likely means, or null when it cannot be told. */
export function guessOutcome(value: string): HistoryOutcome | null {
  const text = value.trim().toLowerCase();
  return outcomeWords.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** Headings each field is often given, in lower case with spaces. */
const fieldHeadings = {
  applications: {
    reference: [
      'application id',
      'application reference',
      'reference',
      'ref',
      'id',
      'application number',
      'grant reference',
      'grant id',
    ],
    round: ['round', 'funding round', 'round name', 'call', 'scheme', 'fund'],
    organisation: [
      'charity number',
      'company number',
      'organisation identifier',
      'identifier',
      'organisation id',
      'registration number',
      'org id',
    ],
    organisationName: [
      'organisation',
      'organisation name',
      'organization',
      'organization name',
      'applicant',
      'applicant name',
      'account name',
      'name',
    ],
    contactEmail: ['email', 'contact email', 'email address', 'applicant email'],
    submittedOn: [
      'submitted',
      'date submitted',
      'submitted on',
      'received',
      'date received',
      'application date',
      'created date',
      'created',
    ],
    outcome: ['outcome', 'status', 'decision', 'stage', 'result'],
    awarded: ['amount awarded', 'awarded', 'award', 'grant amount', 'amount granted', 'amount'],
    decidedOn: [
      'decision date',
      'date decided',
      'decided',
      'decided on',
      'award date',
      'date of decision',
    ],
  },
  payments: {
    reference: ['payment id', 'payment reference', 'payment', 'reference', 'id', 'transaction id'],
    application: [
      'application id',
      'application reference',
      'grant reference',
      'grant id',
      'grant',
      'application',
    ],
    paidOn: ['paid', 'date paid', 'paid on', 'payment date', 'date'],
    amount: ['amount', 'amount paid', 'payment amount', 'value'],
    currency: ['currency', 'currency code'],
  },
} as const;

const plain = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * A first mapping for a file: each field to the heading that names it, or
 * to the heading an earlier import used when the file has it too.
 */
export function guessMapping(
  kind: HistoryKind,
  headings: readonly string[],
  earlier?: HistoryMapping | null,
): HistoryMapping {
  const taken = new Set<string>();
  const has = (heading: string | null | undefined) =>
    heading !== null && heading !== undefined && headings.includes(heading);
  const pick = (field: string, previous: string | null | undefined): string | null => {
    if (has(previous) && !taken.has(previous ?? '')) {
      taken.add(previous ?? '');
      return previous ?? null;
    }
    const names = (fieldHeadings[kind] as Record<string, readonly string[]>)[field] ?? [];
    for (const name of names) {
      const found = headings.find((heading) => plain(heading) === name && !taken.has(heading));
      if (found !== undefined) {
        taken.add(found);
        return found;
      }
    }
    return null;
  };
  const before = earlier?.kind === kind ? earlier : null;
  const dates = before?.dates ?? 'day_first';
  if (kind === 'payments') {
    const previous = before?.kind === 'payments' ? before.columns : null;
    return {
      kind,
      columns: {
        reference: pick('reference', previous?.reference) ?? '',
        application: pick('application', previous?.application) ?? '',
        paidOn: pick('paidOn', previous?.paidOn) ?? '',
        amount: pick('amount', previous?.amount) ?? '',
        currency: pick('currency', previous?.currency),
      },
      dates,
    };
  }
  const previous = before?.kind === 'applications' ? before : null;
  const columns = {
    reference: pick('reference', previous?.columns.reference) ?? '',
    round: pick('round', previous?.columns.round),
    organisation: pick('organisation', previous?.columns.organisation),
    organisationName: pick('organisationName', previous?.columns.organisationName),
    contactEmail: pick('contactEmail', previous?.columns.contactEmail),
    submittedOn: pick('submittedOn', previous?.columns.submittedOn) ?? '',
    outcome: pick('outcome', previous?.columns.outcome),
    awarded: pick('awarded', previous?.columns.awarded),
    decidedOn: pick('decidedOn', previous?.columns.decidedOn),
    answers: (previous?.columns.answers ?? []).filter(
      (heading) => has(heading) && !taken.has(heading),
    ),
  };
  return {
    kind,
    columns,
    roundId: previous?.roundId ?? null,
    outcomes: previous?.outcomes ?? [],
    dates,
  };
}

/**
 * The mapping with an outcome for each value its outcome column holds: the
 * one already matched, else the likeliest. A value nobody can guess is left
 * unmatched, so its rows are reported until someone matches it.
 */
export function withOutcomes(mapping: HistoryMapping, file: HistoryFile): HistoryMapping {
  if (mapping.kind !== 'applications') return mapping;
  const { outcome } = mapping.columns;
  const values = outcome === null ? [] : distinctValues(file, outcome);
  return {
    ...mapping,
    outcomes: values.flatMap((value) => {
      const matched =
        mapping.outcomes.find((known) => known.value === value)?.outcome ?? guessOutcome(value);
      return matched === null ? [] : [{ value, outcome: matched }];
    }),
  };
}

/**
 * The mapping as a matching to keep under a name (ADR 0067). A round is left
 * out: it belongs to one programme, and the next file may go into another.
 */
export function matchingOf(
  mapping: HistoryMapping,
): Pick<ImportMatchingInput, 'kind' | 'columns' | 'choices' | 'dates'> {
  const columns = Object.entries(mapping.columns).flatMap(([field, heading]): MatchedColumn[] =>
    (Array.isArray(heading) ? heading : [heading]).flatMap((each) =>
      each === null || each === '' ? [] : [{ field, heading: each }],
    ),
  );
  return {
    kind: mapping.kind,
    columns,
    choices:
      mapping.kind === 'applications'
        ? mapping.outcomes
            .filter(({ value }) => value.trim() !== '')
            .map(({ value, outcome }) => ({ field: 'outcome', value, means: outcome }))
        : [],
    dates: mapping.dates,
  };
}

/** A saved matching as a mapping for a file, leaving out what the file does not have. */
export function mappingFrom(matching: ImportMatching, file: HistoryFile): HistoryMapping | null {
  const { kind } = matching;
  if (kind !== 'applications' && kind !== 'payments') return null;
  const all = (field: string) =>
    matching.columns
      .filter((column) => column.field === field && file.headings.includes(column.heading))
      .map(({ heading }) => heading);
  const one = (field: string): string | null => all(field)[0] ?? null;
  const { dates } = matching;
  if (kind === 'payments') {
    return {
      kind,
      columns: {
        reference: one('reference') ?? '',
        application: one('application') ?? '',
        paidOn: one('paidOn') ?? '',
        amount: one('amount') ?? '',
        currency: one('currency'),
      },
      dates,
    };
  }
  return withOutcomes(
    {
      kind,
      columns: {
        reference: one('reference') ?? '',
        round: one('round'),
        organisation: one('organisation'),
        organisationName: one('organisationName'),
        contactEmail: one('contactEmail'),
        submittedOn: one('submittedOn') ?? '',
        outcome: one('outcome'),
        awarded: one('awarded'),
        decidedOn: one('decidedOn'),
        answers: all('answers'),
      },
      roundId: null,
      outcomes: matching.choices.flatMap(({ field, value, means }) => {
        const outcome = historyOutcomes.find((known) => known === means);
        return field === 'outcome' && outcome !== undefined ? [{ value, outcome }] : [];
      }),
      dates,
    },
    file,
  );
}
