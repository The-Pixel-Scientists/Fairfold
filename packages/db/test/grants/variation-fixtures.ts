// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A request for a variation's approval, with its stored workflow, for the
// tests of what a variation keeps.

import type pg from 'pg';

import { addSessionMember, committedAs } from '../app/workflow-fixtures.ts';
import { asMigratorIn, insertRow, type TestTenant } from '../tenants.ts';

const VARIATION = { key: 'grants.variation', step: 'approve_variation' } as const;

/**
 * A request for a variation's approval in `tenant`, with its stored workflow,
 * made and committed by a member with a live session, as the server makes it.
 */
export async function aVariationRequest(tenant: TestTenant): Promise<string> {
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
