// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every fundraising table (architecture rule 2).
// The link to a task is tested with the other tools' in ../app/tasks.test.ts.

import type pg from 'pg';
import { describe, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { addPerson } from '../party/fixtures.ts';
import { addMember, insertRow, type Row, type TestTenant } from '../tenants.ts';
import {
  askRow,
  campaignRow,
  claimLineRow,
  claimRow,
  declarationRow,
  giftRow,
  legacyRow,
  letterRow,
  paidInRow,
  paymentRow,
  paymentSourceRow,
  pledgeRow,
  promiseRow,
  smallLineRow,
} from './fixtures.ts';

const staff = (client: pg.ClientBase, tenant: TestTenant): Promise<string> =>
  addMember(client, tenant, ['programme_manager']);

/** A row about a donor of its own. */
const about =
  (row: (tenant: TestTenant, member: string, donor: string) => Row): RowFactory =>
  async (client, tenant) =>
    row(tenant, await staff(client, tenant), await addPerson(client, tenant));

const add = (client: pg.ClientBase, table: string, row: Row) =>
  insertRow(client, `fundraising.${table}`, row);

const addSource = async (client: pg.ClientBase, tenant: TestTenant): Promise<string> =>
  add(client, 'payment_source', paymentSourceRow(tenant, await staff(client, tenant)));

/** The claim being made up, of which a tenant has one at most. */
async function draftClaim(client: pg.ClientBase, tenant: TestTenant, member: string) {
  const { rows } = await client.query<{ id: string }>(
    "SELECT id FROM fundraising.claim WHERE tenant_id = $1 AND status = 'draft'",
    [tenant.id],
  );
  return rows[0]?.id ?? (await add(client, 'claim', await claimRow(client, tenant, member)));
}

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'fundraising.settings': async (client, tenant) => ({
    tenant_id: tenant.id,
    words: JSON.stringify({ methods: [] }),
    letters: JSON.stringify([{ key: 'thank_you' }]),
    gift_aid: JSON.stringify({}),
    thank_days: 7,
    warn_days: 30,
    late_days: 5,
    lapse_months: 18,
    updated_by: await staff(client, tenant),
  }),
  'fundraising.campaign': async (client, tenant) =>
    campaignRow(tenant, await staff(client, tenant)),
  'fundraising.ask': about(askRow),
  'fundraising.promise': about(promiseRow),
  'fundraising.promise_date': async (client, tenant) => {
    const member = await staff(client, tenant);
    const donor = await addPerson(client, tenant);
    return {
      tenant_id: tenant.id,
      promise_id: await add(client, 'promise', pledgeRow(tenant, member, donor)),
      due_on: '2026-09-01',
      amount_minor: 100_000,
      created_by: member,
    };
  },
  'fundraising.legacy': about((tenant, member, donor) =>
    legacyRow(tenant, member, { donor_party_id: donor }),
  ),
  'fundraising.gift_import': async (client, tenant) => ({
    tenant_id: tenant.id,
    file_name: 'synthetic-gifts.csv',
    gifts: 1,
    created_by: await staff(client, tenant),
  }),
  'fundraising.gift': about(giftRow),
  'fundraising.payment_source': async (client, tenant) =>
    paymentSourceRow(tenant, await staff(client, tenant)),
  // Cash paid in, since a payout never goes.
  'fundraising.deposit': async (client, tenant) => paidInRow(tenant, await staff(client, tenant)),
  'fundraising.payment': async (client, tenant) =>
    paymentRow(tenant, await addSource(client, tenant)),
  'fundraising.declaration': about(declarationRow),
  'fundraising.claim': async (client, tenant) =>
    claimRow(client, tenant, await staff(client, tenant)),
  'fundraising.claim_line': async (client, tenant) => {
    const member = await staff(client, tenant);
    const donor = await addPerson(client, tenant);
    return claimLineRow(tenant, member, {
      donor,
      claim: await draftClaim(client, tenant, member),
      gift: await add(client, 'gift', giftRow(tenant, member, donor)),
      declaration: await add(client, 'declaration', declarationRow(tenant, member, donor)),
    });
  },
  'fundraising.small_line': async (client, tenant) => {
    const member = await staff(client, tenant);
    return smallLineRow(tenant, member, {
      claim: await draftClaim(client, tenant, member),
      gift: await add(client, 'gift', giftRow(tenant, member, null)),
    });
  },
  'fundraising.letter': about(letterRow),
  'fundraising.letter_gift': async (client, tenant) => {
    const member = await staff(client, tenant);
    const donor = await addPerson(client, tenant);
    return {
      tenant_id: tenant.id,
      letter_id: await add(client, 'letter', letterRow(tenant, member, donor)),
      gift_id: await add(client, 'gift', giftRow(tenant, member, donor)),
    };
  },
};

describe('fundraising cross-tenant denial', { timeout: 180_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});
