// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the Field App's tests (migration 0413), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

import { addMember, insertRow, type Row, type TestTenant } from '../tenants.ts';

export interface FieldParts {
  readonly member: string;
  readonly device: string;
}

export const settingRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  updated_by: member,
  ...change,
});

export const deviceRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  membership_id: member,
  name: 'Synthetic phone',
  ...change,
});

export const packetRow = (tenant: TestTenant, parts: FieldParts, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  id: randomUUID(),
  device_id: parts.device,
  membership_id: parts.member,
  record_kind: 'assure.visit',
  record_id: randomUUID(),
  base: '{}',
  expires_at: '2099-01-01T00:00:00Z',
  ...change,
});

export const submissionRow = (
  tenant: TestTenant,
  parts: FieldParts,
  packet: string,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  packet_id: packet,
  device_id: parts.device,
  membership_id: parts.member,
  send_id: randomUUID(),
  record_kind: 'assure.visit',
  record_id: randomUUID(),
  status: 'applied',
  captured_at: '2026-12-01T10:00:00Z',
  ...change,
});

/** A member and a phone of theirs, as migrator. */
export async function addFieldParts(
  client: pg.ClientBase,
  tenant: TestTenant,
): Promise<FieldParts> {
  const member = await addMember(client, tenant, ['due_diligence_officer']);
  return { member, device: await insertRow(client, 'field.device', deviceRow(tenant, member)) };
}
