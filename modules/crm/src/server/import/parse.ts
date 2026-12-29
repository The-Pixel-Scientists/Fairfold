// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parse job (ADR 0009, ADR 0025): reads an uploaded file once, checks
// every row and stores what it found, so staff see every problem, every
// change and every likely duplicate before anything is saved. It runs as the worker in the
// job's tenant transaction, and the platform wraps it in the job's queue. The
// job's id is all the payload holds: the file, kind and mapping come from the
// job row. A row whose reference a record already holds for the job's system
// is compared with that record (ADR 0067); any other is asked of party's
// duplicate check. A file that cannot be imported fails the job with one of the
// contract's codes, never a cell, header, file name or exception text.
// Delivery is at least once, so a second run finds the job past `queued` and
// does nothing, and rows are inserted on conflict do nothing.

import type { ExistingParty } from '@pixel-scientists/party/contracts';

import {
  IMPORT_MAX_ROWS,
  REFERENCE_FIELD,
  type ImportColumnField,
  type ImportRowError,
} from '../../contracts/index.ts';
import type { Tx } from '../context.ts';
import { compare, comparedText, valuesOf } from './compare.ts';
import {
  crmEnabled,
  importDb,
  importRules,
  partiesByReference,
  type ImportDependencies,
} from './context.ts';
import { CsvFailure, readCsv, type ImportFailure } from './csv.ts';
import { cellsOf, checkRow, nothingSeen, readStored, type Cells } from './rows.ts';

export type ParseOutcome = 'parsed' | 'refused' | 'skipped' | 'missing';

/** Rows in one insert. */
const CHUNK = 500;

interface Parsed {
  readonly row_number: number;
  readonly cells: Cells;
  readonly errors: ImportRowError[];
  readonly matched_party_id: string | null;
  readonly duplicate_party_id: string | null;
  readonly changed_fields: string[];
  readonly compared: string | null;
}

/** Records in groups, so one query's list stays short. */
async function existingById(
  deps: ImportDependencies,
  tx: Tx,
  kind: ExistingParty['kind'],
  ids: Iterable<string>,
): Promise<ReadonlyMap<string, ExistingParty>> {
  const wanted = [...new Set(ids)];
  const found = new Map<string, ExistingParty>();
  for (let start = 0; start < wanted.length; start += CHUNK) {
    const page = await deps.parties.existing(tx, kind, wanted.slice(start, start + CHUNK));
    for (const party of page) found.set(party.id, party);
  }
  return found;
}

export function importParser(deps: ImportDependencies) {
  async function parseImport(tx: Tx, importId: string): Promise<ParseOutcome> {
    if (!(await crmEnabled(tx))) return 'skipped';
    const db = importDb(tx);
    const job = await db
      .selectFrom('crm.import_job')
      .select(['file_id', 'target_kind', 'header_row', 'column_mapping', 'state'])
      .select(['source_id', 'choices', 'dates'])
      .where('id', '=', importId)
      .executeTakeFirst();
    if (job === undefined) return 'missing';
    if (job.state !== 'queued') return 'skipped';
    const move = (change: { state: string; error_code?: string }) =>
      db.updateTable('crm.import_job').set(change).where('id', '=', importId).execute();
    await move({ state: 'checking' });

    const source = await deps.files.open(tx, job.file_id);
    let records: string[][] = [];
    let failure: ImportFailure | null = source === null ? 'file_unreadable' : null;
    if (source !== null) {
      try {
        records = await readCsv(source, IMPORT_MAX_ROWS + (job.header_row ? 1 : 0));
      } catch (error) {
        if (!(error instanceof CsvFailure)) throw error;
        failure = error.code;
      }
    }

    const mapping = job.column_mapping as Record<string, ImportColumnField>;
    const target = job.target_kind;
    const rules = await importRules(tx, job);
    // A spreadsheet saves the empty rows under its records as rows of commas: nothing to import.
    const raw = records.flatMap((record, index) =>
      (index === 0 && job.header_row) || record.every((cell) => cell.trim() === '')
        ? []
        : [{ number: index + 1, cells: cellsOf(mapping, record) }],
    );
    const holders = await partiesByReference(
      tx,
      job.source_id,
      raw.flatMap(({ cells }) => cells[REFERENCE_FIELD]?.trim() ?? []),
    );
    const matched = await existingById(deps, tx, target, holders.values());

    const seen = nothingSeen();
    const checked = [];
    for (const { number, cells: given } of raw) {
      const holder = holders.get(given[REFERENCE_FIELD]?.trim() ?? '');
      const record = holder === undefined ? undefined : matched.get(holder);
      const { cells, errors } = checkRow(
        target,
        given,
        seen,
        rules,
        holder === undefined
          ? undefined
          : { id: holder, values: record === undefined ? null : valuesOf(record) },
      );
      const read =
        holder === undefined && errors.length === 0 ? readStored(target, cells, rules) : null;
      const [candidate] = read === null ? [] : await deps.parties.duplicates(tx, read.party);
      checked.push({
        number,
        cells,
        errors,
        matchedId: errors.length === 0 ? (record?.id ?? null) : null,
        duplicateId: candidate?.partyId ?? null,
      });
    }
    const similar = await existingById(
      deps,
      tx,
      target,
      checked.flatMap(({ duplicateId }) => duplicateId ?? []),
    );
    const rows = checked.map(({ number, cells, errors, matchedId, duplicateId }): Parsed => {
      const record = matched.get(matchedId ?? '') ?? similar.get(duplicateId ?? '');
      const read = record === undefined ? null : readStored(target, cells, rules, valuesOf(record));
      return {
        row_number: number,
        cells,
        errors,
        matched_party_id: matchedId,
        duplicate_party_id: duplicateId,
        changed_fields:
          record === undefined || read === null
            ? []
            : compare(cells, read, record, rules).changes.map(({ field }) => field),
        compared: record === undefined ? null : deps.digest(comparedText(importId, record)),
      };
    });
    if (failure === null && rows.length === 0) failure = 'no_rows';
    if (failure !== null) {
      await move({ state: 'failed', error_code: failure });
      return 'refused';
    }

    for (let start = 0; start < rows.length; start += CHUNK) {
      await db
        .insertInto('crm.import_row')
        .values((eb) =>
          rows.slice(start, start + CHUNK).map(({ cells, errors, ...row }) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            job_id: importId,
            cells: JSON.stringify(cells),
            errors: JSON.stringify(errors),
            ...row,
          })),
        )
        .onConflict((conflict) =>
          conflict.columns(['tenant_id', 'job_id', 'row_number']).doNothing(),
        )
        .execute();
    }
    const counts = await db
      .selectFrom('crm.import_row')
      .select((eb) => [
        eb.fn.countAll<string>().as('total'),
        eb.fn.countAll<string>().filterWhere('errors', '=', '[]').as('valid'),
      ])
      .where('job_id', '=', importId)
      .executeTakeFirstOrThrow();
    await db
      .updateTable('crm.import_job')
      .set({ state: 'ready', row_count: Number(counts.total), valid_count: Number(counts.valid) })
      .where('id', '=', importId)
      .execute();
    return 'parsed';
  }

  return parseImport;
}
