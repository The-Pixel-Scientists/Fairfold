// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tasks on any record (issue 179): a piece of work with who does it, when it
// is due and where it stands. A tool lists and adds the tasks on its own
// records with these shapes; the platform keeps them, lists a member's own
// tasks and changes one. A title and its detail are staff's account of
// work to do, kept out of URLs, audit values and problem details.

import { z } from 'zod';

import { idSchema } from '../id.ts';
import { memberNameSchema } from '../notes/project.ts';
import { enteredDay } from '../platform/entered-day.ts';
import { says, tasksMessages, type TasksMessage } from './messages.ts';

export const MAX_TASK_TITLE = 200;
export const MAX_TASK_DETAIL = 2000;
/** The most tasks a round's templates make. */
export const MAX_TASK_TEMPLATES = 40;

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** A title: one line, trimmed, free of hidden characters. */
export const taskTitleSchema = z
  .string()
  .trim()
  .refine((value) => value !== '', { ...says(tasksMessages.title), abort: true })
  .refine((value) => value.length <= MAX_TASK_TITLE, {
    ...says(tasksMessages.titleTooLong),
    abort: true,
  })
  .refine((value) => !HIDDEN.test(value), says(tasksMessages.lineBreaks));

/** Detail: line breaks allowed, trimmed, free of hidden characters; empty for none. */
export const taskDetailSchema = z
  .string()
  .overwrite((value) => value.replace(/\r\n?/g, '\n'))
  .trim()
  .refine((value) => value.length <= MAX_TASK_DETAIL, {
    ...says(tasksMessages.detailTooLong),
    abort: true,
  })
  .refine((value) => !HIDDEN_IN_TEXT.test(value), says(tasksMessages.hiddenCharacters));

/** Where a task stands, with the words the console shows. */
export const taskStatuses = {
  open: 'To do',
  done: 'Done',
  cancelled: 'Cancelled',
} as const;

export type TaskStatus = keyof typeof taskStatuses;

export const taskStatusSchema = z.enum(Object.keys(taskStatuses) as [TaskStatus, ...TaskStatus[]]);

// The column that keeps it takes no day before 2000.
const dueOnSchema = enteredDay(tasksMessages.dueOn, '2000-01-01').nullable();

/** A new task on a record. */
export const taskInputSchema = z.strictObject({
  title: taskTitleSchema,
  detail: taskDetailSchema.default(''),
  /** Who does it, by membership id; null for nobody yet. */
  assigneeId: idSchema.nullable().default(null),
  dueOn: dueOnSchema.default(null),
});

export type TaskInput = z.input<typeof taskInputSchema>;

/** A change to a task: only what is sent changes. */
export const taskChangeSchema = z
  .strictObject({
    title: taskTitleSchema.optional(),
    detail: taskDetailSchema.optional(),
    assigneeId: idSchema.nullable().optional(),
    dueOn: dueOnSchema.optional(),
    status: taskStatusSchema.optional(),
  })
  .refine((change) => Object.keys(change).length > 0, says(tasksMessages.nothingChanged));

export type TaskChange = z.input<typeof taskChangeSchema>;

/** What a task is about, so a list of tasks from many records can link to each. */
export const taskAboutSchema = z.object({
  /** What kind of record, as a stable key the console words: application, organisation, payment or meeting. */
  kind: z.string(),
  /** The record's name, such as an organisation's or an application's. */
  label: z.string(),
  /** The console path of the record, without the tenant. */
  path: z.string(),
});

export type TaskAbout = z.infer<typeof taskAboutSchema>;

export const taskSchema = z.object({
  id: idSchema,
  title: z.string(),
  detail: z.string(),
  status: taskStatusSchema,
  assignee: memberNameSchema.nullable(),
  dueOn: z.iso.date().nullable(),
  /** Days past due while open: 0 on the day, negative before; null with no date or once done. */
  overdueDays: z.int().nullable(),
  /** Whether a round's template made it. */
  automatic: z.boolean(),
  createdBy: memberNameSchema.nullable(),
  createdAt: z.iso.datetime(),
  doneAt: z.iso.datetime().nullable(),
  about: taskAboutSchema.nullable(),
  /** When it last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type Task = z.infer<typeof taskSchema>;

/** The tasks on one record, open first, with whom a task there may be given to. */
export const taskListSchema = z.object({
  tasks: z.array(taskSchema),
  assignable: z.array(memberNameSchema),
});

export type TaskList = z.infer<typeof taskListSchema>;

/** The caller's own open tasks, soonest due first, with how many are late. */
export const myTasksSchema = z.object({
  tasks: z.array(taskSchema),
  counts: z.object({
    open: z.int(),
    overdue: z.int(),
    dueThisWeek: z.int(),
    noDate: z.int(),
  }),
});

export type MyTasks = z.infer<typeof myTasksSchema>;

/** Days from `today` to `dueOn`, both ISO dates; positive when it is past. */
export function overdueDays(dueOn: string | null, today: string): number | null {
  if (dueOn === null) return null;
  const day = 24 * 60 * 60 * 1000;
  return Math.round((Date.parse(`${today}T00:00Z`) - Date.parse(`${dueOn}T00:00Z`)) / day);
}

/** The words for how late, or how soon, an open task is. */
export function dueWords(days: number | null): string {
  if (days === null) return 'No date';
  if (days === 0) return 'Due today';
  if (days === 1) return '1 day overdue';
  if (days > 1) return `${String(days)} days overdue`;
  if (days === -1) return 'Due tomorrow';
  return `Due in ${String(-days)} days`;
}

export type { TasksMessage };
