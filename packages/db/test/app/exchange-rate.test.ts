// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.exchange_rate (migration 0291): each tenant's rates are its own, a
// rate is never from a currency to itself, and it is always above nothing.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addMember, asMigratorIn, createTestTenant, insertRow } from '../tenants.ts';

describe('exchange rates', { timeout: 60_000 }, () => {
  it("keeps each tenant's rates from every other tenant", async () => {
    await expectCrossTenantDenial('app.exchange_rate', async (client, owner) => ({
      tenant_id: owner.id,
      currency: 'EUR',
      base_currency: 'GBP',
      rate: '0.85',
      effective_on: '2026-12-01',
      created_by: await addMember(client, owner, ['tenant_admin']),
    }));
  });

  it('refuses a rate from a currency to itself, or of nothing', async () => {
    const tenant = await createTestTenant();
    const attempt = (change: Record<string, unknown>) =>
      asMigratorIn(tenant.id, async (client) =>
        insertRow(client, 'app.exchange_rate', {
          tenant_id: tenant.id,
          currency: 'EUR',
          base_currency: 'GBP',
          rate: '0.85',
          effective_on: '2026-12-01',
          created_by: await addMember(client, tenant, ['tenant_admin']),
          ...change,
        }),
      );
    await expect(attempt({ currency: 'GBP' })).rejects.toThrow(/exchange_rate_other/);
    await expect(attempt({ rate: '0' })).rejects.toThrow(/exchange_rate_rate/);
  });
});
