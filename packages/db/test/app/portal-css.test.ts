// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.portal_css (migration 0446, ADR 0046): one row for each tenant, kept
// to that tenant, with each side whole or empty, and never deleted.

import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { insertOutcome } from '../crm/fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';

let tenant: TestTenant;
let member: string;
beforeAll(async () => {
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
});

const published = (on: TestTenant, by: string, css = 'p{color:red}') => ({
  tenant_id: on.id,
  css,
  published_at: new Date(),
  published_by: by,
});

describe('app.portal_css', { timeout: 60_000 }, () => {
  it('keeps each tenant to its own', async () => {
    await expectCrossTenantDenial('app.portal_css', async (client, on) =>
      published(on, await addMember(client, on)),
    );
  });

  it('takes a whole side or none, at most 64 KB of it, and one row', async () => {
    const attempt = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'app.portal_css', { tenant_id: tenant.id, ...change });
    expect(await attempt({ css: 'p{color:red}' })).toBe('23514');
    expect(await attempt({ draft: 'p{color:red}', draft_id: randomUUID() })).toBe('23514');
    expect(await attempt(published(tenant, member, ''))).toBe('23514');
    expect(await attempt(published(tenant, member, 'é'.repeat(32_769)))).toBe('23514');
    expect(await attempt(published(tenant, member, 'é'.repeat(32_768)))).toBe('ok');
    await asMigratorIn(tenant.id, async (client) => {
      await insertRow(client, 'app.portal_css', published(tenant, member));
      expect(
        await outcome(client, 'INSERT INTO app.portal_css (tenant_id) VALUES ($1)', [tenant.id]),
      ).toBe('23505');
    });
  });

  it('is emptied and never deleted', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, 'DELETE FROM app.portal_css')).toBe('42501');
    });
  });
});
