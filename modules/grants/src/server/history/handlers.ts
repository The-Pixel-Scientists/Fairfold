// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Grants history from another system (#215), matched with its contracts in
// apps/api/src/modules.ts. A page of rows is checked as a whole: references,
// rounds, organisations and people are looked up once for the page, then
// each row is judged. Checking keeps each row's problems and nothing else;
// loading checks again and loads every row that has none, in the request's
// transaction, so a page loads whole or not at all and a row loads once.
// What an earlier import loaded is known by its reference: the row is
// compared with it and left alone, or adds the decision made since (ADR 0067).
// Audit events carry ids, row numbers and counts, never a cell of the file.

import { funderDays } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/grants';
import { formDefinitionSchema, LONG_TEXT_MAX_CHARACTERS } from '@pixel-scientists/domain/forms';
import {
  currencyOf,
  instantAt,
  isCurrency,
  type Currency,
} from '@pixel-scientists/domain/platform';
import {
  firstContacts,
  organisationsByName,
  organisationsByReference,
  partiesGone,
  peopleByEmail,
} from '@pixel-scientists/party/server';

import {
  EMAIL,
  historyMappingSchema,
  historyMessages,
  MAX_ANSWER_CHARACTERS,
  MAX_LISTED_HISTORY_IMPORTS,
  readAmount,
  readDate,
  REFERENCE,
  rowsOfPage,
  HISTORY_ROWS_PAGE,
  historyFieldLabels,
  historyOutcomeLabels,
  type ApplicationMapping,
  type HistoryImport,
  type HistoryImportInput,
  type HistoryMapping,
  type HistoryPage,
  type HistoryPageResult,
  type HistoryPayments,
  type HistoryProblem,
  type HistoryRow,
  type HistoryRowInput,
  type HistoryRowState,
  type HistoryRows,
  type PaymentMapping,
} from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { namesOf } from '../assessment/names.ts';
import { earlierWords } from '../changed-lines.ts';
import type { GrantsContext, GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';

type Tables = Pick<
  DB,
  | 'grants.history_import'
  | 'grants.history_row'
  | 'grants.history_form'
  | 'grants.history_payment'
  | 'grants.application'
  | 'grants.decision'
  | 'grants.form_version'
  | 'grants.programme'
  | 'grants.round'
  | 'grants.stage'
>;

const db = (tx: Tx) => tx.$extendTables<Tables>();

/** What a mapping said, as lines for the import's own history (ADR 0141): the next one is written over it. */
function mappingWords(mapping: HistoryMapping): string {
  const labels: Readonly<Record<string, string>> = {
    ...historyFieldLabels,
    organisationName: 'Organisation name',
  };
  const columns = Object.entries(mapping.columns).flatMap(([field, heading]) =>
    heading === null || heading.length === 0
      ? []
      : [`${labels[field] ?? field}: ${[heading].flat().join(', ')}`],
  );
  const applications =
    mapping.kind === 'payments'
      ? []
      : [
          ...(mapping.roundId === null ? [] : [`Every row in the round: ${mapping.roundId}`]),
          ...mapping.outcomes.map(
            ({ value, outcome }) => `"${value}" means: ${historyOutcomeLabels[outcome]}`,
          ),
        ];
  return [...columns, ...applications, `Dates: ${mapping.dates}`].join('\n');
}

export interface Args<I> {
  readonly tx: Tx;
  readonly context: GrantsContext;
  readonly input: I;
}

const iso = (value: Date | string) => new Date(value).toISOString();
const isoDate = (value: Date | string) =>
  typeof value === 'string'
    ? value.slice(0, 10)
    : new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()))
        .toISOString()
        .slice(0, 10);
/**
 * A day from the file as a moment: midday where the funder is, so that it is that day there
 * wherever they are (#855). Midday UTC stands in for a day their calendar never had.
 */
