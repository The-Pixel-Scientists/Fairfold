// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0260: a grant's lifecycle statuses and staff roles. Each tenant
// sees and changes only its own.

import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication } from './application-fixtures.ts';

describe('the grant lifecycle tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's grant statuses from every other tenant", async () => {
    await expectCrossTenantDenial('grants.grant_status', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        status: 'awarded',
        effective_on: '2027-01-01',
        recorded_by: parts.member,
      };
    });
  });

  it("keeps each tenant's grant roles from every other tenant", async () => {
    await expectCrossTenantDenial('grants.grant_role', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        role: 'case_officer',
        membership_id: parts.member,
        starts_on: '2027-01-01',
        created_by: parts.member,
      };
    });
  });
});
