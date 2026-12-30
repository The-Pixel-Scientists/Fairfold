// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Running a warehouse report, and reading either kind of run back. The
// platform has already checked the session, the permission and that insight
// is on. The report's figures are worked out in the request from the
// warehouse's rows, which hold public and internal columns only (ADR 0016),
// and are answered once: the run keeps who ran which version of the report,
// when and with what outcome, and no figure (ADR 0032). Reading a run back
// never returns a figure, and a monitoring run's table never leaves the run
// log.

import {
  insightRefusals,
  type ReportKind,
  type ReportResult,
  type ReportRun,
} from '../contracts/index.ts';
import {
  insightDb,
  iso,
  type Args,
  type InsightDependencies,
  type ReportParams,
  type Tx,
} from './context.ts';
import { inputOf, readDefinitionRow } from './definitions.ts';
import { serverRefusals } from './messages.ts';
import { figuresOf } from './figures.ts';
import { insertRun } from './run-log.ts';

/** Why a report's table could not be read. */
const unread = {
  off: serverRefusals.sourceOff,
  unavailable: serverRefusals.sourceUnavailable,
  closed: serverRefusals.sourceClosed,
  column: serverRefusals.columnUnavailable,
} as const;

export function reportHandlers(deps: InsightDependencies) {
  async function readRun(tx: Tx, runId: string, kind: ReportKind): Promise<ReportRun> {
    const row = await insightDb(tx)
      .selectFrom('insight.report_run')
      .select([
        'id',
        'report_id',
        'report_version',
        'kind',
        'outcome',
        'disclosure_rule_version',
        'created_at',
        'created_by',
      ])
      .where('id', '=', runId)
      .where('kind', '=', kind)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return {
      id: row.id,
      reportId: row.report_id,
      reportVersion: row.report_version,
      kind,
      outcome: row.outcome as ReportRun['outcome'],
      disclosureRuleVersion: row.disclosure_rule_version,
      ranAt: iso(row.created_at),
      ranByMembershipId: row.created_by,
    };
  }

  async function runReport({ tx, context, input }: Args<ReportParams>): Promise<ReportResult> {
    const { reportId } = input.params;
    const found = await readDefinitionRow(tx, reportId);
    if (found === undefined) throw deps.notFound();
    const definition = inputOf(found);
    if (definition.kind !== 'warehouse') throw deps.refuse(409, insightRefusals.monitoringOnly);
    if (found.archived_at !== null) throw deps.refuse(409, insightRefusals.archived);

    const worked = await figuresOf(deps, tx, context.membership, definition);
    if (worked.status !== 'figures') throw deps.refuse(409, unread[worked.status]);

    const runId = await insertRun(tx, {
      reportId,
      reportVersion: found.version,
      kind: 'warehouse',
      outcome: 'shown',
      ruleVersion: null,
      by: context.membership.id,
    });
    await context.audit.record({
      action: 'insight.report.run',
      entityId: reportId,
      changes: { 'insight.report_definition.version': { after: found.version } },
    });
    return { run: await readRun(tx, runId, 'warehouse'), ...worked.figures };
  }

  return {
    runReport,
    getReportRun: ({ tx, input }: Args<{ params: { runId: string } }>) =>
      readRun(tx, input.params.runId, 'warehouse'),
    getMonitoringReportRun: ({ tx, input }: Args<{ params: { runId: string } }>) =>
      readRun(tx, input.params.runId, 'monitoring'),
  };
}
