// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for both engage tables (architecture rule 2), and
// each composite foreign key refusing another tenant's membership, mailing
// or person.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addEngageParts,
  deliveryRow,
  insertOutcome,
  mailingRow,
  type EngageParts,
} from './fixtures.ts';

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'engage.mailing': async (client, tenant) => mailingRow(tenant, await addMember(client, tenant)),
  'engage.delivery': async (client, tenant) => {
    const parts = await addEngageParts(client, tenant);
    return deliveryRow(tenant, parts.mailing, parts.person);
  },
};

describe('engage cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('engage foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: EngageParts;
  let other: EngageParts;

  beforeAll(async () => {
    const add = (tenant: TestTenant) =>
      asMigratorIn(tenant.id, (client) => addEngageParts(client, tenant));
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  });

  it('refuse each reference to another tenant', async () => {
    const cases: [string, string, Row][] = [
      ['membership', 'engage.mailing', mailingRow(a, other.member)],
      ['person', 'engage.delivery', deliveryRow(a, own.mailing, other.person)],
      ['mailing', 'engage.delivery', deliveryRow(a, other.mailing, own.person)],
    ];
    for (const [kind, table, row] of cases) {
      expect(await insertOutcome('app_api', a, table, row), `${table} with B's ${kind}`).toBe(
        '23503',
      );
    }
  });
});
