// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.warehouse_version (migration 0293, #214): each tenant's kept versions
// are its own, the API and the worker add them, a version only ever closes,
// once, and each insert and close takes a new change number for the feeds.

import { describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { asRoleIn, createTestTenant, insertRow, outcome } from '../tenants.ts';

const version = (tenant: string, rowId = crypto.randomUUID()) => ({
  tenant_id: tenant,
  table_name: 'programme',
  row_id: rowId,
  row_hash: Buffer.alloc(32, 1),
  row_values: JSON.stringify({ id: rowId, title: 'Community grants' }),
  valid_from: '2026-12-15T09:00:00Z',
});

describe('warehouse versions', { timeout: 60_000 }, () => {
  it("keeps each tenant's versions from every other tenant", async () => {
    await expectCrossTenantDenial('app.warehouse_version', (_, owner) => version(owner.id));
  });

  it.each(['app_api', 'app_worker'] as const)(
    'lets %s keep a version and close it once, with a new change number',
    async (role) => {
      const tenant = await createTestTenant();
      await asRoleIn(role, tenant.id, async (client) => {
        const id = await insertRow(client, 'app.warehouse_version', version(tenant.id));
        const read = async () =>
          (
            await client.query<{ change_seq: string; valid_to: Date | null }>(
              'SELECT change_seq, valid_to FROM app.warehouse_version WHERE id = $1',
              [id],
            )
          ).rows[0];
        const opened = await read();

        await client.query(
          "UPDATE app.warehouse_version SET valid_to = '2026-12-16T09:00:00Z' WHERE id = $1",
          [id],
        );
        const closed = await read();
        expect(BigInt(closed?.change_seq ?? 0)).toBeGreaterThan(BigInt(opened?.change_seq ?? 0));
        expect(closed?.valid_to).toEqual(new Date('2026-12-16T09:00:00Z'));

        const update = (set: string) =>
          outcome(client, `UPDATE app.warehouse_version SET ${set} WHERE id = $1`, [id]);
        expect(await update("valid_to = '2026-12-17T09:00:00Z'")).toBe('55000');
        expect(await update("row_values = '{}'")).toBe('42501');
        expect(await outcome(client, 'DELETE FROM app.warehouse_version WHERE id = $1', [id])).toBe(
          '42501',
        );
      });
    },
  );

  it('holds one open version a row, and never a version that ends before it starts', async () => {
    const tenant = await createTestTenant();
    await asRoleIn('app_api', tenant.id, async (client) => {
      const row = version(tenant.id);
      await insertRow(client, 'app.warehouse_version', row);
      const insert = (values: Record<string, unknown>) =>
        outcome(
          client,
          `INSERT INTO app.warehouse_version (tenant_id, table_name, row_id, row_hash, row_values, valid_from)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          Object.values({ ...row, ...values }),
        );
      expect(await insert({})).toBe('23505');
      expect(await insert({ row_id: 'not an id; DROP' })).toBe('23514');
      expect(await insert({ row_id: crypto.randomUUID(), row_hash: Buffer.alloc(8) })).toBe(
        '23514',
      );
      const id = await insertRow(client, 'app.warehouse_version', version(tenant.id));
      expect(
        await outcome(
          client,
          "UPDATE app.warehouse_version SET valid_to = '2000-01-01' WHERE id = $1",
          [id],
        ),
      ).toBe('23514');
    });
  });
});
