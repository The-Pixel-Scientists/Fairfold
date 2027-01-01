// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's routes (ADR 0004, ADR 0044): console only, over the whole
// tenant. The acting member always comes from the session.
//
// - Members who view integrations read API clients, webhooks, the events a
//   webhook may name and the delivery log.
// - Members who set them up make, change and revoke clients and their
//   secrets, and make, change, remove and re-send webhooks. Every one of
//   these is a new way for data to leave or a change to one, so each needs
//   step-up.
//
// None of these routes is marked `outside`: an API client never manages
// clients or webhooks, its own included.
//
// One route is for the clients themselves: the token route, which needs no
// session. A client sends its id and secret as an OAuth client credentials
// form and gets a token that works for 15 minutes, on the routes other
// modules mark `outside` and under the permissions its administrator chose.
// An agent uses the same route to turn a member's approval into tokens.
//
// Agent access (ADR 0048): the same administrators switch it on, choose the
// tools and register the agents the tenant allows, each with step-up. Any
// console member may then connect a registered agent that acts for them,
// with step-up, and end their own connections.

import { idSchema } from '@pixel-scientists/domain';
import {
  clientTokenBodySchema,
  clientTokenSchema,
  defineRoute,
} from '@pixel-scientists/domain/api';
import { z } from 'zod';

import {
  agentAccessInputSchema,
  agentAccessSchema,
  agentAccessStateSchema,
  agentClientInputSchema,
  agentClientSchema,
  agentLimitInputSchema,
  agentConnectionSchema,
  agentToolInputSchema,
  agentToolSchema,
  authorisationInputSchema,
  authorisationSchema,
  consentQuerySchema,
  consentSchema,
  agentDraftSchema,
  myConnectionsSchema,
  myDraftsSchema,
} from './agents.ts';
import {
  clientInputSchema,
  clientListSchema,
  clientSchema,
  newClientSecretSchema,
} from './clients.ts';
import {
  proposalDecisionInputSchema,
  proposalDetailSchema,
  proposalOverviewSchema,
  proposalPageSchema,
  proposalQuerySchema,
  proposalSettingsInputSchema,
  proposalSettingsSchema,
} from './proposals.ts';
import {
  deliveryPageSchema,
  deliveryQuerySchema,
  deliverySchema,
  eventTypeListSchema,
  webhookInputSchema,
  webhookListSchema,
  webhookSchema,
  webhookSecretSchema,
  webhookUpdateSchema,
} from './webhooks.ts';

const base = { audience: 'console', module: 'connect', scope: 'tenant' } as const;
const read = { ...base, permission: 'connect.clients.read' } as const;
const manage = { ...base, permission: 'connect.clients.manage', stepUp: true } as const;
const decidesChanges = { ...base, permission: 'connect.proposals.decide' } as const;
const connects = { ...base, permission: 'connect.agents.authorise' } as const;

const client = { params: z.strictObject({ clientId: idSchema }) } as const;
const secret = { params: z.strictObject({ clientId: idSchema, secretId: idSchema }) } as const;
const webhook = { params: z.strictObject({ webhookId: idSchema }) } as const;
const delivery = {
  params: z.strictObject({ webhookId: idSchema, deliveryId: idSchema }),
} as const;

export const listClients = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/api-clients',
  summary: 'List API clients by name, revoked clients last',
  responses: { 200: clientListSchema },
});

export const getClient = defineRoute({
  ...read,
  ...client,
  method: 'GET',
  path: '/console/api-clients/:clientId',
  summary: 'Read an API client with its secrets, never their values',
  responses: { 200: clientSchema },
});

export const createClient = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/api-clients',
  summary: 'Make an API client and choose what it may read and change',
  body: clientInputSchema,
  responses: { 201: clientSchema },
});

export const updateClient = defineRoute({
  ...manage,
  ...client,
  method: 'PUT',
  refusesStale: true,
  path: '/console/api-clients/:clientId',
  summary: "Change an API client's name, what it may read and change, or its ceiling",
  body: clientInputSchema,
  responses: { 200: clientSchema },
});

export const approveClientChanges = defineRoute({
  ...manage,
  ...client,
  method: 'POST',
  path: '/console/api-clients/:clientId/approval',
  summary: 'Approve what an API client may change, as it stands, in your own name',
  responses: { 200: clientSchema },
});

export const revokeClient = defineRoute({
  ...manage,
  ...client,
  method: 'POST',
  path: '/console/api-clients/:clientId/revoke',
  summary: 'Revoke an API client at once, with its secrets, tokens and webhooks',
  responses: { 200: clientSchema },
});

export const createClientSecret = defineRoute({
  ...manage,
  ...client,
  method: 'POST',
  path: '/console/api-clients/:clientId/secrets',
  summary: 'Make a secret for an API client and show it once',
  responses: { 200: newClientSecretSchema },
});

