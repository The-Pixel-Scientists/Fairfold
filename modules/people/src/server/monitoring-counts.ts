// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Counting equality answers for Reporting (ADR 0032, ADR 0077). A job has too
// few candidates to report on alone, so the least that is counted is every
// job whose shortlisting finished in one of the organisation's financial
// years, once that year is over. By then no answer can be added, so a figure
// only moves when someone withdraws theirs or their record is deleted on the
// organisation's schedule. The counts go to Reporting's suppression function
// and nowhere else: nothing here holds back a small group.

import { funderFormats } from '@pixel-scientists/db';
import { monitoringQuestions } from '@pixel-scientists/domain/forms';
import { dateFormatOf, instantAt } from '@pixel-scientists/domain/platform';

import { peopleDb, type Tx } from './context.ts';

/** One financial year of recruitment, as a report names it. */
export interface MonitoringYear {
  readonly id: string;
  readonly title: string;
  readonly endedAt: Date;
}

export interface MonitoringYearCounts {
  readonly roundId: string;
  readonly responses: number;
  /** A year has a total for each answer and is never split by stage or outcome. */
  readonly totalsOnly: true;
  readonly settled: true;
  readonly stages: readonly never[];
  readonly groups: readonly never[];
  readonly questions: readonly {
    readonly fieldId: string;
    readonly options: readonly {
      readonly value: string;
      readonly count: number;
      readonly cells: readonly never[];
    }[];
  }[];
}

/**
 * A year's id in a saved report. Reporting keeps ids, and a year is not a
 * row, so its id is the year it starts in under a prefix of the module's own.
 */
const PREFIX = '70656f70-6c65-4000-8000-00000000';
const idOf = (year: number): string => `${PREFIX}${String(year).padStart(4, '0')}`;

/** The year an id names, or null for an id that is not one of these. */
export function recruitmentYearOf(id: string): number | null {
  const year = id.startsWith(PREFIX) ? id.slice(PREFIX.length) : '';
  return /^\d{4}$/.test(year) ? Number(year) : null;
}

const months = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

async function calendar(tx: Tx): Promise<{ zone: string; firstMonth: number }> {
  const row = await tx
    .$extendTables<{ 'app.tenant': { timezone: string; fiscal_year_start_month: number } }>()
    .selectFrom('app.tenant')
    .select(['timezone', 'fiscal_year_start_month'])
    .executeTakeFirstOrThrow();
  return { zone: row.timezone, firstMonth: row.fiscal_year_start_month };
}

/** Midnight on the first day of the financial year that starts in `year`. */
function startOf(year: number, { zone, firstMonth }: { zone: string; firstMonth: number }): Date {
  const day = `${String(year)}-${String(firstMonth).padStart(2, '0')}-01`;
  return (
    instantAt(zone, `${day}T00:00`) ??
    instantAt(zone, `${day}T01:00`) ??
    new Date(`${day}T00:00:00Z`)
  );
}

/** The years a report can count: each that is over and has a finished shortlist in it, latest first. */
export async function recruitmentMonitoringYears(tx: Tx, now: Date): Promise<MonitoringYear[]> {
  const year = await calendar(tx);
  const { first } = await peopleDb(tx)
    .selectFrom('people.vacancy')
    .select((eb) => eb.fn.min('sift_finished_at').as('first'))
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom('people.monitoring_response as m')
          .select('m.id')
          .whereRef('m.vacancy_id', '=', 'people.vacancy.id'),
      ),
    )
    .executeTakeFirstOrThrow();
  if (first === null) return [];
  const formats = await funderFormats(tx);
  const found: MonitoringYear[] = [];
  for (let start = now.getUTCFullYear(); startOf(start + 1, year) > first; start -= 1) {
    const endedAt = startOf(start + 1, year);
    if (endedAt > now) continue;
    const last = new Date(Date.UTC(start + 1, year.firstMonth - 2, 1));
    const from = new Date(Date.UTC(start, year.firstMonth - 1, 1));
    found.push({
      id: idOf(start),
      title: `${months.format(from, formats)} to ${months.format(last, formats)}`,
      endedAt,
    });
  }
  return found;
}

/** The counts of one such year, or null for one that is not over. */
export async function recruitmentMonitoringCounts(
  tx: Tx,
  id: string,
  now: Date,
): Promise<MonitoringYearCounts | null> {
  const start = recruitmentYearOf(id);
  if (start === null) return null;
  const year = await calendar(tx);
  const [from, to] = [startOf(start, year), startOf(start + 1, year)];
  if (to > now) return null;
  const responses = await peopleDb(tx)
    .selectFrom('people.monitoring_response as m')
    .innerJoin('people.vacancy as v', 'v.id', 'm.vacancy_id')
    .select(['m.questions', 'm.answers'])
    .where('v.sift_finished_at', '>=', from)
    .where('v.sift_finished_at', '<', to)
    .execute();
  const counts = new Map<string, Map<string, number>>();
  for (const { questions, answers } of responses) {
    for (const fieldId of questions) {
      const asked = monitoringQuestions.get(fieldId);
      if (asked === undefined || !('options' in asked)) continue;
      const question = counts.get(fieldId) ?? new Map(asked.options.map(({ value }) => [value, 0]));
      counts.set(fieldId, question);
      const answer = (answers as Record<string, unknown>)[fieldId];
      for (const chosen of Array.isArray(answer) ? (answer as unknown[]) : [answer]) {
        if (typeof chosen !== 'string') continue;
        const count = question.get(chosen);
        if (count !== undefined) question.set(chosen, count + 1);
      }
    }
  }
  return {
    roundId: id,
    responses: responses.length,
    totalsOnly: true,
    settled: true,
    stages: [],
    groups: [],
    questions: [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([fieldId, options]) => ({
        fieldId,
        options: [...options].map(([value, count]) => ({ value, count, cells: [] })),
      })),
  };
}
