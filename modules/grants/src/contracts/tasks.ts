// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Tasks on an application, and so on a grant (issue 179, migration 0305),
// and the tasks a round makes for itself: when an application enters one
// of its stages, when its award is released, or when the grantee accepts
// the agreement. Staff who view applications list and add tasks; staff who
// manage programmes set a round's templates. The platform lists a member's
// own tasks and changes one (@pixel-scientists/domain/tasks).

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { memberNameSchema } from '@pixel-scientists/domain/notes';
import {
  MAX_TASK_TEMPLATES,
  taskDetailSchema,
  taskInputSchema,
  taskListSchema,
  tasksMessages,
  tasksSay,
  taskTitleSchema,
} from '@pixel-scientists/domain/tasks';
import { z } from 'zod';

/** When a round makes a task, with the words the console shows. */
export const taskTriggers = {
  stage_entered: 'When an application enters a stage',
  award_released: 'When an award is released',
  agreement_accepted: 'When the grantee accepts the agreement',
} as const;

export type TaskTrigger = keyof typeof taskTriggers;

/** Whom a template's task is for, with the words the console shows. */
export const taskAssignees = {
  owner: "The application's owner",
  member: 'Someone you choose',
  nobody: 'Nobody yet',
} as const;

export type TaskAssignee = keyof typeof taskAssignees;

const templateInputSchema = z
  .strictObject({
    /** The template this row already is. Left out, a new one. */
    id: idSchema.optional(),
    trigger: z.enum(Object.keys(taskTriggers) as [TaskTrigger, ...TaskTrigger[]]),
    /** The stage, for a task made when an application enters it; null otherwise. */
    stageId: idSchema.nullable().default(null),
    title: taskTitleSchema,
    detail: taskDetailSchema.default(''),
    dueDays: z
      .int(tasksSay(tasksMessages.dueDays))
      .refine((value) => value >= 0 && value <= 365, tasksSay(tasksMessages.dueDays)),
    assignTo: z.enum(Object.keys(taskAssignees) as [TaskAssignee, ...TaskAssignee[]]),
    /** Who does it, when `assignTo` is `member`. */
    assigneeId: idSchema.nullable().default(null),
  })
  .superRefine((template, context) => {
    if ((template.trigger === 'stage_entered') !== (template.stageId !== null)) {
      context.addIssue({ code: 'custom', path: ['stageId'], ...tasksSay(tasksMessages.stage) });
    }
    if ((template.assignTo === 'member') !== (template.assigneeId !== null)) {
      context.addIssue({
        code: 'custom',
        path: ['assigneeId'],
        ...tasksSay(tasksMessages.assignee),
      });
    }
  });

/** A round's whole list of templates, in order. */
export const taskTemplatesInputSchema = z.strictObject({
  templates: z
    .array(templateInputSchema)
    .max(MAX_TASK_TEMPLATES, tasksSay(tasksMessages.tooManyTemplates)),
});

export type TaskTemplatesInput = z.input<typeof taskTemplatesInputSchema>;

export const taskTemplateSchema = z.object({
  id: idSchema,
  trigger: z.enum(Object.keys(taskTriggers) as [TaskTrigger, ...TaskTrigger[]]),
  stageId: idSchema.nullable(),
  title: z.string(),
  detail: z.string(),
  dueDays: z.int(),
  assignTo: z.enum(Object.keys(taskAssignees) as [TaskAssignee, ...TaskAssignee[]]),
  assignee: memberNameSchema.nullable(),
});

export type TaskTemplate = z.infer<typeof taskTemplateSchema>;

export const taskTemplatesSchema = z.object({
  templates: z.array(taskTemplateSchema),
  /** The round's stages, for a template made on entering one. */
  stages: z.array(z.object({ id: idSchema, name: z.string() })),
  /** Whom a template's task may be given to. */
  assignable: z.array(memberNameSchema),
  /** When any of them last changed (ADR 0089). Left out by a server that does not report it. */
  updatedAt: z.iso.datetime().optional(),
});

export type TaskTemplates = z.infer<typeof taskTemplatesSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

const manage = { ...read, permission: 'grants.programmes.manage' } as const;

const submission = z.strictObject({ submissionId: idSchema });
const round = z.strictObject({ roundId: idSchema });

export const listApplicationTasks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/tasks',
  summary: 'List the tasks on an application, open first, with whom one may be given to',
  params: submission,
  responses: { 200: taskListSchema },
});

export const addApplicationTask = defineRoute({
  ...read,
  method: 'POST',
  idempotent: true,
  path: '/console/submissions/:submissionId/tasks',
  summary: 'Add a task to an application',
  params: submission,
  body: taskInputSchema,
  responses: { 200: taskListSchema },
});

export const getTaskTemplates = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/rounds/:roundId/task-templates',
  summary: 'Read the tasks a round makes for itself',
  params: round,
  responses: { 200: taskTemplatesSchema },
});

export const setTaskTemplates = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/rounds/:roundId/task-templates',
  summary: 'Replace the tasks a round makes for itself',
  params: round,
  body: taskTemplatesInputSchema,
  responses: { 200: taskTemplatesSchema },
});

export const grantsTaskRoutes = {
  listApplicationTasks,
  addApplicationTask,
  getTaskTemplates,
  setTaskTemplates,
} as const;

/** The two routes of the tasks on an application, as the console's tasks panel takes them. */
export const applicationTaskRoutes = {
  list: listApplicationTasks,
  add: addApplicationTask,
} as const;
