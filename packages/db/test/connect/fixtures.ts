// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the connect tests (migrations 0183 to 0186, and 0194), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator.

import { randomBytes, randomUUID } from 'node:crypto';

import type pg from 'pg';

import type { LoginRole } from '../../scripts/roles.ts';
import { withClient } from '../connect.ts';
import {
  addMember,
  asRoleIn,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

export const clientRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic client ${randomUUID()}`,
  permissions: ['grants.applications.read'],
  created_by: member,
  updated_by: member,
  ...change,
});

export const secretRow = (
  tenant: TestTenant,
  client: string,
  member: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  client_id: client,
  secret_hash: randomBytes(32),
  created_by: member,
  ...change,
});

export const tokenRow = (tenant: TestTenant, client: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  client_id: client,
  token_hash: randomBytes(32),
  ...change,
});

export const webhookRow = (
  tenant: TestTenant,
  client: string,
  member: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  client_id: client,
  url: `https://hooks.example.org/${randomUUID()}`,
  event_types: ['grants.decision_released.v1'],
  created_by: member,
  updated_by: member,
  ...change,
});

export const deliveryRow = (tenant: TestTenant, webhook: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  webhook_id: webhook,
  event_id: randomUUID(),
  event_type: 'grants.decision_released.v1',
  sequence: 1,
  ...change,
});

export const attemptRow = (tenant: TestTenant, delivery: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  delivery_id: delivery,
  number: 1,
  duration_ms: 120,
  http_status: 204,
  ...change,
});

export const agentSettingsRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  enabled: true,
  updated_by: member,
  ...change,
});

export const agentToolRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  tool: `synthetic_tool_${randomBytes(6).toString('hex')}`,
  updated_by: member,
  ...change,
});

export const agentClientRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic agent ${randomUUID()}`,
  redirect_uris: ['https://agent.example.org/callback'],
  created_by: member,
  updated_by: member,
  ...change,
});

export const connectionRow = (
  tenant: TestTenant,
  agentClient: string,
  member: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  agent_client_id: agentClient,
  membership_id: member,
  tools: ['grants_list_submissions'],
  ...change,
});

export const codeRow = (tenant: TestTenant, connection: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  connection_id: connection,
  code_hash: randomBytes(32),
  challenge: randomBytes(32).toString('base64url'),
  redirect_uri: 'https://agent.example.org/callback',
  ...change,
});

export const agentTokenRow = (tenant: TestTenant, connection: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  connection_id: connection,
  kind: 'access',
  token_hash: randomBytes(32),
  ...change,
});

export const callRow = (tenant: TestTenant, connection: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  connection_id: connection,
  tool: 'grants_list_submissions',
  status: 200,
  ...change,
});

export interface AgentParts {
  readonly member: string;
  readonly agentClient: string;
  readonly connection: string;
}

/** A member, an agent client and the member's connection through it. */
export async function addAgentParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<AgentParts> {
  const member = await addMember(client, tenant);
  const agentClient = await insertRow(
    client,
    'connect.agent_client',
    agentClientRow(tenant, member),
  );
  const connection = await insertRow(
    client,
    'connect.agent_connection',
    connectionRow(tenant, agentClient, member),
  );
  return { member, agentClient, connection };
}

/** A change an agent proposes, on a record that is not a person's unless the test says so. */
export const proposalRow = (tenant: TestTenant, parts: AgentParts, more: Row = {}): Row => ({
  tenant_id: tenant.id,
  connection_id: parts.connection,
  membership_id: parts.member,
  tool: 'grants_propose_submission_owner',
  record_id: randomUUID(),
  label: 'Synthetic group, Synthetic round',
  path: '/submissions/00000000-0000-4000-8000-000000000001',
  params: '{}',
  change: '{"ownerId":null}',
  was: '{"ownerId":"one"}',
  becomes: '{"ownerId":null}',
  agent_reason: 'A plainly synthetic reason.',
  ...more,
});

export interface ConnectParts {
  readonly member: string;
  readonly client: string;
  readonly webhook: string;
}

/** A member, a client of theirs and one webhook for it. */
export async function addConnectParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<ConnectParts> {
  const member = await addMember(client, tenant);
  const apiClient = await insertRow(client, 'connect.api_client', clientRow(tenant, member));
  const webhook = await insertRow(client, 'connect.webhook', webhookRow(tenant, apiClient, member));
  return { member, client: apiClient, webhook };
}

/** The SQLSTATE of inserting `row` into `table` as `role`, always undone, or ok. */
export function insertOutcome(
  role: LoginRole,
  tenant: TestTenant,
  table: string,
  row: Row,
): Promise<string> {
  return asRoleIn(role, tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });
}

/** Runs `work` with one trigger of a connect table off, so a test can add a row in the past. */
export async function withTriggerOff<T>(
  table: string,
  trigger: string,
  work: () => Promise<T>,
): Promise<T> {
  const set = (state: 'DISABLE' | 'ENABLE') =>
    withClient('migrator', (client) =>
      client.query(
        `ALTER TABLE ${client.escapeIdentifier('connect')}.${client.escapeIdentifier(table)}
           ${state} TRIGGER ${client.escapeIdentifier(trigger)}`,
      ),
    );
  await set('DISABLE');
  try {
    return await work();
  } finally {
    await set('ENABLE');
  }
}
