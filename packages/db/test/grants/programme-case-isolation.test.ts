// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0286: a programme's case. Each tenant sees and changes only its
// own cases, a case links only to a request of its own workflow and step,
// and a case is never deleted.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addMember, asMigratorIn, createTestTenant } from '../tenants.ts';
import { addProgramme } from './fixtures.ts';

describe('the programme case table', { timeout: 60_000 }, () => {
  it("keeps each tenant's cases from every other tenant", async () => {
    await expectCrossTenantDenial('grants.programme_case', async (client, owner) => {
      const member = await addMember(client, owner, ['programme_manager']);
      return {
        tenant_id: owner.id,
        programme_id: await addProgramme(client, owner),
        need: 'Halls are closing.',
        budget_minor: 100,
        created_by: member,
        updated_by: member,
      };
    });
  });

  it('refuses a second case for a programme and hidden characters in the words', async () => {
    const tenant = await createTestTenant();
    const insert = (need: string, twice = false) =>
      asMigratorIn(tenant.id, async (client) => {
        const member = await addMember(client, tenant, ['programme_manager']);
        const programme = await addProgramme(client, tenant);
        const add = () =>
          client.query(
            `INSERT INTO grants.programme_case (tenant_id, programme_id, need, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $4)`,
            [tenant.id, programme, need, member],
          );
        await add();
        if (twice) await add();
      });
    await expect(insert('Fine.', true)).rejects.toThrow(/programme_case_tenant_id_programme_id/);
    await expect(insert(`Hidden${String.fromCodePoint(0x200b)}`)).rejects.toThrow(
      /programme_case_need_text/,
    );
  });
});
