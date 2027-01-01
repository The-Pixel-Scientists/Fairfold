// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which letters have thanked somebody. An email that did not go has not,
// and neither has one still waiting long after it should have gone: its
// job was lost, so nothing will ever say that it failed. Its gifts go back
// on the list, and sendLetter() leaves a late email alone once another
// letter thanks for the same gift. A letter written before the gift's donor
// or amount was corrected thanked somebody else, or for another amount, so
// that gift goes back on the list too and the letter stays in its history.

import type { ExpressionBuilder } from '@pixel-scientists/db';

import type { LetterStatus } from '../contracts/index.ts';
import type { FundraisingDb } from './context.ts';

/** What an email's row says once it is known not to have gone. */
export const NOT_SENT = ['skipped', 'failed'] as const;

/** How long an email may wait to be sent, its retries included, before it counts as lost. */
const LOST_AFTER_MS = 24 * 60 * 60 * 1000;

/** An email still waiting that was written before this will not go by itself. */
export const lostBefore = (): Date => new Date(Date.now() - LOST_AFTER_MS);

/** The letters that count as thanks, to join to. Whether one still does for a gift is stillThanks(). */
export const thankingLetters = (db: FundraisingDb) =>
  db
    .selectFrom('fundraising.letter')
    .select(['id', 'created_at'])
    // A receipt thanks the donor only where the organisation says that it does.
    .where('thanks', '=', true)
    .where('status', 'not in', NOT_SENT)
    .where((eb) => eb.or([eb('status', '<>', 'waiting'), eb('created_at', '>=', lostBefore())]));

/** Whether the letter joined as `l` was written since the gift joined as `g` was last corrected. */
export function stillThanks<DB, TB extends keyof DB>(eb: ExpressionBuilder<DB, TB>) {
  const joined = eb as unknown as ExpressionBuilder<
    { g: { thanks_due_since: Date | null }; l: { created_at: Date } },
    'g' | 'l'
  >;
  return joined.or([
    joined('g.thanks_due_since', 'is', null),
    joined('l.created_at', '>', joined.ref('g.thanks_due_since')),
  ]);
}

/** What became of a letter. One still waiting long after it should have gone has failed. */
export const statusOf = (row: { readonly status: string; readonly created_at: Date }) =>
  (row.status === 'waiting' && row.created_at < lostBefore()
    ? 'failed'
    : row.status) as LetterStatus;
