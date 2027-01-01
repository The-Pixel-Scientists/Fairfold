// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's routes (ADR 0004): console only, over the whole tenant, each
// under one of the governance permissions. The acting member always comes
// from the session.
//
// - Members who view governance records read groups, meetings, decisions
//   and the delegation rules, and ask who may approve an amount.
// - Members who set up boards make, change and archive groups, and say who
//   sits on them.
// - Members who run meetings plan and change meetings, approve minutes,
//   and record, correct and remove decisions.
// - Members who set delegated authority set, change and remove rules.
// - The register of interests has its own two permissions: one to read it
//   and one to record, change and remove entries.

import { meetingCommentRoutes } from './comments.ts';
import { proposalRoutes } from './proposals.ts';
import { registerRoutes } from './register-routes.ts';
import { meetingTaskRoutes } from './tasks.ts';
import { trusteeRoutes } from './trustee-routes.ts';

export { addMeetingTask, listMeetingTasks } from './tasks.ts';
import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import { boardInputSchema, boardListSchema, boardSchema } from './boards.ts';
import {
  decisionInputSchema,
  decisionListSchema,
  decisionSchema,
  decisionsAboutQuerySchema,
  decisionsAboutSchema,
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
  interestInputSchema,
  interestListSchema,
  interestSchema,
  interestUpdateSchema,
} from './interests.ts';
import {
  memberInputSchema,
  memberListSchema,
  seatListSchema,
  seatsQuerySchema,
  memberSchema,
  memberUpdateSchema,
} from './members.ts';
import {
  attendanceInputSchema,
  boardAttendanceSchema,
  decisionRegisterSchema,
  meetingAttendanceSchema,
  registerQuerySchema,
  termsEndingSchema,
  governanceOverviewSchema,
} from './oversight.ts';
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
const register = { ...base, permission: 'governance.interests.read' } as const;
const interests = { ...base, permission: 'governance.interests.manage' } as const;

const board = { params: z.strictObject({ boardId: idSchema }) } as const;
const meeting = { params: z.strictObject({ meetingId: idSchema }) } as const;
const decision = { params: z.strictObject({ decisionId: idSchema }) } as const;
const rule = { params: z.strictObject({ ruleId: idSchema }) } as const;
const member = { params: z.strictObject({ memberId: idSchema }) } as const;
const interest = { params: z.strictObject({ interestId: idSchema }) } as const;

export const listBoards = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/boards',
  outside: { carries: 'internal', tool: 'list_boards' },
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

/** Who changed what on a board, and when (#193). */
export const getBoardHistory = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId/history',
  summary: 'Read the changes to a board or other group, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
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
  refusesStale: true,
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
  outside: { carries: 'personal', tool: 'read_meeting' },
  summary: 'Read a meeting with its agenda and minutes',
  responses: { 200: meetingSchema },
});

export const downloadMeetingPack = defineRoute({
  ...read,
  ...meeting,
  method: 'GET',
  path: '/console/board-meetings/:meetingId/pack',
  summary:
    'Download the board pack for a meeting as an accessible PDF, made from the current records',
  responses: { 200: { raw: ['application/pdf'] } },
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
  refusesStale: true,
  path: '/console/board-meetings/:meetingId',
  summary: "Change a meeting's details, agenda, status or minutes",
  body: meetingUpdateSchema,
  responses: { 200: meetingSchema },
});

export const approveMinutes = defineRoute({
  ...meetings,
  ...meeting,
  method: 'POST',
  refusesStale: true,
  path: '/console/board-meetings/:meetingId/approve-minutes',
  summary: "Approve a held meeting's minutes, after which it changes no more",
  responses: { 200: meetingSchema },
});

export const listDecisions = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId/decisions',
  outside: { carries: 'personal', tool: 'list_decisions' },
  summary: "List a group's decisions, latest first",
  responses: { 200: decisionListSchema },
});

export const listDecisionsAbout = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/board-decisions',
  summary: 'List the decisions about one organisation, in every group, latest first',
  query: decisionsAboutQuerySchema,
  responses: { 200: decisionsAboutSchema },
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
  refusesStale: true,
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
  refusesStale: true,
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

export const listMembers = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId/members',
  summary: "List a group's seats, open ones first",
  responses: { 200: memberListSchema },
});

export const listSeats = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/board-members',
  summary: "List one person's seats in every group, open ones first",
  query: seatsQuerySchema,
  responses: { 200: seatListSchema },
});

