// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fundraising's contribution to erasure (ADR 0016, ADR 0027, ADR 0075).
// The notes, letters and words about an erased supporter are emptied, and
// so is a Gift Aid declaration nothing was claimed on. What they promised is
// stopped, and a legacy's contact comes off it. The rows stay as the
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
  ErasureSubject,
} from '@pixel-scientists/domain/platform/subject-access';

import { ESTATE_REMOVED } from '../contracts/index.ts';
import { fundraisingDb, isErased, type Tx } from './context.ts';
import { NO_NAME } from './declarations.ts';

/** What an ask was for, once who was asked is erased. The table's own trigger knows it. */
const REMOVED = 'Removed';

/**
 * The payments that say they paid: those that became their gifts, and those
 * nobody has made a gift of, which are found by what the service calls them or
 * by their address. The service's own name for them comes off them all, so no
 * later payment is taken to be theirs.
 */
async function emptyPayments(tx: Tx, partyId: string, email: string | null): Promise<number> {
  const db = fundraisingDb(tx);
  const theirs = db
    .selectFrom('fundraising.gift')
    .select('id')
    .where('donor_party_id', '=', partyId);
  const unnamed = await db
    .updateTable('fundraising.payment as p')
    .set({ payer_name: '', payer_email: '', payer_ref: null, detail: '' })
    .where('p.gift_id', 'is', null)
    .where((eb) =>
      eb.or([
        eb('p.payer_name', '<>', ''),
        eb('p.payer_email', '<>', ''),
        eb('p.payer_ref', 'is not', null),
        eb('p.detail', '<>', ''),
      ]),
    )
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('fundraising.payment as known')
            .select('known.id')
            .whereRef('known.platform', '=', 'p.platform')
            .whereRef('known.payer_ref', '=', 'p.payer_ref')
            .where('known.gift_id', 'in', theirs),
        ),
        ...(email === null
          ? []
          : [eb(eb.fn<string>('lower', ['p.payer_email']), '=', email.toLowerCase())]),
      ]),
    )
    .returning('p.id')
    .execute();
  const named = await db
    .updateTable('fundraising.payment')
    .set({ payer_ref: null })
    .where('payer_ref', 'is not', null)
    .where('gift_id', 'in', theirs)
    .returning('id')
    .execute();
  return unnamed.length + named.length;
}

/** Empties what is written about one erased supporter, and counts the rows in each table. */
async function empty(tx: Tx, { partyId, email }: ErasureSubject) {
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
    // No gift of theirs is recorded again, so one still running would be missed for ever.
    .set((eb) => ({
      note: '',
      stop_reason: '',
      stopped_on: eb.fn.coalesce(
        'stopped_on',
        eb.fn<string>('greatest', [eb.cast<string>(eb.fn('now', []), 'date'), 'starts_on']),
      ),
    }))
    .where('donor_party_id', '=', partyId)
    .where((eb) =>
      eb.or([eb('note', '<>', ''), eb('stop_reason', '<>', ''), eb('stopped_on', 'is', null)]),
    )
    .returning('id')
    .execute();
  const legacies = await db
    .updateTable('fundraising.legacy')
    .set({ estate_name: ESTATE_REMOVED, note: '' })
    .where('donor_party_id', '=', partyId)
    .where((eb) => eb.or([eb('estate_name', '<>', ESTATE_REMOVED), eb('note', '<>', '')]))
    .returning('id')
    .execute();
  // An executor or solicitor who is erased comes off, so staff can name another.
  const contacts = await db
    .updateTable('fundraising.legacy')
    .set({ contact_party_id: null })
    .where('contact_party_id', '=', partyId)
    .returning('id')
    .execute();
  const gifts = await db
    .updateTable('fundraising.gift')
    .set({ note: '', restriction: '', reference: null })
    .where('donor_party_id', '=', partyId)
    .where((eb) =>
      eb.or([eb('note', '<>', ''), eb('restriction', '<>', ''), eb('reference', 'is not', null)]),
    )
    .returning('id')
    .execute();
  const payments = await emptyPayments(tx, partyId, email);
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
    .set((eb) => ({ ...NO_NAME, emptied_at: eb.fn<Date>('now', []) }))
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
    'fundraising.legacy': new Set([...legacies, ...contacts].map(({ id }) => id)).size,
    'fundraising.gift': gifts.length,
    'fundraising.payment': payments,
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
      'fundraising.payment': 0,
      'fundraising.letter': 0,
      'fundraising.claim_line': 0,
      'fundraising.declaration': 0,
    };
    for (const subject of subjects) {
      if (!(await isErased(tx, subject.partyId))) continue;
      const emptied = await empty(tx, subject);
      for (const table of Object.keys(counts) as (keyof typeof counts)[]) {
        counts[table] += emptied[table];
      }
    }
    return counts;
  },
};
