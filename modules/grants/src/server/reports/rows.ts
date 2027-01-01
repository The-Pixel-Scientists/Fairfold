// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A progress report as its handlers read it, with the form it asks and the
// period it covers.

import { asksForFigures, type Answers, type FormDefinition } from '@pixel-scientists/domain/forms';

import type { ReportPeriod, ReportState } from '../../contracts/index.ts';
import { defaultReportForm, storedReportForm } from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import { reportDb } from './tables.ts';

export type ReportRow = {
  id: string;
  application_id: string;
  title: string;
  due_on: string;
  covers_from: string | null;
  covers_to: string | null;
  /** The last day before it that another report of the award covers or is due, if any. */
  previous_end: string | null;
  awarded_on: string | null;
  programme_id: string;
  state: ReportState;
  submitted_at: Date | null;
  submitted_message_id: string | null;
  reviewed_at: Date | null;
  reminders: number;
  reminded_at: Date | null;
  definition: FormDefinition | null;
  answers: Answers;
  answers_saved_at: Date | null;
  created_at: Date;
  /** When its due date last moved, if it has. */
  moved_at: Date | null;
  return_notes: unknown;
  due_soon_days: number;
  escalate_after_days: number;
};

/** The form a report asks: the one it was scheduled with, or the default for a report from before 0231. */
export const definitionOf = (row: Pick<ReportRow, 'definition'>): FormDefinition =>
  storedReportForm(row.definition) ?? defaultReportForm;

/** `date` moved by `days`, both `YYYY-MM-DD`. */
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * The period a report covers: the one staff set, or, where its form asks for
 * figures, from the day after the report before it (or the day the award was
 * released) to the day it is due.
 */
export function coversOf(row: ReportRow): ReportPeriod | null {
  if (row.covers_from !== null && row.covers_to !== null) {
    return { from: row.covers_from, to: row.covers_to };
  }
  if (!asksForFigures(definitionOf(row))) return null;
  const to = row.due_on;
  const from = row.previous_end === null ? (row.awarded_on ?? to) : addDays(row.previous_end, 1);
  return { from: from < to ? from : to, to };
}

export function selectReports(tx: Tx) {
  return reportDb(tx)
    .selectFrom('grants.progress_report as p')
    .innerJoin('grants.application as a', 'a.id', 'p.application_id')
    .innerJoin('grants.round as o', 'o.id', 'a.round_id')
    .select((eb) => [
      'p.id',
      'p.application_id',
      'p.title',
      eb.cast<string>('p.due_on', 'text').as('due_on'),
      eb.cast<string | null>('p.covers_from', 'text').as('covers_from'),
      eb.cast<string | null>('p.covers_to', 'text').as('covers_to'),
      eb
        .selectFrom('grants.progress_report as q')
        .select((q) =>
          q
            .cast<string>(q.fn.max(q.fn.coalesce('q.covers_to', 'q.due_on')), 'text')
            .as('previous_end'),
        )
        .whereRef('q.application_id', '=', 'p.application_id')
        .whereRef('q.due_on', '<', 'p.due_on')
        .as('previous_end'),
      eb
        .selectFrom('grants.decision as d')
        .select((d) =>
          d
            .fn<string>('to_char', [
              d.fn('timezone', [d.val('UTC'), 'd.released_at']),
              d.val('YYYY-MM-DD'),
            ])
            .as('awarded_on'),
        )
        .whereRef('d.application_id', '=', 'p.application_id')
        .as('awarded_on'),
      'o.programme_id',
      'p.state',
      'p.submitted_at',
      'p.submitted_message_id',
      'p.reviewed_at',
      'p.reminders',
      'p.reminded_at',
      'p.definition',
      'p.answers',
      'p.answers_saved_at',
      'p.created_at',
      eb
        .selectFrom('grants.report_date_change as m')
        .select((m) => m.fn.max('m.created_at').as('moved_at'))
        .whereRef('m.report_id', '=', 'p.id')
        .as('moved_at'),
      'p.return_notes',
      'o.report_due_soon_days as due_soon_days',
      'o.report_escalate_after_days as escalate_after_days',
    ]);
}
