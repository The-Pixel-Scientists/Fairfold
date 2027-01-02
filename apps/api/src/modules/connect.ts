// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The connect module's composition (ADR 0016, ADR 0044): the routes for API
// clients, webhooks and the delivery log, built from the platform's
// dependencies. Every handler runs in the request's transaction, so
// row-level security keeps each answer in the caller's tenant, and the
// platform has checked the module switch, the permission and the step-up
// window before it runs.
//
// Signing secrets are sealed under TPS_CONNECT_SECRET. Without it the
// routes still manage clients and webhooks, and making a signing secret or
// re-sending a delivery is refused in plain words.
//
// The worker's three jobs send the webhooks: the outbox consumer, one
// attempt at one delivery, and the daily sweep. A send goes out through the
// outbound dispatcher, and a webhook switched off after three days of
// failures is audited with the job as its actor.
//
// Agent access (ADR 0048, ADR 0056) is composed here too: the console's
// routes for it, an agent's two grants on the token route, and what the
// agent endpoint (connect-mcp.ts) is served from. The tools are read from
// every module's routes, so a module offers one by marking its contract.

import { DELIVERY_TIMEOUT_MS, connectRoutes as routes } from '@pixel-scientists/connect/contracts';
import {
  agentHandlers,
  agentToolChange,
  draftHandlers,
  connectHandlers,
  connectErasure,
  connectRepoint,
  connectSubjectData,
  connectSubjectRules,
  connectWarehouse,
  deliveryJobs,
  grantHandlers,
  proposalHandlers,
  tokenHandlers,
  type AgentCaller,
  type ListedEvent,
  type ToolOutcome,
} from '@pixel-scientists/connect/server';
import { defineQueue, JobError, sendJob, type JobContext } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { privacyHold } from '@pixel-scientists/privacy/server';

import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';

import { z } from 'zod';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { recordAudit } from '../audit/writer.ts';
import { auditFor, type MemberContext } from '../context.ts';
import { couldConnectTo } from '../outbound/connect.ts';
import { memberNames } from '../platform/members/names.ts';
import { asMember, withTenantScope } from '../policy/index.ts';
import { ApiError } from '../problems.ts';
import { route, withoutServices } from '../routes/register.ts';
import { changeOf } from '../routes/stale.ts';
import { sendableEvents } from '../routes/webhook-events.ts';
import { webhooksQueue } from '../worker/outbox/consumers.ts';
import { settingsChange } from './last-changes.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { endpointFor, toolCatalogue, type CatalogueTool } from './connect-mcp.ts';
import { postWebhook } from './connect-post.ts';
import {
  changeGate,
  proposableRoutes,
  readProposal,
  type ProposableRoute,
} from './connect-proposals.ts';
import {
  challengeOf,
  makeCredential,
  makeSigningSecret,
  openSigningSecret,
  readCredential,
  signMessage,
  signingKeys,
} from './connect-secrets.ts';
import type { ModuleFactory } from './types.ts';

/** One attempt at one delivery (migration 0185). Its job carries the delivery's id only. */
export const webhookSendQueue = defineQueue(
  'connect.webhook_send',
  'tenant',
  z.strictObject({ deliveryId: idSchema }),
);

