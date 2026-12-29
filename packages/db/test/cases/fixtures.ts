// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the Case Management tests (migration 0438), with plainly
// synthetic values. Rows are added through a client with the tenant set, as
// migrator, whom no reach policy covers.

import type pg from 'pg';

import { addMember, insertRow, type Row, type TestTenant } from '../tenants.ts';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const letters = (): string =>
  Array.from({ length: 3 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

export const newReference = (): string => `${letters()}-${letters()}`;

export interface CaseParts {
  readonly member: string;
  readonly service: string;
  readonly client: string;
  readonly caseId: string;
}

const by = (member: string): Row => ({ created_by: member, updated_by: member });

export const serviceRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  name: `Synthetic service ${letters()}${letters()}`,
  opens_to: 'everyone',
  ...by(member),
  ...change,
});

export const clientRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  given_name: 'Synthetic',
  family_name: 'Client',
  ...by(member),
  ...change,
});

export const caseRow = (
  tenant: TestTenant,
  parts: Pick<CaseParts, 'member' | 'service' | 'client'>,
  change: Row = {},
): Row => ({
  tenant_id: tenant.id,
  reference: newReference(),
  client_id: parts.client,
  service_id: parts.service,
  priority: 'usual',
  referral_reason: 'A synthetic reason.',
  referral_source: 'self',
  referred_on: '2026-11-02',
  ...by(parts.member),
  ...change,
});

/** What a client who agreed to be reminded of appointments holds. */
export const AGREED: Row = { email: 'agreed@synthetic.test', email_reminders: true };

/**
 * A member, a service open to everyone, a client and their case. The service
 * and the client have both said yes to reminders, so the worker sees them too.
 */
export async function addCaseParts(client: pg.ClientBase, tenant: TestTenant): Promise<CaseParts> {
  const member = await addMember(client, tenant, ['tenant_admin']);
  const service = await insertRow(
    client,
    'cases.service',
    serviceRow(tenant, member, { reminder_days: 1 }),
  );
  const person = await insertRow(client, 'cases.client', clientRow(tenant, member, AGREED));
  const parts = { member, service, client: person };
  return { ...parts, caseId: await insertRow(client, 'cases.case', caseRow(tenant, parts)) };
}

/** A row on a case for each table, but those the parts already hold. */
export const childRow = {
  access: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    kind: 'named',
    membership_id: parts.member,
    created_by: parts.member,
    ...change,
  }),
  event: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    kind: 'state',
    to_state: 'referred',
    service_id: parts.service,
    happened_on: '2026-11-02',
    created_by: parts.member,
    ...change,
  }),
  goal: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    title: 'A synthetic goal',
    ...by(parts.member),
    ...change,
  }),
  action: (tenant: TestTenant, parts: CaseParts, goal: string, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    goal_id: goal,
    title: 'A synthetic action',
    done_by: 'client',
    ...by(parts.member),
    ...change,
  }),
  contact: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    kind: 'phone',
    happened_at: '2026-11-03T10:00:00Z',
    body: 'A synthetic note.',
    with_client: true,
    created_by: parts.member,
    ...change,
  }),
  appointment: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    kind: 'meeting',
    starts_at: '2026-11-09T10:00:00Z',
    membership_id: parts.member,
    ...by(parts.member),
    ...change,
  }),
  flag: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    kind: 'home_visits',
    level: 'caution',
    detail: 'A synthetic warning.',
    created_by: parts.member,
    ...change,
  }),
  outcome: (tenant: TestTenant, parts: CaseParts, change: Row = {}): Row => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    framework_id: '01a5f000-0000-7000-8000-000000000001',
    outcome_id: '01a5f000-0000-7000-8000-000000000002',
    name: 'A synthetic outcome',
    result: 'reached',
    updated_by: parts.member,
    ...change,
  }),
};

/** An assessment the organisation designed, with one version. */
export async function addVersion(client: pg.ClientBase, tenant: TestTenant, member: string) {
  const form = await insertRow(client, 'cases.assessment_form', {
    tenant_id: tenant.id,
    name: `Synthetic assessment ${letters()}${letters()}`,
    ...by(member),
  });
  return insertRow(client, 'cases.assessment_version', {
    tenant_id: tenant.id,
    form_id: form,
    version: 1,
    definition: '{}',
    updated_by: member,
  });
}
