// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the fundraising tests (migrations 0446, 0447 and 0505), with
// plainly synthetic values. Rows are added as migrator with the tenant set.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import { addPerson } from '../party/fixtures.ts';
import { insertRow, type Row, type TestTenant } from '../tenants.ts';

const by = (member: string) => ({ created_by: member, updated_by: member });

/** The name and home address a donor gave, as a declaration and a claim keep them. */
export const NAMED = {
  title: 'Ms',
  first_name: 'Synthetic',
  last_name: 'Donor',
  house: '1',
  postcode: 'ZZ1 1ZZ',
} as const;

export const settingsRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  words: JSON.stringify({ methods: [] }),
  letters: JSON.stringify([{ key: 'thank_you' }]),
  gift_aid: JSON.stringify({}),
  thank_days: 7,
  warn_days: 30,
  late_days: 5,
  lapse_months: 18,
  updated_by: member,
  ...change,
});

export const campaignRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic campaign ${randomUUID()}`,
  kind_key: 'appeal',
  currency: 'GBP',
  ...by(member),
  ...change,
});

export const askRow = (
  tenant: TestTenant,
  member: string,
  party: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  party_id: party,
  name: 'Synthetic ask',
  kind_key: 'trust',
  stage_key: 'research',
  stage_since: '2026-05-01',
  amount_minor: 2_500_000,
  currency: 'GBP',
  likelihood: 25,
  owner_id: member,
  ...by(member),
  ...change,
});

export const addAsk = async (client: pg.ClientBase, tenant: TestTenant, member: string) =>
  insertRow(client, 'fundraising.ask', askRow(tenant, member, await addPerson(client, tenant)));

export const promiseRow = (
  tenant: TestTenant,
  member: string,
  donor: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  kind: 'regular',
  donor_party_id: donor,
  amount_minor: 1_000,
  currency: 'GBP',
  frequency: 'monthly',
  method_key: 'standing_order',
  starts_on: '2026-01-05',
  ...by(member),
  ...change,
});

export const pledgeRow = (tenant: TestTenant, member: string, donor: string): Row =>
  promiseRow(tenant, member, donor, { kind: 'pledge', frequency: null, amount_minor: 100_000 });

export const legacyRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  estate_name: 'Estate of a synthetic person',
  share: 'residue',
  stage_key: 'notified',
  told_on: '2026-02-01',
  currency: 'GBP',
  ...by(member),
  ...change,
});

export const giftRow = (
  tenant: TestTenant,
  member: string,
  donor: string | null,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  donor_party_id: donor,
  received_on: '2026-05-31',
  amount_minor: 5_000,
  currency: 'GBP',
  method_key: 'bank_transfer',
  ...by(member),
  ...change,
});

export const declarationRow = (
  tenant: TestTenant,
  member: string,
  donor: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  donor_party_id: donor,
  way: 'paper',
  given_on: '2026-05-01',
  from_on: '2026-01-01',
  wording: 'Synthetic words a donor agreed to.',
  ...NAMED,
  address: '1 Synthetic Street',
  ...by(member),
  ...change,
});

/** The number is one more than the tenant has, as the server gives it. */
export async function claimRow(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
): Promise<Row> {
  const { rows } = await client.query<{ next: number }>(
    'SELECT coalesce(max(number), 0) + 1 AS next FROM fundraising.claim WHERE tenant_id = $1',
    [tenant.id],
  );
  return {
    tenant_id: tenant.id,
    number: rows[0]?.next ?? 1,
    to_on: '2026-06-30',
    rate_percent: 20,
    ...by(member),
  };
}

export const claimLineRow = (
  tenant: TestTenant,
  member: string,
  parts: { claim: string; gift: string; declaration: string; donor: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  claim_id: parts.claim,
  gift_id: parts.gift,
  declaration_id: parts.declaration,
  donor_party_id: parts.donor,
  kind: 'gift',
  donation_minor: 5_000,
  given_on: '2026-05-31',
  ...NAMED,
  created_by: member,
  ...change,
});

export const smallLineRow = (
  tenant: TestTenant,
  member: string,
  parts: { claim: string; gift: string },
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  claim_id: parts.claim,
  gift_id: parts.gift,
  kind: 'gift',
  amount_minor: 2_000,
  given_on: '2026-05-31',
  created_by: member,
  ...change,
});

export const letterRow = (
  tenant: TestTenant,
  member: string,
  donor: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  donor_party_id: donor,
  way: 'print',
  template_key: 'thank_you',
  subject: 'Thank you',
  body: 'Synthetic thanks.',
  status: 'printed',
  sent_on: '2026-06-01',
  created_by: member,
  ...change,
});

/** A connection to a payment service. The key is sealed bytes in shape alone. */
export const paymentSourceRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  kind: 'stripe',
  name: `Synthetic connection ${randomUUID()}`,
  sealed_secret: Buffer.alloc(40, 1),
  key_version: 1,
  start_on: '2026-04-01',
  method_key: 'card',
  ...by(member),
  ...change,
});

export const depositRow = (tenant: TestTenant, source: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  kind: 'payout',
  platform: 'stripe',
  source_id: source,
  external_id: `po_${randomUUID()}`,
  arrived_on: '2026-06-03',
  amount_minor: 4_900,
  currency: 'GBP',
  status: 'arrived',
  ...change,
});

export const paidInRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  kind: 'paid_in',
  arrived_on: '2026-06-03',
  amount_minor: 5_000,
  currency: 'GBP',
  status: 'arrived',
  matched_at: '2026-06-03T10:00:00Z',
  created_by: member,
  ...change,
});

export const paymentRow = (tenant: TestTenant, source: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  platform: 'stripe',
  source_id: source,
  kind: 'payment',
  external_id: `txn_${randomUUID()}`,
  taken_on: '2026-06-01',
  amount_minor: 5_000,
  fee_minor: 100,
  currency: 'GBP',
  payer_name: 'Synthetic Donor',
  payer_email: 'donor@example.org',
  status: 'waiting',
  ...change,
});

/** A donor with one gift, a declaration that covers it and a claim it is on. */
export async function addClaimedGift(client: pg.ClientBase, tenant: TestTenant, member: string) {
  const donor = await addPerson(client, tenant);
  const gift = await insertRow(client, 'fundraising.gift', giftRow(tenant, member, donor));
  const declaration = await insertRow(
    client,
    'fundraising.declaration',
    declarationRow(tenant, member, donor),
  );
  const claim = await insertRow(
    client,
    'fundraising.claim',
    await claimRow(client, tenant, member),
  );
  const parts = { claim, gift, declaration, donor };
  const line = await insertRow(
    client,
    'fundraising.claim_line',
    claimLineRow(tenant, member, parts),
  );
  return { ...parts, line };
}
