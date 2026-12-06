// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's routes (ADR 0004): console only, over the whole tenant, each
// under one of the governance permissions. The acting member always comes
// from the session.
//
// - Members who view governance records read groups, meetings, decisions
//   and the delegation rules, and ask who may approve an amount.
// - Members who set up boards make, change and archive groups.
// - Members who run meetings plan and change meetings, approve minutes,
//   and record, correct and remove decisions.
// - Members who set delegated authority set, change and remove rules.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { boardInputSchema, boardListSchema, boardSchema } from './boards.ts';
import {
  decisionInputSchema,
  decisionListSchema,
  decisionSchema,
  decisionUpdateSchema,
} from './decisions.ts';
import {
  delegationAnswerSchema,
  delegationCheckQuerySchema,
  delegationHoldersSchema,
  delegationRuleInputSchema,
  delegationRuleListSchema,
  delegationRuleSchema,
} from './delegations.ts';
import {
  meetingInputSchema,
  meetingListSchema,
  meetingSchema,
  meetingUpdateSchema,
} from './meetings.ts';

const base = { audience: 'console', module: 'governance', scope: 'tenant' } as const;
const read = { ...base, permission: 'governance.records.read' } as const;
const structure = { ...base, permission: 'governance.boards.manage' } as const;
const meetings = { ...base, permission: 'governance.meetings.manage' } as const;
const delegations = { ...base, permission: 'governance.delegations.manage' } as const;

const board = { params: z.strictObject({ boardId: idSchema }) } as const;
const meeting = { params: z.strictObject({ meetingId: idSchema }) } as const;
const decision = { params: z.strictObject({ decisionId: idSchema }) } as const;
const rule = { params: z.strictObject({ ruleId: idSchema }) } as const;

export const listBoards = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/boards',
  summary: 'List boards and other groups by name, archived groups last',
  responses: { 200: boardListSchema },
});

export const getBoard = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId',
  summary: 'Read a board or other group',
  responses: { 200: boardSchema },
});

export const createBoard = defineRoute({
  ...structure,
  method: 'POST',
  idempotent: true,
  path: '/console/boards',
  summary: 'Make a board, a committee or another group that decides',
  body: boardInputSchema,
  responses: { 201: boardSchema },
});

export const updateBoard = defineRoute({
  ...structure,
  ...board,
  method: 'PUT',
  path: '/console/boards/:boardId',
  summary: "Change a group's name, kind, description, quorum or the group it reports to",
  body: boardInputSchema,
  responses: { 200: boardSchema },
});

export const archiveBoard = defineRoute({
  ...structure,
  ...board,
  method: 'POST',
  path: '/console/boards/:boardId/archive',
  summary: 'Archive a group, which keeps its meetings and decisions and takes no more',
  responses: { 200: boardSchema },
});

export const listMeetings = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId/meetings',
  summary: "List a group's meetings, latest first",
  responses: { 200: meetingListSchema },
});

export const getMeeting = defineRoute({
  ...read,
  ...meeting,
  method: 'GET',
  path: '/console/board-meetings/:meetingId',
  summary: 'Read a meeting with its agenda and minutes',
  responses: { 200: meetingSchema },
});

export const createMeeting = defineRoute({
  ...meetings,
  method: 'POST',
  idempotent: true,
  path: '/console/board-meetings',
  summary: 'Plan a meeting of a group, with its agenda',
  body: meetingInputSchema,
  responses: { 201: meetingSchema },
});

export const updateMeeting = defineRoute({
  ...meetings,
  ...meeting,
  method: 'PUT',
  path: '/console/board-meetings/:meetingId',
  summary: "Change a meeting's details, agenda, status or minutes",
  body: meetingUpdateSchema,
  responses: { 200: meetingSchema },
});

export const approveMinutes = defineRoute({
  ...meetings,
  ...meeting,
  method: 'POST',
  path: '/console/board-meetings/:meetingId/approve-minutes',
  summary: "Approve a held meeting's minutes, after which it changes no more",
  responses: { 200: meetingSchema },
});

export const listDecisions = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId/decisions',
  summary: "List a group's decisions, latest first",
  responses: { 200: decisionListSchema },
});

export const createDecision = defineRoute({
  ...meetings,
  method: 'POST',
  idempotent: true,
  path: '/console/board-decisions',
  summary: 'Record a decision of a group, at a meeting or outside one',
  body: decisionInputSchema,
  responses: { 201: decisionSchema },
});

export const updateDecision = defineRoute({
  ...meetings,
  ...decision,
  method: 'PUT',
  path: '/console/board-decisions/:decisionId',
  summary: "Correct a decision's wording, outcome, date or votes",
  body: decisionUpdateSchema,
  responses: { 200: decisionSchema },
});

export const removeDecision = defineRoute({
  ...meetings,
  ...decision,
  method: 'DELETE',
  path: '/console/board-decisions/:decisionId',
  summary: 'Remove a decision recorded by mistake',
  responses: { 204: null },
});

export const listDelegationRules = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/delegation-rules',
  summary: 'List the rules for who may approve what, by duty and then by ceiling',
  responses: { 200: delegationRuleListSchema },
});

export const listDelegationHolders = defineRoute({
  ...delegations,
  method: 'GET',
  path: '/console/delegation-holders',
  summary: 'List the roles, teams and boards a rule can be held by',
  responses: { 200: delegationHoldersSchema },
});

export const createDelegationRule = defineRoute({
  ...delegations,
  method: 'POST',
  idempotent: true,
  path: '/console/delegation-rules',
  summary: 'Set a rule: who may approve a duty, up to how much, and how many it takes',
  body: delegationRuleInputSchema,
  responses: { 201: delegationRuleSchema },
});

export const updateDelegationRule = defineRoute({
  ...delegations,
  ...rule,
  method: 'PUT',
  path: '/console/delegation-rules/:ruleId',
  summary: 'Change a delegation rule',
  body: delegationRuleInputSchema,
  responses: { 200: delegationRuleSchema },
});

export const removeDelegationRule = defineRoute({
  ...delegations,
  ...rule,
  method: 'DELETE',
  path: '/console/delegation-rules/:ruleId',
  summary: 'Remove a delegation rule',
  responses: { 204: null },
});

export const checkDelegation = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/delegation-check',
  summary: 'Read who may approve an amount, by the rules or by the default',
  query: delegationCheckQuerySchema,
  responses: { 200: delegationAnswerSchema },
});

export const governanceRoutes = {
  listBoards,
  getBoard,
  createBoard,
  updateBoard,
  archiveBoard,
  listMeetings,
  getMeeting,
  createMeeting,
  updateMeeting,
  approveMinutes,
  listDecisions,
  createDecision,
  updateDecision,
  removeDecision,
  listDelegationRules,
  listDelegationHolders,
  createDelegationRule,
  updateDelegationRule,
  removeDelegationRule,
  checkDelegation,
} as const;
