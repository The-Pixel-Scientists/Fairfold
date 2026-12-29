// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the engage tests (migration 0173), with plainly synthetic
// values. Rows are added through a client with the tenant set, as migrator.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import type { LoginRole } from '../../scripts/roles.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asRoleIn,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

/** A draft with only a name. */
export const mailingRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic mailing ${randomUUID()}`,
  created_by: member,
  updated_by: member,
  ...change,
});

/** What a draft needs before it can leave draft. */
export const complete: Row = {
  subject: 'Synthetic subject',
  body: 'Synthetic message',
  audience_kind: 'everyone',
  purpose: 'future_funding',
};

/** A mailing already queued by `member`, which only migrator can insert. */
export const queuedRow = (tenant: TestTenant, member: string, change: Row = {}): Row =>
  mailingRow(tenant, member, {
    ...complete,
    state: 'queued',
    queued_at: new Date(),
    queued_by: member,
    ...change,
  });

export const deliveryRow = (
  tenant: TestTenant,
  mailing: string,
  person: string,
  change: Row = {},
): Row => ({ tenant_id: tenant.id, mailing_id: mailing, person_id: person, ...change });

export interface EngageParts {
  readonly member: string;
  readonly person: string;
  /** A queued mailing, which takes deliveries. */
  readonly mailing: string;
}

/** A member, a person and a queued mailing of the member's, as migrator. */
export async function addEngageParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<EngageParts> {
  const member = await addMember(client, tenant, ['programme_manager']);
  return {
    member,
    person: await addPerson(client, tenant),
    mailing: await insertRow(client, 'engage.mailing', queuedRow(tenant, member)),
  };
}

/** The SQLSTATE of inserting `row` into `table` as `role`, always undone, or ok. */
export function insertOutcome(
  role: LoginRole,
  tenant: TestTenant,
  table: string,
  row: Row,
): Promise<string> {
  return asRoleIn(role, tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });
}

/** A new link to a mailing service with nothing chosen, as `member`. */
export const serviceLinkRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  service: 'practice',
  created_by: member,
  updated_by: member,
  ...change,
});

export const serviceShareRow = (
  tenant: TestTenant,
  link: string,
  member: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  link_id: link,
  audience_kind: 'everyone',
  tag: 'Synthetic tag',
  created_by: member,
  ...change,
});

export const servicePersonRow = (
  tenant: TestTenant,
  link: string,
  person: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  link_id: link,
  person_id: person,
  external_id: randomUUID().replaceAll('-', ''),
  todo: 'send',
  ...change,
});

/** The tenant's open link, made if it has none, and a member of theirs, as migrator. */
export async function addServiceLink(client: pg.ClientBase, tenant: TestTenant) {
  const member = await addMember(client, tenant, ['programme_manager']);
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM engage.service_link WHERE status <> 'ended'`,
  );
  const link =
    rows[0]?.id ?? (await insertRow(client, 'engage.service_link', serviceLinkRow(tenant, member)));
  return { member, link };
}
