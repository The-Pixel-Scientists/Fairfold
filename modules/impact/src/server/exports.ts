// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A framework's results and its roll-up as CSV files (#296). The results
// file takes the same filters as the results list and every matching row up
// to MAX_EXPORT_ROWS, latest period first; the roll-up file takes the roll-up
// page's query and gives each indicator's line for all programmes, then one
// line for each programme. Programme titles and grant names come through
// grants' own server (ADR 0016). Each export is a read of the framework in
// the audit log, with nothing of what the file holds.

import { csvText, type CsvCell } from '@pixel-scientists/domain/platform';

import {
  aggregationWords,
  MAX_EXPORT_ROWS,
  resultExportColumns,
  rollupExportColumns,
  sourceWords,
  unitWords,
  type CsvExport,
  type FrameworkInput,
  type ResultExportQuery,
  type ResultSource,
  type SummaryQuery,
} from '../contracts/index.ts';
import {
  figure,
  impactDb,
  iso,
  type Args,
  type FrameworkParams,
  type ImpactDependencies,
} from './context.ts';
import { readFrameworkRow, readItems } from './read.ts';
import { rollupHandlers } from './rollup.ts';

type Indicator = FrameworkInput['indicators'][string];

/** The indicator's unit in words: the funder's own word where it has one. */
const unitOf = (indicator: Indicator | undefined): string =>
  indicator === undefined
    ? ''
    : indicator.unitLabel === ''
      ? unitWords[indicator.unit]
      : indicator.unitLabel;

/** A stored figure as a spreadsheet takes it: money in pounds, everything else as it is. */
export const plain = (indicator: Indicator | undefined, value: number | null): CsvCell =>
  value === null ? null : indicator?.unit === 'money' ? (value / 100).toFixed(2) : value;

/** The framework's name as part of a file name, such as `youth-outcomes-2027`. */
export function fileStem(name: string): string {
  const stem = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return stem === '' ? 'framework' : stem;
}

export function exportHandlers(deps: ImpactDependencies) {
  const rollups = rollupHandlers(deps);

  async function exportResults({
    tx,
    context,
    input,
  }: Args<{ query: ResultExportQuery }>): Promise<CsvExport> {
    const { frameworkId, indicatorId, programmeId, applicationId } = input.query;
    const framework = await readFrameworkRow(tx, frameworkId);
    if (framework === undefined) throw deps.notFound();
    const { outcomes, indicators } = await readItems(tx, frameworkId);

    let query = impactDb(tx)
      .selectFrom('impact.result as r')
      .select((eb) => [
        'r.id',
        'r.indicator_id',
        'r.programme_id',
        'r.application_id',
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
    if (applicationId !== undefined) query = query.where('r.application_id', '=', applicationId);
    const found = await query
      .orderBy('r.period_end', 'desc')
      .orderBy('r.id', 'desc')
      .limit(MAX_EXPORT_ROWS + 1)
      .execute();
    const rows = found.slice(0, MAX_EXPORT_ROWS);

    const titles = new Map((await deps.programmeTitles(tx)).map(({ id, title }) => [id, title]));
    const grants = [
      ...new Set(rows.flatMap(({ application_id: id }) => (id === null ? [] : [id]))),
    ];
    const labels =
      grants.length === 0 ? new Map<string, string>() : await deps.grantLabels(tx, grants);

    const lines = rows.map((row): CsvCell[] => {
      const indicator = indicators[row.indicator_id];
      return [
        indicator === undefined ? null : (outcomes[indicator.outcomeId]?.name ?? null),
        indicator?.name ?? null,
        unitOf(indicator),
        row.programme_id === null
          ? 'All programmes'
          : (titles.get(row.programme_id) ?? 'A programme'),
        row.application_id === null ? null : (labels.get(row.application_id) ?? 'A grant'),
        row.period_start,
        row.period_end,
        plain(indicator, figure(row.value)),
        sourceWords[row.source as ResultSource],
        row.note,
        Number(row.evidence_count ?? 0),
        iso(row.created_at),
        iso(row.updated_at),
      ];
    });

    await context.audit.read({ action: 'impact.results.exported', entityId: frameworkId });
    return {
      filename: `${fileStem(framework.name)}-results.csv`,
      csv: csvText(resultExportColumns, lines),
      rows: rows.length,
      truncated: found.length > MAX_EXPORT_ROWS,
    };
  }

  async function exportFrameworkRollup(
    args: Args<FrameworkParams & { query: SummaryQuery }>,
  ): Promise<CsvExport> {
    const { tx, context, input } = args;
    const { frameworkId } = input.params;
    const { programmeId, from, to } = input.query;
    const framework = await readFrameworkRow(tx, frameworkId);
    if (framework === undefined) throw deps.notFound();
    const rollup = await rollups.getFrameworkRollup(args);
    const { outcomes, indicators } = await readItems(tx, frameworkId);
    const titles = new Map(rollup.programmes.map(({ id, title }) => [id, title]));
    const chosen =
      programmeId === undefined
        ? 'All programmes'
        : (titles.get(programmeId) ??
          (await deps.programmeTitles(tx)).find(({ id }) => id === programmeId)?.title ??
          'A programme');

    const lines = rollup.indicators.flatMap((entry): CsvCell[][] => {
      const indicator = indicators[entry.indicatorId];
      const about: CsvCell[] = [
        indicator === undefined ? null : (outcomes[indicator.outcomeId]?.name ?? null),
        indicator?.name ?? null,
        unitOf(indicator),
        indicator === undefined ? null : aggregationWords[indicator.aggregation],
      ];
      const overall: CsvCell[] = [
        ...about,
        chosen,
        plain(indicator, entry.value),
        plain(indicator, entry.target),
        plain(indicator, entry.baseline),
        entry.grantCount,
        entry.resultCount,
      ];
      // One programme chosen: its line is the overall one, so no other follows.
      const byProgramme =
        programmeId === undefined
          ? entry.byProgramme.map((line): CsvCell[] => [
              ...about,
              line.programmeId === null
                ? 'The funder’s own'
                : (titles.get(line.programmeId) ?? 'A programme'),
              plain(indicator, line.value),
              plain(indicator, line.target),
              plain(indicator, line.baseline),
              line.grantCount,
              line.resultCount,
            ])
          : [];
      return [overall, ...byProgramme];
    });

    await context.audit.read({ action: 'impact.roll_up.exported', entityId: frameworkId });
    const span = `${from === undefined ? '' : `-from-${from}`}${to === undefined ? '' : `-to-${to}`}`;
    return {
      filename: `${fileStem(framework.name)}-roll-up${span}.csv`,
      csv: csvText(rollupExportColumns, lines),
      rows: lines.length,
      truncated: false,
    };
  }

  return { exportResults, exportFrameworkRollup };
}
