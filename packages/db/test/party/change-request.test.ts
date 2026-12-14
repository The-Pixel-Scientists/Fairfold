// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0284: organisation change requests. Each tenant sees only its
// own, one ask waits per organisation at a time, and nothing proposed is
// written for an erased organisation.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addErasureRequest, erase, rowsOf } from '../erasure/fixtures.ts';
import { addMember, asMigratorIn, createTestTenant } from '../tenants.ts';
import { addOrganisation } from './fixtures.ts';

const proposed = JSON.stringify({ name: 'Eastmere Garden Trust' });

describe('the organisation change request table', { timeout: 60_000 }, () => {
  it("keeps each tenant's asks from every other tenant", async () => {
    await expectCrossTenantDenial('party.organisation_change_request', async (client, owner) => ({
      tenant_id: owner.id,
      organisation_id: await addOrganisation(client, owner),
      proposed,
      changed_fields: ['organisation.name'],
      requested_by: await addMember(client, owner, ['applicant']),
    }));
  });

  it('lets one ask wait per organisation', async () => {
    const tenant = await createTestTenant();
    await expect(
      asMigratorIn(tenant.id, async (client) => {
        const organisation = await addOrganisation(client, tenant);
        const member = await addMember(client, tenant, ['applicant']);
        for (let ask = 0; ask < 2; ask += 1) {
          await client.query(
            `INSERT INTO party.organisation_change_request
               (tenant_id, organisation_id, proposed, changed_fields, requested_by)
             VALUES ($1, $2, $3, ARRAY['organisation.name'], $4)`,
            [tenant.id, organisation, proposed, member],
          );
        }
      }),
    ).rejects.toThrow(/organisation_change_request_pending/);
  });

  it('clears what was proposed when the organisation is erased, and refuses it again', async () => {
    const tenant = await createTestTenant();
    const { organisation, request, member } = await asMigratorIn(tenant.id, async (client) => {
      const organisation = await addOrganisation(client, tenant);
      const member = await addMember(client, tenant, ['applicant']);
      await client.query(
        `INSERT INTO party.organisation_change_request
           (tenant_id, organisation_id, proposed, changed_fields, requested_by)
         VALUES ($1, $2, $3, ARRAY['organisation.name'], $4)`,
        [tenant.id, organisation, proposed, member],
      );
      const staff = await addMember(client, tenant);
      const request = await addErasureRequest(client, tenant, staff, organisation);
      return { organisation, request, member };
    });

    expect((await erase(tenant, organisation, request)).code).toBeUndefined();

    const [row] = await rowsOf(
      tenant,
      'party.organisation_change_request',
      'organisation_id',
      organisation,
    );
    expect(row?.['proposed']).toBeNull();
    expect(row?.['changed_fields']).toEqual(['organisation.name']);
    await expect(
      asMigratorIn(tenant.id, (client) =>
        client.query(
          `INSERT INTO party.organisation_change_request
             (tenant_id, organisation_id, proposed, changed_fields, requested_by, state, decided_at)
           VALUES ($1, $2, $3, ARRAY['organisation.name'], $4, 'withdrawn', now())`,
          [tenant.id, organisation, proposed, member],
        ),
      ),
    ).rejects.toThrow(/erased/);
  });
});
