// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every atlas table a workspace writes to
// (architecture rule 2), and each composite foreign key refusing another
// tenant's row. Open grants data has no tenant (ADR 0086); loader.test.ts
// covers who may read and change it.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addGapParts,
  choiceRow,
  gapRow,
  matchRow,
  stageRow,
  themeRow,
  type GapParts,
} from './fixtures.ts';

const settingRow = (tenant: TestTenant, member: string): Row => ({
  tenant_id: tenant.id,
  created_by: member,
  updated_by: member,
});

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'atlas.setting': async (client, tenant) => settingRow(tenant, await addMember(client, tenant)),
  'atlas.theme': async (client, tenant) => themeRow(tenant, await addMember(client, tenant)),
  'atlas.place_choice': async (client, tenant) =>
    choiceRow(tenant, await addMember(client, tenant)),
  'atlas.gap_stage': async (client, tenant) => stageRow(tenant, await addMember(client, tenant)),
  'atlas.gap': async (client, tenant) => {
    const { member, stage } = await addGapParts(client, tenant);
    return gapRow(tenant, member, stage);
  },
  'atlas.gap_note': async (client, tenant) => {
    const { member, gap } = await addGapParts(client, tenant);
    return { tenant_id: tenant.id, gap_id: gap, body: 'Synthetic note', created_by: member };
  },
  'atlas.recipient_match': async (client, tenant) =>
    matchRow(tenant, await addMember(client, tenant), await addOrganisation(client, tenant)),
  'atlas.saved_view': async (client, tenant) => ({
    tenant_id: tenant.id,
    name: 'Synthetic view',
    filters: '{}',
    created_by: await addMember(client, tenant),
  }),
};

describe('atlas cross-tenant denial', { timeout: 120_000 }, () => {
  it('covers every table with a tenant', () =>
    withClient('app_api', async (client) => {
      const { rows } = await client.query<{ name: string }>(
        `SELECT 'atlas.' || c.relname AS name FROM pg_catalog.pg_class c
           JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
          WHERE c.relnamespace = 'atlas'::regnamespace AND c.relkind = 'r'`,
      );
      expect(rows.map(({ name }) => name).sort()).toEqual(Object.keys(FACTORIES).sort());
    }));

  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('atlas foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: GapParts;
  let theirs: GapParts;
  let theirOrganisation: string;

  beforeAll(async () => {
    const add = (tenant: TestTenant) =>
      asMigratorIn(tenant.id, (client) => addGapParts(client, tenant));
    a = await createTestTenant();
    own = await add(a);
    const b = await createTestTenant();
    theirs = await add(b);
    theirOrganisation = await asMigratorIn(b.id, (client) => addOrganisation(client, b));
  });

  it('refuse each reference to another tenant', async () => {
    const cases: [string, string, Row][] = [
      ['membership', 'atlas.theme', themeRow(a, theirs.member)],
      ['membership', 'atlas.gap', gapRow(a, own.member, own.stage, { owner_id: theirs.member })],
      ['theme', 'atlas.gap', gapRow(a, own.member, own.stage, { theme_id: theirs.theme })],
      ['organisation', 'atlas.recipient_match', matchRow(a, own.member, theirOrganisation)],
      ['stage', 'atlas.gap', gapRow(a, own.member, theirs.stage)],
      [
        'gap',
        'atlas.gap_note',
        { tenant_id: a.id, gap_id: theirs.gap, body: 'Synthetic note', created_by: own.member },
      ],
    ];
    await asRoleIn('app_api', a.id, async (client) => {
      for (const [kind, table, row] of cases) {
        const { text, values } = insertStatement(client, table, row);
        expect(await outcome(client, text, values), `${table} with B's ${kind}`).toBe('23503');
      }
    });
  });
});
