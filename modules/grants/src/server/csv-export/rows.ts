// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a saved view's CSV export holds, decided from the view and the data,
// never from the request (S12-49, rules 6, 7 and 8). The same functions run
// when the export is requested and again when the job runs, so access
// removed since the request narrows the file and access added never widens
// it.
//
// The view has already been resolved for the requester (views/resolve.ts):
// its filters, sort and columns are what staff may use. Each row is a
// submitted or withdrawn application matching the filters, in the view's
// order. An answer column passes through the staff projection of each
// application's own pinned form version, and an answer whose question is
// special category there, or hidden for these answers, is left empty.
// Values are plain text; the platform's writer escapes any cell that could
// start a formula. A money answer is the exception to words: it is a plain
// amount in major units, as the grants register file writes one, so a
// spreadsheet in any country adds the column up. Its currency is in the
// heading, or in a cell of its own where the rows hold more than one.

import {
  answerClassifications,
  canSee,
  classificationOf,
  classifications,
  formDefinitionSchema,
  projectAnswers,
  questionsOf,
  type Answers,
  type Classification,
  type FormDefinition,
  type Question,
} from '@pixel-scientists/domain/forms';
import {
  LANGUAGE,
  searchPattern,
  moneySchema,
  plainMoney,
  wallClock,
  type Money,
} from '@pixel-scientists/domain/platform';
import { applicantsMatching } from '@pixel-scientists/party/server';

import { applicantNames } from '../applicants.ts';
import { answersUnderChange } from '../applications/kept.ts';
import { stillLate } from '../applications/late.ts';
import {
  eligibilityOutcomes,
  submissionStatuses,
  viewColumns,
  type ViewColumn,
  type ViewColumnId,
  type ViewFilter,
  type ViewSort,
} from '../../contracts/index.ts';
import { namesOf } from '../assessment/names.ts';
import { answerText, plain } from '../board-pack/sections.ts';
import type { Tx } from '../programme/tables.ts';
import { csvExportDb } from './tables.ts';

/** The most rows one export holds; a larger view fails rather than make a partial file. */
export const MAX_EXPORT_ROWS = 20_000;

/** Every file starts with the application's id, so a row can be found again. */
const ID_HEADING = 'Application id';
const ID_FIELD = 'grants.application.id';

