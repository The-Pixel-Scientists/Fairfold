// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's days off (migration 0382) through the whole API against the
// test database, as app_api: only an administrator reads or changes them,
// they are kept in date order, a change is audited, and one funder's days
// off are not another's.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createTestTenant } from '../../../../packages/db/test/tenants.ts';
import {
  addMember,
  events,
  ok,
  startSettingsApi,
  type Member,
  type SettingsApi,
} from '../../test/settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: SettingsApi;
let tenantA: Awaited<ReturnType<typeof createTestTenant>>;
let adminA: Member;
let managerA: Member;
let adminB: Member;

beforeAll(async () => {
  t = await startSettingsApi('41493');
  const tenantB = await createTestTenant();
  tenantA = await createTestTenant();
  adminA = await addMember(tenantA, 'console', 'tenant_admin');
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  adminB = await addMember(tenantB, 'console', 'tenant_admin');
}, 60_000);

afterAll(async () => {
  await t.close();
});

describe('a funder’s days off', () => {
  it('start empty, and only an administrator reads or changes them', async () => {
    expect(await ok(t.call(adminA, 'GET', '/days-off'))).toMatchObject({ dates: [] });
    expect((await t.call(managerA, 'GET', '/days-off')).statusCode).toBe(403);
    expect((await t.call(managerA, 'PUT', '/days-off', { dates: ['2026-12-25'] })).statusCode).toBe(
      403,
    );
  });

  it('refuses a date that is not real, and a date listed twice', async () => {
    const notReal = await t.call(adminA, 'PUT', '/days-off', { dates: ['2026-02-30'] });
    expect(notReal.statusCode).toBe(400);
    expect(notReal.json<{ errors: { field: string }[] }>().errors).toMatchObject([
      { field: 'body.dates.0' },
    ]);
    // A year typed wrongly, unless it is on the list already (#1161).
    const old = await t.call(adminA, 'PUT', '/days-off', { dates: ['2026-12-25', '1850-01-01'] });
    expect(old.statusCode).toBe(400);
    expect(old.json<{ errors: { field: string }[] }>().errors).toMatchObject([
      { field: 'body.dates.1' },
    ]);
    const twice = await t.call(adminA, 'PUT', '/days-off', {
      dates: ['2026-12-25', '2026-12-25'],
    });
    expect(twice.statusCode).toBe(400);
    expect(twice.json<{ errors: { field: string }[] }>().errors).toMatchObject([
      { field: 'body.dates' },
    ]);
  });

  it('are kept in date order, and each change is audited with the list before and after', async () => {
    const saved = await ok(
      t.call(adminA, 'PUT', '/days-off', { dates: ['2026-12-28', '2026-12-25'] }),
    );
    expect(saved).toMatchObject({ dates: ['2026-12-25', '2026-12-28'] });
    expect(await ok(t.call(adminA, 'GET', '/days-off'))).toEqual(saved);

    await ok(t.call(adminA, 'PUT', '/days-off', { dates: ['2026-12-25', '2026-12-28'] }));
    await ok(t.call(adminA, 'PUT', '/days-off', { dates: ['2026-12-25'] }));
    const changes = (await events(tenantA, 'platform.days_off.updated')).map(
      (event) => event.changes,
    );
    expect(changes).toEqual([
      { 'app.tenant.days_off': { before: '', after: '2026-12-25,2026-12-28' } },
      { 'app.tenant.days_off': { before: '2026-12-25,2026-12-28', after: '2026-12-25' } },
    ]);
  });

  it('are each funder’s own', async () => {
    expect(await ok(t.call(adminB, 'GET', '/days-off'))).toMatchObject({ dates: [] });
  });
});
