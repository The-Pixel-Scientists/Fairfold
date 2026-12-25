// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which letters have thanked somebody. An email that did not go has not,
// and neither has one still waiting long after it should have gone: its
// job was lost, so nothing will ever say that it failed. Its gifts go back
// on the list, and sendLetter() leaves a late email alone once another
// letter thanks for the same gift.

import type { FundraisingDb } from './context.ts';

/** What an email's row says once it is known not to have gone. */
export const NOT_SENT = ['skipped', 'failed'] as const;

/** How long an email may wait to be sent, its retries included, before it counts as lost. */
const LOST_AFTER_MS = 24 * 60 * 60 * 1000;

/** An email still waiting that was written before this will not go by itself. */
export const lostBefore = (): Date => new Date(Date.now() - LOST_AFTER_MS);

/** The letters that count as thanks, to join to. */
export const thankingLetters = (db: FundraisingDb) =>
  db
    .selectFrom('fundraising.letter')
    .select('id')
    .where('status', 'not in', NOT_SENT)
    .where((eb) => eb.or([eb('status', '<>', 'waiting'), eb('created_at', '>=', lostBefore())]));