/** The classification map's columns behind each of the list's own columns. */
const COLUMN_FIELDS: Readonly<Record<ViewColumnId, readonly string[]>> = {
  organisation: ['party.organisation.name'],
  programme: ['grants.programme.title'],
  round: ['grants.round.title'],
  stage: ['grants.stage.name'],
  status: ['grants.application.status'],
  submittedAt: ['grants.application.submitted_at'],
  late: ['grants.application.submitted_late'],
  eligibility: ['grants.eligibility_result.outcome'],
  owner: [
    'grants.application_owner.membership_id',
    'party.person.given_name',
    'party.person.family_name',
  ],
  labels: ['grants.application_label.label_id', 'grants.label.name'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The view as the export uses it: already resolved for the requester. */
export interface ExportView {
  readonly name: string;
  readonly filter: ViewFilter;
  readonly sort: ViewSort;
  readonly columns: readonly ViewColumn[];
}

export interface ExportRow {
  readonly id: string;
  readonly status: string;
  readonly submittedAt: Date | null;
  readonly late: boolean;
  readonly organisationId: string;
  readonly answers: Answers;
  readonly definition: FormDefinition | null;
  readonly programme: string;
  readonly round: string;
  readonly stage: string;
  readonly eligibility: string | null;
}

/** The submissions the view's filters match, unsorted, or undefined if there are too many. */
export async function matchingRows(tx: Tx, filter: ViewFilter): Promise<ExportRow[] | undefined> {
  let query = csvExportDb(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
    .innerJoin('grants.stage as s', 's.id', 'a.stage_id')
    .innerJoin('grants.form_version as f', 'f.id', 'a.form_version_id')
    .select((eb) => [
      'a.id',
      'a.status',
      'a.submitted_at',
      stillLate(eb).as('submitted_late'),
      // The applicant: the organisation, or the person for an individual's application (#209).
      eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id').as('organisation_id'),
      'a.answers',
      'f.definition',
      'p.title as programme',
      'r.title as round',
      's.name as stage',
      eb
        .selectFrom('grants.eligibility_result as e')
        .select('e.outcome')
        .whereRef('e.application_id', '=', 'a.id')
        .orderBy('e.checked_at', 'desc')
        .orderBy('e.id', 'desc')
        .limit(1)
        .as('eligibility'),
    ])
    .where('a.status', 'in', Object.keys(submissionStatuses));
  if (filter.programmeId !== undefined) query = query.where('p.id', '=', filter.programmeId);
  if (filter.roundId !== undefined) query = query.where('r.id', '=', filter.roundId);
  if (filter.stageId !== undefined) query = query.where('s.id', '=', filter.stageId);
  if (filter.status !== undefined) query = query.where('a.status', '=', filter.status);
  if (filter.late !== undefined)
    query = query.where((eb) => eb(stillLate(eb), '=', filter.late ?? false));
  // The rest narrow the file as they narrow the list on screen (submissions/read.ts).
  if (filter.organisationId !== undefined) {
    query = query.where('a.organisation_id', '=', filter.organisationId);
  }
  if (filter.applicantPersonId !== undefined) {
    query = query.where('a.applicant_person_id', '=', filter.applicantPersonId);
  }
  const sent = filter.outcome;
  if (sent === 'none') {
    query = query.where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('grants.decision as d')
            .select('d.id')
            .whereRef('d.application_id', '=', 'a.id')
            .where('d.released_at', 'is not', null),
        ),
      ),
    );
  } else if (sent !== undefined) {
    query = query.where((eb) => {
      const latest = eb
        .selectFrom('grants.decision as d')
        .whereRef('d.application_id', '=', 'a.id')
        .orderBy('d.recorded_at', 'desc')
        .orderBy('d.id', 'desc')
        .limit(1);
      return eb.and([
        eb(latest.select('d.outcome'), '=', sent),
        eb(latest.select('d.released_at'), 'is not', null),
      ]);
    });
  }
  const words = filter.q?.trim() ?? '';
  if (words !== '') {
    const applicants = await applicantsMatching(tx, words);
    query = query.where((eb) =>
      eb.or([
        ...(applicants.length > 0
          ? [eb(eb.fn.coalesce('a.organisation_id', 'a.applicant_person_id'), 'in', applicants)]
          : []),
        eb('a.external_reference', '~*', searchPattern(words)),
        ...(UUID.test(words) ? [eb('a.id', '=', words.toLowerCase())] : []),
      ]),
    );
  }
  if (filter.eligibility !== undefined) {
    const outcome = filter.eligibility;
    query = query.where((eb) =>
      eb(
        eb
          .selectFrom('grants.eligibility_result as e')
          .select('e.outcome')
          .whereRef('e.application_id', '=', 'a.id')
          .orderBy('e.checked_at', 'desc')
          .orderBy('e.id', 'desc')
          .limit(1),
        '=',
        outcome,
      ),
    );
  }
  if (filter.ownerId !== undefined) {
    const ownerId = filter.ownerId;
    query = query.where((eb) => {
      const owners = eb
        .selectFrom('grants.application_owner as o')
        .select('o.application_id')
        .whereRef('o.application_id', '=', 'a.id');
      return ownerId === null
        ? eb.not(eb.exists(owners))
        : eb.exists(owners.where('o.membership_id', '=', ownerId));
    });
  }
  if (filter.labelId !== undefined) {
    const labelId = filter.labelId;
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('grants.application_label as l')
          .select('l.application_id')
          .whereRef('l.application_id', '=', 'a.id')
          .where('l.label_id', '=', labelId),
      ),
    );
  }
  const rows = await query.limit(MAX_EXPORT_ROWS + 1).execute();
  if (rows.length > MAX_EXPORT_ROWS) return undefined;
  // One its applicant is changing says what was submitted, as on screen.
  const submitted = await answersUnderChange(
    tx,
    rows.map((row) => row.id),
  );
  return rows.map((row) => {
    // Parsed again, whatever was stored, so the engine's defaults and limits always hold.
    const definition = formDefinitionSchema.safeParse(row.definition);
    return {
      id: row.id,
      status: row.status,
      submittedAt: row.submitted_at,
      late: row.submitted_late,
      organisationId: row.organisation_id,
      answers: submitted.get(row.id) ?? ((row.answers ?? {}) as Answers),
      definition: definition.success ? definition.data : null,
      programme: row.programme,
      round: row.round,
      stage: row.stage,
      eligibility: row.eligibility,
    };
  });
}

