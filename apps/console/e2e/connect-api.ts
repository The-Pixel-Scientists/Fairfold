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
];
/** Someone who may connect an agent and see nothing else of Integrations. */
export const member = ['connect.agents.authorise'];

const tools = [
  { name: LIST, title: 'List submissions', module: 'grants', carries: 'internal' },
  { name: READ, title: 'Read a submission', module: 'grants', carries: 'personal' },
];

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
          lastUsedAt: null,
          revokedAt: null,
          createdAt: STAMP,
          updatedAt: STAMP,
          secrets: [],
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
      tools: tools.map(({ name, title }) => ({ name, title })),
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
      ],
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
