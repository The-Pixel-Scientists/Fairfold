// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0280: the risk register. Each tenant sees and changes only its
// own risks and their reviews.

import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication } from './application-fixtures.ts';

describe('the risk register tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's risks from every other tenant", async () => {
    await expectCrossTenantDenial('grants.risk', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        application_id: id,
        category: 'delivery',
        title: 'Lead partner withdraws',
        created_by: parts.member,
        updated_by: parts.member,
      };
    });
  });

  it("keeps each tenant's risk reviews from every other tenant", async () => {
    await expectCrossTenantDenial('grants.risk_review', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      const risk = await client.query<{ id: string }>(
        `INSERT INTO grants.risk (tenant_id, application_id, category, title, created_by, updated_by)
         VALUES ($1, $2, 'delivery', 'Lead partner withdraws', $3, $3) RETURNING id`,
        [owner.id, id, parts.member],
      );
      return {
        tenant_id: owner.id,
        risk_id: risk.rows[0]?.id,
        likelihood: 3,
        impact: 3,
        status: 'open',
        reviewed_by: parts.member,
      };
    });
  });
});
