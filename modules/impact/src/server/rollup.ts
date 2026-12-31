// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A framework's results rolled up across the portfolio (#190): by
// programme, by period and by grant, each combined by the indicator's own
// rule exactly as the summary combines them (summary.ts). Programme titles
// and grant names come through grants' own server (ADR 0016).

import { LANGUAGE } from '@pixel-scientists/domain/platform';
import {
  MAX_ROLLUP_GRANTS,
  type FrameworkRollup,
  type IndicatorAggregation,
  type IndicatorGrants,
  type IndicatorGrantsQuery,
  type IndicatorRollup,
  type SummaryQuery,
} from '../contracts/index.ts';
import {
  impactDb,
  type Args,
  type FrameworkParams,
  type ImpactDependencies,
  type Tx,
} from './context.ts';
import { readFrameworkRow, readItems } from './read.ts';
import { combine, towardsTarget, type Figure, type PeriodFigure } from './summary.ts';

interface ResultRow {
  readonly indicator_id: string;
  readonly programme_id: string | null;
  readonly application_id: string | null;
  readonly project_id: string | null;
  readonly value: string;
  readonly period_start: string;
  readonly period_end: string;
  readonly updated_at: Date;
}

interface TargetRow {
  readonly indicator_id: string;
  readonly programme_id: string | null;
  readonly target: string;
  readonly baseline: string | null;
  readonly period_start: string;
  readonly period_end: string;
  readonly updated_at: Date;
}

const figureOf = (row: ResultRow): PeriodFigure => ({
  value: Number(row.value),
  programmeId: row.programme_id,
  periodStart: row.period_start,
  periodEnd: row.period_end,
  writtenAt: row.updated_at,
});

const targetOf = (row: TargetRow): PeriodFigure => ({
  value: Number(row.target),
  programmeId: row.programme_id,
  periodStart: row.period_start,
  periodEnd: row.period_end,
  writtenAt: row.updated_at,
});

const baselinesOf = (rows: readonly TargetRow[]): Figure[] =>
  rows.flatMap((row) =>
    row.baseline === null
      ? []
      : [{ value: Number(row.baseline), periodEnd: row.period_end, writtenAt: row.updated_at }],
  );

const grantsIn = (rows: readonly ResultRow[]) =>
  new Set(rows.flatMap((row) => (row.application_id === null ? [] : [row.application_id]))).size;

/** Results and targets in range, as the summary reads them. */
async function readFigures(tx: Tx, frameworkId: string, query: SummaryQuery, indicatorId?: string) {
  const db = impactDb(tx);
  const { programmeId, from, to } = query;
  let results = db
    .selectFrom('impact.result')
    .select((eb) => [
      'indicator_id',
      'programme_id',
      'application_id',
      'project_id',
      'value',
      eb.cast<string>('period_start', 'text').as('period_start'),
      eb.cast<string>('period_end', 'text').as('period_end'),
      'updated_at',
    ])
    .where('framework_id', '=', frameworkId);
  let targets = db
    .selectFrom('impact.target')
    .select((eb) => [
      'indicator_id',
      'programme_id',
      'target',
      'baseline',
      eb.cast<string>('period_start', 'text').as('period_start'),
      eb.cast<string>('period_end', 'text').as('period_end'),
      'updated_at',
    ])
    .where('framework_id', '=', frameworkId);
  if (indicatorId !== undefined) {
    results = results.where('indicator_id', '=', indicatorId);
    targets = targets.where('indicator_id', '=', indicatorId);
  }
  if (programmeId !== undefined) {
    results = results.where('programme_id', '=', programmeId);
    targets = targets.where('programme_id', '=', programmeId);
  }
  if (from !== undefined) {
    results = results.where('period_start', '>=', from);
    targets = targets.where('period_start', '>=', from);
  }
  if (to !== undefined) {
    results = results.where('period_end', '<=', to);
    targets = targets.where('period_end', '<=', to);
  }
  const resultRows: ResultRow[] = await results.orderBy('period_end').orderBy('id').execute();
  const targetRows: TargetRow[] = await targets.orderBy('period_end').orderBy('id').execute();
  return { resultRows, targetRows };
}

/** The indicator's results and targets combined, overall, by programme and by period. */
function rollUp(
  indicatorId: string,
  rule: IndicatorAggregation,
  results: readonly ResultRow[],
  targets: readonly TargetRow[],
  programmeOrder: readonly (string | null)[],
): IndicatorRollup {
  const resultsBy = <K>(key: (row: ResultRow) => K) => Map.groupBy(results, key);
  const targetsBy = <K>(key: (row: TargetRow) => K) => Map.groupBy(targets, key);
  const byProgramme = resultsBy((row) => row.programme_id);
  const targetsByProgramme = targetsBy((row) => row.programme_id);
  const byPeriod = resultsBy((row) => row.period_end);
  const targetsByPeriod = targetsBy((row) => row.period_end);
  const figures = results.map(figureOf);
  const periods = [...new Set([...byPeriod.keys(), ...targetsByPeriod.keys()])].sort();
  return {
    indicatorId,
    value: combine(rule, figures),
    resultCount: results.length,
    target: combine(rule, targets.map(targetOf)),
    towardsTarget: towardsTarget(rule, targets.map(targetOf), figures),
    baseline: combine(rule, baselinesOf(targets)),
    grantCount: grantsIn(results),
    byProgramme: programmeOrder.flatMap((programmeId) => {
      const reported = byProgramme.get(programmeId) ?? [];
      const set = targetsByProgramme.get(programmeId) ?? [];
      return reported.length === 0 && set.length === 0
        ? []
        : [
            {
              programmeId,
              value: combine(rule, reported.map(figureOf)),
              resultCount: reported.length,
              target: combine(rule, set.map(targetOf)),
              // A target for every programme counts the results of them all.
              towardsTarget: towardsTarget(rule, set.map(targetOf), figures),
              baseline: combine(rule, baselinesOf(set)),
              grantCount: grantsIn(reported),
            },
          ];
    }),
    byPeriod: periods.map((periodEnd) => {
      const reported = byPeriod.get(periodEnd) ?? [];
      return {
        periodEnd,
        value: combine(rule, reported.map(figureOf)),
        resultCount: reported.length,
        target: combine(rule, (targetsByPeriod.get(periodEnd) ?? []).map(targetOf)),
      };
    }),
  };
}