/** One tenant's daily sweep of run-out tokens and old delivery rows. `slot` is the fan-out job's id. */
export const sweepQueue = defineQueue(
  'connect.sweep',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

/** What the delivery jobs keep of the running job: its id, for the audit trail, and its context, for follow-on sends. */
interface Running {
  readonly id: string;
  readonly context: JobContext;
}

export const connectComposition: ModuleFactory = ({
  database,
  platform,
  jobs,
  outbound,
  settings,
  routes: everyRoute,
  agents,
}) => {
  const signing = settings.connect === undefined ? undefined : signingKeys(settings.connect.secret);
  // Only the events an API client could ever be sent: those whose read permission a client may hold.
  const events = (): ListedEvent[] => sendableEvents().map(({ name, read }) => ({ name, read }));
  // The tools every module's routes offer. Read when a request runs: the other modules are composed after this one.
  let catalogue: readonly CatalogueTool[] | undefined;
  const tools = (): readonly CatalogueTool[] => (catalogue ??= toolCatalogue(everyRoute()));
  // A funder's MCP endpoint: who gives its agents their tokens, and the one address those tokens are for.
  const endpointOf = (funder: string): string => endpointFor(agents.consoleBase, funder);
  const dependencies = {
    notFound: platform.notFound,
    refuse: platform.refuse,
    newClientSecret: (tenantId: string) => makeCredential('secret', tenantId),
    newSigningSecret:
      signing === undefined
        ? undefined
        : (place: { tenantId: string; webhookId: string }) => makeSigningSecret(signing, place),
    memberNames,
    events,
    couldDeliverTo: (url: string) => {
      const host = URL.parse(url)?.hostname;
      return host !== undefined && couldConnectTo(host);
    },
    queueSend: async (tx, context, deliveryId) => {
      await sendJob(
        tx,
        webhookSendQueue,
        { deliveryId },
        { sender: jobs, requestId: context.requestId, causingUserId: null },
      );
    },
    tools,
    newAgentCode: (tenantId: string) => makeCredential('code', tenantId),
    endpointOf,
  } satisfies Parameters<typeof connectHandlers>[0];
  const handlers = connectHandlers(dependencies);
  const agent = agentHandlers(dependencies);
  const drafts = draftHandlers(dependencies);

  // The changes other modules let agents propose (ADR 0082), read once their routes are composed.
  let changes: readonly ProposableRoute[] | undefined;
  const proposable = (): readonly ProposableRoute[] => (changes ??= proposableRoutes(everyRoute()));
  const proposals = proposalHandlers<MemberContext>({
    ...dependencies,
    changes: changeGate(proposable),
    memberNames: (tx, ids) => memberNames(tx, ids),
    timeZone: (tx, context) => platform.tenantTimeZone(tx, context.session.tenant),
    now: () => new Date(),
  });
  const audit = auditFor(connectSubjectRules);

  /**
   * Keeps a change an agent asked for. The member's own checks for the
   * change run first, as asMember() makes them for its route, narrowed to
   * this tool and the connection's ceiling. A refusal goes back to the agent
   * in the words the member would have read.
   */
  async function propose(
    caller: AgentCaller,
    name: string,
    args: Readonly<Record<string, unknown>>,
    requestId: string,
  ): Promise<ToolOutcome> {
    const change = proposable().find(({ tool }) => tool.name === name);
    if (change === undefined) return { status: 404, body: null };
    try {
      const asked = readProposal(change, args);
      const body = await asMember(
        database.inTenant,
        {
          route: change.contract,
          context: {
            requestId,
            app: 'console',
            session: {
              userId: caller.userId,
              app: 'console',
              tenant: trustedTenantId(caller.tenantId),
              mfa: 'complete',
              recentAuthAt: null,
              email: () => Promise.reject(new Error("An agent's call reads no email address.")),
              agent: {
                connectionId: caller.connectionId,
                tool: name,
                ceiling: caller.ceiling,
                proposing: true,
              },
            },
          },
          input: { params: asked.params, query: undefined, body: undefined },
          resolvers: withTenantScope({}),
          audit,
        },
        (tx, member) =>
          proposals.propose(tx, withoutServices(member), caller, { tool: name, ...asked }),
      );
      return { status: 200, body };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const { status, detail, errors } = error;
      return { status, body: { title: STATUS_CODES[status] ?? 'Refused', detail, errors } };
    }
  }

  const refuseToken = (): ApiError =>
    new ApiError(401, undefined, { reason: 'bad_client_credentials' });
  const inTenant = <T>(
    tenantId: string,
    work: (tx: Parameters<typeof recordAudit>[0]) => Promise<T>,
  ) =>
    // A credential names its tenant; the transaction there only looks the credential's own hash up.
    database.inTenant(trustedTenantId(tenantId), work);
  const grants = grantHandlers({
    readCredential,
    newCredential: makeCredential,
    challengeOf,
    inTenant,
    accessLostSince: agents.accessLostSince,
    // The server ended it, on what it found: there is no member's request behind the event.
    auditEnded: (tx, connectionId, reason) =>
      recordAudit(
        tx,
        { kind: 'system', requestId: randomUUID() },
        {
          action: 'connect.agent_connection.revoked',
          entityId: connectionId,
          changes: { 'connect.agent_connection.revoke_reason': { after: reason } },
        },
      ),
    auditCall: (tx, { membershipId, connectionId, requestId }, callId, changes) =>
      recordAudit(
        tx,
        { kind: 'user', membershipId, requestId, connectionId },
        { action: 'connect.agent_call.made', entityId: callId, changes },
      ),
    endpointOf,
    tools,
    refuse: refuseToken,
    now: () => new Date(),
  });

  const tokens = tokenHandlers({
    readClientSecret: (value) => readCredential('secret', value),
    newToken: (tenantId) => makeCredential('token', tenantId),
    inTenant,
    refuse: refuseToken,
    now: () => new Date(),
    agents: grants,
  });

  const delivery = deliveryJobs<Running>({
    events,
    post: (request) => postWebhook(outbound.fetch, request, DELIVERY_TIMEOUT_MS),
    sign:
      signing === undefined
        ? undefined
        : ({ tenantId, webhookId, sealed, keyVersion, id, timestamp, body }) =>
            signMessage(
              openSigningSecret(signing, { tenantId, webhookId }, sealed, keyVersion),
              id,
              timestamp,
              body,
            ),
    queueSend: async (tx, job, deliveryId, startAfter) => {
      await sendJob(
        tx,
        webhookSendQueue,
        { deliveryId },
        job.context,
        startAfter === undefined ? {} : { startAfter },
      );
    },
    audit: (tx, job, event) =>
      recordAudit(
        tx,
        { kind: 'job', jobId: job.id, originMembershipId: job.context.causingUserId },
        event,
      ),
    held: privacyHold,
    notSetUp: () => new JobError('precondition_failed'),
    now: () => new Date(),
  });
  const onEvent: ModuleJob<(typeof webhooksQueue)['data']> = {
    queue: webhooksQueue,
    handler: (trx, job) => delivery.onEvent(trx, job, job.data),
  };
  const send: ModuleJob<(typeof webhookSendQueue)['data']> = {
    queue: webhookSendQueue,
    handler: (trx, job) => delivery.send(trx, job, job.data),
  };
  const sweep: ModuleJob<(typeof sweepQueue)['data']> = {
    queue: sweepQueue,
    handler: (trx, job) => delivery.sweep(trx, job),
  };
  // Each handler is typed to its own queue's payload, which the worker parses before it runs one.
  const moduleJobs = [onEvent, send, sweep] as readonly ModuleJob[];

  return {
    routes: [
      route(routes.listClients, handlers.listClients),
      route(routes.getClient, handlers.getClient),
      route(routes.createClient, handlers.createClient, { replay: handlers.replayClient }),
      route(routes.updateClient, handlers.updateClient, changeOf('connect.api_client', 'clientId')),
      route(routes.approveClientChanges, handlers.approveClientChanges),
      route(routes.revokeClient, handlers.revokeClient),
      route(routes.createClientSecret, handlers.createClientSecret),
      route(routes.revokeClientSecret, handlers.revokeClientSecret),
      route(routes.listEventTypes, handlers.listEventTypes),
      route(routes.listWebhooks, handlers.listWebhooks),
      route(routes.getWebhook, handlers.getWebhook),
      route(routes.createWebhook, handlers.createWebhook, { replay: handlers.replayWebhook }),
      route(routes.updateWebhook, handlers.updateWebhook, changeOf('connect.webhook', 'webhookId')),
      route(routes.removeWebhook, handlers.removeWebhook),
      route(routes.rotateWebhookSecret, handlers.rotateWebhookSecret),
      route(routes.listDeliveries, handlers.listDeliveries),
      route(routes.resendDelivery, handlers.resendDelivery),
      route(routes.getAgentAccess, agent.getAgentAccess),
      route(routes.setAgentAccess, agent.setAgentAccess, settingsChange('connect.agent_settings')),
      route(routes.setAgentTool, agent.setAgentTool, {
        lastChange: (tx, _params, body) =>
          agentToolChange(tx, (body as { tool?: string }).tool ?? ''),
      }),
      route(routes.createAgentClient, agent.createAgentClient, {
        replay: agent.replayAgentClient,
      }),
      route(routes.removeAgentClient, agent.removeAgentClient),
      route(
        routes.setAgentLimit,
        agent.setAgentLimit,
        changeOf('connect.agent_client', 'agentClientId'),
      ),
      route(routes.revokeAgentConnection, agent.revokeAgentConnection),
      route(routes.listMyAgentConnections, agent.listMyAgentConnections),
      route(routes.revokeMyAgentConnection, agent.revokeMyAgentConnection),
      route(routes.listMyAgentDrafts, drafts.listMyAgentDrafts),
      route(routes.markMyAgentDraftUsed, drafts.markMyAgentDraftUsed),
      route(routes.discardMyAgentDraft, drafts.discardMyAgentDraft),
      route(routes.getAgentConsent, agent.getAgentConsent),
      route(routes.authoriseAgent, agent.authoriseAgent),
      route(routes.getProposalOverview, proposals.getProposalOverview),
      route(routes.listProposals, proposals.listProposals),
      route(routes.getProposal, proposals.getProposal),
      route(routes.decideProposal, proposals.decideProposal),
      route(routes.withdrawProposal, proposals.withdrawProposal),
      route(routes.getProposalSettings, proposals.getProposalSettings),
      route(
        routes.setProposalSettings,
        proposals.setProposalSettings,
        settingsChange('connect.agent_settings'),
      ),
      route(routes.issueClientToken, tokens.issueClientToken),
    ],
    jobs: moduleJobs,
    erasure: [connectErasure],
    warehouse: [connectWarehouse],
    subjectData: [connectSubjectData],
    repoints: [connectRepoint],
    subjectRules: connectSubjectRules,
    agents: {
      consoleBase: agents.consoleBase,
      readAccess: grants.readAccess,
      recordCall: grants.recordCall,
      saveDraft: grants.saveDraft,
      propose,
      tools,
    },
  };
};
