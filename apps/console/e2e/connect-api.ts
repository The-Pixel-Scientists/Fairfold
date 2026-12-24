// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stands in for the API for the connect specs: a funder with the
// Integrations tool on, one API client with a webhook that has failed once,
// agent access switched on with one registered agent, and one member's
// connection to it. Answers are plain JSON in the shape of the contracts in
// modules/connect/src/contracts.

import type { Page } from '@playwright/test';

import { consoleSession, stubApi } from './auth-api.ts';
import type { Reply, SentRequest } from './auth-api.ts';

const ok = (body: unknown): Reply => ({ status: 200, body });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const webhookId = uuid(2);
export const agentId = uuid(10);
const STAMP = '2026-11-01T09:00:00.000Z';
const LIST = 'grants_list_submissions';
const READ = 'grants_read_submission';

export const returnAddress = 'https://agent.example/callback';

/** Someone who looks after Integrations, and may connect an agent of their own. */
export const administrator = [
  'connect.clients.read',
  'connect.clients.manage',
  'connect.agents.authorise',
  'connect.proposals.decide',
];
/** Someone who may connect an agent and see nothing else of Integrations. */
export const member = ['connect.agents.authorise'];

const tools = [
  { name: LIST, title: 'List submissions', module: 'grants', carries: 'internal', does: 'reads' },
  { name: READ, title: 'Read a submission', module: 'grants', carries: 'personal', does: 'reads' },
  {
    name: 'party_propose_organisation_details',
    title: "Change an organisation's details",
    module: 'party',
    carries: 'personal',
    does: 'proposes',
  },
];

const proposal = (n: number, change: object = {}) => ({
  id: uuid(40 + n),
  tool: 'party_propose_organisation_details',
  title: "Change an organisation's details",
  label: `Synthetic organisation ${String(n)}`,
  reason: 'Their last report gives a new web address.',
  agent: { id: agentId, name: 'Synthetic assistant' },
  member: { id: uuid(12), name: 'Synthetic Member' },
  mine: n === 1,
  state: 'waiting',
  createdAt: STAMP,
  expiresAt: '2099-01-30T09:00:00.000Z',
  settledAt: null,
  settledBy: null,
  ...change,
});

/** A change to decide on, one whose record has moved on, and one already made. */
export const proposalIds = { waiting: uuid(41), moved: uuid(42), made: uuid(43) };

const settled = {
  state: 'made',
  settledAt: STAMP,
  settledBy: { id: uuid(14), name: 'Synthetic Manager' },
};

const proposalDetail = (n: number, now: string | null, change: object = {}) => ({
  ...proposal(n, change),
  path: `/crm/organisations/${uuid(50)}`,
  rows: [
    {
      field: 'website',
      label: 'Website',
      was: 'https://www.a-rather-long-synthetic-address.example/about-us',
      becomes: 'https://www.another-rather-long-synthetic-address.example/',
      now: now === null ? null : { value: now },
    },
    { field: 'phone', label: 'Phone', was: null, becomes: '01632 960001', now: null },
  ],
  blocked: null,
  canDecline: true,
  canWithdraw: n === 1,
  note: null,
});

const connection = {
  id: uuid(11),
  client: { id: agentId, name: 'Synthetic assistant' },
  membershipId: uuid(12),
  mine: true,
  tools: [LIST, READ],
  ceiling: 'personal',
  createdAt: STAMP,
  lastUsedAt: STAMP,
  expiresAt: '2099-01-30T09:00:00.000Z',
  revokedAt: null,
  revokeReason: null,
};

