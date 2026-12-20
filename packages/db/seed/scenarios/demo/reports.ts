// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's saved reports and one dashboard shared with everyone, so
// Reporting opens on something to run rather than an empty list. Each report
// reads one warehouse table, as the report builder would save it, with its
// first configuration version; the dashboard puts three of them side by side.

import { randomUUID } from 'node:crypto';

import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';

import type { PartWriter } from '../wave1/write.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;

interface DemoReport {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly source: string;
  readonly measures: readonly string[];
  readonly groupBy: readonly string[];
}

const reports: readonly DemoReport[] = [
  {
    key: 'applications',
    name: 'Applications by where they stand',
    description: 'Every application, by its status and, once sent, the decision on it.',
    source: 'grants_application',
    measures: ['count'],
    groupBy: ['status', 'outcome'],
  },
  {
    key: 'outcomes',
    name: 'Decisions by outcome',
    description: 'Applications with a decision, by what was decided.',
    source: 'grants_application',
    measures: ['count'],
    groupBy: ['outcome'],
  },
  {
    key: 'payments',
    name: 'Payments by status',
    description: 'Payments to grantees, counted and totalled by where each one is.',
    source: 'finance_payment',
    measures: ['count', 'sum.amount_minor'],
    groupBy: ['status', 'currency'],
  },
  {
    key: 'organisations',
    name: 'Organisations by legal form',
    description: 'The organisations on record, by the kind of body each one is.',
    source: 'organisation',
    measures: ['count'],
    groupBy: ['legal_form'],
  },
];

/** The dashboard's tiles: a report by key, and how it is shown. */
const tiles: readonly { report: string; chart: 'bar' | 'table' }[] = [
  { report: 'outcomes', chart: 'bar' },
  { report: 'applications', chart: 'table' },
  { report: 'payments', chart: 'table' },
  { report: 'organisations', chart: 'bar' },
];

export async function writeReports(writer: PartWriter): Promise<void> {
  await backdated(
    writer.client,
    // Saved months ago, a week apart, not on the day the demo was seeded.
    [
      ['insight.report_definition', 'set_created_at'],
      ['insight.report_definition', 'set_updated_at'],
      ['insight.dashboard', 'set_created_at'],
      ['insight.dashboard', 'set_updated_at'],
    ],
    () => writeSaved(writer),
  );
}

async function writeSaved(writer: PartWriter): Promise<void> {
  const { insert, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const by = { created_by: manager, updated_by: manager };
  const savedAt = (index: number) => new Date(Date.now() - (120 - index * 7) * DAY);

  const ids = new Map<string, string>();
  for (const [index, report] of reports.entries()) {
    const saved = savedAt(index);
    const measures = Object.fromEntries(report.measures.map((measure) => [randomUUID(), measure]));
    const groupBy = Object.fromEntries(report.groupBy.map((column) => [randomUUID(), column]));
    const id = await insert('insight.report_definition', {
      tenant_id: tenantId,
      kind: 'warehouse',
      name: report.name,
      definition: JSON.stringify({
        description: report.description,
        source: report.source,
        measures,
        groupBy,
        filters: {},
      }),
      ...by,
      created_at: saved,
      updated_at: saved,
    });
    ids.set(report.key, id);
    const changes = [
      { path: 'name', from: null, to: report.name },
      { path: 'description', from: null, to: report.description },
      { path: 'source', from: null, to: report.source },
      ...Object.entries(measures).map(([item, measure]) => ({
        path: `measures.${item}`,
        from: null,
        to: measure,
      })),
      ...Object.entries(groupBy).map(([item, column]) => ({
        path: `groupBy.${item}`,
        from: null,
        to: column,
      })),
    ];
    await insert('app.config_version', {
      tenant_id: tenantId,
      entity_type: 'insight.report_definition',
      entity_id: id,
      version: 1,
      author_id: manager,
      created_at: saved,
      diff: JSON.stringify({
        changes: configDiffSchemas['insight.report_definition'].parse(changes),
      }),
    });
  }

  const dashboard = await insert('insight.dashboard', {
    tenant_id: tenantId,
    name: 'Grant-making at a glance',
    description: 'Where applications stand, what has been paid, and who we fund.',
    shared_with: 'everyone',
    ...by,
    created_at: savedAt(reports.length),
    updated_at: savedAt(reports.length),
  });
  for (const [position, tile] of tiles.entries()) {
    const report = ids.get(tile.report);
    if (report === undefined) throw new Error(`The demo has no report ${tile.report}.`);
    await insert('insight.dashboard_tile', {
      tenant_id: tenantId,
      dashboard_id: dashboard,
      report_id: report,
      chart: tile.chart,
      position,
    });
  }
}