/** A question of the pinned version that staff may have in a file, or undefined. */
function exportable(definition: FormDefinition | null, fieldId: string): Question | undefined {
  const question =
    definition === null ? undefined : questionsOf(definition).find((field) => field.id === fieldId);
  if (question === undefined || classificationOf(question) === 'special_category') return undefined;
  return canSee(question, 'staff') ? question : undefined;
}

const rank = (classification: Classification): number => classifications.indexOf(classification);

/** The amount of a money question's answer, or undefined for any other answer. */
function moneyOf(question: Question | undefined, value: unknown): Money | undefined {
  if (question?.type !== 'currency') return undefined;
  const money = moneySchema.safeParse(value);
  return money.success ? money.data : undefined;
}

/**
 * The currencies of the money answers each answer column holds in these rows,
 * in the order met. None for a column with no money in it. Read from the
 * rows alone, so the heading and the cells always agree.
 */
export function moneyColumns(
  view: ExportView,
  rows: readonly ExportRow[],
): ReadonlyMap<string, readonly string[]> {
  const columns = new Map<string, string[]>();
  for (const column of view.columns) {
    if (column.kind !== 'answer') continue;
    const currencies = new Set<string>();
    for (const row of rows) {
      const money = moneyOf(
        exportable(row.definition, column.fieldId),
        row.answers[column.fieldId],
      );
      if (money !== undefined) currencies.add(money.currency);
    }
    if (currencies.size > 0) columns.set(column.fieldId, [...currencies]);
  }
  return columns;
}

/**
 * One answer as the file's cells: one cell, or an amount and its currency
 * where the column holds more than one currency.
 */
export function answerCells(
  question: Question | undefined,
  value: unknown,
  currencies: readonly string[] = [],
): string[] {
  const apart = currencies.length > 1;
  if (question === undefined || value === undefined || value === null)
    return apart ? ['', ''] : [''];
  const money = moneyOf(question, value);
  if (money === undefined) {
    const words = answerText(question, value);
    return apart ? [words, ''] : [words];
  }
  return apart ? [plainMoney(money), money.currency] : [plainMoney(money)];
}

export interface ExportPlan {
  readonly heading: string[];
  /** Every column and form field the file can hold: the job request's field list. */
  readonly fieldIds: string[];
  /** The highest class each answer column has in any version the rows pinned. */
  readonly answerClasses: Record<string, Classification>;
}

/** The file's heading and field list, from the view's columns and the versions the rows pinned. */
export function exportPlan(view: ExportView, rows: readonly ExportRow[]): ExportPlan {
  const heading = [ID_HEADING];
  const fieldIds = new Set<string>([ID_FIELD]);
  const answerClasses: Record<string, Classification> = {};
  const money = moneyColumns(view, rows);
  for (const column of view.columns) {
    if (column.kind === 'column') {
      heading.push(viewColumns[column.id]);
      for (const id of COLUMN_FIELDS[column.id]) fieldIds.add(id);
      continue;
    }
    let label: string | undefined;
    for (const row of rows) {
      const question = exportable(row.definition, column.fieldId);
      if (question === undefined || row.definition === null) continue;
      label ??= question.label;
      const next = answerClassifications(row.definition)[column.fieldId];
      const held = answerClasses[column.fieldId];
      if (next !== undefined && (held === undefined || rank(next) > rank(held))) {
        answerClasses[column.fieldId] = next;
      }
    }
    const words = plain(label ?? column.fieldId);
    const currencies = money.get(column.fieldId) ?? [];
    if (currencies.length > 1) heading.push(words, `${words}: currency`);
    else heading.push(currencies[0] === undefined ? words : `${words} (${currencies[0]})`);
    if (answerClasses[column.fieldId] !== undefined) fieldIds.add(column.fieldId);
  }
  return { heading, fieldIds: [...fieldIds], answerClasses };
}

/** `2026-03-29 01:30` in the zone. */
const localTime = (at: Date, timeZone: string): string =>
  wallClock(at, timeZone).slice(0, 16).replace('T', ' ');

const label = (labels: Readonly<Record<string, string>>, value: string | null): string =>
  value !== null && Object.hasOwn(labels, value) ? (labels[value] ?? value) : '';

