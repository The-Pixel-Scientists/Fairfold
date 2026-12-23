// SPDX-License-Identifier: AGPL-3.0-or-later

import { call } from '@pixel-scientists/domain/api';

import { getTeam } from '@pixel-scientists/domain/platform/team';

import {
  getAgentAccess,
  getAgentConsent,
  getProposal,
  getProposalOverview,
  getProposalSettings,
  listClients,
  listDeliveries,
  listEventTypes,
  listMyAgentConnections,
  listMyAgentDrafts,
  listProposals,
  listWebhooks,
} from '../contracts/index.ts';
import type { ConsentQuery, DeliveryState, ProposalQuery } from '../contracts/index.ts';

/** Everything the page shows: clients, webhooks and the events a webhook may name. */
export async function loadIntegrations() {
  const [{ clients }, { webhooks }, { eventTypes }] = await Promise.all([
    call(listClients, {}),
    call(listWebhooks, {}),
    call(listEventTypes, {}),
  ]);
  return { clients, webhooks, eventTypes };
}

export type Integrations = Awaited<ReturnType<typeof loadIntegrations>>;

/**
 * Agent access as an administrator sees it. A connection names its member
 * by id only, so someone who may see the team gets the names from there;
 * for anyone else a connection is theirs or another member's.
 */
export async function loadAgentAccess(withNames: boolean) {
  const [access, team] = await Promise.all([
    call(getAgentAccess, {}),
    withNames ? call(getTeam, {}).catch(() => null) : null,
  ]);
  const names = new Map(
    (team?.members ?? []).map((member) => [member.id, member.name ?? member.email]),
  );
  return { access, names };
}

export type AgentAccessData = Awaited<ReturnType<typeof loadAgentAccess>>;

export const loadMyConnections = () => call(listMyAgentConnections, {});

export const loadMyDrafts = () => call(listMyAgentDrafts, {});

export const loadConsent = (query: ConsentQuery) => call(getAgentConsent, { query });

export const loadProposalOverview = () => call(getProposalOverview, {});

export type ProposalFilters = Omit<ProposalQuery, 'cursor'>;

export const loadProposals = (query: ProposalFilters) => call(listProposals, { query });

export const loadProposal = (proposalId: string) => call(getProposal, { params: { proposalId } });

export const loadProposalSettings = () => call(getProposalSettings, {});

export interface DeliveriesKey {
  webhookId: string;
  state: DeliveryState | null;
}

/** A webhook's newest deliveries, with the webhook itself for the page's heading. */
export async function loadDeliveries({ webhookId, state }: DeliveriesKey) {
  const [{ webhooks }, page] = await Promise.all([
    call(listWebhooks, {}),
    call(listDeliveries, {
      params: { webhookId },
      query: state === null ? {} : { state },
    }),
  ]);
  return { webhook: webhooks.find((webhook) => webhook.id === webhookId) ?? null, page };
}