export const addMember = defineRoute({
  ...structure,
  ...board,
  method: 'POST',
  idempotent: true,
  path: '/console/boards/:boardId/members',
  summary: 'Give a person a seat on a group',
  body: memberInputSchema,
  responses: { 201: memberSchema },
});

export const updateMember = defineRoute({
  ...structure,
  ...member,
  method: 'PUT',
  refusesStale: true,
  path: '/console/board-members/:memberId',
  summary: "Change a seat's role or term",
  body: memberUpdateSchema,
  responses: { 200: memberSchema },
});

export const removeMember = defineRoute({
  ...structure,
  ...member,
  method: 'DELETE',
  path: '/console/board-members/:memberId',
  summary: 'Remove a seat that was added in error',
  responses: { 204: null },
});

export const listInterests = defineRoute({
  ...register,
  method: 'GET',
  path: '/console/declared-interests',
  outside: { carries: 'personal', tool: 'list_declared_interests' },
  summary: 'Read the register of interests, those that still hold first',
  responses: { 200: interestListSchema },
});

export const createInterest = defineRoute({
  ...interests,
  method: 'POST',
  idempotent: true,
  path: '/console/declared-interests',
  summary: 'Record an interest a person has declared',
  body: interestInputSchema,
  responses: { 201: interestSchema },
});

export const updateInterest = defineRoute({
  ...interests,
  ...interest,
  method: 'PUT',
  refusesStale: true,
  path: '/console/declared-interests/:interestId',
  summary: 'Change or end a declared interest',
  body: interestUpdateSchema,
  responses: { 200: interestSchema },
});

export const removeInterest = defineRoute({
  ...interests,
  ...interest,
  method: 'DELETE',
  path: '/console/declared-interests/:interestId',
  summary: 'Remove a declared interest that was recorded in error',
  responses: { 204: null },
});

/** Every decision of every group, searched and narrowed (#188). */
export const getDecisionRegister = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/decision-register',
  summary: 'Search every decision of every group, latest first',
  query: registerQuerySchema,
  responses: { 200: decisionRegisterSchema },
});

export const getMeetingAttendance = defineRoute({
  ...read,
  ...meeting,
  method: 'GET',
  path: '/console/board-meetings/:meetingId/attendance',
  summary: 'Read who was at a meeting, with everyone who held a seat on its date',
  responses: { 200: meetingAttendanceSchema },
});

export const setMeetingAttendance = defineRoute({
  ...meetings,
  ...meeting,
  method: 'PUT',
  refusesStale: true,
  path: '/console/board-meetings/:meetingId/attendance',
  summary: 'Record who was at a meeting, replacing what was recorded',
  body: attendanceInputSchema,
  responses: { 200: meetingAttendanceSchema },
});

export const getBoardAttendance = defineRoute({
  ...read,
  ...board,
  method: 'GET',
  path: '/console/boards/:boardId/attendance',
  summary: "Count how often each person came to a group's meetings held in the last year",
  responses: { 200: boardAttendanceSchema },
});

export const listTermsEnding = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/terms-ending',
  summary: 'List the open seats whose term of office ends within 90 days or has ended',
  responses: { 200: termsEndingSchema },
});

export const getGovernanceOverview = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/governance-overview',
  summary: "Read the next meetings, the meetings still to finish and this year's counts",
  responses: { 200: governanceOverviewSchema },
});

export const governanceRoutes = {
  listBoards,
  getBoard,
  getBoardHistory,
  createBoard,
  updateBoard,
  archiveBoard,
  listMeetings,
  getMeeting,
  downloadMeetingPack,
  createMeeting,
  updateMeeting,
  approveMinutes,
  listDecisions,
  listDecisionsAbout,
  createDecision,
  updateDecision,
  removeDecision,
  listDelegationRules,
  listDelegationHolders,
  createDelegationRule,
  updateDelegationRule,
  removeDelegationRule,
  checkDelegation,
  listMembers,
  listSeats,
  addMember,
  updateMember,
  removeMember,
  listInterests,
  createInterest,
  updateInterest,
  removeInterest,
  getDecisionRegister,
  getMeetingAttendance,
  setMeetingAttendance,
  getBoardAttendance,
  listTermsEnding,
  getGovernanceOverview,
  ...meetingTaskRoutes,
  ...registerRoutes,
  ...meetingCommentRoutes,
  ...proposalRoutes,
  ...trusteeRoutes,
} as const;
