// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every connect table (architecture rule 2), and
// each composite foreign key refusing another tenant's member, client,
// webhook or delivery.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';
import {
  addAgentParts,
  addConnectParts,
  agentClientRow,
  agentSettingsRow,
  agentTokenRow,
  agentToolRow,
  attemptRow,
  callRow,
  codeRow,
  connectionRow,
  clientRow,
  deliveryRow,
  insertOutcome,
  proposalRow,
  secretRow,
  tokenRow,
  webhookRow,
  withTriggerOff,
  type ConnectParts,
} from './fixtures.ts';

const newClient = async (client: pg.ClientBase, tenant: TestTenant) => {
  const member = await addMember(client, tenant);
  return { member, id: await insertRow(client, 'connect.api_client', clientRow(tenant, member)) };
};

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'connect.api_client': async (client, tenant) =>
    clientRow(tenant, await addMember(client, tenant)),
  'connect.api_client_secret': async (client, tenant) => {
    const made = await newClient(client, tenant);
    return secretRow(tenant, made.id, made.member);
  },
  'connect.webhook': async (client, tenant) => {
    const made = await newClient(client, tenant);
    return webhookRow(tenant, made.id, made.member);
  },
  'connect.webhook_attempt': async (client, tenant) => {
    const parts = await addConnectParts(client, tenant);
    return attemptRow(
      tenant,
      await insertRow(client, 'connect.webhook_delivery', deliveryRow(tenant, parts.webhook)),
    );
  },
  'connect.agent_settings': async (client, tenant) =>
    agentSettingsRow(tenant, await addMember(client, tenant)),
  'connect.agent_tool': async (client, tenant) =>
    agentToolRow(tenant, await addMember(client, tenant)),
  'connect.agent_client': async (client, tenant) =>
    agentClientRow(tenant, await addMember(client, tenant)),
  'connect.agent_connection': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return connectionRow(
      tenant,
      await insertRow(client, 'connect.agent_client', agentClientRow(tenant, member)),
      member,
    );
  },
  'connect.agent_call': async (client, tenant) =>
    callRow(tenant, (await addAgentParts(client, tenant)).connection),
};

describe('connect cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );

  // Run out, so that the roles that delete only what has run out may delete
  // their own tenant's.
  it('connect.api_token', () =>
    withTriggerOff('api_token', 'set_token_times', () =>
      expectCrossTenantDenial('connect.api_token', async (client, tenant) =>
        tokenRow(tenant, (await newClient(client, tenant)).id, {
          expires_at: new Date(Date.now() - 60_000),
        }),
      ),
    ));

  it('connect.agent_code', () =>
    withTriggerOff('agent_code', 'set_code_times', () =>
      expectCrossTenantDenial('connect.agent_code', async (client, tenant) =>
        codeRow(tenant, (await addAgentParts(client, tenant)).connection, {
          expires_at: new Date(Date.now() - 60_000),
        }),
      ),
    ));

  it('connect.agent_token', () =>
    withTriggerOff('agent_token', 'set_agent_token_times', () =>
      expectCrossTenantDenial('connect.agent_token', async (client, tenant) =>
        agentTokenRow(tenant, (await addAgentParts(client, tenant)).connection, {
          expires_at: new Date(Date.now() - 60_000),
        }),
      ),
    ));

  // A waiting draft's settle trigger stamps settled_at on any update, so the
  // denial test's update of state to itself runs with it off.
  it('connect.agent_draft', () =>
    withTriggerOff('agent_draft', 'check_agent_draft', () =>
      expectCrossTenantDenial('connect.agent_draft', async (client, tenant) => {
        const parts = await addAgentParts(client, tenant);
        return {
          tenant_id: tenant.id,
          connection_id: parts.connection,
          membership_id: parts.member,
          kind: 'note',
          title: 'Synthetic draft',
          body: 'A plainly synthetic draft.',
        };
      }),
    ));

  // A waiting change is settled by any update of its state, so the same goes here.
  it('connect.agent_proposal', () =>
    withTriggerOff('agent_proposal', 'check_agent_proposal', () =>
      expectCrossTenantDenial('connect.agent_proposal', async (client, tenant) =>
        proposalRow(tenant, await addAgentParts(client, tenant), {
          expires_at: new Date(Date.now() + 86_400_000),
        }),
      ),
    ));

  it('connect.webhook_delivery', () =>
    withTriggerOff('webhook_delivery', 'set_created_at', () =>
      expectCrossTenantDenial('connect.webhook_delivery', async (client, tenant) =>
        deliveryRow(tenant, (await addConnectParts(client, tenant)).webhook, {
          created_at: new Date(Date.now() - 31 * 86_400_000),
        }),
      ),
    ));
});

describe('connect foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: ConnectParts & { delivery: string };
  let other: ConnectParts & { delivery: string };

  beforeAll(async () => {
    const add = (tenant: TestTenant) =>
      asMigratorIn(tenant.id, async (client) => {
        const parts = await addConnectParts(client, tenant);
        return {
          ...parts,
          delivery: await insertRow(
            client,
            'connect.webhook_delivery',
            deliveryRow(tenant, parts.webhook),
          ),
        };
      });
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  }, 60_000);

  const asMigrator = (table: string, row: Readonly<Record<string, unknown>>) =>
    insertOutcome('migrator', a, table, row);

  it("refuse another tenant's member, client, webhook and delivery", async () => {
    expect(await asMigrator('connect.api_client', clientRow(a, other.member))).toBe('23503');
    expect(
      await asMigrator('connect.api_client_secret', secretRow(a, other.client, own.member)),
    ).toBe('23503');
    expect(await asMigrator('connect.api_token', tokenRow(a, other.client))).toBe('23503');
    expect(await asMigrator('connect.webhook', webhookRow(a, other.client, own.member))).toBe(
      '23503',
    );
    expect(await asMigrator('connect.webhook', webhookRow(a, own.client, other.member))).toBe(
      '23503',
    );
    expect(await asMigrator('connect.webhook_delivery', deliveryRow(a, other.webhook))).toBe(
      '23503',
    );
    expect(
      await asMigrator(
        'connect.webhook_delivery',
        deliveryRow(a, own.webhook, { resent_from: other.delivery }),
      ),
    ).toBe('23503');
    expect(await asMigrator('connect.webhook_attempt', attemptRow(a, other.delivery))).toBe(
      '23503',
    );
  });
});
