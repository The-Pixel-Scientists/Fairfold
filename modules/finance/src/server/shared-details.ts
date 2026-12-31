// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bank details held for more than one payee (ADR 0043, "Reused bank
// details"), for the tool that checks applicants. Two versions are the same
// account when their fingerprints match, so nothing sealed is opened, and
// the answer holds the two payees and a time: no name, digit or version.
//
// It is for a person to look into, never a reason to hold or refuse a
// payment by itself: charities can share a treasurer's account. Details
// turned down or withdrawn before anyone approved them are left out, since a
// mistyped account is no sign of anything. Row-level security keeps the
// comparison inside the caller's tenant.

import { moduleOn } from '@pixel-scientists/domain/platform';

import { financeDb, iso, type Tx } from './context.ts';

/** Two payees with one account, in a fixed order, and when the second of them came to have it. */
export interface SharedBankDetails {
  readonly partyId: string;
  readonly otherPartyId: string;
  readonly since: string;
}

/** The pairs of payees that share an account, or one payee's, newest first. None while Payments is off. */
export async function sharedBankDetails(
  tx: Tx,
  ask: { readonly partyId?: string; readonly limit: number },
): Promise<readonly SharedBankDetails[]> {
  const db = financeDb(tx);
  const module = await tx
    .$extendTables<{ 'app.tenant_module': { module: string; enabled: boolean } }>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'finance')
    .executeTakeFirst();
  if (!moduleOn('finance', module?.enabled)) return [];

  const { partyId } = ask;
  const rows = await db
    .with('prints', (from) => {
      const print = (column: 'fingerprint' | 'account_fingerprint') =>
        from
          .selectFrom('finance.bank_account_version')
          .select(['payee_party_id', 'key_version', 'status', 'approved_at', 'proposed_at'])
          .select(`${column} as print`)
          .where(column, 'is not', null);
      return print('fingerprint').unionAll(print('account_fingerprint'));
    })
    .selectFrom('prints as a')
    .innerJoin('prints as b', (join) =>
      join
        .onRef('b.print', '=', 'a.print')
        .onRef('b.key_version', '=', 'a.key_version')
        .onRef('b.payee_party_id', '>', 'a.payee_party_id'),
    )
    .select((eb) => [
      'a.payee_party_id as party_id',
      'b.payee_party_id as other_party_id',
      eb.fn.min(eb.fn<Date>('greatest', ['a.proposed_at', 'b.proposed_at'])).as('since'),
    ])
    .where((eb) =>
      eb.and(
        (['a', 'b'] as const).map((side) =>
          eb.or([
            eb(`${side}.status`, 'in', ['proposed', 'approved']),
            eb(`${side}.approved_at`, 'is not', null),
          ]),
        ),
      ),
    )
    .$if(partyId !== undefined, (query) =>
      query.where((eb) =>
        eb.or([
          eb('a.payee_party_id', '=', partyId ?? ''),
          eb('b.payee_party_id', '=', partyId ?? ''),
        ]),
      ),
    )
    .groupBy(['a.payee_party_id', 'b.payee_party_id'])
    .orderBy('since', 'desc')
    .orderBy('a.payee_party_id')
    .orderBy('b.payee_party_id')
    .limit(ask.limit)
    .execute();
  return rows.map((row) => ({
    partyId: row.party_id,
    otherPartyId: row.other_party_id,
    since: iso(row.since),
  }));
}
