// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the atlas tests (migrations 0439, 0440 and 0560), with plainly
// synthetic values. A workspace's rows are added as migrator with the
// tenant set. Open grants data has one copy for every test at once, so the
// tests that load it do so as app_worker in a transaction that is undone.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import { addMember, insertRow, type Row, type TestTenant } from '../tenants.ts';

const by = (member: string) => ({ created_by: member, updated_by: member });

export const themeRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic theme ${randomUUID()}`,
  words: ['harbour'],
  ...by(member),
  ...change,
});

export const stageRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Stage ${randomUUID()}`,
  ...by(member),
  ...change,
});

export const choiceRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  place_key: `synthetic place ${randomUUID()}`,
  place_name: 'Synthetic place',
  region_code: 'E12000001',
  ...by(member),
  ...change,
});

export const gapRow = (
  tenant: TestTenant,
  member: string,
  stage: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic gap',
  region_code: 'E12000001',
  stage_id: stage,
  first_year_on: '2022-04-01',
  last_year_on: '2027-03-31',
  currency: 'GBP',
  grants_then: 1,
  amount_then_minor: 1_000_00,
  own_grants_then: 0,
  own_amount_then_minor: 0,
  ...by(member),
  ...change,
});

/** An answer about a recipient published under an id of its own. */
export const matchRow = (
  tenant: TestTenant,
  member: string,
  organisation: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  organisation_id: organisation,
  recipient_ref: `GB-COH-${randomUUID().slice(0, 8).toUpperCase()}`,
  recipient_name: 'Synthetic community trust',
  same: true,
  ...by(member),
  ...change,
});

export interface GapParts {
  readonly member: string;
  readonly theme: string;
  readonly stage: string;
  readonly gap: string;
}

export async function addGapParts(client: pg.ClientBase, tenant: TestTenant): Promise<GapParts> {
  const member = await addMember(client, tenant);
  const theme = await insertRow(client, 'atlas.theme', themeRow(tenant, member));
  const stage = await insertRow(client, 'atlas.gap_stage', stageRow(tenant, member));
  const gap = await insertRow(
    client,
    'atlas.gap',
    gapRow(tenant, member, stage, { theme_id: theme }),
  );
  return { member, theme, stage, gap };
}

export const source = (key: string, change: Row = {}): Row => ({
  key,
  title: 'Synthetic open grants',
  licence: 'CC BY 4.0',
  licence_url: 'https://creativecommons.org/licenses/by/4.0/',
  credit: 'Synthetic publishers',
  ...change,
});

export const grant = (ref: string, change: Row = {}): Row => ({
  grant_ref: ref,
  funder_ref: 'GB-CHC-0000001',
  funder_name: 'Synthetic Foundation',
  recipient_kind: 'organisation',
  recipient_name: 'Synthetic community trust',
  title: 'Harbour youth club',
  currency: 'GBP',
  amount_minor: 10_000_00,
  awarded_on: '2026-05-01',
  region_code: 'E12000001',
  placed_by: 'delivery',
  ...change,
});

export const setSources = (client: pg.ClientBase, sources: readonly Row[]) =>
  client.query('SELECT atlas.set_open_sources($1)', [JSON.stringify(sources)]);

export async function startLoad(client: pg.ClientBase, key: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>('SELECT atlas.start_open_load($1) AS id', [
    key,
  ]);
  return rows[0]?.id ?? '';
}

export async function addGrants(
  client: pg.ClientBase,
  load: string,
  grants: readonly Row[],
): Promise<number | undefined> {
  const { rows } = await client.query<{ added: number }>(
    'SELECT atlas.add_open_grants($1, $2) AS added',
    [load, JSON.stringify(grants)],
  );
  return rows[0]?.added;
}

export async function finishLoad(
  client: pg.ClientBase,
  load: string,
  etag: string | null = null,
): Promise<string | undefined> {
  const { rows } = await client.query<{ outcome: string }>(
    'SELECT atlas.finish_open_load($1, $2, $3, $4) AS outcome',
    [load, Buffer.alloc(32, 1), etag, '{}'],
  );
  return rows[0]?.outcome;
}

/** Load a whole file for one source. */
export async function loadFile(
  client: pg.ClientBase,
  key: string,
  grants: readonly Row[],
  etag: string | null = null,
): Promise<string | undefined> {
  const load = await startLoad(client, key);
  await addGrants(client, load, grants);
  return finishLoad(client, load, etag);
}

/** The grants a reader sees, by publisher's id. */
export async function shown(client: pg.ClientBase): Promise<Record<string, boolean>> {
  const { rows } = await client.query<{ grant_ref: string; key: string; counted: boolean }>(
    `SELECT g.grant_ref, s.key, g.counted FROM atlas.open_grant g
       JOIN atlas.source s ON s.current_load_id = g.load_id ORDER BY s.position, g.grant_ref`,
  );
  return Object.fromEntries(rows.map((row) => [`${row.key} ${row.grant_ref}`, row.counted]));
}
