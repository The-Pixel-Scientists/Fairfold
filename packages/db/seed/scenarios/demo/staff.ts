// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's payments, funds, activities and fundraising roles (ADR
// 0051). Payments keeps the three steps of a payment run apart: one person
// prepares it and enters payees' bank details, others approve, and the
// payment file is then released.
// Each is an extra role for a persona, so the steps can be shown by signing
// in as different people: Callum Armstrong prepares, Maeve Robson and Hannah
// Bell approve (a run needs two approvers unless the funder sets one), and
// Hannah Bell releases. Fund Accounting keeps two steps apart the same way
// (ADR 0072): Callum Armstrong looks after the funds and asks to move money
// between budgets, and Hannah Bell approves. In Activities (ADR 0074) Callum
// runs the projects and buys for them, and Hannah approves what is bought.
// In Fundraising (ADR 0075) Callum raises the money and thanks people for
// it, and Hannah claims the Gift Aid.
//
// The funder has also made two roles of its own (issue 90), so the Roles page
// shows them: one held by nobody, and one that lets Nadia Forster, who manages
// casework, record its numbers in Impact (ADR 0092). It has named one kind of
// review of its own too (issue 92). Rounds open now ask, optionally, where the work happens and
// who benefits (issue 93). Report reminders stay off on purpose: the demo's
// mail relay is a placeholder, so they would only queue mail that cannot go.

import type { Role } from '@pixel-scientists/domain/platform';

import type { PartWriter } from '../wave1/write.ts';

const extra: readonly (readonly [given: string, family: string, role: Role])[] = [
  ['Callum', 'Armstrong', 'payments_preparer'],
  ['Maeve', 'Robson', 'payments_approver'],
  ['Hannah', 'Bell', 'payments_approver'],
  ['Hannah', 'Bell', 'payments_releaser'],
  ['Callum', 'Armstrong', 'funds_manager'],
  ['Hannah', 'Bell', 'funds_approver'],
  ['Callum', 'Armstrong', 'activities_manager'],
  ['Hannah', 'Bell', 'purchasing_approver'],
  ['Callum', 'Armstrong', 'fundraiser'],
  ['Hannah', 'Bell', 'gift_aid_claimer'],
];

/** Gives a member of staff one more role. */
async function giveRole(writer: PartWriter, given: string, family: string, role: string) {
  const { client, tenant, written } = writer;
  const index = tenant.staff.findIndex(([g, f]) => g === given && f === family);
  const id = written['app.membership']?.[index];
  if (index < 0 || id === undefined) throw new Error(`${tenant.name} has no ${given} ${family}.`);
  await client.query(
    'UPDATE app.membership SET roles = array_append(roles, $2) WHERE id = $1 AND NOT $2 = ANY (roles)',
    [id, role],
  );
}

export async function writePaymentRoles(writer: PartWriter): Promise<void> {
  for (const [given, family, role] of extra) await giveRole(writer, given, family, role);
}

/** Roles the demo funder made itself, from permissions the shipped roles give. */
export async function writeOwnRoles(writer: PartWriter): Promise<void> {
  const admin = writer.member('tenant_admin');
  await writer.insert('app.tenant_role', {
    tenant_id: writer.tenantId,
    key: 'custom_finance_officer',
    name: 'Finance officer',
    description:
      'Reads applications to check budgets and payment schedules. Never scores or decides.',
    permissions: ['grants.applications.read', 'platform.search.use'],
    created_by: admin,
    updated_by: admin,
  });
  await writer.insert('app.tenant_role', {
    tenant_id: writer.tenantId,
    key: 'custom_outcomes_recorder',
    name: 'Outcomes recorder',
    description:
      'Records results against the outcomes the organisation has set. Cannot change what is measured.',
    permissions: ['impact.frameworks.read', 'impact.results.manage'],
    created_by: admin,
    updated_by: admin,
  });
  await giveRole(writer, 'Nadia', 'Forster', 'custom_outcomes_recorder');
  // The analyst's dashboards count organisations and how the team keeps in touch.
  await writer.insert('app.tenant_role', {
    tenant_id: writer.tenantId,
    key: 'custom_contacts_reader',
    name: 'Contacts reader',
    description: 'Reads organisations, people and contact with them. Cannot change anything.',
    permissions: ['party.records.read', 'crm.records.read'],
    created_by: admin,
    updated_by: admin,
  });
  await giveRole(writer, 'Imogen', 'Shaw', 'custom_contacts_reader');
  await writer.insert('grants.review_kind', {
    tenant_id: writer.tenantId,
    key: 'community_panel',
    name: 'Community panel',
    created_by: admin,
    updated_by: admin,
  });
  await writer.client.query(
    `UPDATE grants.round SET countries_request = 'optional'
      WHERE tenant_id = $1 AND opens_at <= now() AND closes_at > now()`,
    [writer.tenantId],
  );
}
