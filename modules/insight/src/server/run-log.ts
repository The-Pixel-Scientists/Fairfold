// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The run log (ADR 0032, rule 7) over `insight.report_run`. A run keeps the
// suppressed table it showed and nothing else of its figures. Before a table
// is shown it is set against every table already shown for the same question
// and round, whatever it was broken down by: if a figure shown then has moved
// by 1 to 9 people since (the threshold), or the responses by 1 to 19 (the
// minimum group), the run is refused. A figure that has not moved is one a
// reader already has, so the new table is hidden around it (suppress.ts).
//
// Programme, year and region tables cannot be run yet, so no run has a parent
// or children to be set against (rule 6). Rule 7's second comparison starts
// to matter when they can.

import type { JsonObject } from '@pixel-scientists/db/generated/insight';

import type { MonitoringBreakdown, MonitoringCell, MonitoringReport } from '../contracts/index.ts';
import { insightDb, type Tx } from './context.ts';
import { cellKey } from './suppress.ts';

type Shown = Extract<MonitoringReport['result'], { status: 'shown' }>;
export type ShownTable = Shown['table'];

/** The one filter a run can have today: a round. */
export interface RunTable {
  readonly question: string;
  readonly breakdown: MonitoringBreakdown | null;
  readonly roundId: string;
}

export interface NewRun {
  readonly reportId: string;
  readonly reportVersion: number;
  readonly kind: 'warehouse' | 'monitoring';
  readonly outcome: 'shown' | 'withheld' | 'refused';
  readonly ruleVersion: number | null;
  readonly by: string;
  readonly table?: RunTable;
  /** Only for a table shown. */
  readonly shown?: {
    readonly roundIds: readonly string[];
    readonly responses: number;
    readonly table: ShownTable;
  };
}

export async function insertRun(tx: Tx, run: NewRun): Promise<string> {
  const { table, shown } = run;
  const { id } = await insightDb(tx)
    .insertInto('insight.report_run')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      report_id: run.reportId,
      report_version: run.reportVersion,
      kind: run.kind,
      outcome: run.outcome,
      disclosure_rule_version: run.ruleVersion,
      question: table?.question ?? null,
      breakdown: table?.breakdown ?? null,
      filter_field: table === undefined ? null : 'round',
      filter_id: table?.roundId ?? null,
      round_ids: shown === undefined ? null : [...shown.roundIds],
      population: shown?.responses ?? null,
      shown_table: shown === undefined ? null : (shown.table as unknown as JsonObject),
      created_by: run.by,
      updated_by: run.by,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Holds off another run of this tenant's question until this request ends, so two cannot slip past each other. */
export async function lockQuestion(tx: Tx, question: string): Promise<void> {
  await insightDb(tx)
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.fn('concat', [
              eb.cast(eb.fn('app.current_tenant_id', []), 'text'),
              eb.cast(eb.val(`:insight.report_run:${question}`), 'text'),
            ]),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('locked'),
    )
    .execute();
}

/** Each shown cell of a table, by its cellKey(). */
function shownCells({ columns, rows, totals }: ShownTable): Map<string, number> {
  const found = new Map<string, number>();
  const add = (option: string | null, column: string | null, cell: MonitoringCell | undefined) => {
    if (cell?.suppressed === false) found.set(cellKey(option, column), cell.count);
  };
  for (const { option, cells, total } of [...rows, { option: null, ...totals }]) {
    for (const [index, column] of columns.entries()) add(option, column, cells[index]);
    add(option, null, total);
  }
  return found;
}

/** The runs already shown of this question over this round, whatever they broke it down by. */
async function earlierRuns(tx: Tx, { question, roundId }: Omit<RunTable, 'breakdown'>) {
  const rows = await insightDb(tx)
    .selectFrom('insight.report_run')
    .select(['population', 'shown_table'])
    .where('kind', '=', 'monitoring')
    .where('outcome', '=', 'shown')
    .where('question', '=', question)
    .where('filter_field', '=', 'round')
    .where('filter_id', '=', roundId)
    .orderBy('created_at', 'desc')
    .execute();
  return rows.flatMap(({ population, shown_table }) =>
    population === null || shown_table === null
      ? []
      : [{ responses: population, cells: shownCells(shown_table as unknown as ShownTable) }],
  );
}

const between = (difference: number, limit: number): boolean =>
  difference > 0 && difference < limit;

/**
 * What earlier runs of the question have shown of the counts as they are now,
 * by cellKey(), or `refuse` when a figure they showed has since moved by so
 * few people that the two together would point at them. The counts compared
 * are those before suppression, so a figure hidden now is caught as well.
 */
export async function alreadyShown(
  tx: Tx,
  table: RunTable,
  now: { readonly responses: number; readonly figures: ReadonlyMap<string, number> },
  rule: { readonly threshold: number; readonly minimumGroup: number },
): Promise<ReadonlySet<string> | 'refuse'> {
  const same = new Set<string>();
  for (const earlier of await earlierRuns(tx, table)) {
    if (between(Math.abs(now.responses - earlier.responses), rule.minimumGroup)) return 'refuse';
    for (const [key, before] of earlier.cells) {
      const after = now.figures.get(key);
      if (after === undefined) {
        // A column shown then is put together differently now, because outcomes
        // or stages have changed, so the two breakdowns cannot be compared.
        if (table.breakdown !== null) return 'refuse';
        continue;
      }
      if (between(Math.abs(after - before), rule.threshold)) return 'refuse';
      if (after === before) same.add(key);
    }
  }
  return same;
}
