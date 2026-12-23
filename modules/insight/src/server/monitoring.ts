// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Running an equality monitoring report (ADR 0032). The platform has already
// checked the session, the permission and that insight is on. Grants' server
// counts the answers inside this request's transaction, and the counts go
// straight to the suppression function: they are never returned, logged,
// stored, audited or kept past the request. Only the suppressed table leaves,
// on the page or in a file, and the run log keeps it (run-log.ts), which may
// refuse the run. A refusal
// is kept with its audit event and answered after the commit. The run's audit
// event holds the report and the rule's version, never a count.

import { monitoringAnswerLabel } from '@pixel-scientists/domain/forms';
import { csvText, wordFor } from '@pixel-scientists/domain/platform';

import {
  HIDDEN_FIGURE,
  insightRefusals,
  monitoringColumnWords,
  type MonitoringBreakdown,
  type MonitoringCell,
  type MonitoringDownload,
  type MonitoringReport,
  type MonitoringRounds,
} from '../contracts/index.ts';
import { iso, type Args, type InsightDependencies, type ReportParams } from './context.ts';
import { appliedRule } from './disclosure.ts';
import { inputOf, readDefinitionRow } from './definitions.ts';
import { serverRefusals } from './messages.ts';
import { layOut } from './monitoring-counts.ts';
import { alreadyShown, insertRun, lockQuestion } from './run-log.ts';
import { countedFigures, discloseTogether } from './suppress.ts';

/** A file name a member's computer keeps: the report's name in plain letters. */
function fileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${slug === '' ? 'monitoring-report' : slug}.csv`;
}

export function monitoringHandlers(deps: InsightDependencies) {
  /** Counts, hides, checks against the run log and records one run, shown on the page or taken as a file. */
  async function run(
    { tx, context, input }: Args<ReportParams>,
    as: 'run' | 'downloaded',
  ): Promise<{ readonly name: string; readonly report: MonitoringReport }> {
    const { reportId } = input.params;
    const row = await readDefinitionRow(tx, reportId);
    if (row === undefined) throw deps.notFound();
    const definition = inputOf(row);
    if (definition.kind !== 'monitoring') throw deps.refuse(409, insightRefusals.notMonitoring);
    if (row.archived_at !== null) throw deps.refuse(409, insightRefusals.archived);

    const breakdown: MonitoringBreakdown | null = Object.values(definition.groupBy)[0] ?? null;
    const filter = Object.values(definition.filters)[0] ?? null;
    // Grants counts by round alone for now, and Recruitment by a year of its own.
    if (filter?.field !== 'round') throw deps.refuse(409, serverRefusals.oneRound);

    const rule = await appliedRule(tx);
    const counted = await deps.monitoringCounts(tx, [filter.value]);
    if (counted.status === 'grants_off') throw deps.refuse(409, serverRefusals.needsGrants);
    if (counted.status === 'recruitment_off') {
      throw deps.refuse(409, serverRefusals.needsRecruitment);
    }
    const [round] = counted.rounds;
    if (breakdown !== null && round?.totalsOnly === true) {
      throw deps.refuse(409, serverRefusals.totalsOnly);
    }
    if (breakdown !== null && round?.settled === false) {
      throw deps.refuse(409, serverRefusals.notSettled);
    }

    const question = definition.source;
    const { counts, columnNames } = layOut(round, question);
    await lockQuestion(tx, question);
    const seen = await alreadyShown(
      tx,
      { question, breakdown, roundId: filter.value },
      { responses: counts.respondents, figures: countedFigures(counts) },
      rule,
    );
    const withheld = { status: 'withheld' } as const;
    // Too few responses is said as such, whatever earlier runs showed.
    const alone = discloseTogether(counts, rule)[breakdown ?? 'none'];
    const result =
      alone.status === 'withheld' || seen === 'refuse'
        ? withheld
        : discloseTogether(counts, rule, seen)[breakdown ?? 'none'];
    const outcome =
      result.status === 'shown' ? 'shown' : alone.status === 'withheld' ? 'withheld' : 'refused';

    const runId = await insertRun(tx, {
      reportId,
      reportVersion: row.version,
      kind: 'monitoring',
      ruleVersion: rule.version,
      outcome,
      by: context.membership.id,
      table: { question, breakdown, roundId: filter.value },
      ...(result.status === 'shown'
        ? {
            shown: {
              responses: counts.respondents,
              table: result.table,
              roundIds: counted.rounds.map(({ roundId }) => roundId),
            },
          }
        : {}),
    });
    await context.audit.record({
      action:
        outcome === 'refused'
          ? 'insight.monitoring_report.refused'
          : `insight.monitoring_report.${as}`,
      entityId: reportId,
      changes: {
        'insight.report_definition.version': { after: row.version },
        'insight.disclosure_rule.version': { after: rule.version },
      },
    });
    // The refusal is answered once the run and its event are kept, and shows nothing of the table.
    if (outcome === 'refused') {
      context.afterCommit(() =>
        Promise.reject(deps.refuse(409, insightRefusals.monitoringRefused)),
      );
    }
    return {
      name: definition.name,
      report: {
        runId,
        reportId,
        reportVersion: row.version,
        question,
        breakdown,
        filter,
        disclosureRule: rule,
        columnNames: result.status === 'shown' && breakdown === 'stage_reached' ? columnNames : [],
        result,
      },
    };
  }

  async function runMonitoringReport(args: Args<ReportParams>): Promise<MonitoringReport> {
    return (await run(args, 'run')).report;
  }

  /** The figures the page shows, as a file: a run of its own, held to the same rules and recorded. */
  async function downloadMonitoringReport(args: Args<ReportParams>): Promise<MonitoringDownload> {
    const { name, report } = await run(args, 'downloaded');
    const filename = fileName(name);
    if (report.result.status === 'withheld') return { filename, csv: null };
    const words = await deps.tenantWords(args.tx);
    const { columns, rows, totals } = report.result.table;
    const show = (cell: MonitoringCell) => (cell.suppressed ? HIDDEN_FIGURE : cell.count);
    const line = (first: string, cells: readonly MonitoringCell[]) => [first, ...cells.map(show)];
    return {
      filename,
      csv: csvText(
        [
          'Answer',
          ...columns.map((column) =>
            monitoringColumnWords(column, report.columnNames, (key) => wordFor(words, key)),
          ),
          'Total',
        ],
        [
          ...rows.map(({ option, cells, total }) =>
            line(monitoringAnswerLabel(report.question, option) ?? option, [...cells, total]),
          ),
          line('All answers', [...totals.cells, totals.total]),
        ],
      ),
    };
  }

  /** The rounds a report can count, for the report form: titles, never answers. */
  async function listMonitoringRounds({ tx }: Args<unknown>): Promise<MonitoringRounds> {
    const listed = await deps.monitoringRounds(tx);
    if (listed.status === 'grants_off') return { rounds: [] };
    return {
      rounds: listed.rounds.map((round) => ({
        id: round.id,
        title: round.title,
        programmeTitle: round.programmeTitle,
        closesAt: iso(round.closesAt),
      })),
    };
  }

  return { runMonitoringReport, downloadMonitoringReport, listMonitoringRounds };
}
