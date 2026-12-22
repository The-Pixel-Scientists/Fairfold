// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the console shows a task's date and where it stands (issue 179).

import type { Task } from '@pixel-scientists/domain/tasks';
import { dueWords } from '@pixel-scientists/domain/tasks';
import { dateFormatOf } from '@pixel-scientists/domain/platform';

import type { TagTone } from '../layout/Tag.tsx';

const dayFormat = dateFormatOf({
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A date such as 3 Mar 2027. */
export const taskDay = (date: string): string => dayFormat.format(new Date(`${date}T00:00Z`));

/** The tone of a task's date: late is danger, due within two days a warning. */
export function dueTone(task: Pick<Task, 'status' | 'overdueDays'>): TagTone {
  if (task.status !== 'open') return 'neutral';
  if (task.overdueDays === null) return 'neutral';
  if (task.overdueDays > 0) return 'danger';
  if (task.overdueDays >= -2) return 'warning';
  return 'info';
}

/** Where an open task's date stands, or where a closed one ended. */
export function standing(task: Pick<Task, 'status' | 'overdueDays'>): string {
  if (task.status === 'done') return 'Done';
  if (task.status === 'cancelled') return 'Cancelled';
  return dueWords(task.overdueDays);
}

/** A member's name, or words for one with none on record. */
export const memberWords = (member: { name: string | null } | null): string =>
  member === null ? 'Nobody yet' : (member.name ?? 'A colleague with no name on record');
