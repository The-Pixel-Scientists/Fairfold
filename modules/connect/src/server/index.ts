// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's server entry point (ADR 0016): the handlers for its routes, its
// audit subject rules, its part of erasure, subject access and party merges, composed by the API in apps/api/src/modules/connect.ts,
// which also holds its queues and makes its credentials.

import { clientHandlers } from './clients.ts';
import type { ConnectDependencies } from './context.ts';
import { webhookHandlers } from './webhooks.ts';

export function connectHandlers(deps: ConnectDependencies) {
  const { liveRow, findRow, ...clients } = clientHandlers(deps);
  return { ...clients, ...webhookHandlers(deps, { ...clients, liveRow, findRow }) };
}

export { connectSubjectRules } from './audit.ts';
export { apiClientNames } from './clients.ts';
export {
  deliveryJobs,
  nextAttemptAt,
  type DeliveryDependencies,
  type PostFailure,
  type PostResult,
  type SignRequest,
} from './delivery.ts';
export { tokenHandlers, type TokenDependencies } from './tokens.ts';
export { agentHandlers, agentToolChange } from './agents.ts';
export { DRAFT_TOOL, draftHandlers, type DraftOutcome } from './drafts.ts';
export {
  OVER_LIMIT,
  agentCallsById,
  grantHandlers,
  type AgentCaller,
  type CallRecord,
  type GrantDependencies,
  type GrantHandlers,
} from './agent-grants.ts';
export {
  MCP_HANDSHAKE_VERSIONS,
  MCP_VERSION,
  MCP_VERSIONS,
  answerMcp,
  type McpAnswer,
  type McpDependencies,
  type McpRequest,
  type McpTool,
  type ToolOutcome,
} from './mcp.ts';
export type { ConnectContext, ConnectDependencies, ListedEvent, ToolEntry, Tx } from './context.ts';
export type { ChangeGate, OpenedRecord, ProposalTool } from './context.ts';
export { connectErasure } from './erasure.ts';
export { connectRepoint } from './repoint.ts';
export { connectWarehouse } from './warehouse.ts';
export { connectSubjectData } from './subject-data.ts';
export { proposalHandlers, type ProposalDependencies, type Proposer } from './proposals.ts';
