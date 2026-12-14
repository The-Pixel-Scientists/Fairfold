// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0282: audit samples. Each tenant sees only its own samples and
// the grants picked for them.

import { describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication } from './application-fixtures.ts';

describe('the audit sample tables', { timeout: 60_000 }, () => {
  it("keeps each tenant's audit samples from every other tenant", async () => {
    await expectCrossTenantDenial('grants.audit_sample', async (client, owner) => {
      const { parts } = await addApplication(client, owner);
      return {
        tenant_id: owner.id,
        title: 'Year-end audit',
        rules: '{}',
        method: 'sha256_rank_v1',
        seed: 'fair-draw',
        requested: 5,
        population: 12,
        drawn_by: parts.member,
      };
    });
  });

  it("keeps each tenant's audited grants from every other tenant", async () => {
    await expectCrossTenantDenial('grants.audit_sample_grant', async (client, owner) => {
      const { id, parts } = await addApplication(client, owner);
      const sample = await client.query<{ id: string }>(
        `INSERT INTO grants.audit_sample (tenant_id, title, rules, method, seed, requested, population, drawn_by)
         VALUES ($1, 'Year-end audit', '{}', 'sha256_rank_v1', 'fair-draw', 5, 12, $2) RETURNING id`,
        [owner.id, parts.member],
      );
      return {
        tenant_id: owner.id,
        sample_id: sample.rows[0]?.id,
        application_id: id,
        position: 1,
      };
    });
  });
});