const webhook = {
  id: webhookId,
  clientId: uuid(1),
  url: 'https://hooks.example.org/fairfold',
  eventTypes: ['grants.decision_released.v1'],
  status: 'active',
  secretRotatedAt: STAMP,
  disabledAt: null,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const delivery = (n: number, state: string, code: string | null, httpStatus: number | null) => ({
  id: uuid(20 + n),
  eventId: uuid(30 + n),
  eventType: 'grants.decision_released.v1',
  sequence: n,
  state,
  code,
  nextAttemptAt: state === 'pending' ? '2026-11-01T09:05:00.000Z' : null,
  createdAt: STAMP,
  attempts:
    state === 'skipped'
      ? []
      : [
          {
            number: 1,
            at: STAMP,
            httpStatus,
            durationMs: 120,
            code: state === 'delivered' ? null : code,
          },
        ],
});

/** What an agent puts in the address of the page where a member approves it. */
export const consentQuery = new URLSearchParams({
  response_type: 'code',
  client_id: agentId,
  redirect_uri: returnAddress,
  code_challenge: 'A'.repeat(43),
  code_challenge_method: 'S256',
  state: 'synthetic-state',
  scope: `${LIST} ${READ} personal`,
}).toString();

export async function stubConnect(
  page: Page,
  { permissions = administrator }: { permissions?: string[] } = {},
): Promise<SentRequest[]> {
  return stubApi(page, {
    'GET /auth/session': ok(consoleSession({ permissions, modules: ['grants', 'connect'] })),
    'GET /console/api-clients': ok({
      clients: [
        {
          id: webhook.clientId,
          name: 'Synthetic finance system',
          permissions: ['grants.applications.read'],
          ceiling: 'internal',
          requestsPerMinute: 120,
          changesApproved: null,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: STAMP,
          updatedAt: STAMP,
          secrets: [],
        },
        {
          id: uuid(3),
          name: 'Synthetic events system',
          permissions: ['engage.mailings.read', 'engage.events.manage'],
          ceiling: 'personal',
          requestsPerMinute: 60,
          changesApproved: {
            membershipId: uuid(12),
            name: 'Synthetic Member',
            at: STAMP,
            active: false,
          },
          lastUsedAt: STAMP,
          revokedAt: null,
          createdAt: STAMP,
          updatedAt: STAMP,
          secrets: [
            {
              id: uuid(4),
              createdAt: STAMP,
              expiresAt: '2099-01-30T09:00:00.000Z',
              revokedAt: null,
            },
          ],
        },
      ],
    }),
    'GET /console/webhooks': ok({ webhooks: [webhook] }),
    'GET /console/webhook-event-types': ok({
      eventTypes: [{ name: 'grants.decision_released.v1', read: 'grants.applications.read' }],
    }),
    'GET /console/agent-access': ok({
      enabled: true,
      endpoint: 'https://console.example.org/api/mcp/northfield',
      tools: [
        { ...tools[0], enabled: true, personal: false },
        { ...tools[1], enabled: true, personal: true },
        { ...tools[2], enabled: false, personal: false },
      ],
      clients: [
        {
          id: agentId,
          name: 'Synthetic assistant',
          redirectUris: [returnAddress, 'http://localhost:8123/callback'],
          callsPerHour: 200,
          removedAt: null,
          createdAt: STAMP,
        },
      ],
      connections: [
        connection,
        { ...connection, id: uuid(13), mine: false, revokedAt: STAMP, revokeReason: 'access_lost' },
      ],
    }),
    'GET /console/my-agent-connections': ok({
      connections: [connection],
      tools: tools.map(({ name, title, does }) => ({ name, title, does })),
    }),
    'GET /console/my-agent-drafts': ok({
      drafts: [
        {
          id: uuid(21),
          kind: 'summary',
          title: 'Summary of a synthetic application',
          body: 'A synthetic summary, in two lines.\nThe second line.',
          recordId: null,
          agent: { id: agentId, name: 'Synthetic assistant' },
          connectionId: connection.id,
          state: 'waiting',
          createdAt: STAMP,
          settledAt: null,
        },
        {
          id: uuid(22),
          kind: 'email',
          title: 'Reply to a synthetic applicant',
          body: 'A synthetic email.',
          recordId: null,
          agent: { id: agentId, name: 'Synthetic assistant' },
          connectionId: connection.id,
          state: 'used',
          createdAt: STAMP,
          settledAt: STAMP,
        },
      ],
    }),
    'GET /console/agent-consent': ok({
      client: { id: agentId, name: 'Synthetic assistant' },
      issuer: 'https://console.example.org/api/mcp/northfield',
      tools: [
        { ...tools[0], personal: false },
        { ...tools[1], personal: true },
        { ...tools[2], personal: true },
      ],
    }),
    'GET /console/agent-proposals/overview': ok({
      waiting: 2,
      endingSoon: 0,
      oldestWaitingAt: STAMP,
      medianHours: 9,
      months: Array.from({ length: 12 }, (_, month) => ({
        month: `2026-${String(month + 1).padStart(2, '0')}`,
        proposed: month,
        made: Math.floor(month / 2),
        declined: Math.floor(month / 4),
        dropped: 0,
      })),
      agents: [{ id: agentId, name: 'Synthetic assistant', proposed: 66, made: 30, declined: 15 }],
    }),
    'GET /console/agent-proposals': ok({
      proposals: [proposal(1), proposal(2)],
      total: 2,
      nextCursor: null,
      tools: [{ name: tools[2]?.name, title: tools[2]?.title }],
    }),
    [`GET /console/agent-proposals/${proposalIds.waiting}`]: ok(proposalDetail(1, null)),
    [`GET /console/agent-proposals/${proposalIds.moved}`]: ok({
      ...proposalDetail(2, 'https://www.a-third-synthetic-address.example/'),
      blocked: 'changed',
    }),
    [`GET /console/agent-proposals/${proposalIds.made}`]: ok({
      ...proposalDetail(3, null, settled),
      blocked: 'settled',
      canDecline: false,
      note: 'Checked against the letter.',
    }),
    [`POST /console/agent-proposals/${proposalIds.waiting}/decision`]: ok({
      ...proposalDetail(1, null, settled),
      blocked: 'settled',
      canDecline: false,
      canWithdraw: false,
    }),
    'GET /console/agent-proposal-settings': ok({
      proposalDays: 14,
      secondPerson: false,
      keepDays: 365,
    }),
    [`GET /console/webhooks/${webhookId}/deliveries`]: ok({
      deliveries: [
        delivery(1, 'pending', 'timeout', null),
        delivery(2, 'failed', 'http_error', 500),
        delivery(3, 'delivered', null, 204),
        delivery(4, 'skipped', 'permission_lost', null),
      ],
      nextCursor: null,
    }),
  });
}
