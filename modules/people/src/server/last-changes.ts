// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a part of a vacancy or an application was last changed, for refusing
// a save made from an older copy of it (ADR 0089). Each holds what its save
// holds, in the same order. Questions and scores have no row until somebody
// writes some. Until then each says that it never changed, so that the first
// save is checked too.

import { theMember } from '@pixel-scientists/db';

import { peopleDb, type Tx } from './context.ts';
import { holdCandidates } from './moves.ts';
import { stepAt } from './scores.ts';

/** What a route is registered with, to refuse a save from an older copy. */
interface Checked {
  readonly lastChange: (tx: Tx, params: Readonly<Record<string, string>>) => Promise<Date | null>;
}

/** What has no row, for a reader: the time no change can have. */
export const NEVER = new Date(0);

/** When a vacancy's questions last changed. Every save writes each one it keeps. */
export const lastOf = (rows: readonly { readonly updated_at: Date }[]): Date =>
  rows.reduce((last, { updated_at: at }) => (at > last ? at : last), NEVER);

/** What a vacancy asks at interview, apart from its advert and its panel. */
export const questionsChange: Checked = {
  lastChange: async (tx, { vacancyId = '' }) => {
    const db = peopleDb(tx);
    const vacancy = await db
      .selectFrom('people.vacancy')
      .select('id')
      .where('id', '=', vacancyId)
      .forUpdate()
      .executeTakeFirst();
    if (vacancy === undefined) return null;
    return lastOf(
      await db
        .selectFrom('people.question')
        .select('updated_at')
        .where('vacancy_id', '=', vacancyId)
        .execute(),
    );
  },
};

/** One check before someone starts. */
export const offerCheckChange: Checked = {
  lastChange: async (tx, { candidateId = '', itemId = '' }) => {
    await holdCandidates(tx, [candidateId]);
    const row = await peopleDb(tx)
      .selectFrom('people.offer_check')
      .select('updated_at')
      .where('candidate_id', '=', candidateId)
      .where('item_id', '=', itemId)
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/** The caller's own scores for a candidate, at the one step the candidate can be scored at now. */
export const sheetChange: Checked = {
  lastChange: async (tx, { candidateId = '' }) => {
    const [candidate] = await holdCandidates(tx, [candidateId]);
    if (candidate === undefined) return null;
    const row = await peopleDb(tx)
      .selectFrom('people.sheet as s')
      .innerJoin('people.panel_member as p', 'p.id', 's.panel_member_id')
      .select('s.updated_at')
      .where('s.candidate_id', '=', candidateId)
      .where('s.step', '=', stepAt(candidate.kind))
      .where('p.membership_id', '=', theMember)
      .executeTakeFirst();
    return row?.updated_at ?? NEVER;
  },
};
