// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0283: partners on applications. Each tenant sees and changes
// only its own partners, and an erased person never becomes one.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { asMigratorIn, createTestTenant } from '../tenants.ts';
import { addApplication } from './application-fixtures.ts';

describe('the partner table', { timeout: 60_000 }, () => {
  it("keeps each tenant's partners from every other tenant", async () => {
    await expectCrossTenantDenial('grants.application_partner', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        organisation_id: parts.organisation,
        role: 'delivery_partner',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it('refuses a partner with neither an organisation nor a person', async () => {
    const tenant = await createTestTenant();
    await expect(
      asMigratorIn(tenant.id, async (client) => {
        const { id, parts } = await addApplication(client, tenant);
        await client.query(
          `INSERT INTO grants.application_partner
             (tenant_id, application_id, role, created_by, updated_by)
           VALUES ($1, $2, 'adviser', $3, $3)`,
          [tenant.id, id, parts.member],
        );
      }),
    ).rejects.toThrow(/application_partner_party/);
  });
});
