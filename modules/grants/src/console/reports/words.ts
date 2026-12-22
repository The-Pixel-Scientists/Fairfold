// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TagTone } from '@pixel-scientists/ui';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import type { LadderStep } from '../../contracts/index.ts';

/** How each step of the overdue ladder looks as a tag. */
export const stepTones: Readonly<Record<LadderStep, TagTone>> = {
  escalate: 'danger',
  overdue: 'warning',
  due_soon: 'info',
  to_review: 'info',
  upcoming: 'neutral',
  accepted: 'success',
};

/** How late a report is, in words: "Due in 3 days", "Due today", "5 days late". */
export function lateness(daysLate: number): string {
  if (daysLate === 0) return 'Due today';
  const days = (count: number) => `${String(count)} ${count === 1 ? 'day' : 'days'}`;
  return daysLate < 0 ? `Due in ${days(-daysLate)}` : `${days(daysLate)} late`;
}

const stampFormat = dateFormatOf({
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/London',
});

/** How often a report has been chased: "None", or "2, last on 3 May 2027". */
export function remindersWords(reminders: number, remindedAt: string | null): string {
  if (reminders === 0 || remindedAt === null) return 'None';
  return `${String(reminders)}, last on ${stampFormat.format(new Date(remindedAt))}`;
}