async function funderMidday(tx: Tx): Promise<(date: string) => Date> {
  const { timezone } = await tx
    .$extendTables<{ 'app.tenant': { timezone: string } }>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirstOrThrow();
  return (date) => instantAt(timezone, `${date}T12:00`) ?? new Date(`${date}T12:00:00Z`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a checked application row would load as. */
interface ApplicationPlan {
  readonly kind: 'applications';
  /** The application an earlier import loaded, which now gains its decision. */
  readonly existingId: string | null;
  readonly reference: string;
  readonly roundId: string;
  readonly currency: Currency;
  readonly stageId: string;
  readonly organisationId: string | null;
  readonly personId: string;
  readonly submittedOn: string;
  readonly outcome: 'accepted' | 'declined' | 'waitlisted' | 'withdrawn' | 'undecided';
  readonly awardedMinor: number | null;
  readonly decidedOn: string;
  readonly answers: readonly string[];
}

interface PaymentPlan {
  readonly kind: 'payments';
  readonly reference: string;
  readonly applicationId: string;
  readonly paidOn: string;
  readonly amountMinor: number;
  readonly currency: Currency;
}

interface Checked {
  readonly row: number;
  readonly reference: string | null;
  readonly problems: HistoryProblem[];
  readonly plan: ApplicationPlan | PaymentPlan | null;
  /** Already in Fairfold, from an earlier import, just as the file has it. */
  readonly known: boolean;
}

/** An application as an earlier import loaded it, with any decision since. */
interface LoadedApplication {
  readonly id: string;
  readonly roundId: string;
  readonly roundCurrency: string;
  readonly stageId: string | null;
  readonly personId: string;
  readonly organisationId: string | null;
  readonly status: string;
  readonly submittedOn: string;
  readonly outcome: string | null;
  readonly awardedMinor: number | null;
  readonly decidedOn: string | null;
}

const cell = (input: HistoryRowInput, heading: string | null): string =>
  heading === null ? '' : (input.cells[heading] ?? '').trim();

/** The answer column headings a legacy form's questions are made from, by position. */
const answerFieldId = (index: number) => `f_h${String(index + 1)}`;

/** A read-only form of the file's answer columns, one long text question each. */
export function legacyDefinition(headings: readonly string[]) {
  const fields =
    headings.length === 0
      ? [
          {
            id: 'f_h0',
            type: 'content',
            body: 'This application was loaded from an earlier system without its answers.',
          },
        ]
      : headings.map((heading, index) => ({
          id: answerFieldId(index),
          type: 'long_text',
          label: heading.slice(0, 500),
          maxCharacters: LONG_TEXT_MAX_CHARACTERS,
        }));
  return formDefinitionSchema.parse({
    sections: [{ id: 's_history', title: 'From the earlier system', fields }],
  });
}

export function historyHandlers(deps: Pick<GrantsDependencies, 'notFound' | 'refuse'>) {
  async function summaries(tx: Tx, ids?: readonly string[]): Promise<HistoryImport[]> {
    let query = db(tx)
      .selectFrom('grants.history_import as i')
      .leftJoin('grants.programme as p', 'p.id', 'i.programme_id')
      .select([
        'i.id',
        'i.title',
        'i.kind',
        'i.programme_id',
        'p.title as programme_title',
        'i.mapping',
        'i.row_count',
        'i.created_at',
        'i.created_by',
        'i.updated_at',
      ])
      .orderBy('i.created_at', 'desc')
      .orderBy('i.id');
    if (ids !== undefined) query = query.where('i.id', 'in', ids);
    // One more than a list holds, so the list can tell that it is cut short.
    const imports = await query.limit(MAX_LISTED_HISTORY_IMPORTS + 1).execute();
    if (imports.length === 0) return [];
    const counts = await db(tx)
      .selectFrom('grants.history_row')
      .select((eb) => ['import_id', 'state', eb.fn.countAll<string>().as('count')])
      .where(
        'import_id',
        'in',
        imports.map((item) => item.id),
      )
      .groupBy(['import_id', 'state'])
      .execute();
    const decisions = await db(tx)
      .selectFrom('grants.history_row as h')
      .innerJoin('grants.history_import as i', 'i.id', 'h.import_id')
      .innerJoin('grants.application as a', 'a.external_reference', 'h.reference')
      .select((eb) => ['h.import_id', eb.fn.countAll<string>().as('count')])
      .where(
        'h.import_id',
        'in',
        imports.map((item) => item.id),
      )
      .where('h.state', '=', 'ready')
      .where('i.kind', '=', 'applications')
      .where('a.submission_route', '=', 'imported')
      .groupBy('h.import_id')
      .execute();
    const names = await namesOf(
      tx,
      imports.map((item) => item.created_by),
    );
    return imports.map((item) => {
      const of = (state: HistoryRowState) =>
        Number(counts.find((row) => row.import_id === item.id && row.state === state)?.count ?? 0);
      const tally = {
        ready: of('ready'),
        problem: of('problem'),
        loaded: of('loaded'),
        known: of('known'),
      };
      const seen = tally.ready + tally.problem + tally.loaded + tally.known;
      return {
        id: item.id,
        title: item.title,
        kind: item.kind as HistoryImport['kind'],
        programme:
          item.programme_id === null
            ? null
            : { id: item.programme_id, title: item.programme_title ?? '' },
        mapping: historyMappingSchema.parse(item.mapping),
        rows: Math.max(item.row_count, seen),
        counts: {
          unchecked: Math.max(item.row_count - seen, 0),
          decisions: Number(decisions.find((row) => row.import_id === item.id)?.count ?? 0),
          ...tally,
        },
        createdAt: iso(item.created_at),
        createdBy: { membershipId: item.created_by, name: names.get(item.created_by) ?? null },
        updatedAt: iso(item.updated_at),
      };
    });
  }

  async function summaryOf(tx: Tx, id: string): Promise<HistoryImport> {
    const [found] = await summaries(tx, [id]);
    if (found === undefined) throw deps.notFound();
    return found;
  }

  /** Refuses a mapping that does not fit the import's programme. */
  async function checkMapping(tx: Tx, programmeId: string | null, mapping: HistoryMapping) {
    if (mapping.kind === 'payments') {
      if (programmeId !== null) throw deps.refuse(400, historyMessages.programmeNotForPayments);
      return;
    }
    if (programmeId === null) throw deps.refuse(400, historyMessages.programmeNeeded);
    const programme = await db(tx)
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .executeTakeFirst();
    if (programme === undefined) throw deps.notFound();
    if (mapping.columns.round === null && mapping.roundId === null) {
      throw deps.refuse(400, historyMessages.roundNeeded);
    }
    if (mapping.roundId !== null) {
      const round = await db(tx)
        .selectFrom('grants.round')
        .select('id')
        .where('id', '=', mapping.roundId)
        .where('programme_id', '=', programmeId)
        .executeTakeFirst();
      if (round === undefined) throw deps.refuse(400, historyMessages.roundElsewhere);
    }
  }

  async function listHistoryImports({ tx }: Args<unknown>) {
    const [found, programmes, rounds] = await Promise.all([
      summaries(tx),
      db(tx).selectFrom('grants.programme').select(['id', 'title']).orderBy('title').execute(),
      db(tx)
        .selectFrom('grants.round')
        .select(['id', 'title', 'programme_id'])
        .orderBy('opens_at', 'desc')
        .orderBy('title')
        .execute(),
    ]);
    const imports = found.slice(0, MAX_LISTED_HISTORY_IMPORTS);
    return {
      imports,
      ...(found.length > imports.length ? { truncated: true } : {}),
      programmes: programmes.map((programme) => ({
        id: programme.id,
        title: programme.title,
        rounds: rounds
          .filter((round) => round.programme_id === programme.id)
          .map(({ id, title }) => ({ id, title })),
      })),
    };
  }

  async function startHistoryImport({ tx, context, input }: Args<{ body: HistoryImportInput }>) {
    const { title, programmeId, mapping, rowCount } = input.body;
    await checkMapping(tx, programmeId, mapping);
    const row = await db(tx)
      .insertInto('grants.history_import')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        title,
        kind: mapping.kind,
        programme_id: programmeId,
        mapping: JSON.stringify(mapping),
        row_count: rowCount,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.history_import.started',
      entityId: row.id,
      changes: {
        'grants.history_import.kind': { after: mapping.kind },
        'grants.history_import.row_count': { after: rowCount },
      },
    });
    return summaryOf(tx, row.id);
  }

  async function getHistoryImport({ tx, input }: Args<{ params: { importId: string } }>) {
    return summaryOf(tx, input.params.importId);
  }

  async function importRow(tx: Tx, id: string, lock = false) {
    let query = db(tx)
      .selectFrom('grants.history_import')
      .select(['id', 'kind', 'programme_id', 'mapping', 'row_count'])
      .where('id', '=', id);
    if (lock) query = query.forUpdate();
    const found = await query.executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    return { ...found, mapping: historyMappingSchema.parse(found.mapping) };
  }

  async function setHistoryMapping({
    tx,
    context,
    input,
  }: Args<{
    params: { importId: string };
    body: { mapping: HistoryMapping; rowCount: number };
  }>) {
    const found = await importRow(tx, input.params.importId, true);
    const { mapping, rowCount } = input.body;
    if (mapping.kind !== found.kind) throw deps.refuse(409, historyMessages.mappingKind);
    await checkMapping(tx, found.programme_id, mapping);
    await db(tx)
      .updateTable('grants.history_import')
      .set({
        mapping: JSON.stringify(mapping),
        row_count: rowCount,
        updated_by: context.membership.id,
      })
      .where('id', '=', found.id)
      .execute();
    await context.audit.record({
      action: 'grants.history_import.mapping_changed',
      entityId: found.id,
      changes: { 'grants.history_import.row_count': { before: found.row_count, after: rowCount } },
      ...(JSON.stringify(found.mapping) !== JSON.stringify(mapping) && {
        earlier: { 'grants.history_import.mapping': earlierWords(mappingWords(found.mapping)) },
      }),
    });
    return summaryOf(tx, found.id);
  }

  /** The rows of this import loaded already, by number. */
  async function loadedRows(tx: Tx, importId: string, rows: readonly number[]) {
    const found = await db(tx)
      .selectFrom('grants.history_row')
      .select(['row_number', 'reference'])
      .where('import_id', '=', importId)
      .where('row_number', 'in', [...rows])
      .where('state', '=', 'loaded')
      .execute();
    return new Map(found.map((row) => [row.row_number, row.reference]));
  }

  /** References this import's other rows hold, so a reference used twice is found across pages. */
  async function referencesElsewhere(
    tx: Tx,
    importId: string,
    pairs: readonly { row: number; reference: string }[],
  ): Promise<Set<number>> {
    const references = [...new Set(pairs.map((pair) => pair.reference))];
    if (references.length === 0) return new Set();
    const found = await db(tx)
      .selectFrom('grants.history_row')
      .select(['row_number', 'reference'])
      .where('import_id', '=', importId)
      .where('reference', 'in', references)
      .execute();
    const repeated = new Set<number>();
    const seen = new Map<string, number>();
    for (const { row, reference } of [...pairs].sort((a, b) => a.row - b.row)) {
      const earlier =
        found.some((other) => other.reference === reference && other.row_number < row) ||
        (seen.has(reference) && seen.get(reference) !== row);
      if (earlier) repeated.add(row);
      if (!seen.has(reference)) seen.set(reference, row);
    }
    return repeated;
  }

  /**
   * The applications in Fairfold that hold these references: those an earlier
   * import loaded, and the references of any other, which no import touches.
   */
  async function applicationsHeld(tx: Tx, references: readonly string[]) {
    const rows =
      references.length === 0
        ? []
        : await db(tx)
            .selectFrom('grants.application as a')
            .innerJoin('grants.round as r', 'r.id', 'a.round_id')
            .leftJoin('grants.decision as d', 'd.application_id', 'a.id')
            .select([
              'a.id',
              'a.external_reference',
              'a.submission_route',
              'a.status',
              'a.round_id',
              'a.stage_id',
              'a.applicant_person_id',
              'a.organisation_id',
              'a.submitted_at',
              'a.withdrawn_at',
              'r.currency',
              'd.outcome',
              'd.amount_minor',
              'd.recorded_at',
            ])
            .where('a.external_reference', 'in', references)
            .execute();
    const dayOf = await funderDays(tx);
    const earlier = new Map<string, LoadedApplication>();
    const taken = new Set<string>();
    for (const row of rows) {
      const reference = row.external_reference ?? '';
      if (row.submission_route !== 'imported' || row.submitted_at === null) taken.add(reference);
      else {
        const decided = row.status === 'withdrawn' ? row.withdrawn_at : row.recorded_at;
        earlier.set(reference, {
          id: row.id,
          roundId: row.round_id,
          roundCurrency: row.currency,
          stageId: row.stage_id,
          personId: row.applicant_person_id,
          organisationId: row.organisation_id,
          status: row.status,
          submittedOn: dayOf(new Date(row.submitted_at)),
          outcome: row.outcome,
          awardedMinor: row.amount_minor === null ? null : Number(row.amount_minor),
          decidedOn: decided === null ? null : dayOf(new Date(decided)),
        });
      }
    }
    return { earlier, taken };
  }

  async function checkApplications(
    tx: Tx,
    importId: string,
    programmeId: string,
    mapping: ApplicationMapping,
    rows: readonly HistoryRowInput[],
  ): Promise<Checked[]> {
    const { columns } = mapping;
    const loaded = await loadedRows(
      tx,
      importId,
      rows.map((row) => row.row),
    );

    const rounds = await db(tx)
      .selectFrom('grants.round')
      .select(['id', 'title', 'currency'])
      .where('programme_id', '=', programmeId)
      .execute();
    const roundByTitle = new Map<string, (typeof rounds)[number] | null>();
    for (const round of rounds) {
      const key = round.title.trim().toLowerCase();
      roundByTitle.set(key, roundByTitle.has(key) ? null : round);
    }
    const stages =
      rounds.length === 0
        ? []
        : await db(tx)
            .selectFrom('grants.stage')
            .select(['id', 'round_id', 'position'])
            .where(
              'round_id',
              'in',
              rounds.map((round) => round.id),
            )
            .orderBy('position', 'desc')
            .execute();
    const lastStage = new Map<string, string>();
    for (const stage of stages)
      if (!lastStage.has(stage.round_id)) lastStage.set(stage.round_id, stage.id);

    const references = rows.map((row) => ({
      row: row.row,
      reference: cell(row, columns.reference),
    }));
    const valid = references.filter(({ reference }) => REFERENCE.test(reference));
    const repeated = await referencesElsewhere(tx, importId, valid);
    const { earlier, taken } = await applicationsHeld(
      tx,
      valid.map((pair) => pair.reference),
    );

    /** What an earlier import loaded for the row's reference, unless the file repeats it. */
    const earlierOf = (input: HistoryRowInput) => {
      const reference = cell(input, columns.reference);
      return repeated.has(input.row) || loaded.get(input.row) === reference
        ? undefined
        : earlier.get(reference);
    };

    const byReference = await organisationsByReference(
      tx,
      rows.map((row) => cell(row, columns.organisation)).filter(Boolean),
    );
    const byName = await organisationsByName(
      tx,
      rows.map((row) => cell(row, columns.organisationName)).filter(Boolean),
    );
    const byEmail = await peopleByEmail(
      tx,
      rows.map((row) => cell(row, columns.contactEmail)).filter((email) => EMAIL.test(email)),
    );

    // First pass: who and where.
    const firstPass = rows.flatMap((input) => {
      if (earlierOf(input) !== undefined) return [];
      const problems: HistoryProblem[] = [];
      const reference = cell(input, columns.reference);
      if (reference === '') problems.push({ field: 'reference', code: 'missing' });
      else if (!REFERENCE.test(reference)) problems.push({ field: 'reference', code: 'invalid' });
      else if (repeated.has(input.row)) problems.push({ field: 'reference', code: 'repeated' });
      else if (taken.has(reference) && loaded.get(input.row) !== reference) {
        problems.push({ field: 'reference', code: 'taken' });
      }

      let round: (typeof rounds)[number] | undefined;
      if (columns.round === null) {
        round = rounds.find((item) => item.id === mapping.roundId);
        if (round === undefined) problems.push({ field: 'round', code: 'unknown' });
      } else {
        const title = cell(input, columns.round);
        const found = roundByTitle.get(title.toLowerCase());
        if (title === '') problems.push({ field: 'round', code: 'missing' });
        else if (found === undefined) problems.push({ field: 'round', code: 'unknown' });
        else if (found === null) problems.push({ field: 'round', code: 'ambiguous' });
        else round = found;
      }
      const stageId = round === undefined ? undefined : lastStage.get(round.id);
      if (round !== undefined && stageId === undefined) {
        problems.push({ field: 'round', code: 'no_stage' });
      }

      const organisationReference = cell(input, columns.organisation);
      const organisationName = cell(input, columns.organisationName);
      let organisationId: string | null = null;
      if (organisationReference !== '' && byReference.has(organisationReference)) {
        organisationId = byReference.get(organisationReference) ?? null;
      } else if (organisationName !== '') {
        const named = byName.get(organisationName.toLowerCase()) ?? [];
        if (named.length === 1) organisationId = named[0] ?? null;
        else
          problems.push({
            field: 'organisation',
            code: named.length > 1 ? 'ambiguous' : 'unknown',
          });
      } else if (organisationReference !== '') {
        problems.push({ field: 'organisation', code: 'unknown' });
      }

      const email = cell(input, columns.contactEmail);
      let personId: string | null = null;
      if (email !== '') {
        personId = byEmail.get(email.toLowerCase()) ?? null;
        if (personId === null) {
          problems.push({ field: 'contactEmail', code: EMAIL.test(email) ? 'unknown' : 'invalid' });
        }
      } else if (
        organisationId === null &&
        organisationReference === '' &&
        organisationName === ''
      ) {
        problems.push({ field: 'contactEmail', code: 'missing' });
      }
      return { input, reference, problems, round, stageId, organisationId, personId, email };
    });

    const contacts = await firstContacts(
      tx,
      firstPass.flatMap((item) =>
        item.personId === null && item.email === '' && item.organisationId !== null
          ? [item.organisationId]
          : [],
      ),
    );
    for (const item of firstPass) {
      if (item.personId === null && item.email === '' && item.organisationId !== null) {
        item.personId = contacts.get(item.organisationId) ?? null;
        if (item.personId === null)
          item.problems.push({ field: 'contactEmail', code: 'no_contact' });
      }
    }
    const gone = await partiesGone(
      tx,
      firstPass.flatMap((item) => [item.organisationId ?? [], item.personId ?? []].flat()),
    );

    // Who already has a live application in each round.
    const roundIds = [...new Set(firstPass.flatMap((item) => item.round?.id ?? []))];
    const live =
      roundIds.length === 0
        ? []
        : await db(tx)
            .selectFrom('grants.application')
            .select([
              'round_id',
              'organisation_id',
              'applicant_person_id',
              'applicant_kind',
              'external_reference',
            ])
            .where('round_id', 'in', roundIds)
            .where('status', '<>', 'withdrawn')
            .execute();
    const applied = new Set(
      live.flatMap((row) =>
        row.external_reference !== null &&
        firstPass.some((item) => item.reference === row.external_reference)
          ? []
          : [
              `${row.round_id}:${row.applicant_kind === 'individual' ? row.applicant_person_id : (row.organisation_id ?? '')}`,
            ],
      ),
    );

    /** What the row says happened, with a problem for each cell that cannot be read. */
    const readRow = (
      input: HistoryRowInput,
      roundCurrency: string | undefined,
      problems: HistoryProblem[],
    ) => {
      const submittedCell = cell(input, columns.submittedOn);
      const submittedOn = readDate(submittedCell, mapping.dates);
      if (submittedCell === '') problems.push({ field: 'submittedOn', code: 'missing' });
      else if (submittedOn === null) problems.push({ field: 'submittedOn', code: 'invalid' });

      const outcomeCell = cell(input, columns.outcome);
      const outcome =
        outcomeCell === ''
          ? 'undecided'
          : (
              mapping.outcomes.find((item) => item.value === outcomeCell) ??
              mapping.outcomes.find(
                (item) => item.value.trim().toLowerCase() === outcomeCell.toLowerCase(),
              )
            )?.outcome;
      if (outcome === undefined) problems.push({ field: 'outcome', code: 'unmatched_value' });

      const currency = currencyOf(roundCurrency ?? 'GBP');
      let awardedMinor: number | null = null;
      if (outcome === 'accepted') {
        const awardedCell = cell(input, columns.awarded);
        awardedMinor = readAmount(awardedCell, currency);
        if (awardedCell === '') problems.push({ field: 'awarded', code: 'missing' });
        else if (awardedMinor === null) problems.push({ field: 'awarded', code: 'invalid' });
      }

      const decidedCell = cell(input, columns.decidedOn);
      const decidedOn = decidedCell === '' ? submittedOn : readDate(decidedCell, mapping.dates);
      if (
        decidedCell !== '' &&
        (decidedOn === null || (submittedOn !== null && decidedOn < submittedOn))
      ) {
        problems.push({ field: 'decidedOn', code: 'invalid' });
      }
      return { submittedOn, outcome, currency, awardedMinor, decidedOn, dated: decidedCell !== '' };
    };

    /** A row an earlier import loaded: known, different, or with a decision to add. */
    const checkEarlier = (input: HistoryRowInput, held: LoadedApplication): Checked => {
      const reference = cell(input, columns.reference);
      const problems: HistoryProblem[] = [];
      const read = readRow(input, held.roundCurrency, problems);
      const { submittedOn, outcome, awardedMinor, decidedOn } = read;
      const heldOutcome = held.status === 'withdrawn' ? 'withdrawn' : (held.outcome ?? 'undecided');
      const adds =
        heldOutcome === 'undecided' &&
        (outcome === 'accepted' || outcome === 'declined' || outcome === 'waitlisted');
      const differs = (field: HistoryProblem['field'], when: boolean) => {
        if (when) problems.push({ field, code: 'differs' });
      };
      if (problems.length === 0) {
        differs('submittedOn', submittedOn !== held.submittedOn);
        // A file with no outcome yet says nothing about a decision made here.
        if (!adds && outcome !== 'undecided') {
          differs('outcome', outcome !== heldOutcome);
          if (outcome === heldOutcome) {
            differs('awarded', awardedMinor !== held.awardedMinor);
            differs('decidedOn', read.dated && decidedOn !== held.decidedOn);
          }
        }
      }
      const plan: ApplicationPlan | null =
        !adds || problems.length > 0 || submittedOn === null || decidedOn === null
          ? null
          : {
              kind: 'applications',
              existingId: held.id,
              reference,
              roundId: held.roundId,
              currency: read.currency,
              stageId: held.stageId ?? '',
              organisationId: held.organisationId,
              personId: held.personId,
              submittedOn,
              outcome,
              awardedMinor,
              decidedOn,
              answers: [],
            };
      return {
        row: input.row,
        reference,
        problems,
        plan,
        known: plan === null && problems.length === 0,
      };
    };

    const again = rows.flatMap((input) => {
      const held = earlierOf(input);
      return held === undefined ? [] : [checkEarlier(input, held)];
    });
    const first = firstPass.map((item): Checked => {
      const { input, problems } = item;
      if (item.organisationId !== null && gone.has(item.organisationId)) {
        problems.push({ field: 'organisation', code: 'erased' });
      } else if (item.personId !== null && gone.has(item.personId)) {
        problems.push({ field: 'contactEmail', code: 'erased' });
      }

      const { submittedOn, outcome, currency, awardedMinor, decidedOn } = readRow(
        input,
        item.round?.currency,
        problems,
      );

      const answers = mapping.columns.answers.map((heading) => cell(input, heading));
      if (answers.some((answer) => answer.length > MAX_ANSWER_CHARACTERS)) {
        problems.push({ field: 'answers', code: 'too_long' });
      }

      const applicant = item.organisationId ?? item.personId;
      if (item.round !== undefined && applicant !== null && outcome !== 'withdrawn') {
        const key = `${item.round.id}:${applicant}`;
        if (applied.has(key)) problems.push({ field: 'organisation', code: 'already_applied' });
        else if (problems.length === 0) applied.add(key);
      }

      const plan: ApplicationPlan | null =
        problems.length > 0 ||
        item.round === undefined ||
        item.stageId === undefined ||
        item.personId === null ||
        submittedOn === null ||
        decidedOn === null ||
        outcome === undefined
          ? null
          : {
              kind: 'applications',
              existingId: null,
              reference: item.reference,
              roundId: item.round.id,
              currency,
              stageId: item.stageId,
              organisationId: item.organisationId,
              personId: item.personId,
              submittedOn,
              outcome,
              awardedMinor,
              decidedOn,
              answers,
            };
      return {
        row: input.row,
        reference: item.reference === '' ? null : item.reference.slice(0, 200),
        problems,
        plan,
        known: false,
      };
    });
    return [...first, ...again].sort((one, other) => one.row - other.row);
  }

  async function checkPayments(
    tx: Tx,
    importId: string,
    mapping: PaymentMapping,
    rows: readonly HistoryRowInput[],
  ): Promise<Checked[]> {
    const { columns } = mapping;
    const loaded = await loadedRows(
      tx,
      importId,
      rows.map((row) => row.row),
    );
    const references = rows.map((row) => ({
      row: row.row,
      reference: cell(row, columns.reference),
    }));
    const valid = references.filter(({ reference }) => REFERENCE.test(reference));
    const repeated = await referencesElsewhere(tx, importId, valid);
    const held =
      valid.length === 0
        ? []
        : await db(tx)
            .selectFrom('grants.history_payment')
            .select(['reference', 'application_id', 'paid_on', 'amount_minor', 'currency'])
            .where(
              'reference',
              'in',
              valid.map((pair) => pair.reference),
            )
            .execute();
    const earlier = new Map(held.map((row) => [row.reference, row]));
    const applicationRefs = [
      ...new Set(rows.map((row) => cell(row, columns.application)).filter(Boolean)),
    ];
    const ids = applicationRefs.filter((reference) => UUID.test(reference));
    const others = applicationRefs.filter((reference) => !UUID.test(reference));
    const applications =
      applicationRefs.length === 0
        ? []
        : await db(tx)
            .selectFrom('grants.application as a')
            .innerJoin('grants.round as r', 'r.id', 'a.round_id')
            .select(['a.id', 'a.external_reference', 'r.currency'])
            .where('a.status', '<>', 'draft')
            .where((eb) =>
              eb.or([
                ...(ids.length > 0
                  ? [
                      eb(
                        'a.id',
                        'in',
                        ids.map((id) => id.toLowerCase()),
                      ),
                    ]
                  : []),
                ...(others.length > 0 ? [eb('a.external_reference', 'in', others)] : []),
              ]),
            )
            .execute();
    const application = (reference: string) =>
      applications.find(
        (row) => row.id === reference.toLowerCase() || row.external_reference === reference,
      );

    return rows.map((input): Checked => {
      const problems: HistoryProblem[] = [];
      const reference = cell(input, columns.reference);
      if (reference === '') problems.push({ field: 'reference', code: 'missing' });
      else if (!REFERENCE.test(reference)) problems.push({ field: 'reference', code: 'invalid' });
      else if (repeated.has(input.row)) problems.push({ field: 'reference', code: 'repeated' });

      const applicationRef = cell(input, columns.application);
      const found = applicationRef === '' ? undefined : application(applicationRef);
      if (applicationRef === '') problems.push({ field: 'application', code: 'missing' });
      else if (found === undefined) problems.push({ field: 'application', code: 'unknown' });

      const paidCell = cell(input, columns.paidOn);
      const paidOn = readDate(paidCell, mapping.dates);
      if (paidCell === '') problems.push({ field: 'paidOn', code: 'missing' });
      else if (paidOn === null) problems.push({ field: 'paidOn', code: 'invalid' });

      const currencyCell = cell(input, columns.currency).toUpperCase();
      let currency: Currency | null = null;
      if (currencyCell !== '') {
        if (isCurrency(currencyCell)) currency = currencyCell;
        else problems.push({ field: 'currency', code: 'invalid' });
      } else if (found !== undefined) {
        currency = currencyOf(found.currency);
      }
      const amountCell = cell(input, columns.amount);
      const amountMinor = currency === null ? null : readAmount(amountCell, currency);
      if (amountCell === '') problems.push({ field: 'amount', code: 'missing' });
      else if (currency !== null && amountMinor === null) {
        problems.push({ field: 'amount', code: 'invalid' });
      }

      const before = loaded.get(input.row) === reference ? undefined : earlier.get(reference);
      if (before !== undefined && problems.length === 0) {
        const differs = (field: HistoryProblem['field'], when: boolean) => {
          if (when) problems.push({ field, code: 'differs' });
        };
        differs('application', before.application_id !== found?.id);
        differs('paidOn', isoDate(before.paid_on) !== paidOn);
        differs('currency', before.currency !== currency);
        differs('amount', Number(before.amount_minor) !== amountMinor);
      }

      const plan: PaymentPlan | null =
        problems.length > 0 ||
        before !== undefined ||
        found === undefined ||
        paidOn === null ||
        currency === null ||
        amountMinor === null
          ? null
          : {
              kind: 'payments',
              reference,
              applicationId: found.id,
              paidOn,
              amountMinor,
              currency,
            };
      return {
        row: input.row,
        reference: reference === '' ? null : reference.slice(0, 200),
        problems,
        plan,
        known: before !== undefined && problems.length === 0,
      };
    });
  }

  async function checkPage(tx: Tx, importId: string, rows: readonly HistoryRowInput[]) {
    const found = await importRow(tx, importId, true);
    const page = [...new Map(rows.map((row) => [row.row, row])).values()];
    const checked =
      found.mapping.kind === 'applications'
        ? await checkApplications(tx, found.id, found.programme_id ?? '', found.mapping, page)
        : await checkPayments(tx, found.id, found.mapping, page);
    return { found, checked, lines: new Map(page.map((row) => [row.row, row.line])) };
  }

  /**
   * Keeps each row's check, leaving a loaded row as it is. `lines` holds the
   * row of the spreadsheet each is on, where the browser said: a row sent
   * without one keeps the line it had.
   */
  async function keepChecks(
    tx: Tx,
    importId: string,
    checked: readonly Checked[],
    lines: ReadonlyMap<number, number | null>,
  ) {
    // A page whose every row is loaded already has nothing to keep.
    if (checked.length === 0) return;
    await db(tx)
      .insertInto('grants.history_row')
      .values((eb) =>
        checked.map((item) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          import_id: importId,
          row_number: item.row,
          line_number: lines.get(item.row) ?? null,
          reference: item.reference,
          state: item.problems.length > 0 ? 'problem' : item.known ? 'known' : 'ready',
          problems: JSON.stringify(item.problems),
          checked_at: eb.fn<Date>('now', []),
        })),
      )
      .onConflict((conflict) =>
        conflict
          .columns(['tenant_id', 'import_id', 'row_number'])
          .doUpdateSet((eb) => ({
            line_number: eb.fn.coalesce(
              eb.ref('excluded.line_number'),
              eb.ref('grants.history_row.line_number'),
            ),
            reference: eb.ref('excluded.reference'),
            state: eb.ref('excluded.state'),
            problems: eb.ref('excluded.problems'),
            checked_at: eb.ref('excluded.checked_at'),
          }))
          .where('grants.history_row.state', '<>', 'loaded'),
      )
      .execute();
  }

  /**
   * An import's rows, each with the application it became or was paid
   * against, or the one an earlier import loaded under its reference.
   */
  const rowsQuery = (tx: Tx, importId: string) =>
    db(tx)
      .selectFrom('grants.history_row as h')
      .innerJoin('grants.history_import as i', 'i.id', 'h.import_id')
      .leftJoin('grants.history_payment as p', (join) =>
        join.on((eb) =>
          eb.or([
            eb('p.id', '=', eb.ref('h.payment_id')),
            eb.and([eb('i.kind', '=', 'payments'), eb('p.reference', '=', eb.ref('h.reference'))]),
          ]),
        ),
      )
      .leftJoin('grants.application as a', (join) =>
        join.on((eb) =>
          eb.or([
            eb('a.id', '=', eb.ref('h.application_id')),
            eb('a.id', '=', eb.ref('p.application_id')),
            eb.and([
              eb('i.kind', '=', 'applications'),
              eb('a.submission_route', '=', 'imported'),
              eb('a.external_reference', '=', eb.ref('h.reference')),
            ]),
          ]),
        ),
      )
      .select([
        'h.row_number',
        'h.line_number',
        'h.reference',
        'h.state',
        'h.problems',
        'a.id as application_id',
        'a.organisation_id',
        'a.applicant_person_id',
      ])
      .where('h.import_id', '=', importId);

  async function pageRows(
    tx: Tx,
    importId: string,
    rows: readonly number[],
  ): Promise<HistoryRow[]> {
    const found = await rowsQuery(tx, importId)
      .where('h.row_number', 'in', [...rows])
      .orderBy('h.row_number')
      .execute();
    return rowsOf(tx, found);
  }

  async function rowsOf(
    tx: Tx,
    found: readonly {
      row_number: number;
      line_number: number | null;
      reference: string | null;
      state: string;
      problems: unknown;
      application_id: string | null;
      organisation_id: string | null;
      applicant_person_id: string | null;
    }[],
  ): Promise<HistoryRow[]> {
    const names = await applicantNames(
      tx,
      found.flatMap((row) => row.organisation_id ?? row.applicant_person_id ?? []),
    );
    return found.map((row) => {
      const party = row.organisation_id ?? row.applicant_person_id;
      return {
        row: row.row_number,
        line: row.line_number,
        reference: row.reference,
        state: row.state as HistoryRowState,
        problems: row.problems as HistoryProblem[],
        application:
          row.application_id === null
            ? null
            : { id: row.application_id, name: party === null ? '' : (names.get(party) ?? '') },
      };
    });
  }

  async function checkHistoryRows({
    tx,
    context,
    input,
  }: Args<{ params: { importId: string }; body: HistoryPage }>): Promise<HistoryPageResult> {
    const { found, checked, lines } = await checkPage(
      tx,
      input.params.importId,
      rowsOfPage(input.body),
    );
    const loaded = await loadedRows(
      tx,
      found.id,
      checked.map((item) => item.row),
    );
    await keepChecks(
      tx,
      found.id,
      checked.filter((item) => !loaded.has(item.row)),
      lines,
    );
    const numbers = checked.map((item) => item.row);
    await context.audit.record({
      action: 'grants.history_import.checked',
      entityId: found.id,
      changes: {
        'grants.history_row.row_number': {
          after: [Math.min(...numbers), Math.max(...numbers)],
        },
      },
    });
    return { import: await summaryOf(tx, found.id), rows: await pageRows(tx, found.id, numbers) };
  }

  /** The legacy form version this import loads a round's applications on, made once. */
  async function legacyVersion(
    tx: Tx,
    context: GrantsContext,
    importId: string,
    roundId: string,
    headings: readonly string[],
    made: Map<string, string>,
  ): Promise<string> {
    const known = made.get(roundId);
    if (known !== undefined) return known;
    const existing = await db(tx)
      .selectFrom('grants.history_form')
      .select('form_version_id')
      .where('import_id', '=', importId)
      .where('round_id', '=', roundId)
      .executeTakeFirst();
    if (existing !== undefined) {
      made.set(roundId, existing.form_version_id);
      return existing.form_version_id;
    }
    // The round is locked so no draft or other legacy version takes the number.
    await db(tx)
      .selectFrom('grants.round')
      .select('id')
      .where('id', '=', roundId)
      .forUpdate()
      .execute();
    const latest = await db(tx)
      .selectFrom('grants.form_version')
      .select((eb) => eb.fn.max<number>('version').as('version'))
      .where('round_id', '=', roundId)
      .executeTakeFirst();
    const { id } = await db(tx)
      .insertInto('grants.form_version')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        round_id: roundId,
        version: (latest?.version ?? 0) + 1,
        status: 'legacy',
        definition: JSON.stringify(legacyDefinition(headings)),
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await db(tx)
      .insertInto('grants.history_form')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        import_id: importId,
        round_id: roundId,
        form_version_id: id,
      }))
      .execute();
    made.set(roundId, id);
    return id;
  }

  /** The decision the file gives, released on its day, or null when it gives none. */
  async function loadDecision(
    tx: Tx,
    context: GrantsContext,
    applicationId: string,
    plan: ApplicationPlan,
  ): Promise<string | null> {
    if (plan.outcome === 'withdrawn' || plan.outcome === 'undecided') return null;
    const member = context.membership.id;
    const decided = (await funderMidday(tx))(plan.decidedOn);
    const { id } = await db(tx)
      .insertInto('grants.decision')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        outcome: plan.outcome,
        amount_minor: plan.awardedMinor,
        currency: plan.awardedMinor === null ? null : plan.currency,
        recorded_by: member,
        recorded_at: decided,
        released_by: member,
        released_at: decided,
        created_by: member,
        updated_by: member,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  /** The decision made since on an application loaded before, in the application's own history too. */
  async function addDecision(tx: Tx, context: GrantsContext, id: string, plan: ApplicationPlan) {
    const decisionId = await loadDecision(tx, context, id, plan);
    if (decisionId === null) return;
    await context.audit.record({
      action: 'grants.decision.recorded',
      entityId: decisionId,
      changes: {
        'grants.decision.outcome': { before: null, after: plan.outcome },
        'grants.decision.amount_minor': { before: null, after: plan.awardedMinor },
      },
    });
  }

  async function loadApplication(
    tx: Tx,
    context: GrantsContext,
    plan: ApplicationPlan,
    formVersionId: string,
  ): Promise<string> {
    const member = context.membership.id;
    const midday = await funderMidday(tx);
    const answers = Object.fromEntries(
      plan.answers.flatMap((answer, index) =>
        answer === '' ? [] : [[answerFieldId(index), answer]],
      ),
    );
    const { id } = await db(tx)
      .insertInto('grants.application')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        round_id: plan.roundId,
        form_version_id: formVersionId,
        applicant_person_id: plan.personId,
        organisation_id: plan.organisationId,
        applicant_kind: plan.organisationId === null ? 'individual' : 'organisation',
        status: plan.outcome === 'withdrawn' ? 'withdrawn' : 'submitted',
        submitted_at: midday(plan.submittedOn),
        withdrawn_at: plan.outcome === 'withdrawn' ? midday(plan.decidedOn) : null,
        stage_id: plan.stageId,
        submission_route: 'imported',
        external_reference: plan.reference,
        answers: JSON.stringify(answers),
        created_by: member,
        updated_by: member,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await loadDecision(tx, context, id, plan);
    return id;
  }

  async function loadPayment(tx: Tx, context: GrantsContext, importId: string, plan: PaymentPlan) {
    const { id } = await db(tx)
      .insertInto('grants.history_payment')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        import_id: importId,
        application_id: plan.applicationId,
        reference: plan.reference,
        paid_on: plan.paidOn,
        amount_minor: plan.amountMinor,
        currency: plan.currency,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  async function loadHistoryRows({
    tx,
    context,
    input,
  }: Args<{ params: { importId: string }; body: HistoryPage }>): Promise<HistoryPageResult> {
    const { found, checked, lines } = await checkPage(
      tx,
      input.params.importId,
      rowsOfPage(input.body),
    );
    const already = await loadedRows(
      tx,
      found.id,
      checked.map((item) => item.row),
    );
    const fresh = checked.filter((item) => !already.has(item.row));
    await keepChecks(tx, found.id, fresh, lines);
    const headings = found.mapping.kind === 'applications' ? found.mapping.columns.answers : [];
    const made = new Map<string, string>();
    let count = 0;
    for (const item of fresh) {
      if (item.plan === null) continue;
      let applicationId: string | null = null;
      let paymentId: string | null = null;
      if (item.plan.kind === 'applications' && item.plan.existingId !== null) {
        applicationId = item.plan.existingId;
        await addDecision(tx, context, applicationId, item.plan);
      } else if (item.plan.kind === 'applications') {
        const version = await legacyVersion(
          tx,
          context,
          found.id,
          item.plan.roundId,
          headings,
          made,
        );
        applicationId = await loadApplication(tx, context, item.plan, version);
      } else {
        paymentId = await loadPayment(tx, context, found.id, item.plan);
      }
      await db(tx)
        .updateTable('grants.history_row')
        .set((eb) => ({
          state: 'loaded',
          application_id: applicationId,
          payment_id: paymentId,
          loaded_at: eb.fn<Date>('now', []),
        }))
        .where('import_id', '=', found.id)
        .where('row_number', '=', item.row)
        .execute();
      count += 1;
    }
    const numbers = checked.map((item) => item.row);
    if (count > 0) {
      await context.audit.record({
        action: 'grants.history_import.loaded',
        entityId: found.id,
        changes: {
          'grants.history_row.row_number': {
            after: [Math.min(...numbers), Math.max(...numbers)],
          },
          'grants.history_row.state': { after: `${String(count)} loaded` },
        },
      });
    }
    return { import: await summaryOf(tx, found.id), rows: await pageRows(tx, found.id, numbers) };
  }

  async function listHistoryRows({
    tx,
    input,
  }: Args<{
    params: { importId: string };
    query: { state?: HistoryRowState; after?: number };
  }>): Promise<HistoryRows> {
    const summary = await summaryOf(tx, input.params.importId);
    let query = rowsQuery(tx, summary.id).where('h.row_number', '>', input.query.after ?? 0);
    if (input.query.state !== undefined) query = query.where('h.state', '=', input.query.state);
    const found = await query
      .orderBy('h.row_number')
      .limit(HISTORY_ROWS_PAGE + 1)
      .execute();
    const page = found.slice(0, HISTORY_ROWS_PAGE);
    return {
      import: summary,
      rows: await rowsOf(tx, page),
      next: found.length > HISTORY_ROWS_PAGE ? (page.at(-1)?.row_number ?? null) : null,
    };
  }

  async function listHistoryPayments({
    tx,
    input,
  }: Args<{ params: { submissionId: string } }>): Promise<HistoryPayments> {
    const application = await db(tx)
      .selectFrom('grants.application')
      .select('id')
      .where('id', '=', input.params.submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    const rows = await db(tx)
      .selectFrom('grants.history_payment')
      .select(['id', 'reference', 'paid_on', 'amount_minor', 'currency'])
      .where('application_id', '=', application.id)
      .orderBy('paid_on')
      .orderBy('reference')
      .execute();
    return {
      payments: rows.map((row) => ({
        id: row.id,
        reference: row.reference,
        paidOn: isoDate(row.paid_on),
        amountMinor: Number(row.amount_minor),
        currency: row.currency,
      })),
    };
  }

  return {
    listHistoryImports,
    startHistoryImport,
    replayHistoryImport: (tx: Tx, id: string) => summaryOf(tx, id),
    getHistoryImport,
    setHistoryMapping,
    checkHistoryRows,
    loadHistoryRows,
    listHistoryRows,
    listHistoryPayments,
  };
}
