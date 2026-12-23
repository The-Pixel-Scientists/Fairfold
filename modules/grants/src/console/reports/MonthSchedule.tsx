// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports not yet accepted, month by month by due date (#185): how
// many fall due in each month and which step of the ladder each is on, with
// each month's reports one click away.

import { Disclosure, Link, Tag } from '@pixel-scientists/ui';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import { ladderSteps } from '../../contracts/index.ts';
import type { LadderEntry, LadderStep } from '../../contracts/index.ts';
import { formatDate } from '../assessment/words.ts';
import { submissionPath } from '../submissions/paths.ts';
import { stepTones } from './words.ts';

/** The steps counted in each month's row, most urgent first. */
const COUNTED: readonly LadderStep[] = ['escalate', 'overdue', 'due_soon', 'to_review', 'upcoming'];

const monthWords = dateFormatOf({
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** `2027-06` as "June 2027". */
export const monthName = (month: string) => monthWords.format(new Date(`${month}-01T00:00:00Z`));

export interface ScheduleMonth {
  month: string;
  reports: readonly LadderEntry[];
  counts: Readonly<Record<LadderStep, number>>;
}

/** The reports grouped by the month they are due, earliest first; a month with none is left out. */
export function scheduleByMonth(reports: readonly LadderEntry[]): ScheduleMonth[] {
  const months = new Map<string, LadderEntry[]>();
  for (const report of reports) {
    const month = report.dueOn.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), report]);
  }
  return [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, due]) => {
      const counts = Object.fromEntries(
        Object.keys(ladderSteps).map((step) => [step, 0]),
      ) as Record<LadderStep, number>;
      for (const report of due) counts[report.step] += 1;
      return {
        month,
        reports: [...due].sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
        counts,
      };
    });
}

const named = (entry: LadderEntry) =>
  entry.organisation.name === '' ? 'Unnamed organisation' : entry.organisation.name;

/** The reports not yet accepted, month by month. */
export function MonthSchedule({ reports }: { reports: readonly LadderEntry[] }) {
  const months = scheduleByMonth(reports);
  if (months.length === 0) {
    return <p className="text-body text-muted">No reports are due. Schedule them on an award.</p>;
  }
  return (
    <ol aria-label="Reports due by month" className="flex flex-col divide-y divide-divider">
      {months.map(({ month, reports: due, counts }) => (
        <li key={month} className="py-3">
          <Disclosure
            layout="row"
            label={
              <>
                <span className="min-w-36 text-body font-semibold text-ink">
                  {monthName(month)}
                </span>
                <span className="text-body text-ink tabular-nums">
                  {due.length} {due.length === 1 ? 'report' : 'reports'}
                </span>
                <span className="flex flex-wrap gap-2">
                  {COUNTED.filter((step) => counts[step] > 0).map((step) => (
                    <Tag key={step} tone={stepTones[step]}>
                      {ladderSteps[step]}: {counts[step]}
                    </Tag>
                  ))}
                </span>
              </>
            }
          >
            <ul className="flex flex-col gap-2 pl-4">
              {due.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="min-w-28 text-body text-muted">{formatDate(entry.dueOn)}</span>
                  <Link to={submissionPath(entry.submissionId)}>{named(entry)}</Link>
                  <span className="text-body text-ink">{entry.title}</span>
                  <Tag tone={stepTones[entry.step]}>{ladderSteps[entry.step]}</Tag>
                </li>
              ))}
            </ul>
          </Disclosure>
        </li>
      ))}
    </ol>
  );
}