export const revokeClientSecret = defineRoute({
  ...manage,
  ...secret,
  method: 'DELETE',
  path: '/console/api-clients/:clientId/secrets/:secretId',
  summary: "Revoke one of an API client's secrets",
  responses: { 204: null },
});

export const listEventTypes = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/webhook-event-types',
  summary: 'List the events a webhook may name, with the permission each needs',
  responses: { 200: eventTypeListSchema },
});

export const listWebhooks = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/webhooks',
  summary: 'List webhooks, newest first',
  responses: { 200: webhookListSchema },
});

export const getWebhook = defineRoute({
  ...read,
  ...webhook,
  method: 'GET',
  path: '/console/webhooks/:webhookId',
  summary: 'Read a webhook, never its signing secret',
  responses: { 200: webhookSchema },
});

export const createWebhook = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/webhooks',
  summary: 'Make a webhook for an API client',
  body: webhookInputSchema,
  responses: { 201: webhookSchema },
});

export const updateWebhook = defineRoute({
  ...manage,
  ...webhook,
  method: 'PUT',
  refusesStale: true,
  path: '/console/webhooks/:webhookId',
  summary: "Change a webhook's address or events, or pause it or switch it back on",
  body: webhookUpdateSchema,
  responses: { 200: webhookSchema },
});

export const removeWebhook = defineRoute({
  ...manage,
  ...webhook,
  method: 'DELETE',
  path: '/console/webhooks/:webhookId',
  summary: 'Remove a webhook, which then sends nothing',
  responses: { 204: null },
});

export const rotateWebhookSecret = defineRoute({
  ...manage,
  ...webhook,
  method: 'POST',
  path: '/console/webhooks/:webhookId/secret',
  summary: "Make a webhook's signing secret and show it once; the last one signs for 24 hours more",
  responses: { 200: webhookSecretSchema },
});

export const listDeliveries = defineRoute({
  ...read,
  ...webhook,
  method: 'GET',
  path: '/console/webhooks/:webhookId/deliveries',
  summary: "List a webhook's deliveries with their attempts, newest first",
  query: deliveryQuerySchema,
  responses: { 200: deliveryPageSchema },
});

export const resendDelivery = defineRoute({
  ...manage,
  ...delivery,
  method: 'POST',
  path: '/console/webhooks/:webhookId/deliveries/:deliveryId/resend',
  summary: 'Send a delivery again, while its event is still kept',
  responses: { 200: deliverySchema },
});

export const issueClientToken = defineRoute({
  audience: 'public',
  module: 'connect',
  permission: null,
  scope: null,
  method: 'POST',
  path: '/public/oauth/token',
  summary: "Exchange an API client's id and secret for an access token that works for 15 minutes",
  body: clientTokenBodySchema,
  clientToken: true,
  responses: { 200: clientTokenSchema },
});

export const getAgentAccess = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/agent-access',
  summary: 'Read whether agent access is on, the tools, the registered agents and the connections',
  responses: { 200: agentAccessSchema },
});

export const setAgentAccess = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/agent-access',
  summary: 'Switch agent access on or off for the tenant; off refuses every connection at once',
  body: agentAccessInputSchema,
  responses: { 200: agentAccessStateSchema },
});

export const setAgentTool = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/agent-tools',
  summary: 'Switch a tool on or off for the tenant, and say whether it may carry personal data',
  body: agentToolInputSchema,
  responses: { 200: agentToolSchema },
});

export const createAgentClient = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/agent-clients',
  summary: 'Register an agent the tenant allows, with its return addresses',
  body: agentClientInputSchema,
  responses: { 201: agentClientSchema },
});

export const removeAgentClient = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/agent-clients/:agentClientId/remove',
  summary: 'Remove a registered agent and end every connection made through it',
  params: z.strictObject({ agentClientId: idSchema }),
  responses: { 200: agentClientSchema },
});

export const setAgentLimit = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/agent-clients/:agentClientId/limit',
  summary: 'Change how many tool calls an hour each connection of a registered agent may make',
  params: z.strictObject({ agentClientId: idSchema }),
  body: agentLimitInputSchema,
  responses: { 200: agentClientSchema },
});

export const revokeAgentConnection = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/agent-connections/:connectionId/revoke',
  summary: "End any member's connection, at once",
  params: z.strictObject({ connectionId: idSchema }),
  responses: { 200: agentConnectionSchema },
});

export const listMyAgentConnections = defineRoute({
  ...connects,
  method: 'GET',
  path: '/console/my-agent-connections',
  summary: 'List the connections the member has made, the newest first',
  responses: { 200: myConnectionsSchema },
});

