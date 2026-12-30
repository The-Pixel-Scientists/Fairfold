// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.warehouse_source, app.warehouse_read and app.warehouse_figure
// (migration 0580, ADR 0130): denied across tenants; a source and a read are
// never deleted; the API sets sources up and takes figures away but never
// writes one, and the worker writes figures but never a source; a figure is
// about one organisation or one application; and names that could be more
// than a name are refused.

import { beforeAll, describe, expect, it } from 'vitest';

import type { ClientBase } from 'pg';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';

const feedRow = (tenant: TestTenant, member: string) => ({
  tenant_id: tenant.id,
  name: 'Finance warehouse',
  kind: 'bigquery',
  target: JSON.stringify({ project: 'example-project', dataset: 'fairfold' }),
  credential: 'hosting',
  schedule: 'daily',
  created_by: member,
  updated_by: member,
});

const figures = JSON.stringify([
  { key: 'wh_risk', label: 'Risk', help: '', type: 'number', column: 'risk', options: [] },
]);

const sourceRow = (tenant: TestTenant, member: string, feed: string) => ({
  tenant_id: tenant.id,
  feed_id: feed,
  name: 'Risk model',
  record: 'organisation',
  table_name: 'organisation_risk',
  id_column: 'organisation_id',
  figures,
  schedule: 'daily',
  created_by: member,
  updated_by: member,
});

async function addSource(client: ClientBase, tenant: TestTenant): Promise<string> {
  const member = await addMember(client, tenant);
  const feed = await insertRow(client, 'app.warehouse_feed', feedRow(tenant, member));
  return insertRow(client, 'app.warehouse_source', sourceRow(tenant, member, feed));
}

const figureRow = (tenant: TestTenant, source: string, organisation: string | null) => ({
  tenant_id: tenant.id,
  source_id: source,
  organisation_id: organisation,
  figures: JSON.stringify({ wh_risk: 4 }),
  read_at: '2026-12-29T09:00:00Z',
});

let tenant: TestTenant;
let member: string;
let source: string;
let organisation: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    member = await addMember(client, tenant);
    source = await addSource(client, tenant);
    organisation = await addOrganisation(client, tenant, { name: 'Riverside Trust' });
  });
}, 60_000);

describe('app.warehouse_source', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.warehouse_source', async (client, row) => {
      const by = await addMember(client, row);
      const feed = await insertRow(client, 'app.warehouse_feed', feedRow(row, by));
      return sourceRow(row, by, feed);
    }));

  it('is set up by the API, never deleted, and never changed by the worker', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const set = (column: string, value: string) =>
        outcome(client, `UPDATE app.warehouse_source SET ${column} = $2 WHERE id = $1`, [
          source,
          value,
        ]);
      expect(await set('table_name', 'need_2027')).toBe('ok');
      for (const name of ['other.table', 'risk"; DROP TABLE x', '2027_need', '']) {
        expect(await set('table_name', name), name).toBe('23514');
      }
      expect(await set('schedule', 'changes')).toBe('23514');
      expect(await set('figures', '[]')).toBe('23514');
      // What a source is about, and what it is read through, stay as they were set up.
      expect(await set('record', 'grant')).toBe('42501');
      expect(await set('feed_id', source)).toBe('42501');
      expect(
        await outcome(client, 'DELETE FROM app.warehouse_source WHERE id = $1', [source]),
      ).toBe('42501');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(
        await outcome(client, "UPDATE app.warehouse_source SET name = 'x' WHERE id = $1", [source]),
      ).toBe('42501');
    });
  });
});

describe('app.warehouse_read', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.warehouse_read', async (client, row) => ({
      tenant_id: row.id,
      source_id: await addSource(client, row),
      reason: 'schedule',
    })));

  it('waits once a source, finishes once, says what it found, and then never changes', async () => {
    const ask = 'INSERT INTO app.warehouse_read (tenant_id, source_id, reason';
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, `${ask}) VALUES ($1, $2, 'manual')`, [tenant.id, source])).toBe(
        '23514',
      );
      expect(
        await outcome(client, `${ask}, requested_by) VALUES ($1, $2, 'manual', $3)`, [
          tenant.id,
          source,
          member,
        ]),
      ).toBe('ok');
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const read = await insertRow(client, 'app.warehouse_read', {
        tenant_id: tenant.id,
        source_id: source,
        reason: 'schedule',
      });
      expect(
        await outcome(client, `${ask}) VALUES ($1, $2, 'schedule')`, [tenant.id, source]),
      ).toBe('23505');
      const set = (change: string) =>
        outcome(client, `UPDATE app.warehouse_read SET ${change} WHERE id = $1`, [read]);
      expect(await set("status = 'succeeded', finished_at = now()")).toBe('23514');
      expect(await set("status = 'failed', finished_at = now()")).toBe('23514');
      expect(
        await set(
          "status = 'succeeded', finished_at = now(), row_count = 1, record_count = 2, changed_count = 0, left_out = '{}'",
        ),
      ).toBe('23514');
      await client.query(
        `UPDATE app.warehouse_read SET status = 'succeeded', finished_at = now(), row_count = 2,
           record_count = 1, changed_count = 1, left_out = '{"unknown": 1}' WHERE id = $1`,
        [read],
      );
      expect(await set('changed_count = 0')).toBe('55000');
      expect(await outcome(client, 'DELETE FROM app.warehouse_read WHERE id = $1', [read])).toBe(
        '42501',
      );
    });
  });
});

describe('app.warehouse_figure', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.warehouse_figure', async (client, row) =>
      figureRow(
        row,
        await addSource(client, row),
        await addOrganisation(client, row, { name: 'Harbour Trust' }),
      ),
    ));

  it('is written by the worker alone, about one record, once for each source', async () => {
    const add = `INSERT INTO app.warehouse_figure
      (tenant_id, source_id, organisation_id, application_id, figures, read_at)
      VALUES ($1, $2, $3, $4, '{}', now())`;
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await outcome(client, add, [tenant.id, source, null, null])).toBe('23514');
      expect(await outcome(client, add, [tenant.id, source, organisation, organisation])).toBe(
        '23514',
      );
      const id = await insertRow(
        client,
        'app.warehouse_figure',
        figureRow(tenant, source, organisation),
      );
      expect(await outcome(client, add, [tenant.id, source, organisation, null])).toBe('23505');
      expect(
        await outcome(client, "UPDATE app.warehouse_figure SET figures = '{}' WHERE id = $1", [id]),
      ).toBe('ok');
      expect(
        await outcome(client, 'UPDATE app.warehouse_figure SET source_id = NULL WHERE id = $1', [
          id,
        ]),
      ).toBe('42501');
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, add, [tenant.id, source, organisation, null])).toBe('42501');
      expect(await outcome(client, "UPDATE app.warehouse_figure SET figures = '{}'")).toBe('42501');
      expect(await outcome(client, 'DELETE FROM app.warehouse_figure')).toBe('ok');
    });
  });
});
