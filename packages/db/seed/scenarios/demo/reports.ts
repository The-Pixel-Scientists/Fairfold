// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's saved reports and two dashboards shared with everyone, so
// Reporting opens on something to run rather than an empty list. Each report
// reads one warehouse table, as the report builder would save it, with its
// first configuration version. The first dashboard leads with what was decided,
// the awards by programme and how many were made each quarter (#244), then
// the money paid each quarter, which agrees with Grants' own total (#272).
// Payments by status stays a saved report: it counts only what was sent
// through Payments. Two reports read Governance (#356): meeting attendance
// by board, and board decisions by financial year. Others read CRM, Due
// Diligence, Data Protection and Communications (#370). The second dashboard,
// "Beyond our grants", is about who the funder knows (contacts.ts).

import { randomUUID } from 'node:crypto';

import { configDiffSchemas } from '@pixel-scientists/domain/platform/settings';

import { steadyId } from '../../scenario.ts';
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
  /** Columns the report keeps only the rows of that hold a value. */
  readonly present?: readonly string[];
  /** Columns the report keeps only the rows of that hold this value. */
  readonly equal?: Readonly<Record<string, string>>;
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
    present: ['outcome'],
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
    key: 'paid',
    name: 'Paid to grantees, by quarter',
    description:
      'Money paid on grants in each quarter, whether recorded on the grant or paid through Payments.',
    source: 'grants_payment',
    measures: ['sum.amount_minor'],
    groupBy: ['quarter.settled_on', 'currency'],
    present: ['settled_on'],
  },
  {
    key: 'paid_year',
    name: 'Paid to grantees, by financial year',
    description:
      'Money paid on grants in each financial year, April to March, as the accounts report it.',
    source: 'grants_payment',
    measures: ['sum.amount_minor'],
    groupBy: ['financial_year.settled_on', 'currency'],
    present: ['settled_on'],
  },
  {
    key: 'awards_programme',
    name: 'Awards by programme',
    description:
      'Grants released, counted and totalled for each programme as each award stands now, in each currency.',
    source: 'commitment',
    measures: ['count', 'sum.current_amount_minor'],
    groupBy: ['programme_id', 'currency'],
  },
  {
    key: 'awards_time',
    name: 'Awards made, by quarter',
    description: 'How many grants were released in each quarter, from the first to the latest.',
    source: 'commitment',
    measures: ['count'],
    groupBy: ['quarter.committed_on'],
  },
  {
    key: 'organisations',
    name: 'Organisations by legal form',
    description: 'The organisations on record, by the kind of body each one is.',
    source: 'organisation',
    measures: ['count'],
    groupBy: ['legal_form'],
  },
  {
    key: 'attendance',
    name: 'Meeting attendance, by board',
    description:
      'Who was recorded at each board and committee meeting, by group and whether they were there, as the annual report asks.',
    source: 'governance_attendance',
    measures: ['count'],
    groupBy: ['board_id', 'status'],
  },
  {
    key: 'board_decisions',
    name: 'Board decisions, by financial year',
    description: 'What each board and committee decided in each financial year, by outcome.',
    source: 'governance_decision',
    measures: ['count'],
    groupBy: ['board_id', 'financial_year.decided_on', 'outcome'],
  },
  {
    key: 'contact',
    name: 'Contact recorded, by kind',
    description:
      'Notes, calls, meetings and emails recorded in CRM, beside the applications and decisions on each record.',
    source: 'crm_interaction',
    measures: ['count'],
    groupBy: ['kind', 'party_kind'],
  },
  {
    key: 'contact_quarter',
    name: 'Calls, meetings and emails, by quarter',
    description: 'How often we were in touch each quarter, whether or not there was a grant.',
    source: 'crm_interaction',
    measures: ['count'],
    groupBy: ['quarter.occurred_at'],
    equal: { recorded_in: 'crm' },
  },
  {
    key: 'contact_kind',
    name: 'How we keep in touch',
    description: 'Calls, meetings, emails and notes with organisations, funded or not.',
    source: 'crm_interaction',
    measures: ['count'],
    groupBy: ['kind'],
    equal: { recorded_in: 'crm' },
  },
  {
    key: 'contact_organisation',
    name: 'Who we have been in touch with, and how',
    description:
      'Calls, meetings, emails and notes for each organisation, funded or not, without its applications and decisions.',
    source: 'crm_interaction',
    measures: ['count', 'max.occurred_at'],
    groupBy: ['organisation_id', 'kind'],
    present: ['organisation_id'],
    equal: { recorded_in: 'crm' },
  },
  {
    key: 'relationships',
    name: 'How organisations are linked',
    description: 'Trustees, partners, members of networks and parent bodies on record.',
    source: 'crm_relationship',
    measures: ['count'],
    groupBy: ['kind'],
  },
  {
    key: 'regions',
    name: 'Organisations by region',
    description:
      'Every organisation on record, funded or not, by where most of its work happens. Region is a field we added.',
    source: 'organisation_field',
    measures: ['count'],
    groupBy: ['value_label'],
    equal: { field_label: 'Region' },
  },
  {
    key: 'visits',
    name: 'Visits to grant holders, by quarter',
    description: 'Monitoring visits made and planned each quarter, in person and by call.',
    source: 'assure_visit',
    measures: ['count'],
    groupBy: ['quarter.visited_on', 'visit_type', 'planned'],
  },
  {
    key: 'rights_requests',
    name: 'Rights requests, by kind and progress',
    description:
      'Data protection requests by kind, where each stands, and whether it closed by its due date.',
    source: 'privacy_rights_request',
    measures: ['count'],
    groupBy: ['kind', 'status', 'on_time'],
  },
  {
    key: 'mailing_results',
    name: 'What became of our mailings',
    description:
      'Emails sent, skipped and failed across every mailing, with why any were left out.',
    source: 'engage_delivery',
    measures: ['count'],
    groupBy: ['status', 'reason'],
  },
];

