// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What other tools read of progress reports through grants' own server
// (ADR 0016): the reports a grant has sent, and what a report is called. A
// report's answers never leave this way.

import type { Tx } from '../programme/tables.ts';
import { reportDb } from './tables.ts';

export interface SentReport {
  readonly id: string;
  readonly title: string;
  readonly dueOn: string;
}

/** The reports a grant has sent, the latest due first. */
export async function sentReports(tx: Tx, applicationId: string): Promise<SentReport[]> {
  const rows = await reportDb(tx)
    .selectFrom('grants.progress_report')
    .select((eb) => ['id', 'title', eb.cast<string>('due_on', 'text').as('due_on')])
    .where('application_id', '=', applicationId)
    .where('state', '<>', 'due')
    .orderBy('due_on', 'desc')
    .orderBy('id')
    .execute();
  return rows.map(({ id, title, due_on }) => ({ id, title, dueOn: due_on }));
}

/** What each report is called, by id. */
export async function reportTitles(
  tx: Tx,
  reportIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (reportIds.length === 0) return new Map();
  const rows = await reportDb(tx)
    .selectFrom('grants.progress_report')
    .select(['id', 'title'])
    .where('id', 'in', reportIds)
    .execute();
  return new Map(rows.map(({ id, title }) => [id, title]));
}
