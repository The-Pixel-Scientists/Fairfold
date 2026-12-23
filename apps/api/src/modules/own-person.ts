// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The caller's own person record, for a portal route of any module: found by
// their account, or started from it the first time, with its audit event.

import { ensurePersonForUser } from '@pixel-scientists/party/server';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';

interface Caller {
  readonly requestId: string;
  readonly membership: { readonly id: string };
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
}

export async function ownPerson(
  tx: TenantTransaction,
  { session, requestId, membership }: Caller,
): Promise<string> {
  const email = await session.email();
  const person = await ensurePersonForUser(tx, { userId: session.userId, email });
  if (person.created) {
    await recordAudit(
      tx,
      { kind: 'user', membershipId: membership.id, requestId },
      {
        action: 'party.person.created',
        entityId: person.personId,
        subjectPartyId: person.personId,
        changes: { 'party.person.email': {}, 'party.person.user_id': {} },
      },
    );
  }
  return person.personId;
}
