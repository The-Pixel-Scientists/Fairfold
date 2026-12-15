// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0287: who may enter a round. Each tenant sees and changes only
// its own entry rules and invitations, and a round never feeds itself.

import { describe, expect, it } from 'vitest';

import { addOrganisation } from '../party/fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addMember, asMigratorIn, createTestTenant } from '../tenants.ts';
import { addRound } from './fixtures.ts';

describe('the round entry tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's entry rules from every other tenant", async () => {
    await expectCrossTenantDenial('grants.round_entry', async (client, owner) => {
      const member = await addMember(client, owner, ['programme_manager']);
      return {
        tenant_id: owner.id,
        round_id: await addRound(client, owner),
        access: 'invited',
        created_by: member,
        updated_by: member,
      };
    });
  });

  it("keeps each tenant's invitations from every other tenant", async () => {
    await expectCrossTenantDenial('grants.round_invitation', async (client, owner) => ({
      tenant_id: owner.id,
      round_id: await addRound(client, owner),
      organisation_id: await addOrganisation(client, owner),
      invited_by: await addMember(client, owner, ['programme_manager']),
    }));
  });

  it('refuses a round that feeds itself', async () => {
    const tenant = await createTestTenant();
    await expect(
      asMigratorIn(tenant.id, async (client) => {
        const member = await addMember(client, tenant, ['programme_manager']);
        const round = await addRound(client, tenant);
        await client.query(
          `INSERT INTO grants.round_entry (tenant_id, round_id, interest_round_id, created_by, updated_by)
           VALUES ($1, $2, $2, $3, $3)`,
          [tenant.id, round, member],
        );
      }),
    ).rejects.toThrow(/round_entry_not_itself/);
  });
});
