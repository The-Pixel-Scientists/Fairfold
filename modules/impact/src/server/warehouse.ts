// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The impact module's contribution to the shared warehouse (ADR 0016):
// frameworks with their outcomes and indicators, the targets set and the
// results recorded, read in the caller's transaction. Descriptions, a
// result's note and evidence, and learning notes stay behind. A figure goes
// as stored: money in minor units, anything else with up to 2 decimal
// places.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { impactDb, type Tx } from './context.ts';

export const impactWarehouse: WarehouseContribution<'impact', Tx> = {
  module: 'impact',
  contractVersion: 1,
  tables: {
    async impact_framework(tx) {
      const rows = await impactDb(tx)
        .selectFrom('impact.framework')
        .select(['id', 'name', 'version', 'archived_at', 'created_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        version: row.version,
        archived_at: row.archived_at?.toISOString() ?? null,
        created_at: row.created_at.toISOString(),
      }));
    },
    async impact_outcome(tx) {
      return impactDb(tx)
        .selectFrom('impact.outcome')
        .select(['id', 'framework_id', 'name', 'position'])
        .orderBy('framework_id')
        .orderBy('position')
        .orderBy('id')
        .execute();
    },
    async impact_indicator(tx) {
      const rows = await impactDb(tx)
        .selectFrom('impact.indicator')
        .select([
          'id',
          'framework_id',
          'outcome_id',
          'name',
          'unit',
          'unit_label',
          'currency',
          'direction',
          'aggregation',
          'position',
        ])
        .orderBy('framework_id')
        .orderBy('outcome_id')
        .orderBy('position')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        unit_label: row.unit_label === '' ? null : row.unit_label,
      }));
    },
    async impact_target(tx) {
      const rows = await impactDb(tx)
        .selectFrom('impact.target')
        .select((eb) => [
          'id',
          'framework_id',
          'indicator_id',
          'programme_id',
          eb.cast<string>('period_start', 'text').as('period_start'),
          eb.cast<string>('period_end', 'text').as('period_end'),
          'baseline',
          'target',
        ])
        .orderBy('period_start')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        baseline: row.baseline === null ? null : Number(row.baseline),
        target: Number(row.target),
      }));
    },
    async impact_result(tx) {
      const rows = await impactDb(tx)
        .selectFrom('impact.result')
        .select((eb) => [
          'id',
          'framework_id',
          'indicator_id',
          'programme_id',
          'application_id',
          'report_id',
          'project_id',
          'form_id',
          'case_service_id',
          eb.cast<string>('period_start', 'text').as('period_start'),
          eb.cast<string>('period_end', 'text').as('period_end'),
          'value',
          'source',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(({ created_at, value, ...row }) => ({
        ...row,
        value: Number(value),
        recorded_at: created_at.toISOString(),
      }));
    },
  },
};
