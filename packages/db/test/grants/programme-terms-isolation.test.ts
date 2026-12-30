// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0592: a programme's standard agreement terms. Each tenant sees and
// changes only its own, a programme has one set, and they are never deleted.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addMember, asMigratorIn, createTestTenant } from '../tenants.ts';
import { addProgramme } from './fixtures.ts';

describe('the standard terms table', { timeout: 60_000 }, () => {
  it("keeps each tenant's terms from every other tenant", async () => {
    await expectCrossTenantDenial('grants.programme_terms', async (client, owner) => {
      const member = await addMember(client, owner, ['programme_manager']);
      return {
        tenant_id: owner.id,
        programme_id: await addProgramme(client, owner),
        terms: 'Spend the grant on what you applied for.',
        created_by: member,
        updated_by: member,
      };
    });
  });

  it('refuses a second set for a programme, and terms that are too long', async () => {
    const tenant = await createTestTenant();
    const insert = (terms: string, twice = false) =>
      asMigratorIn(tenant.id, async (client) => {
        const member = await addMember(client, tenant, ['programme_manager']);
        const programme = await addProgramme(client, tenant);
        const add = () =>
          client.query(
            `INSERT INTO grants.programme_terms
               (tenant_id, programme_id, terms, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $4)`,
            [tenant.id, programme, terms, member],
          );
        await add();
        if (twice) await add();
      });
    await expect(insert('Fine.', true)).rejects.toThrow(/programme_terms_tenant_id_programme_id/);
    await expect(insert('a'.repeat(20_001))).rejects.toThrow(/programme_terms_terms_length/);
  });
});
