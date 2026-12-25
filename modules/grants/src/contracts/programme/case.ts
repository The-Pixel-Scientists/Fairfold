// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The case for a programme (#208, migration 0286): the need it meets, its
// fit with the funder's strategy, the outcomes it seeks and how they will
// be measured, its risks, a sponsor and a budget holder from the staff, its
// total budget, and whether it is grant-making or the funder's own direct
// charitable activity (wording keys programme_activity.*). The case goes
// through the approval engine (ADR 0038): whoever manages programmes puts it
// forward, and a member who may approve cases, not the one who asked,
// approves or rejects it. It may also name the board decision behind it.
// Changing an approved case sends it back to draft, to be approved again.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { rejectionSchema } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';
import { formatNumber } from '@pixel-scientists/domain/platform';

import { approvalSummarySchema } from '../award/routes.ts';
import { MAX_AMOUNT_MINOR } from './inputs.ts';

/** Whether a programme gives grants or is the funder's own work; each funder words them. */
export const programmeActivities = ['grant_making', 'direct_charitable'] as const;

export type ProgrammeActivity = (typeof programmeActivities)[number];

/** The parts of a case written in words, in the order they are read. */
export const caseWritings = ['need', 'strategicFit', 'outcomes', 'indicators', 'risks'] as const;

export type CaseWriting = (typeof caseWritings)[number];

export const MAX_CASE_WRITING = 5000;

export const caseMessages = {
  tooLong: () => `Keep each part to ${formatNumber(MAX_CASE_WRITING)} characters.`,
  hidden: 'Remove hidden characters.',
  activity: 'Choose grant-making or direct charitable activity.',
  budget: 'Enter the total budget, or leave it empty.',
  notStaff: 'Choose someone from your team who can see programmes.',
  noBoardDecision: 'Choose a board decision from the list, or leave it empty.',
  incomplete:
    'Say what need the programme meets, how it fits your strategy and what it should achieve, and set its budget, before you put it forward.',
  waiting: "This case is waiting for approval, so it can't be changed. Withdraw it first.",
  notWaiting: 'This case is not waiting for approval.',
  approved: 'This case has been approved. Change it to put it forward again.',
  notYours: 'Only the person who put the case forward can withdraw it.',
} as const;

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** Paragraphs, with line breaks stored as `\n`, trimmed and free of hidden characters. */
const writing = z
  .string()
  .overwrite((value) => value.replace(/\r\n?/g, '\n'))
  .trim()
  .refine((value) => value.length <= MAX_CASE_WRITING, { error: caseMessages.tooLong, abort: true })
  .refine((value) => !HIDDEN_IN_TEXT.test(value), { error: caseMessages.hidden });

export const programmeCaseInputSchema = z.strictObject({
  activity: z.enum(programmeActivities, { error: caseMessages.activity }),
  need: writing,
  strategicFit: writing,
  outcomes: writing,
  indicators: writing,
  risks: writing,
  /** Members of staff; null for none yet. */
  sponsorId: idSchema.nullable(),
  budgetHolderId: idSchema.nullable(),
  budgetMinor: z
    .int({ error: caseMessages.budget })
    .min(0, { error: caseMessages.budget })
    .max(MAX_AMOUNT_MINOR, { error: caseMessages.budget })
    .nullable(),
  /** The board decision behind the case, from Governance; null for none. */
  boardDecisionId: idSchema.nullable(),
});

export type ProgrammeCaseInput = z.infer<typeof programmeCaseInputSchema>;

const member = z.object({ membershipId: idSchema, name: z.string().nullable() });

/** Where a case stands: not written, a draft, waiting, approved, or sent back. */
export const caseStatuses = [
  'none',
  'draft',
  'waiting',
  'approved',
  'rejected',
  'withdrawn',
] as const;

export type CaseStatus = (typeof caseStatuses)[number];

export const boardDecisionSchema = z.object({
  id: idSchema,
  title: z.string(),
  outcome: z.string(),
  decidedOn: z.iso.date(),
  board: z.string(),
  boardId: idSchema,
});

export type BoardDecisionChoice = z.infer<typeof boardDecisionSchema>;

export const programmeCaseSchema = z.object({
  programmeId: idSchema,
  status: z.enum(caseStatuses),
  activity: z.enum(programmeActivities),
  need: z.string(),
  strategicFit: z.string(),
  outcomes: z.string(),
  indicators: z.string(),
  risks: z.string(),
  sponsor: member.nullable(),
  budgetHolder: member.nullable(),
  budgetMinor: z.int().nullable(),
  /** Null when no board decision is named, or Governance no longer has it. */
  boardDecision: boardDecisionSchema.nullable(),
  /** The approval request, while there is one. */
  approval: approvalSummarySchema.nullable(),
  /** Who put it forward, while there is a request. */
  requestedBy: member.nullable(),
  /** Whether the reader put it forward, and so may withdraw it. */
  mine: z.boolean(),
  /** Whether everything needed to put it forward is written. */
  complete: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
  updatedBy: member.nullable(),
});

export type ProgrammeCase = z.infer<typeof programmeCaseSchema>;

/** Who a case can name and which board decisions it can point to. */
export const programmeCaseChoicesSchema = z.object({
  members: z.array(member),
  boardDecisions: z.array(boardDecisionSchema),
});

export type ProgrammeCaseChoices = z.infer<typeof programmeCaseChoicesSchema>;

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
} as const;
const approve = { ...read, permission: 'grants.programmes.approve', stepUp: true } as const;
const programme = { params: z.strictObject({ programmeId: idSchema }) } as const;
const responses = { 200: programmeCaseSchema } as const;

export const getProgrammeCase = defineRoute({
  ...read,
  ...programme,
  method: 'GET',
  path: '/console/programmes/:programmeId/case',
  summary: "Read a programme's case and where its approval stands",
  responses,
});

export const listProgrammeCaseChoices = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/programme-case-choices',
  summary: 'List the staff a case can name as sponsor or budget holder, and board decisions',
  responses: { 200: programmeCaseChoicesSchema },
});

export const saveProgrammeCase = defineRoute({
  ...read,
  ...programme,
  method: 'PUT',
  refusesStale: true,
  path: '/console/programmes/:programmeId/case',
  summary: "Write or change a programme's case; an approved case goes back to draft",
  body: programmeCaseInputSchema,
  responses,
});

export const submitProgrammeCase = defineRoute({
  ...read,
  ...programme,
  method: 'POST',
  path: '/console/programmes/:programmeId/case/submit',
  summary: "Put a programme's case forward for approval",
  responses,
});

export const withdrawProgrammeCase = defineRoute({
  ...read,
  ...programme,
  method: 'POST',
  path: '/console/programmes/:programmeId/case/withdraw',
  summary: 'Withdraw a case you put forward while it waits',
  responses,
});

export const approveProgrammeCase = defineRoute({
  ...approve,
  ...programme,
  method: 'POST',
  path: '/console/programmes/:programmeId/case/approve',
  summary: 'Approve a case someone else put forward',
  responses,
});

export const rejectProgrammeCase = defineRoute({
  ...approve,
  ...programme,
  method: 'POST',
  path: '/console/programmes/:programmeId/case/reject',
  summary: 'Reject a case someone else put forward',
  body: rejectionSchema,
  responses,
});

export const programmeCaseRoutes = {
  getProgrammeCase,
  listProgrammeCaseChoices,
  saveProgrammeCase,
  submitProgrammeCase,
  withdrawProgrammeCase,
  approveProgrammeCase,
  rejectProgrammeCase,
} as const;