/** The dashboards, each with its tiles: a report by key, and how it is shown. */
const dashboards: readonly {
  name: string;
  description: string;
  tiles: readonly { report: string; chart: 'bar' | 'table' }[];
}[] = [
  {
    name: 'Grant-making at a glance',
    description:
      'What we decided, where the money went and how that has changed, what has been paid, and who we fund.',
    tiles: [
      { report: 'outcomes', chart: 'bar' },
      { report: 'awards_programme', chart: 'bar' },
      { report: 'awards_time', chart: 'bar' },
      { report: 'paid', chart: 'bar' },
      { report: 'applications', chart: 'table' },
      { report: 'organisations', chart: 'bar' },
    ],
  },
  {
    name: 'Beyond our grants',
    description:
      'Who we know, how we keep in touch and how they are linked, whether or not we have ever funded them.',
    tiles: [
      { report: 'contact_quarter', chart: 'bar' },
      { report: 'contact_kind', chart: 'bar' },
      { report: 'relationships', chart: 'bar' },
      { report: 'regions', chart: 'bar' },
    ],
  },
];

/**
 * A report's items under new ids, in the order given. A report keeps its
 * items in the order of their ids, as the database sorts a document's keys,
 * so a chart's first measure is the one listed first.
 */
function inOrder(values: readonly string[]): Record<string, string> {
  const ids = values.map(() => randomUUID()).sort();
  const items: Record<string, string> = {};
  for (const [index, value] of values.entries()) items[ids[index] ?? randomUUID()] = value;
  return items;
}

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
  const savedAt = (index: number) => new Date(Date.now() - (150 - index * 7) * DAY);

  const ids = new Map<string, string>();
  for (const [index, report] of reports.entries()) {
    const saved = savedAt(index);
    const measures = inOrder(report.measures);
    const groupBy = inOrder(report.groupBy);
    const filters = Object.fromEntries(
      [
        ...(report.present ?? []).map((field) => ({ field, operator: 'not_null', value: null })),
        ...Object.entries(report.equal ?? {}).map(([field, value]) => ({
          field,
          operator: 'eq',
          value,
        })),
      ].map((filter) => [randomUUID(), filter]),
    );
    const id = await insert('insight.report_definition', {
      id: steadyId('report', report.key),
      tenant_id: tenantId,
      kind: 'warehouse',
      name: report.name,
      definition: JSON.stringify({
        description: report.description,
        source: report.source,
        measures,
        groupBy,
        filters,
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
      // A filter's value is never in a diff, only its column and operator.
      ...Object.entries(filters).flatMap(([item, { field, operator }]) => [
        { path: `filters.${item}.field`, from: null, to: field },
        { path: `filters.${item}.operator`, from: null, to: operator },
      ]),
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

  for (const [index, { name, description, tiles }] of dashboards.entries()) {
    const saved = savedAt(reports.length + index);
    const dashboard = await insert('insight.dashboard', {
      id: steadyId('dashboard', name),
      tenant_id: tenantId,
      name,
      description,
      shared_with: 'everyone',
      ...by,
      created_at: saved,
      updated_at: saved,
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
}
