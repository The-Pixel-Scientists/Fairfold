// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for money owed and the link to the accounts package (migrations
// 0423 and 0424): money owed with its first plan, a link of practice
// accounts, and the workflow a write-off is approved through.

import { randomInt } from 'node:crypto';

import type pg from 'pg';

import { committedAs, definitionDocument, type Member } from '../app/workflow-fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { insertRow, type Row, type TestTenant } from '../tenants.ts';

export const WRITE_OFF = { key: 'finance.owed_write_off', step: 'approve_write_off' } as const;

const number = (): string => String(randomInt(1_000_000, 9_999_999));

/** £500 owed since April. */
export const owedRow = (
  tenant: TestTenant,
  member: string,
  payer: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  reference: `SYN-${number()}`,
  payer_party_id: payer,
  kind_key: 'unspent',
  amount_minor: 50_000,
  currency: 'GBP',
  agreed_on: '2026-04-06',
  reason: 'Synthetic reason.',
  created_by: member,
  updated_by: member,
  ...change,
});

export const planRow = (
  tenant: TestTenant,
  member: string,
  owed: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  owed_id: owed,
  version: 1,
  created_by: member,
  ...change,
});

/** Money owed, all due on one day, on `client`. */
export async function addOwed(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
  change: Row = {},
): Promise<{ readonly owed: string; readonly plan: string; readonly payer: string }> {
  const payer = await addOrganisation(client, tenant);
  const row = owedRow(tenant, member, payer, change);
  const owed = await insertRow(client, 'finance.owed', row);
  const plan = await insertRow(client, 'finance.owed_plan', planRow(tenant, member, owed));
  await insertRow(client, 'finance.owed_due', {
    tenant_id: tenant.id,
    plan_id: plan,
    due_on: '2026-09-30',
    amount_minor: row['amount_minor'],
  });
  return { owed, plan, payer };
}

export const receiptRow = (
  tenant: TestTenant,
  member: string,
  owed: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  owed_id: owed,
  received_on: '2026-10-01',
  amount_minor: 20_000,
  created_by: member,
  ...change,
});

/** The stored workflow of a write-off, and its version's id. */
export const addWriteOffWorkflow = (tenant: TestTenant, author: Member): Promise<string> =>
  committedAs(tenant.id, author, async (client) => {
    const definition = await insertRow(client, 'app.workflow_definition', {
      tenant_id: tenant.id,
      key: WRITE_OFF.key,
      created_by: author.id,
    });
    const text = JSON.stringify(definitionDocument(WRITE_OFF.key, 1, 1))
      .replaceAll('"release"', `"${WRITE_OFF.step}"`)
      .replaceAll('finance.payments.approve', 'finance.write_offs.approve');
    return insertRow(client, 'app.workflow_definition_version', {
      tenant_id: tenant.id,
      definition_id: definition,
      version: 1,
      document: JSON.parse(text) as unknown,
      created_by: author.id,
    });
  });

/** A link to practice accounts, as the server makes one. */
export const linkRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  package: 'practice',
  start_on: '2026-04-01',
  sends: ['payments'],
  payments_as: 'spend',
  arrive_as: 'draft',
  accounts: JSON.stringify({ grants: '300' }),
  created_by: member,
  updated_by: member,
  ...change,
});

/** A record on its way to the package. */
export const recordRow = (
  tenant: TestTenant,
  member: string,
  link: string,
  source: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  link_id: link,
  kind: 'payment',
  source_id: source,
  number: `FF-${number()}`,
  dated: '2026-05-01',
  amount_minor: 10_000,
  currency: 'GBP',
  detail: 'Young Makers Fund',
  lines: JSON.stringify([{ account: '300', bank: false, amountMinor: 10_000 }]),
  status: 'waiting',
  created_by: member,
  ...change,
});

/** A link to a file, which works as soon as it is made. */
export const fileLinkRow = (tenant: TestTenant, member: string, change: Row = {}): Row =>
  linkRow(tenant, member, {
    package: 'file',
    status: 'working',
    organisation_currency: 'GBP',
    file_layout: JSON.stringify({ columns: [] }),
    ...change,
  });

/** A file of one record. */
export const fileRow = (
  tenant: TestTenant,
  member: string,
  link: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  link_id: link,
  number: 1,
  records: 1,
  total_minor: 10_000,
  currency: 'GBP',
  first_on: '2026-05-01',
  last_on: '2026-05-01',
  created_by: member,
  ...change,
});
