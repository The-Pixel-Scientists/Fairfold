// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0215: an award's agreement, its conditions, its variations and
// its closeout. Each tenant sees and changes only its own rows.

import type pg from 'pg';
import { describe, it } from 'vitest';

import { addSessionMember, committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { asMigratorIn, insertRow, type TestTenant } from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';

const VARIATION = { key: 'grants.variation', step: 'approve_variation' } as const;

/**
 * A request for a variation's approval in `tenant`, with its stored workflow,
 * made and committed by a member with a live session, as the server makes it.
 */
async function aVariationRequest(tenant: TestTenant): Promise<string> {
  const staff = await asMigratorIn(tenant.id, (client) => addSessionMember(client, tenant));
  return committedAs(tenant.id, staff, (client) => askForApproval(client, tenant, staff.id));
}

async function askForApproval(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
): Promise<string> {
  const stored = await client.query<{ id: string }>(
    `SELECT v.id FROM app.workflow_definition d
       JOIN app.workflow_definition_version v ON v.definition_id = d.id
      WHERE d.key = $1`,
    [VARIATION.key],
  );
  const version = stored.rows[0]?.id ?? (await storeWorkflow(client, tenant, member));
  return insertRow(client, 'app.approval_request', {
    tenant_id: tenant.id,
    definition_version_id: version,
    step_id: VARIATION.step,
    requested_by: member,
  });
}

/** The variation workflow with one approval step, as the server stores the shipped one. */
async function storeWorkflow(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
): Promise<string> {
  const permission = 'grants.variations.approve';
  const definition = await insertRow(client, 'app.workflow_definition', {
    tenant_id: tenant.id,
    key: VARIATION.key,
    created_by: member,
  });
  return insertRow(client, 'app.workflow_definition_version', {
    tenant_id: tenant.id,
    definition_id: definition,
    version: 1,
    document: {
      key: VARIATION.key,
      version: 1,
      sensitiveRead: false,
      states: [
        { id: 'waiting', label: 'Waiting' },
        { id: 'approved', label: 'Approved', terminal: true },
      ],
      initial: 'waiting',
      transitions: [
        { from: 'waiting', to: 'approved', label: 'Approve', permission, approval: VARIATION.step },
      ],
      approvalSteps: [
        {
          id: VARIATION.step,
          label: 'Approve',
          approveLabel: 'Approve',
          rejectLabel: 'Reject',
          permission,
          approvers: 1,
          movesMoney: true,
        },
      ],
    },
    created_by: member,
  });
}

describe('the post-award grants tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's agreements from every other tenant", async () => {
    await expectCrossTenantDenial('grants.agreement', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        terms: 'Spend the grant on the project.',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it("keeps each tenant's award conditions from every other tenant", async () => {
    await expectCrossTenantDenial('grants.award_condition', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        title: 'A signed mandate',
        position: 1 + Math.floor(Math.random() * 1_000_000),
        created_by: parts.member,
      };
    });
  });

  it("keeps each tenant's variations from every other tenant", async () => {
    await expectCrossTenantDenial('grants.variation', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        reason: 'The project grew.',
        award_before_minor: 1_000_000,
        award_after_minor: 1_200_000,
        payments: JSON.stringify([]),
        approval_request_id: await aVariationRequest(owner),
        created_by: parts.member,
      };
    });
  });

  it("keeps each tenant's closeouts from every other tenant", async () => {
    await expectCrossTenantDenial('grants.closeout', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        award_minor: 1_000_000,
        paid_minor: 1_000_000,
        released_minor: 0,
        underspend_minor: 0,
        closed_by: parts.member,
      };
    });
  });
});
