// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TagTone } from '@pixel-scientists/ui';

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