export const revokeMyAgentConnection = defineRoute({
  ...connects,
  method: 'POST',
  path: '/console/my-agent-connections/:connectionId/revoke',
  summary: "End one of the member's own connections, at once",
  params: z.strictObject({ connectionId: idSchema }),
  responses: { 200: agentConnectionSchema },
});

export const listMyAgentDrafts = defineRoute({
  ...connects,
  method: 'GET',
  path: '/console/my-agent-drafts',
  summary: "List the drafts the member's agents wrote for them, the newest first",
  responses: { 200: myDraftsSchema },
});

const draft = { params: z.strictObject({ draftId: idSchema }) } as const;

export const markMyAgentDraftUsed = defineRoute({
  ...connects,
  ...draft,
  method: 'POST',
  path: '/console/my-agent-drafts/:draftId/use',
  summary: 'Mark a draft as used, once the member has taken its words',
  responses: { 200: agentDraftSchema },
});

export const discardMyAgentDraft = defineRoute({
  ...connects,
  ...draft,
  method: 'POST',
  path: '/console/my-agent-drafts/:draftId/discard',
  summary: 'Discard a draft the member does not want',
  responses: { 200: agentDraftSchema },
});

export const getAgentConsent = defineRoute({
  ...connects,
  method: 'GET',
  path: '/console/agent-consent',
  summary: 'Read what an agent asks for, for the consent screen: the agent and the tools on offer',
  query: consentQuerySchema,
  responses: { 200: consentSchema },
});

export const authoriseAgent = defineRoute({
  ...connects,
  stepUp: true,
  method: 'POST',
  path: '/console/agent-consent',
  summary: 'Let a registered agent act for the member, with the tools chosen, for up to 90 days',
  body: authorisationInputSchema,
  responses: { 200: authorisationSchema },
});

export const getProposalOverview = defineRoute({
  ...decidesChanges,
  method: 'GET',
  path: '/console/agent-proposals/overview',
  summary: 'Count the changes agents have proposed: waiting now, and by month and agent',
  responses: { 200: proposalOverviewSchema },
});

export const listProposals = defineRoute({
  ...decidesChanges,
  method: 'GET',
  path: '/console/agent-proposals',
  summary: 'List the changes agents have proposed that the member may decide, or that are theirs',
  query: proposalQuerySchema,
  responses: { 200: proposalPageSchema },
});

const proposal = { params: z.strictObject({ proposalId: idSchema }) } as const;

export const getProposal = defineRoute({
  ...decidesChanges,
  ...proposal,
  method: 'GET',
  path: '/console/agent-proposals/:proposalId',
  summary: 'Read a proposed change: each part of the record as it stands and as it would become',
  responses: { 200: proposalDetailSchema },
});

export const decideProposal = defineRoute({
  ...decidesChanges,
  ...proposal,
  method: 'POST',
  path: '/console/agent-proposals/:proposalId/decision',
  summary: "Make a proposed change with the member's own permission, or decline it",
  body: proposalDecisionInputSchema,
  responses: { 200: proposalDetailSchema },
});

export const withdrawProposal = defineRoute({
  ...decidesChanges,
  ...proposal,
  method: 'POST',
  path: '/console/agent-proposals/:proposalId/withdraw',
  summary: "Take back a change the member's own agent proposed",
  responses: { 200: proposalDetailSchema },
});

export const getProposalSettings = defineRoute({
  ...decidesChanges,
  method: 'GET',
  path: '/console/agent-proposal-settings',
  summary: 'Read how long a proposed change waits and is kept, and who may make it',
  responses: { 200: proposalSettingsSchema },
});

export const setProposalSettings = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/agent-proposal-settings',
  summary: 'Change how long a proposed change waits and is kept, and who may make it',
  body: proposalSettingsInputSchema,
  responses: { 200: proposalSettingsSchema },
});

export const connectRoutes = {
  listClients,
  getClient,
  createClient,
  updateClient,
  approveClientChanges,
  revokeClient,
  createClientSecret,
  revokeClientSecret,
  listEventTypes,
  listWebhooks,
  getWebhook,
  createWebhook,
  updateWebhook,
  removeWebhook,
  rotateWebhookSecret,
  listDeliveries,
  resendDelivery,
  getAgentAccess,
  setAgentAccess,
  setAgentTool,
  createAgentClient,
  removeAgentClient,
  setAgentLimit,
  revokeAgentConnection,
  listMyAgentConnections,
  revokeMyAgentConnection,
  listMyAgentDrafts,
  markMyAgentDraftUsed,
  discardMyAgentDraft,
  getAgentConsent,
  authoriseAgent,
  getProposalOverview,
  listProposals,
  getProposal,
  decideProposal,
  withdrawProposal,
  getProposalSettings,
  setProposalSettings,
  issueClientToken,
} as const;
