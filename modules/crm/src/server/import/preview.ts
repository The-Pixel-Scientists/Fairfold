// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The import preview (ADR 0025, ADR 0067): a page of the file's rows, each
// with its errors as a field id and a code, what it would change on the
// record it matches and, for a row like an existing record, party's duplicate
// signals. It saves nothing. The cells and values are personal, so every page
// read writes `crm.import.previewed` with the job id and no value. The changes
// and the signals are worked out again for the page, since only ids, field
// names and a digest are stored with the row. Once confirmed, a row says what
// it came to instead.

import type { ExistingParty } from '@pixel-scientists/party/contracts';

import {
  crmReadAudits,
  type ImportColumnField,
  type ImportRowError,
  type ImportRowOutcome,
  type importRowPageSchema,
  type ImportRowStatus,
} from '../../contracts/index.ts';
import { nextCursor, PAGE, readCursor, type Args, type CrmDependencies } from '../context.ts';
import { columnOf, compare, comparedText, valuesOf } from './compare.ts';
import { importDb, importRules, type ImportDependencies } from './context.ts';
import { readStored, type Cells } from './rows.ts';

type RowPage = (typeof importRowPageSchema)['_output'];
type Row = RowPage['rows'][number];

interface StoredRow {
  readonly errors: unknown;
  readonly matched_party_id: string | null;
  readonly duplicate_party_id: string | null;
  readonly changed_fields: readonly string[];
}

export function statusOf(row: StoredRow): ImportRowStatus {
  if ((row.errors as ImportRowError[]).length > 0) return 'error';
  if (row.matched_party_id !== null) return row.changed_fields.length > 0 ? 'change' : 'same';
  return row.duplicate_party_id === null ? 'add' : 'duplicate';
}

export function previewHandlers(deps: CrmDependencies, imports: ImportDependencies) {
  async function listImportRows({
    tx,
    context,
    input,
  }: Args<{
    params: { importId: string };
    query: { cursor?: string | undefined; status?: ImportRowStatus | undefined };
  }>): Promise<RowPage> {
    const { importId } = input.params;
    const { status } = input.query;
    const offset = readCursor(input.query.cursor, deps);
    const db = importDb(tx);
    const job = await db
      .selectFrom('crm.import_job')
      .select(['target_kind', 'state', 'choices', 'dates'])
      .where('id', '=', importId)
      .executeTakeFirst();
    if (job === undefined) throw deps.notFound();
    await context.audit.read({ action: crmReadAudits.listImportRows, entityId: importId });

    let query = db
      .selectFrom('crm.import_row')
      .select(['row_number', 'cells', 'errors', 'duplicate_party_id', 'matched_party_id'])
      .select(['created_party_id', 'changed_fields', 'compared', 'outcome'])
      .where('job_id', '=', importId);
    if (status !== undefined) {
      query = query.where((eb) => {
        const valid = eb('errors', '=', '[]');
        const matched = eb('matched_party_id', 'is not', null);
        const changed = eb(eb.fn<number>('cardinality', ['changed_fields']), '>', 0);
        const like = eb('duplicate_party_id', 'is not', null);
        switch (status) {
          case 'error':
            return eb.not(valid);
          case 'change':
            return eb.and([valid, matched, changed]);
          case 'same':
            return eb.and([valid, matched, eb.not(changed)]);
          case 'duplicate':
            return eb.and([valid, like]);
          case 'add':
            return eb.and([valid, eb.not(matched), eb.not(like)]);
        }
      });
    }
    const found = await query
      .orderBy('row_number')
      .limit(PAGE + 1)
      .offset(offset)
      .execute();
    const page = found.slice(0, PAGE);
    const done = job.state === 'completed';
    const rules = await importRules(tx, job);
    const ids = page.flatMap((row) => row.matched_party_id ?? row.duplicate_party_id ?? []);
    const records = new Map<string, ExistingParty>(
      done
        ? []
        : (await imports.parties.existing(tx, job.target_kind, [...new Set(ids)])).map((party) => [
            party.id,
            party,
          ]),
    );

    const byHand = done
      ? new Map<string, ReadonlyMap<string, string>>()
      : await imports.parties.changedByHand(tx, job.target_kind, [...records.keys()]);

    const rows: Row[] = [];
    for (const row of page) {
      const cells = row.cells as Cells;
      const record = records.get(row.matched_party_id ?? row.duplicate_party_id ?? '');
      const read =
        record === undefined ? null : readStored(job.target_kind, cells, rules, valuesOf(record));
      const { changes, notes } =
        record === undefined || read === null
          ? { changes: [], notes: [] }
          : compare(cells, read, record, rules);
      const moved =
        record !== undefined &&
        (!record.open || imports.digest(comparedText(importId, record)) !== row.compared);
      const fresh =
        done || row.duplicate_party_id === null ? null : readStored(job.target_kind, cells, rules);
      const similar = fresh === null ? [] : await imports.parties.duplicates(tx, fresh.party);
      rows.push({
        row: row.row_number,
        status: statusOf(row),
        values: cells,
        errors: row.errors as ImportRowError[],
        partyId:
          row.created_party_id ??
          row.matched_party_id ??
          (row.outcome === 'changed' || row.outcome === 'linked' ? row.duplicate_party_id : null),
        duplicates: similar.map(({ partyId, signals }) => ({ partyId, signals: [...signals] })),
        changes: changes.map((change) => {
          const at = byHand.get(record?.id ?? '')?.get(columnOf(change.field));
          return at === undefined ? change : { ...change, changedHereAt: at };
        }),
        changedFields: row.changed_fields as ImportColumnField[],
        notes: [...notes, ...(moved ? (['record_changed'] as const) : [])],
        outcome: row.outcome as ImportRowOutcome | null,
      });
    }
    return { rows, nextCursor: nextCursor(offset, found.length) };
  }

  return { listImportRows };
}
