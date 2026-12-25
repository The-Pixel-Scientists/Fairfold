// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a record saved under another record's id last changed (ADR 0089). The
// record the path names is locked first, as the save itself does, so that two
// saves never wait for each other.

import { lockLastChange, type Transaction } from '@pixel-scientists/db';
import type { DB as GovernanceTables } from '@pixel-scientists/db/generated/governance';
import type { DB as GrantsTables } from '@pixel-scientists/db/generated/grants';

import type { LastChange } from '../routes/stale.ts';

/**
 * A policy's newest version: its draft, or the version a new draft starts
 * from. Before there is one it is the policy itself.
 */
export const policyDraftChange: { lastChange: LastChange } = {
  lastChange: async (tx, { policyId = '' }) => {
    const policy = await lockLastChange(tx, 'governance.policy', policyId);
    if (policy === null) return null;
    const row = await (tx as unknown as Transaction<GovernanceTables>)
      .selectFrom('governance.policy_version')
      .select('updated_at')
      .where('policy_id', '=', policyId)
      .orderBy('number', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row?.updated_at ?? policy;
  },
};

/** A programme's case. The programme is held as its save holds it, so applications still arrive. */
export const programmeCaseChange: { lastChange: LastChange } = {
  lastChange: async (tx, { programmeId = '' }) => {
    const db = tx as unknown as Transaction<GrantsTables>;
    await db
      .selectFrom('grants.programme')
      .select('id')
      .where('id', '=', programmeId)
      .forNoKeyUpdate()
      .execute();
    const row = await db
      .selectFrom('grants.programme_case')
      .select('updated_at')
      .where('programme_id', '=', programmeId)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};
