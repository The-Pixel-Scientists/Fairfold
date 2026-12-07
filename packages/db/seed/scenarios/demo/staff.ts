// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's payments roles (ADR 0051). Payments keeps the three
// steps of a payment run apart: one person prepares it and enters payees'
// bank details, others approve, and the payment file is then released.
// Each is an extra role for a persona, so the steps can be shown by signing
// in as different people: Callum Armstrong prepares, Maeve Robson and Hannah
// Bell approve (a run needs two approvers unless the funder sets one), and
// Hannah Bell releases.

import type { Role } from '@pixel-scientists/domain/platform';

import type { PartWriter } from '../wave1/write.ts';

const extra: readonly (readonly [given: string, family: string, role: Role])[] = [
  ['Callum', 'Armstrong', 'payments_preparer'],
  ['Maeve', 'Robson', 'payments_approver'],
  ['Hannah', 'Bell', 'payments_approver'],
  ['Hannah', 'Bell', 'payments_releaser'],
];

export async function writePaymentRoles(writer: PartWriter): Promise<void> {
  const { client, tenant, written } = writer;
  for (const [given, family, role] of extra) {
    const index = tenant.staff.findIndex(([g, f]) => g === given && f === family);
    const id = written['app.membership']?.[index];
    if (index < 0 || id === undefined) throw new Error(`${tenant.name} has no ${given} ${family}.`);
    await client.query(
      'UPDATE app.membership SET roles = array_append(roles, $2) WHERE id = $1 AND NOT $2 = ANY (roles)',
      [id, role],
    );
  }
}
