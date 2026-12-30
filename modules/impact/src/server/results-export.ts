// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A framework's results as one CSV file (#296), for a board paper or a
// funder's own spreadsheet: all of them, or one indicator's or programme's,
// latest period first, with the names of what each is about. The file is
// made here rather than by paging the list, holds at most
// MAX_RESULT_EXPORT_ROWS results and says when it stopped short. The
// platform's CSV writer escapes every cell that could start a formula.
// "Recorded" and "Last changed" are written where the organisation is, as
// a spreadsheet reads a date and time, not as a moment in UTC.
// Taking results out is recorded as a read of the framework.

import { csvMoment, csvText, type CsvCell } from '@pixel-scientists/domain/platform';

import {
  figureText,
  MAX_RESULT_EXPORT_ROWS,
  resultSourceWords,
  unitWord,
  type ResultExport,
  type ResultExportQuery,
  type ResultSource,
} from '../contracts/index.ts';
import { figure, impactDb, type Args, type ImpactDependencies, type Tx } from './context.ts';
import { readFrameworkRow, readItems } from './read.ts';

const heading = [
  'Outcome',
  'Indicator',
  'Unit',
  'Programme',
  'Grant',
  'Report',
  'Project',
  'Form',
  'Casework service',
  'Period start',
  'Period end',
  'Value',
  'Source',
  'Note',
  'Evidence files',
  'Recorded',
  'Last changed',
] as const;

/** The time zone of the request's own organisation: row-level security shows that row only. */
async function timeZoneOf(tx: Tx): Promise<string> {
  const row = await tx
    .$extendTables<{ 'app.tenant': { id: string; timezone: string } }>()
    .selectFrom('app.tenant')
    .select('timezone')
    .executeTakeFirst();
  return row?.timezone ?? 'Europe/London';
}

/** A file name a member's computer keeps: the framework's name in plain letters. */
function fileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug === '' ? 'framework' : slug}-results.csv`;
}

export function resultExportHandlers(deps: ImpactDependencies) {
  async function exportResults({
    tx,
    context,
    input,
  }: Args<{ query: ResultExportQuery }>): Promise<ResultExport> {
    const { frameworkId, indicatorId, programmeId } = input.query;
    const framework = await readFrameworkRow(tx, frameworkId);
    if (framework === undefined) throw deps.notFound();

    let query = impactDb(tx)
      .selectFrom('impact.result as r')
      .select((eb) => [
        'r.id',
        'r.indicator_id',
        'r.programme_id',
        'r.application_id',
        'r.report_id',
        'r.project_id',
        'r.form_id',
        'r.case_service_id',
        eb.cast<string>('r.period_start', 'text').as('period_start'),
        eb.cast<string>('r.period_end', 'text').as('period_end'),
        'r.value',
        'r.note',
        'r.source',
        'r.created_at',
        'r.updated_at',
        eb
          .selectFrom('impact.result_evidence as e')
          .select((count) => count.fn.countAll<string>().as('count'))
          .whereRef('e.result_id', '=', 'r.id')
          .as('evidence_count'),
      ])
      .where('r.framework_id', '=', frameworkId);
    if (indicatorId !== undefined) query = query.where('r.indicator_id', '=', indicatorId);
    if (programmeId !== undefined) query = query.where('r.programme_id', '=', programmeId);
    const found = await query
      .orderBy('r.period_end', 'desc')
      .orderBy('r.id', 'desc')
      .limit(MAX_RESULT_EXPORT_ROWS + 1)
      .execute();
    const rows = found.slice(0, MAX_RESULT_EXPORT_ROWS);

    const { outcomes, indicators } = await readItems(tx, frameworkId);
    const programmes = new Map(
      (await deps.programmeTitles(tx)).map(({ id, title }) => [id, title]),
    );
    const grantIds = [
      ...new Set(rows.flatMap((row) => (row.application_id === null ? [] : [row.application_id]))),
    ];
    const grants =
      grantIds.length === 0 ? new Map<string, string>() : await deps.grantLabels(tx, grantIds);
    const projects = await deps.projects(tx, [
      ...new Set(rows.flatMap((row) => (row.project_id === null ? [] : [row.project_id]))),
    ]);

    const forms = await deps.formTitles(tx, [
      ...new Set(rows.flatMap((row) => (row.form_id === null ? [] : [row.form_id]))),
    ]);
    const services = await deps.caseServiceNames(tx, [
      ...new Set(
        rows.flatMap((row) => (row.case_service_id === null ? [] : [row.case_service_id])),
      ),
    ]);
    const reports = await deps.reportTitles(tx, [
      ...new Set(rows.flatMap((row) => (row.report_id === null ? [] : [row.report_id]))),
    ]);

    const timeZone = await timeZoneOf(tx);
    const lines = rows.map((row): CsvCell[] => {
      const indicator = indicators[row.indicator_id];
      const value = figure(row.value);
      return [
        indicator === undefined ? '' : (outcomes[indicator.outcomeId]?.name ?? ''),
        indicator?.name ?? '',
        indicator === undefined ? '' : unitWord(indicator),
        row.programme_id === null ? 'All programmes' : (programmes.get(row.programme_id) ?? ''),
        row.application_id === null ? '' : (grants.get(row.application_id) ?? ''),
        row.report_id === null ? '' : (reports.get(row.report_id) ?? ''),
        row.project_id === null ? '' : (projects.get(row.project_id)?.name ?? ''),
        row.form_id === null ? '' : (forms.get(row.form_id) ?? ''),
        row.case_service_id === null ? '' : (services.get(row.case_service_id) ?? ''),
        row.period_start,
        row.period_end,
        indicator === undefined ? value : figureText(indicator, value),
        resultSourceWords[row.source as ResultSource],
        row.note,
        Number(row.evidence_count ?? 0),
        csvMoment(row.created_at, timeZone),
        csvMoment(row.updated_at, timeZone),
      ];
    });

    await context.audit.read({ action: 'impact.results.exported', entityId: frameworkId });
    return {
      filename: fileName(framework.name),
      csv: csvText(heading, lines),
      count: rows.length,
      truncated: found.length > MAX_RESULT_EXPORT_ROWS,
    };
  }

  return { exportResults };
}