/** Each application's owner, by membership id, and its labels' names. */
async function triageOf(tx: Tx, ids: readonly string[]) {
  const db = csvExportDb(tx);
  const owners = new Map<string, string>();
  const labels = new Map<string, string[]>();
  for (let start = 0; start < ids.length; start += 1000) {
    const chunk = ids.slice(start, start + 1000);
    for (const row of await db
      .selectFrom('grants.application_owner')
      .select(['application_id', 'membership_id'])
      .where('application_id', 'in', chunk)
      .execute()) {
      owners.set(row.application_id, row.membership_id);
    }
    for (const row of await db
      .selectFrom('grants.application_label as l')
      .innerJoin('grants.label as n', 'n.id', 'l.label_id')
      .select(['l.application_id', 'n.name'])
      .where('l.application_id', 'in', chunk)
      .orderBy('n.name')
      .execute()) {
      labels.set(row.application_id, [...(labels.get(row.application_id) ?? []), row.name]);
    }
  }
  return { owners, labels };
}

/** The rows as cells, in the view's order, each as wide as the plan's heading. */
export async function exportCells(
  tx: Tx,
  view: ExportView,
  rows: readonly ExportRow[],
  timeZone: string,
): Promise<string[][]> {
  const ids = rows.map(({ id }) => id);
  const wants = (id: ViewColumnId) =>
    view.columns.some((column) => column.kind === 'column' && column.id === id) ||
    view.sort.by === id;
  const organisations = await applicantNames(
    tx,
    rows.map(({ organisationId }) => organisationId),
  );
  const { owners, labels } =
    wants('owner') || wants('labels')
      ? await triageOf(tx, ids)
      : { owners: new Map<string, string>(), labels: new Map<string, string[]>() };
  const ownerNames = await namesOf(tx, [...new Set(owners.values())]);
  const ownerOf = (id: string): string => {
    const owner = owners.get(id);
    return owner === undefined ? '' : (ownerNames.get(owner) ?? 'A member with no name');
  };

  const money = moneyColumns(view, rows);
  const sorted = [...rows].sort(order(view.sort, (row) => sortKey(view.sort, row)));
  function sortKey(sort: ViewSort, row: ExportRow): string {
    switch (sort.by) {
      case 'organisation':
        return organisations.get(row.organisationId) ?? '';
      case 'round':
        return row.round;
      case 'stage':
        return row.stage;
      case 'status':
        return label(submissionStatuses, row.status);
      case 'owner':
        return ownerOf(row.id);
      case 'submittedAt':
        return row.submittedAt?.toISOString() ?? '';
    }
  }

  return sorted.map((row) => {
    const projected =
      row.definition === null ? {} : projectAnswers(row.definition, row.answers, 'staff');
    const cells = [row.id];
    for (const column of view.columns) {
      if (column.kind === 'answer') {
        cells.push(
          ...answerCells(
            exportable(row.definition, column.fieldId),
            projected[column.fieldId],
            money.get(column.fieldId),
          ),
        );
        continue;
      }
      cells.push(cell(column.id, row));
    }
    return cells;
  });

  function cell(id: ViewColumnId, row: ExportRow): string {
    switch (id) {
      case 'organisation':
        return plain(organisations.get(row.organisationId) ?? '');
      case 'programme':
        return plain(row.programme);
      case 'round':
        return plain(row.round);
      case 'stage':
        return plain(row.stage);
      case 'status':
        return label(submissionStatuses, row.status);
      case 'submittedAt':
        return row.submittedAt === null ? '' : localTime(row.submittedAt, timeZone);
      case 'late':
        return row.late ? 'Yes' : 'No';
      case 'eligibility':
        return label(eligibilityOutcomes, row.eligibility);
      case 'owner':
        return plain(ownerOf(row.id));
      case 'labels':
        return plain((labels.get(row.id) ?? []).join('; '));
    }
  }
}

const collator = new Intl.Collator(LANGUAGE, { sensitivity: 'base', numeric: true });

/** The view's order, then the latest submitted first, then by id, so equal keys keep one order. */
function order(sort: ViewSort, key: (row: ExportRow) => string) {
  const direction = sort.direction === 'asc' ? 1 : -1;
  return (a: ExportRow, b: ExportRow): number => {
    const byKey = collator.compare(key(a), key(b)) * direction;
    if (byKey !== 0) return byKey;
    const at = (b.submittedAt?.getTime() ?? 0) - (a.submittedAt?.getTime() ?? 0);
    if (at !== 0) return at;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  };
}
