// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0199: the roles a funder changes or defines itself. Each tenant
// sees only its own; a member or an invitation holds a role of the funder's
// own only once its row exists; a row nobody holds can be taken away and
// one somebody holds cannot; and the administrator and applicant roles
// never have a row.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

let tenant: TestTenant;
let other: TestTenant;
let admin: string;

const roleRow = (owner: TestTenant, by: string, change: Row = {}): Row => ({
  tenant_id: owner.id,
  key: `custom_site_visitors_${String(Math.floor(Math.random() * 1_000_000))}`,
  name: 'Site visitors',
  permissions: ['assure.visits.manage', 'platform.search.use'],
  created_by: by,
  updated_by: by,
  ...change,
});

beforeAll(async () => {
  tenant = await createTestTenant();
  other = await createTestTenant();
  admin = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
}, 60_000);

describe('app.tenant_role', { timeout: 60_000 }, () => {
  it("keeps each tenant's roles from every other tenant", async () => {
    await expectCrossTenantDenial('app.tenant_role', async (client, owner) =>
      roleRow(owner, await addMember(client, owner)),
    );
  });

  it.each([
    ['a role of its own, named', {}, 'ok'],
    ['a changed shipped role, unnamed', { key: 'reviewer', name: null }, 'ok'],
    ['a role of its own with no name', { name: null }, '23514'],
    ['a shipped role with a name', { key: 'analyst' }, '23514'],
    ['the administrator role', { key: 'tenant_admin', name: null }, '23514'],
    ['the applicant role', { key: 'applicant', name: null }, '23514'],
    ['a permission of the wrong shape', { permissions: ['everything'] }, '23514'],
    ['a key with capitals', { key: 'custom_Site' }, '23514'],
  ])('app_api adds %s', async (_, change: Row, expected) => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const insert = insertStatement(client, 'app.tenant_role', roleRow(tenant, admin, change));
      expect(await outcome(client, insert.text, insert.values)).toBe(expected);
    });
  });

  it("lets a member hold a role of the funder's own only once it exists, in that tenant", async () => {
    const key = await asMigratorIn(tenant.id, async (client) => {
      const row = roleRow(tenant, admin);
      await insertRow(client, 'app.tenant_role', row);
      return row['key'] as string;
    });
    await asMigratorIn(tenant.id, async (client) => {
      expect(await addMember(client, tenant, ['reviewer', key])).toEqual(expect.any(String));
    });
    await asMigratorIn(tenant.id, async (client) => {
      await expect(addMember(client, tenant, ['custom_nobody_has_this'])).rejects.toMatchObject({
        code: '23503',
      });
    });
    await asMigratorIn(other.id, async (client) => {
      await expect(addMember(client, other, [key])).rejects.toMatchObject({ code: '23503' });
    });
    await asMigratorIn(tenant.id, async (client) => {
      await expect(addMember(client, tenant, ['nobody_role'])).rejects.toMatchObject({
        code: '23514',
      });
    });
  });

  it('takes away a role nobody holds, and refuses one somebody holds', async () => {
    const [held, free] = await asMigratorIn(tenant.id, async (client) => {
      const one = roleRow(tenant, admin);
      const two = roleRow(tenant, admin);
      const heldId = await insertRow(client, 'app.tenant_role', one);
      const freeId = await insertRow(client, 'app.tenant_role', two);
      await addMember(client, tenant, [one['key'] as string]);
      return [heldId, freeId];
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, 'DELETE FROM app.tenant_role WHERE id = $1', [held])).toBe(
        '23503',
      );
      expect(await outcome(client, 'DELETE FROM app.tenant_role WHERE id = $1', [free])).toBe('ok');
    });
  });

  it('lets the worker read keys and permissions, never names', async () => {
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await outcome(client, 'SELECT key, permissions FROM app.tenant_role')).toBe('ok');
      expect(await outcome(client, 'SELECT name FROM app.tenant_role')).toBe('42501');
    });
  });
});
