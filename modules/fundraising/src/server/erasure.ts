// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's contribution to erasure (ADR 0016, ADR 0027, ADR 0075).
// The notes, letters and words about an erased supporter are emptied, and
// so is a Gift Aid declaration nothing was claimed on. The rows stay as the
// record of what the charity was given, and with the party erased they name
// nobody.
//
// A declaration that Gift Aid was claimed on, and the claim's own lines,
// keep the name and address until their keep_until: HMRC requires it. The
// nightly sweep then empties them (migration 0447). `kept` tells staff so
// before they erase anyone (ADR 0070).
//
// It runs as the erasure job, after the party module's contribution. A
// party that party.is_erased() does not call erased in this transaction's
// tenant is skipped, so nothing is cleared early and nothing of another
// tenant is touched. It runs whether or not the tenant has the module
// switched on, and a repeat clears nothing further.

import type {
  ErasureContribution,
  ErasureKept,
} from '@pixel-scientists/domain/platform/subject-access';

import { fundraisingDb, type Tx } from './context.ts';

async function isErased(tx: Tx, partyId: string): Promise<boolean> {
  const { erased } = await tx
    .selectNoFrom((eb) =>
      eb
        .fn<boolean>('party.is_erased', [
          eb.fn<string>('app.current_tenant_id', []),
          eb.cast<string>(eb.val(partyId), 'uuid'),
        ])
        .as('erased'),
    )
    .executeTakeFirstOrThrow();
  return erased;
}

/** What an ask was for, once who was asked is erased. The table's own trigger knows it. */
const REMOVED = 'Removed';

/** Empties what is written about one erased supporter, and counts the rows in each table. */
async function empty(tx: Tx, partyId: string) {
  const db = fundraisingDb(tx);
  const asks = await db
    .updateTable('fundraising.ask')
    .set({ name: REMOVED, note: '', next_step: '' })
    .where('party_id', '=', partyId)
    .where((eb) =>
      eb.or([eb('name', '<>', REMOVED), eb('note', '<>', ''), eb('next_step', '<>', '')]),
    )
    .returning('id')
    .execute();
  const promises = await db
    .updateTable('fundraising.promise')
    .set({ note: '', stop_reason: '' })
    .where('donor_party_id', '=', partyId)
    .where((eb) => eb.or([eb('note', '<>', ''), eb('stop_reason', '<>', '')]))
    .returning('id')
    .execute();
  const legacies = await db
    .updateTable('fundraising.legacy')
    .set({ estate_name: '', note: '' })
    .where('donor_party_id', '=', partyId)
    .where((eb) => eb.or([eb('estate_name', '<>', ''), eb('note', '<>', '')]))
    .returning('id')
    .execute();
  const gifts = await db
    .updateTable('fundraising.gift')
    .set({ note: '', restriction: '' })
    .where('donor_party_id', '=', partyId)
    .where((eb) => eb.or([eb('note', '<>', ''), eb('restriction', '<>', '')]))
    .returning('id')
    .execute();
  const letters = await db
    .updateTable('fundraising.letter')
    .set({ subject: null, body: null })
    .where((eb) => eb.or([eb('donor_party_id', '=', partyId), eb('person_id', '=', partyId)]))
    .where((eb) => eb.or([eb('subject', 'is not', null), eb('body', 'is not', null)]))
    .returning('id')
    .execute();
  // A claim still being made up says nothing to HMRC yet, so they leave it.
  const lines = await db
    .deleteFrom('fundraising.claim_line')
    .where('donor_party_id', '=', partyId)
    .where('claim_id', 'in', (eb) =>
      eb.selectFrom('fundraising.claim').select('id').where('status', '=', 'draft'),
    )
    .where('kind', '=', 'gift')
    .returning('id')
    .execute();
  const declarations = await db
    .updateTable('fundraising.declaration')
    .set((eb) => ({
      title: null,
      first_name: null,
      last_name: null,
      house: null,
      address: null,
      postcode: null,
      emptied_at: eb.fn<Date>('now', []),
    }))
    .where('donor_party_id', '=', partyId)
    .where('emptied_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb('keep_until', 'is', null),
        eb('keep_until', '<', eb.cast<string>(eb.fn('now', []), 'date')),
      ]),
    )
    .returning('id')
    .execute();
  return {
    'fundraising.ask': asks.length,
    'fundraising.promise': promises.length,
    'fundraising.legacy': legacies.length,
    'fundraising.gift': gifts.length,
    'fundraising.letter': letters.length,
    'fundraising.claim_line': lines.length,
    'fundraising.declaration': declarations.length,
  };
}

const latest = (days: readonly (string | null)[]): string | null =>
  days.includes(null) ? null : ((days as readonly string[]).toSorted().at(-1) ?? null);

/**
 * The Gift Aid records `erase` leaves: what a claim used, until HMRC's six
 * years are up. A correction on a claim nobody has sent has no day yet.
 */
async function kept(tx: Tx, partyIds: readonly string[]): Promise<ErasureKept[]> {
  if (partyIds.length === 0) return [];
  const db = fundraisingDb(tx);
  const lines = await db
    .selectFrom('fundraising.claim_line as line')
    .innerJoin('fundraising.claim as claim', 'claim.id', 'line.claim_id')
    .select((eb) => eb.cast<string | null>('line.keep_until', 'text').as('keep_until'))
    .where('line.donor_party_id', 'in', [...partyIds])
    .where('line.emptied_at', 'is', null)
    .where((eb) => eb.or([eb('claim.status', '<>', 'draft'), eb('line.kind', '<>', 'gift')]))
    .execute();
  const declarations = await db
    .selectFrom('fundraising.declaration')
    .select((eb) => eb.cast<string | null>('keep_until', 'text').as('keep_until'))
    .where('donor_party_id', 'in', [...partyIds])
    .where('emptied_at', 'is', null)
    .where((eb) => eb('keep_until', '>=', eb.cast<string>(eb.fn('now', []), 'date')))
    .execute();
  return [
    { table: 'fundraising.claim_line', rows: lines },
    { table: 'fundraising.declaration', rows: declarations },
  ].flatMap(({ table, rows }) =>
    rows.length === 0
      ? []
      : [
          {
            basis: 'gift_aid_records' as const,
            table,
            count: rows.length,
            until: latest(rows.map((row) => row.keep_until)),
          },
        ],
  );
}

export const fundraisingErasure: ErasureContribution<'fundraising', Tx> = {
  module: 'fundraising',
  kept,
  async erase(tx, subjects) {
    const counts = {
      'fundraising.ask': 0,
      'fundraising.promise': 0,
      'fundraising.legacy': 0,
      'fundraising.gift': 0,
      'fundraising.letter': 0,
      'fundraising.claim_line': 0,
      'fundraising.declaration': 0,
    };
    for (const { partyId } of subjects) {
      if (!(await isErased(tx, partyId))) continue;
      const emptied = await empty(tx, partyId);
      for (const table of Object.keys(counts) as (keyof typeof counts)[]) {
        counts[table] += emptied[table];
      }
    }
    return counts;
  },
};
