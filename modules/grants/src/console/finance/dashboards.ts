// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading and wording the round and programme dashboards (#178). The pages
// draw these; the tests check the words without a browser.

import { formatNumber } from '@pixel-scientists/domain/platform';
import { call } from '@pixel-scientists/domain/api';
import type { FunnelStep } from '@pixel-scientists/ui';

import { pounds } from './drafts.ts';
import { getProgrammeDashboard, getRoundDashboard } from '../../contracts/index.ts';
import type { DecisionTimes, ProgrammeDashboard, RoundDashboard } from '../../contracts/index.ts';

export const loadRoundDashboard = (roundId: string) =>
  call(getRoundDashboard, { params: { roundId } });

export const loadProgrammeDashboard = (programmeId: string) =>
  call(getProgrammeDashboard, { params: { programmeId } });

/** The calendar day an instant falls on in a time zone, as `YYYY-MM-DD`. */
export function dayIn(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

/** `part` as a whole percentage of `whole`, or a dash when there is no whole. */
export function percent(part: number, whole: number): string {
  return whole <= 0 ? '–' : `${String(Math.round((part / whole) * 100))}%`;
}

/** The round's funnel: started, sent, eligible, each stage, awarded. Empty stages after the last reached are kept, so the shape is always the round's. */
export function funnelOf(dashboard: RoundDashboard): FunnelStep[] {
  const { figures, stages } = dashboard;
  return [
    { key: 'started', label: 'Started', count: figures.started },
    { key: 'submitted', label: 'Sent', count: figures.submitted },
    ...(figures.asksEligibility === false
      ? []
      : [{ key: 'eligible', label: 'Eligible', count: figures.eligible }]),
    ...stages.map((stage) => ({
      key: `stage-${stage.id}`,
      label: stage.name,
      count: stage.reached,
    })),
    { key: 'awarded', label: 'Awarded', count: figures.awarded },
  ];
}

/** Where the most applications fell away after they were sent, in words. */
export function narrowestStep(steps: readonly FunnelStep[]): string {
  let narrowest: number | null = null;
  let share = 1;
  for (let index = 2; index < steps.length; index += 1) {
    const before = steps[index - 1]?.count ?? 0;
    const step = steps[index]?.count ?? 0;
    if (before === 0) continue;
    if (step / before < share) {
      share = step / before;
      narrowest = index;
    }
  }
  if (narrowest === null) {
    return steps[1]?.count === 0
      ? 'No applications have been sent yet.'
      : 'Every application sent is still in the round.';
  }
  const step = steps[narrowest];
  const before = steps[narrowest - 1];
  if (step === undefined || before === undefined) return '';
  return `${percent(step.count, before.count)} went from ${before.label.toLowerCase()} to ${step.label.toLowerCase()}, the narrowest step.`;
}

/** Applications sent on each day, and the share that came in the last `last` days before closing. */
export function lastDaysShare(days: RoundDashboard['days'], closing: string, last = 3) {
  const closingAt = days.findIndex((day) => day.day === closing);
  const end = closingAt === -1 ? days.length - 1 : closingAt;
  const from = Math.max(0, end - last + 1);
  const total = days.reduce((sum, day) => sum + day.sent, 0);
  const inLast = days.slice(from, end + 1).reduce((sum, day) => sum + day.sent, 0);
  return { from, end, total, inLast };
}

/** The budgets beside what was asked for, or nothing where they come to the same: " Their 4 budgets come to £13,000, and 1 is not the amount asked for." */
export function budgetsBeside({ figures, currency }: RoundDashboard): string {
  const { budgets = 0, budgetsMinor = 0, budgetsDiffer = 0 } = figures;
  if (budgets === 0 || (budgetsDiffer === 0 && budgetsMinor === figures.askedMinor)) return '';
  const sums =
    budgets === 1
      ? `1 budget comes to ${pounds(budgetsMinor, currency)}`
      : `${formatNumber(budgets)} budgets come to ${pounds(budgetsMinor, currency)}`;
  const differ =
    budgetsDiffer === 0
      ? ''
      : `, and ${formatNumber(budgetsDiffer)} ${budgetsDiffer === 1 ? 'differs' : 'differ'} from the amount asked for`;
  return `. ${sums}${differ}`;
}

/** The round's figures in the order the stats show them. */
export function roundHeadline(dashboard: RoundDashboard) {
  const { figures, round } = dashboard;
  return { ...figures, budgetMinor: round.budgetMinor };
}

/** One decimal place, for how many times over: "2.4 times". */
export const ONE_PLACE = { minimumFractionDigits: 1, maximumFractionDigits: 1 } as const;

/** How a programme's rounds compare: award rate and how far over budget the asks ran. */
export function roundRows(dashboard: ProgrammeDashboard) {
  return dashboard.rounds.map((round) => ({
    ...round,
    awardRate: percent(round.awarded, round.submitted),
    oversubscribed:
      round.budgetMinor > 0 && round.askedMinor > 0
        ? `${formatNumber(round.askedMinor / round.budgetMinor, ONE_PLACE)} times`
        : '–',
  }));
}

/** "1 day", "42 days", or a dash where there is nothing to count. */
export const daysWords = (days: number | null): string =>
  days === null ? '–' : `${formatNumber(days)} ${days === 1 ? 'day' : 'days'}`;

/** Each band in words, up to the last that has a decision in it. */
export function bandRows({ bands }: DecisionTimes): { label: string; decided: number }[] {
  const rows = bands.map(({ weeks, decided }, index) => {
    const from = bands[index - 1]?.weeks ?? 0;
    const label =
      weeks === null
        ? `Over ${String(from)} weeks`
        : from === 0
          ? `Up to ${String(weeks)} weeks`
          : `${String(from)} to ${String(weeks)} weeks`;
    return { label, decided };
  });
  return rows.slice(0, rows.findLastIndex(({ decided }) => decided > 0) + 1);
}

/** What to notice: how long half took, and whether somebody still waiting has waited longer than that. */
export function decisionTakeaway(times: DecisionTimes): string {
  if (times.medianDays === null) {
    return `Nothing is decided yet. The longest wait so far is ${daysWords(times.longestWaitDays)}.`;
  }
  const half = `Half the applications were decided within ${daysWords(times.medianDays)} of being sent.`;
  return times.longestWaitDays !== null && times.longestWaitDays > times.medianDays
    ? `${half} One still waiting has waited ${daysWords(times.longestWaitDays)}.`
    : half;
}
