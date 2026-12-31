// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Starting an import and reading its state (ADR 0025, ADR 0030). Starting
// links a CSV the caller uploaded that has passed its virus scan and was
// never used, records who asked, queues the parse job in the same
// transaction and writes `crm.import.started` with ids only: no file name,
// header or cell. Any other file is refused the same way, and nothing is
// written: one that is not clean, is already in use, is another tenant's or
// another member's, is not a CSV, or is a job's output, such as an export.

import {
  crmMessages,
  isOwnImportField,
  ownImportField,
  type ImportColumnField,
  type ImportJob,
  type ImportRowOutcome,
  type ReadImportStart,
} from '../../contracts/index.ts';
import { iso, type Args, type CrmDependencies, type Tx } from '../context.ts';
import { importDb, importRules, type ImportDependencies } from './context.ts';

/** An import with its row counts by what the check found, and what confirming did. */
export async function readImport(tx: Tx, id: string): Promise<ImportJob | undefined> {
  const db = importDb(tx);
  const job = await db
    .selectFrom('crm.import_job as j')
    .leftJoin('app.import_source as s', 's.id', 'j.source_id')
    .select(['j.id', 'j.target_kind', 'j.state', 'j.error_code', 'j.column_mapping'])
    .select(['j.choices', 'j.dates', 'j.created_at', 'j.completed_at', 's.name as source'])
    .select(['j.row_count', 'j.valid_count', 'j.created_count', 'j.changed_count'])
    .select('j.linked_count')
    .where('j.id', '=', id)
    .executeTakeFirst();
  if (job === undefined) return undefined;
  const tally = await db
    .selectFrom('crm.import_row')
    .select((eb) => {
      const matched = eb('matched_party_id', 'is not', null);
      const unchanged = eb(eb.fn<number>('cardinality', ['changed_fields']), '=', 0);
      const outcome = (value: ImportRowOutcome) => eb('outcome', '=', value);
      const count = eb.fn.countAll<string>();
      return [
        eb.fn.count<string>('duplicate_party_id').as('duplicates'),
        count.filterWhere(matched).as('matched'),
        count.filterWhere(eb.and([matched, unchanged])).as('same'),
        count.filterWhere(eb.and([matched, unchanged, outcome('left')])).as('left_same'),
        count.filterWhere(eb.and([matched, eb.not(unchanged), outcome('left')])).as('left_out'),
        count.filterWhere(eb.and([eb.not(matched), outcome('left')])).as('left_duplicates'),
        count.filterWhere(outcome('moved_on')).as('moved_on'),
      ];
    })
    .where('job_id', '=', id)
    .executeTakeFirstOrThrow();
  const [copies, matched, same] = [tally.duplicates, tally.matched, tally.same].map(Number) as [
    number,
    number,
    number,
  ];
  const withErrors = job.row_count - job.valid_count;
  const { fields } = await importRules(tx, job);
  const mapped = Object.values(job.column_mapping as Record<string, ImportColumnField>);
  return {
    id: job.id,
    target: job.target_kind,
    state: job.state as ImportJob['state'],
    failure: job.error_code as ImportJob['failure'],
    source: job.source,
    own: mapped.filter(isOwnImportField).map((field) => ({
      field,
      label: fields.find(({ key }) => ownImportField(key) === field)?.label ?? field.slice(4),
    })),
    rows: {
      total: job.row_count,
      adds: job.valid_count - copies - matched,
      changes: matched - same,
      same,
      duplicates: copies,
      withErrors,
    },
    result:
      job.state === 'completed'
        ? {
            created: job.created_count,
            changed: job.changed_count,
            linked: job.linked_count,
            same: Number(tally.left_same),
            movedOn: Number(tally.moved_on),
            leftOut: Number(tally.left_out),
            skippedDuplicates: Number(tally.left_duplicates),
            skippedErrors: withErrors,
          }
        : null,
    createdAt: iso(job.created_at),
    completedAt: job.completed_at === null ? null : iso(job.completed_at),
  };
}

export function startHandlers(deps: CrmDependencies, imports: ImportDependencies) {
  async function startImport({
    tx,
    context,
    input,
  }: Args<{ body: ReadImportStart }>): Promise<ImportJob> {
    const { fileId, target, headerRow, mapping, sourceId, choices, dates } = input.body;
    if (sourceId !== null) {
      const source = await importDb(tx)
        .selectFrom('app.import_source')
        .select('id')
        .where('id', '=', sourceId)
        .executeTakeFirst();
      if (source === undefined) throw deps.refuse(400, crmMessages.importSource);
    }
    const { fields } = await importRules(tx, { target_kind: target, choices, dates });
    const own = mapping.map(({ field }) => field).filter(isOwnImportField);
    if (own.some((field) => !fields.some(({ key }) => ownImportField(key) === field))) {
      throw deps.refuse(400, crmMessages.importField);
    }
    const columns = Object.fromEntries(mapping.map(({ column, field }) => [String(column), field]));
    const upload = await importDb(tx)
      .selectFrom('app.file')
      .select('id')
      .where('id', '=', fileId)
      .where('content_type', '=', 'text/csv')
      .where('job_output', '=', false)
      .where('created_by', '=', context.membership.id)
      .executeTakeFirst();
    let id: string | undefined;
    const added =
      upload !== undefined &&
      (await deps.attempt(tx, async () => {
        id = (
          await importDb(tx)
            .insertInto('crm.import_job')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              file_id: fileId,
              target_kind: target,
              header_row: headerRow,
              column_mapping: JSON.stringify(columns),
              source_id: sourceId,
              choices: JSON.stringify(choices),
              dates,
              requested_by: context.membership.id,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id;
      }));
    if (!added || id === undefined) {
      throw deps.refuse(
        409,
        'This file cannot be imported. Upload it again, wait for the virus check to finish, then start the import.',
      );
    }
    await imports.queueParse(tx, id, {
      membershipId: context.membership.id,
      requestId: context.requestId,
    });
    await context.audit.record({
      action: 'crm.import.started',
      entityId: id,
      changes: {
        'crm.import_job.target_kind': { after: target },
        'crm.import_job.file_id': { after: fileId },
        ...(sourceId === null ? {} : { 'crm.import_job.source_id': { after: sourceId } }),
      },
    });
    return (await readImport(tx, id)) ?? Promise.reject(deps.notFound());
  }

  async function getImport({
    tx,
    input,
  }: Args<{ params: { importId: string } }>): Promise<ImportJob> {
    return (await readImport(tx, input.params.importId)) ?? Promise.reject(deps.notFound());
  }

  return { startImport, getImport };
}
