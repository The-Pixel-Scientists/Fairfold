// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What one of the charity's own projects achieved (ADR 0074). Activities
// answers for the project and the frameworks chosen on it.

import {
  MAX_PROJECT_RESULTS,
  type ProjectOutcomes,
  type ProjectOutcomesQuery,
} from '../contracts/index.ts';
import { impactDb, type Args, type ImpactDependencies } from './context.ts';
import { readItems } from './read.ts';
import { combine } from './summary.ts';

export function projectOutcomeHandlers(deps: ImpactDependencies) {
  async function getProjectOutcomes({
    tx,
    input,
  }: Args<{ query: ProjectOutcomesQuery }>): Promise<ProjectOutcomes> {
    const { projectId } = input.query;
    const project = (await deps.projects(tx, [projectId])).get(projectId);
    if (project === undefined) throw deps.notFound();
    const db = impactDb(tx);
    const results = await db
      .selectFrom('impact.result as r')
      .select((eb) => [
        'r.id',
        'r.framework_id',
        'r.indicator_id',
        eb.cast<string>('r.period_start', 'text').as('period_start'),
        eb.cast<string>('r.period_end', 'text').as('period_end'),
        'r.value',
        'r.updated_at',
        eb
          .selectFrom('impact.result_evidence as e')
          .select((count) => count.fn.countAll<string>().as('count'))
          .whereRef('e.result_id', '=', 'r.id')
          .as('evidence_count'),
      ])
      .where('r.project_id', '=', projectId)
      .orderBy('r.period_end', 'desc')
      .orderBy('r.id', 'desc')
      .execute();

    const ids = [...new Set([...project.frameworkIds, ...results.map((row) => row.framework_id)])];
    if (ids.length === 0) return { name: project.name, frameworks: [], results: [], more: 0 };
    const frameworks = await db
      .selectFrom('impact.framework')
      .select(['id', 'name', 'archived_at'])
      .where('id', 'in', ids)
      .orderBy('name')
      .orderBy('id')
      .execute();
    const byIndicator = Map.groupBy(results, (row) => `${row.framework_id}:${row.indicator_id}`);

    const shown: ProjectOutcomes['frameworks'] = [];
    for (const { id, name, archived_at } of frameworks) {
      const { outcomes, indicators } = await readItems(tx, id);
      shown.push({
        id,
        name,
        archived: archived_at !== null,
        indicators: Object.entries(indicators).map(([indicatorId, indicator]) => {
          const rows = byIndicator.get(`${id}:${indicatorId}`) ?? [];
          return {
            id: indicatorId,
            name: indicator.name,
            outcome: outcomes[indicator.outcomeId]?.name ?? '',
            unit: indicator.unit,
            unitLabel: indicator.unitLabel,
            currency: indicator.currency,
            value: combine(
              indicator.aggregation,
              rows.map((row) => ({
                value: Number(row.value),
                periodEnd: row.period_end,
                writtenAt: row.updated_at,
              })),
            ),
            resultCount: rows.length,
            latestPeriodEnd: rows[0]?.period_end ?? null,
          };
        }),
      });
    }
    return {
      name: project.name,
      frameworks: shown,
      results: results.slice(0, MAX_PROJECT_RESULTS).map((row) => ({
        id: row.id,
        frameworkId: row.framework_id,
        indicatorId: row.indicator_id,
        periodStart: row.period_start,
        periodEnd: row.period_end,
        value: Number(row.value),
        evidenceCount: Number(row.evidence_count ?? 0),
      })),
      more: Math.max(0, results.length - MAX_PROJECT_RESULTS),
    };
  }

  return { getProjectOutcomes };
}
