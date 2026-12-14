// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0215: an award's agreement, its conditions, its variations and
// its closeout. Each tenant sees and changes only its own rows. Migration
// 0304: what kind a variation is, and money paid back. A move keeps the
// award, a writeback lowers it, and neither changes once asked for; a
// repayment keeps what was recorded and is voided once, by a member.

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { addSessionMember, committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type TestTenant,
} from '../tenants.ts';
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

describe('the kind of a variation', { timeout: 60_000 }, () => {
  it('keeps the award for a move, lowers it for a writeback, and stays as asked', async () => {
    const tenant = await createTestTenant();
    const request = await aVariationRequest(tenant);
    const second = await aVariationRequest(tenant);
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const row = (change: Record<string, unknown>) => ({
        tenant_id: tenant.id,
        application_id: id,
        reason: 'The grantee asked.',
        award_before_minor: 1_000_000,
        award_after_minor: 1_000_000,
        payments: JSON.stringify([]),
        approval_request_id: request,
        created_by: parts.member,
        ...change,
      });
      const attempt = (change: Record<string, unknown>) => {
        const statement = insertStatement(client, 'grants.variation', row(change));
        return outcome(client, statement.text, statement.values);
      };
      expect(await attempt({ kind: 'move', award_after_minor: 900_000 })).toBe('23514');
      expect(await attempt({ kind: 'writeback' })).toBe('23514');
      expect(await attempt({ kind: 'writeback', award_after_minor: 1_100_000 })).toBe('23514');
      expect(await attempt({ kind: 'refund' })).toBe('23514');
      expect(await attempt({ kind: 'move' })).toBe('ok');
      expect(await attempt({ kind: 'writeback', award_after_minor: 900_000 })).toBe('ok');

      const variation = await insertRow(
        client,
        'grants.variation',
        row({ kind: 'move', approval_request_id: second }),
      );
      expect(
        await outcome(client, `UPDATE grants.variation SET kind = 'change' WHERE id = $1`, [
          variation,
        ]),
      ).toBe('23514');
    });
  });
});

describe('money paid back on an award', { timeout: 60_000 }, () => {
  it("keeps each tenant's repayments from every other tenant", async () => {
    await expectCrossTenantDenial('grants.repayment', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        amount_minor: 25_000,
        received_on: '2027-03-31',
        created_by: parts.member,
      };
    });
  });

  it('keeps what was recorded, and is voided once with who and when', async () => {
    const tenant = await createTestTenant();
    await asMigratorIn(tenant.id, async (client) => {
      const { id, parts } = await addApplication(client, tenant);
      const row = {
        tenant_id: tenant.id,
        application_id: id,
        amount_minor: 25_000,
        received_on: '2027-03-31',
        created_by: parts.member,
      };
      const attempt = (change: Record<string, unknown>) => {
        const statement = insertStatement(client, 'grants.repayment', { ...row, ...change });
        return outcome(client, statement.text, statement.values);
      };
      expect(await attempt({ amount_minor: 0 })).toBe('23514');
      expect(await attempt({ reference: '=SUM(A1)' })).toBe('23514');
      expect(await attempt({ received_on: '1999-12-31' })).toBe('23514');
      expect(await attempt({ note: 'Returned' + String.fromCharCode(0x200b) })).toBe('23514');
      expect(await attempt({ status: 'voided' })).toBe('23514');

      const repayment = await insertRow(client, 'grants.repayment', {
        ...row,
        reference: 'BACS 0331',
      });
      expect(
        await outcome(client, 'UPDATE grants.repayment SET amount_minor = 1 WHERE id = $1', [
          repayment,
        ]),
      ).toBe('23514');
      expect(
        await outcome(client, `UPDATE grants.repayment SET status = 'voided' WHERE id = $1`, [
          repayment,
        ]),
      ).toBe('23514');
      await client.query(
        `UPDATE grants.repayment SET status = 'voided', voided_by = $2 WHERE id = $1`,
        [repayment, parts.member],
      );
      const { rows } = await client.query<{ voided_at: Date | null }>(
        'SELECT voided_at FROM grants.repayment WHERE id = $1',
        [repayment],
      );
      expect(rows[0]?.voided_at).toBeInstanceOf(Date);
      expect(
        await outcome(
          client,
          `UPDATE grants.repayment SET status = 'recorded', voided_by = NULL WHERE id = $1`,
          [repayment],
        ),
      ).toBe('23514');
    });
  });
});
