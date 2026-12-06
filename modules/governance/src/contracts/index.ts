// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance module's published contracts (ADR 0016): boards and other
// groups that decide, their meetings and decisions, the rules for who may
// approve what, and audit action codes, safe for the browser.

import '@pixel-scientists/domain/jitless';

export { governanceAuditActions, type GovernanceAuditAction } from './audit.ts';
export {
  boardInputSchema,
  boardListSchema,
  boardSchema,
  suggestedBoardKinds,
  type Board,
  type BoardInput,
  type BoardList,
} from './boards.ts';
export {
  decisionInputSchema,
  decisionListSchema,
  decisionSchema,
  decisionUpdateSchema,
  suggestedOutcomes,
  type Decision,
  type DecisionInput,
  type DecisionList,
  type DecisionUpdate,
} from './decisions.ts';
export {
  DEFAULT_APPROVERS,
  MAX_APPROVERS,
  MAX_CEILING_MINOR,
  approvedBy,
  covers,
  delegatedActionLabels,
  delegatedActions,
  delegationAnswerSchema,
  delegationCheckQuerySchema,
  delegationHoldersSchema,
  delegationRuleInputSchema,
  delegationRuleListSchema,
  delegationRuleSchema,
  holderKinds,
  type Approver,
  type DelegatedAction,
  type DelegationAnswer,
  type DelegationCheckQuery,
  type DelegationHolders,
  type DelegationRule,
  type DelegationRuleInput,
  type DelegationRuleList,
  type HolderKind,
} from './delegations.ts';
export {
  MAX_AGENDA_ITEMS,
  meetingInputSchema,
  meetingListSchema,
  meetingSchema,
  meetingStatuses,
  meetingUpdateSchema,
  type Meeting,
  type MeetingInput,
  type MeetingList,
  type MeetingStatus,
  type MeetingUpdate,
} from './meetings.ts';
export { governanceMessages, governanceRefusals, type GovernanceMessage } from './messages.ts';
export {
  approveMinutes,
  archiveBoard,
  checkDelegation,
  createBoard,
  createDecision,
  createDelegationRule,
  createMeeting,
  getBoard,
  getMeeting,
  governanceRoutes,
  listBoards,
  listDecisions,
  listDelegationHolders,
  listDelegationRules,
  listMeetings,
  removeDecision,
  removeDelegationRule,
  updateBoard,
  updateDecision,
  updateDelegationRule,
  updateMeeting,
} from './routes.ts';
