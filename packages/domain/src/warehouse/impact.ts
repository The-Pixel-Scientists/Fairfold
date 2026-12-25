// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The impact module's own warehouse tables (ADR 0016): outcomes frameworks
// with their outcomes and indicators, the targets set for them and the
// results recorded against them. Every row is the funder's own figure or
// configuration about its work, classified internal: none is a record about
// a person. A result may be worked out from the answers to a form, by a
// member who reads those answers and chose to record it; only answers staff
// may read are counted, which are never special category. So a result goes as
// recorded, without the small-number rule of ADR 0032, which is for
// monitoring answers nobody on the staff sees; a funder's own total would no
// longer add up if part of it were withheld from its own warehouse.
//
// Names go; descriptions, a result's note, its evidence and learning notes
// stay behind, as free text and files that add nothing to a figure. A
// figure is as stored: money in minor units (ADR 0041), anything else with
// up to 2 decimal places. A programme or an application is its id, which
// joins to `programme` and `grants_application`.

import { column, nullable, type WarehouseTable } from './model.ts';

export const impactTables = {
  impact_framework: {
    module: 'impact',
    rows: 'Every outcomes framework, archived ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'impact.framework.id'),
      name: column('text', 'impact.framework.name'),
      version: column('integer', 'impact.framework.version'),
      archived_at: nullable('timestamptz', 'impact.framework.archived_at'),
      created_at: column('timestamptz', 'impact.framework.created_at'),
    },
  },
  impact_outcome: {
    module: 'impact',
    rows: "Every outcome of every framework, in the framework's order.",
    key: 'id',
    columns: {
      id: column('uuid', 'impact.outcome.id'),
      framework_id: column('uuid', 'impact.outcome.framework_id'),
      name: column('text', 'impact.outcome.name'),
      position: column('integer', 'impact.outcome.position'),
    },
  },
  impact_indicator: {
    module: 'impact',
    rows: "Every indicator of every framework, in the framework's order.",
    key: 'id',
    columns: {
      id: column('uuid', 'impact.indicator.id'),
      framework_id: column('uuid', 'impact.indicator.framework_id'),
      outcome_id: column('uuid', 'impact.indicator.outcome_id'),
      name: column('text', 'impact.indicator.name'),
      unit: column('text', 'impact.indicator.unit'),
      // The funder's own word for what a count or another number counts; null when it has none.
      unit_label: nullable('text', 'impact.indicator.unit_label'),
      // The ISO 4217 code of an indicator of money; null for any other unit.
      currency: nullable('text', 'impact.indicator.currency'),
      direction: column('text', 'impact.indicator.direction'),
      aggregation: column('text', 'impact.indicator.aggregation'),
      position: column('integer', 'impact.indicator.position'),
    },
  },
  impact_target: {
    module: 'impact',
    rows: 'Every target: the figure an indicator should reach over a period.',
    key: 'id',
    columns: {
      id: column('uuid', 'impact.target.id'),
      framework_id: column('uuid', 'impact.target.framework_id'),
      indicator_id: column('uuid', 'impact.target.indicator_id'),
      // Null for a target for the funder as a whole.
      programme_id: nullable('uuid', 'impact.target.programme_id'),
      period_start: column('date', 'impact.target.period_start'),
      period_end: column('date', 'impact.target.period_end'),
      baseline: nullable('numeric', 'impact.target.baseline'),
      target: column('numeric', 'impact.target.target'),
    },
  },
  impact_result: {
    module: 'impact',
    rows: 'Every result: the figure recorded for an indicator over a period, without its note or evidence.',
    key: 'id',
    columns: {
      id: column('uuid', 'impact.result.id'),
      framework_id: column('uuid', 'impact.result.framework_id'),
      indicator_id: column('uuid', 'impact.result.indicator_id'),
      // Null for a result about the funder's work as a whole.
      programme_id: nullable('uuid', 'impact.result.programme_id'),
      // The application a grantee's report was for; null for the funder's own measurement.
      application_id: nullable('uuid', 'impact.result.application_id'),
      // The progress report it came from, where it came from one.
      report_id: nullable('uuid', 'impact.result.report_id'),
      // The charity's own project it is from; null for any other result.
      project_id: nullable('uuid', 'impact.result.project_id'),
      // The form whose answers it was worked out from; null for any other result.
      form_id: nullable('uuid', 'impact.result.form_id'),
      // The casework service whose cases it counts; null for any other result.
      case_service_id: nullable('uuid', 'impact.result.case_service_id'),
      period_start: column('date', 'impact.result.period_start'),
      period_end: column('date', 'impact.result.period_end'),
      value: column('numeric', 'impact.result.value'),
      source: column('text', 'impact.result.source'),
      recorded_at: column('timestamptz', 'impact.result.created_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
