// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.calendar_feed (migration 0475): denied across tenants, one link for
// each member and app, read and noted by app_api alone.

import { randomBytes } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const feedRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  membership_id: member,
  app: 'console',
  token_hash: randomBytes(32),
  ...change,
});

let tenant: TestTenant;
let member: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
}, 60_000);

/** Runs `sql` as a role in the tenant, always undone. */
const as = (role: 'app_api' | 'app_worker' | 'app_queue', sql: string, values: unknown[]) =>
  withClient(role, async (client) => {
    await client.query('BEGIN');
    try {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
      return (await client.query(sql, values)).rowCount;
    } finally {
      await client.query('ROLLBACK');
    }
  });

describe('app.calendar_feed', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.calendar_feed', async (client, row) =>
      feedRow(row, await addMember(client, row)),
    ));

  it('holds one link for each member and app, and a whole hash', async () => {
    const add = (change: Row = {}) =>
      asMigratorIn(tenant.id, (client) =>
        insertRow(client, 'app.calendar_feed', feedRow(tenant, member, change)),
      );
    await add();
    await add({ app: 'portal' });
    await expect(add()).rejects.toMatchObject({ constraint: 'calendar_feed_once' });
    const other = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
    await expect(add({ membership_id: other, app: 'field' })).rejects.toMatchObject({
      constraint: 'calendar_feed_app',
    });
    await expect(add({ membership_id: other, token_hash: randomBytes(31) })).rejects.toMatchObject({
      constraint: 'calendar_feed_token_hash',
    });
  });

  it('is changed by app_api only to note a read, and its hash is read by no other role', async () => {
    const other = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.calendar_feed', feedRow(tenant, other)),
    );
    const noted = await as(
      'app_api',
      'UPDATE app.calendar_feed SET last_read_at = now() WHERE id = $1',
      [id],
    );
    expect(noted).toBe(1);
    const denied = { code: '42501' };
    await expect(
      as('app_api', 'UPDATE app.calendar_feed SET token_hash = $2 WHERE id = $1', [
        id,
        randomBytes(32),
      ]),
    ).rejects.toMatchObject(denied);
    // For the copy of their data a person asks for, which never holds the hash.
    expect(await as('app_worker', 'SELECT app FROM app.calendar_feed WHERE id = $1', [id])).toBe(1);
    await expect(
      as('app_worker', 'SELECT token_hash FROM app.calendar_feed WHERE id = $1', [id]),
    ).rejects.toMatchObject(denied);
    await expect(
      as('app_queue', 'SELECT id FROM app.calendar_feed WHERE id = $1', [id]),
    ).rejects.toMatchObject(denied);
  });
});