export function rollupHandlers(deps: ImpactDependencies) {
  async function getFrameworkRollup({
    tx,
    input,
  }: Args<FrameworkParams & { query: SummaryQuery }>): Promise<FrameworkRollup> {
    const { frameworkId } = input.params;
    const framework = await readFrameworkRow(tx, frameworkId);
    if (framework === undefined) throw deps.notFound();
    const { resultRows, targetRows } = await readFigures(tx, frameworkId, input.query);
    const { indicators } = await readItems(tx, frameworkId);

    // Programmes by title, then the funder's own figures last.
    const used = new Set([...resultRows, ...targetRows].map((row) => row.programme_id));
    const titles = (await deps.programmeTitles(tx))
      .filter(({ id }) => used.has(id))
      .sort((a, b) => a.title.localeCompare(b.title, LANGUAGE));
    const programmes = [
      ...titles.map(({ id, title }) => ({ id, title })),
      ...(used.has(null) ? [{ id: null, title: null }] : []),
    ];
    const order = programmes.map(({ id }) => id);
    const results = Map.groupBy(resultRows, (row) => row.indicator_id);
    const targets = Map.groupBy(targetRows, (row) => row.indicator_id);

    return {
      frameworkId,
      version: framework.version,
      programmes,
      grantCount: grantsIn(resultRows),
      indicators: Object.entries(indicators).map(([indicatorId, indicator]) =>
        rollUp(
          indicatorId,
          indicator.aggregation,
          results.get(indicatorId) ?? [],
          targets.get(indicatorId) ?? [],
          order,
        ),
      ),
    };
  }

  async function listIndicatorGrants({
    tx,
    input,
  }: Args<FrameworkParams & { query: IndicatorGrantsQuery }>): Promise<IndicatorGrants> {
    const { frameworkId } = input.params;
    const { indicatorId, ...query } = input.query;
    if ((await readFrameworkRow(tx, frameworkId)) === undefined) throw deps.notFound();
    const indicator = (await readItems(tx, frameworkId)).indicators[indicatorId];
    if (indicator === undefined) throw deps.notFound();
    const { resultRows } = await readFigures(tx, frameworkId, query, indicatorId);

    const own = resultRows.filter((row) => row.application_id === null && row.project_id === null);
    const byGrant = Map.groupBy(
      resultRows.filter((row) => row.application_id !== null),
      (row) => row.application_id ?? '',
    );
    const byProject = Map.groupBy(
      resultRows.filter((row) => row.project_id !== null),
      (row) => row.project_id ?? '',
    );
    const rising = indicator.direction === 'increase';
    /** Each one's figures combined, the best first. */
    const ranked = (groups: ReadonlyMap<string, readonly ResultRow[]>) =>
      [...groups.entries()]
        .map(([id, rows]) => ({
          id,
          programmeId: rows[0]?.programme_id ?? null,
          value: combine(indicator.aggregation, rows.map(figureOf)),
          resultCount: rows.length,
          latestPeriodEnd: rows.reduce(
            (latest, { period_end: end }) => (end > latest ? end : latest),
            '',
          ),
        }))
        .sort(
          (a, b) =>
            (rising ? (b.value ?? 0) - (a.value ?? 0) : (a.value ?? 0) - (b.value ?? 0)) ||
            a.id.localeCompare(b.id),
        );
    const grants = ranked(byGrant);
    const projects = ranked(byProject);
    const shownProjects = projects.slice(0, MAX_ROLLUP_GRANTS);
    const names = await deps.projects(
      tx,
      shownProjects.map(({ id }) => id),
    );
    const shown = grants.slice(0, MAX_ROLLUP_GRANTS);
    const labels = await deps.grantLabels(
      tx,
      shown.map(({ id }) => id),
    );
    return {
      indicatorId,
      grants: shown.map(({ id, ...grant }) => ({
        applicationId: id,
        ...grant,
        label: labels.get(id) ?? null,
      })),
      more: grants.length - shown.length,
      projects: shownProjects.map(({ id, value, resultCount, latestPeriodEnd }) => ({
        projectId: id,
        name: names.get(id)?.name ?? null,
        value,
        resultCount,
        latestPeriodEnd,
      })),
      moreProjects: projects.length - shownProjects.length,
      own: {
        value: combine(indicator.aggregation, own.map(figureOf)),
        resultCount: own.length,
      },
    };
  }

  return { getFrameworkRollup, listIndicatorGrants };
}
