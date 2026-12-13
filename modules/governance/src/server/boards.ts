// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The board routes' handlers. The API has already checked the route's
// contract, the session, the permission and that governance is on. A group
// is archived, never deleted, and an archived group changes no more.

import {
  governanceMessages,
  governanceRefusals,
  type Board,
  type BoardInput,
  type BoardList,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  isTaken,
  type Args,
  type BoardParams,
  type GovernanceDependencies,
  type Tx,
} from './context.ts';

const columns = [
  'id',
  'name',
  'kind',
  'parent_id',
  'description',
  'quorum',
  'conflict_rule',
  'archived_at',
  'created_at',
  'updated_at',
] as const;

export interface BoardRow {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly parent_id: string | null;
  readonly description: string;
  readonly quorum: number | null;
  readonly conflict_rule: string;
  readonly archived_at: Date | null;
  readonly created_at: Date;
  readonly updated_at: Date;
}

const toBoard = (row: BoardRow): Board => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  parentId: row.parent_id,
  description: row.description,
  quorum: row.quorum,
  conflictRule: row.conflict_rule === 'stop' ? 'stop' : 'warn',
  archivedAt: row.archived_at === null ? null : iso(row.archived_at),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

/** The group's row, locked for the rest of the request when asked. */
export async function readBoardRow(
  tx: Tx,
  boardId: string,
  lock: 'update' | 'share' | null = null,
): Promise<BoardRow | undefined> {
  const query = governanceDb(tx)
    .selectFrom('governance.board')
    .select(columns)
    .where('id', '=', boardId);
  if (lock === 'update') return query.forUpdate().executeTakeFirst();
  if (lock === 'share') return query.forShare().executeTakeFirst();
  return query.executeTakeFirst();
}

/**
 * The group a route under it may change: there, and not archived. It is
 * locked against an archive until the request ends.
 */
export async function openBoard(
  deps: GovernanceDependencies,
  tx: Tx,
  boardId: string,
): Promise<BoardRow> {
  const row = await readBoardRow(tx, boardId, 'share');
  if (row === undefined) throw deps.notFound();
  if (row.archived_at !== null) throw deps.refuse(409, governanceRefusals.archived);
  return row;
}

const written = ({ name, kind, parentId, description, quorum, conflictRule }: BoardInput) => ({
  name,
  kind,
  parent_id: parentId,
  description,
  quorum,
  conflict_rule: conflictRule,
});

export function boardHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  /** Refuses with a 409 when the statement meets a name already taken. */
  async function unlessTaken<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, governanceRefusals.nameTaken) : error;
    }
  }

  /**
   * The group to report to is there, not archived, and neither the group
   * itself nor one that reports to it, however far down.
   */
  async function checkParent(tx: Tx, boardId: string | null, parentId: string | null) {
    const seen = new Set<string>();
    let next = parentId;
    while (next !== null) {
      if (next === boardId || seen.has(next)) throw field('parentId', governanceMessages.parent);
      seen.add(next);
      const row = await readBoardRow(tx, next, next === parentId ? 'share' : null);
      if (row === undefined || (next === parentId && row.archived_at !== null)) {
        throw field('parentId', governanceMessages.parent);
      }
      next = row.parent_id;
    }
  }

  async function listBoards({ tx }: Args<unknown>): Promise<BoardList> {
    const rows = await governanceDb(tx)
      .selectFrom('governance.board')
      .select(columns)
      .orderBy((eb) => eb('archived_at', 'is not', null))
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .execute();
    return { boards: rows.map(toBoard) };
  }

  async function getBoard({ tx, input }: Args<BoardParams>): Promise<Board> {
    const row = await readBoardRow(tx, input.params.boardId);
    if (row === undefined) throw deps.notFound();
    return toBoard(row);
  }

  async function createBoard({ tx, context, input }: Args<{ body: BoardInput }>): Promise<Board> {
    const actor = context.membership.id;
    await checkParent(tx, null, input.body.parentId);
    const values = written(input.body);
    const row = await unlessTaken(() =>
      governanceDb(tx)
        .insertInto('governance.board')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          ...values,
          created_by: actor,
          updated_by: actor,
        }))
        .returning(columns)
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'governance.board.created',
      entityId: row.id,
      changes: changesBetween('governance.board', {}, values, ['description']),
    });
    return toBoard(row);
  }

  async function updateBoard({
    tx,
    context,
    input,
  }: Args<BoardParams & { body: BoardInput }>): Promise<Board> {
    const { boardId } = input.params;
    const found = await readBoardRow(tx, boardId, 'update');
    if (found === undefined) throw deps.notFound();
    if (found.archived_at !== null) throw deps.refuse(409, governanceRefusals.archived);
    const values = written(input.body);
    const changes = changesBetween('governance.board', { ...found }, values, ['description']);
    if (Object.keys(changes).length === 0) return toBoard(found);
    if (values.parent_id !== found.parent_id) await checkParent(tx, boardId, values.parent_id);
    const row = await unlessTaken(() =>
      governanceDb(tx)
        .updateTable('governance.board')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', boardId)
        .returning(columns)
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({ action: 'governance.board.changed', entityId: boardId, changes });
    return toBoard(row);
  }

  async function archiveBoard({ tx, context, input }: Args<BoardParams>): Promise<Board> {
    const { boardId } = input.params;
    const db = governanceDb(tx);
    const found = await readBoardRow(tx, boardId, 'update');
    if (found === undefined) throw deps.notFound();
    if (found.archived_at !== null) return toBoard(found);
    const child = await db
      .selectFrom('governance.board')
      .select('id')
      .where('parent_id', '=', boardId)
      .where('archived_at', 'is', null)
      .limit(1)
      .executeTakeFirst();
    if (child !== undefined) throw deps.refuse(409, governanceRefusals.hasGroups);
    const rule = await db
      .selectFrom('governance.delegation_rule')
      .select('id')
      .where('holder_board_id', '=', boardId)
      .limit(1)
      .executeTakeFirst();
    if (rule !== undefined) throw deps.refuse(409, governanceRefusals.holdsAuthority);
    const row = await db
      .updateTable('governance.board')
      // The database sets the time itself.
      .set({ archived_at: new Date(), updated_by: context.membership.id })
      .where('id', '=', boardId)
      .returning(columns)
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'governance.board.archived', entityId: boardId });
    return toBoard(row);
  }

  return { listBoards, getBoard, createBoard, updateBoard, archiveBoard };
}
