// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the registers point to, by name: a member who owns a record, and the
// group that oversees it.

import { governanceMessages } from '../contracts/index.ts';
import type { GovernanceMessage, Named } from '../contracts/index.ts';
import { governanceDb, type GovernanceDependencies, type Tx } from './context.ts';

/** Shown for a member with no name on record. */
export const UNNAMED = 'Name not on record';

const present = (ids: readonly (string | null)[]): string[] => [
  ...new Set(ids.filter((id) => id !== null)),
];

export type Names = (id: string | null) => Named | null;

/** Look up owners' names once for a whole list. */
export async function ownerNames(
  deps: GovernanceDependencies,
  tx: Tx,
  ids: readonly (string | null)[],
): Promise<Names> {
  const wanted = present(ids);
  const names =
    wanted.length === 0 ? new Map<string, string>() : await deps.memberNames(tx, wanted);
  return (id) => (id === null ? null : { id, name: names.get(id) ?? UNNAMED });
}

export async function groupNames(tx: Tx, ids: readonly (string | null)[]): Promise<Names> {
  const wanted = present(ids);
  const rows =
    wanted.length === 0
      ? []
      : await governanceDb(tx)
          .selectFrom('governance.board')
          .select(['id', 'name'])
          .where('id', 'in', wanted)
          .execute();
  const names = new Map(rows.map((row) => [row.id, row.name]));
  return (id) => (id === null ? null : { id, name: names.get(id) ?? '' });
}

type Fault = (name: string, message: GovernanceMessage) => Error;

/** An owner is an active member; a group is one that is not archived. What the record already names passes. */
export async function checkNamed(
  deps: GovernanceDependencies,
  tx: Tx,
  fault: Fault,
  input: { readonly ownerId: string | null; readonly boardId?: string | null },
  before: { readonly owner_id: string | null; readonly board_id?: string | null } = {
    owner_id: null,
  },
): Promise<void> {
  const { ownerId, boardId = null } = input;
  if (ownerId !== null && ownerId !== before.owner_id) {
    const members = await deps.members(tx);
    if (!members.some((member) => member.id === ownerId)) {
      throw fault('ownerId', governanceMessages.owner);
    }
  }
  if (boardId !== null && boardId !== before.board_id) {
    const board = await governanceDb(tx)
      .selectFrom('governance.board')
      .select('archived_at')
      .where('id', '=', boardId)
      .executeTakeFirst();
    if (board === undefined || board.archived_at !== null) {
      throw fault('boardId', governanceMessages.board);
    }
  }
}

/** How many of each record's tasks are open. */
export async function openTaskCounts(
  deps: GovernanceDependencies,
  tx: Tx,
  links: readonly { readonly record: string; readonly task: string }[],
): Promise<(record: string) => number> {
  const counts = new Map<string, number>();
  if (links.length > 0) {
    const open = await deps.openTasks(
      tx,
      links.map((link) => link.task),
    );
    for (const { record, task } of links) {
      if (open.has(task)) counts.set(record, (counts.get(record) ?? 0) + 1);
    }
  }
  return (record) => counts.get(record) ?? 0;
}
