// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When something kept beside a round last changed, for refusing a save made
// from an older copy of it (ADR 0089): its list of stages, the tasks it
// makes for itself, and who may enter it. With none of its own yet, that is
// when the round was made, so the first save of one is checked too. Each
// answers null for no such round.

import type { DB } from '@pixel-scientists/db/generated/grants';

import { programmeExists, readTemplates } from './read.ts';
import type { Tx } from './tables.ts';

/** When an email to applicants was last reworded: a version is written for each, never written over. */
export async function emailTemplatesChange(
  tx: Tx,
  { programmeId = '' }: Readonly<Record<string, string>>,
): Promise<Date | null> {
  if (!(await programmeExists(tx, programmeId, true))) return null;
  const { updatedAt } = await readTemplates(tx, programmeId);
  return typeof updatedAt === 'string' ? new Date(updatedAt) : null;
}

type RoundPart = 'grants.stage' | 'grants.task_template' | 'grants.round_entry';

const db = (tx: Tx) => tx.$extendTables<Pick<DB, RoundPart | 'grants.round'>>();

/** The latest time of any of the round's rows, whichever it was. */
export async function partChanged(tx: Tx, table: RoundPart, roundId: string): Promise<Date | null> {
  const row = await db(tx)
    .selectFrom(table)
    .select('updated_at')
    .where('round_id', '=', roundId)
    .orderBy('updated_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row !== undefined) return row.updated_at;
  const round = await db(tx)
    .selectFrom('grants.round')
    .select('created_at')
    .where('id', '=', roundId)
    .executeTakeFirst();
  return round?.created_at ?? null;
}

/** The same, for the save about to be made: the round is held first, as the save holds it. */
export const roundPartChange =
  (table: RoundPart) =>
  async (tx: Tx, { roundId = '' }: Readonly<Record<string, string>>): Promise<Date | null> => {
    const round = db(tx).selectFrom('grants.round').select('id').where('id', '=', roundId);
    // Applications still arrive while its entry rules are saved.
    const held = table === 'grants.round_entry' ? round.forNoKeyUpdate() : round.forUpdate();
    return (await held.executeTakeFirst()) === undefined ? null : partChanged(tx, table, roundId);
  };
