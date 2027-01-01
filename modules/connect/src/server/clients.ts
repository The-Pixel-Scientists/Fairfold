// SPDX-License-Identifier: AGPL-3.0-or-later
//
// API clients and their secrets (ADR 0044). Every handler runs in the
// request's transaction, as the session's member, after the platform has
// checked the module switch, the permission and the step-up window. A
// secret's value leaves the server once, in the answer that makes it, and
// only its hash is kept. Audit events hold ids, codes and permission names.

import {
  MAX_CLIENTS,
  changesRecords,
  clientChanges,
  connectRefusals,
  type Client,
  type ClientInput,
  type ClientList,
  type ClientSecret,
  type NewClientSecret,
} from '../contracts/index.ts';
import {
  connectDb,
  iso,
  isoOrNull,
  isTaken,
  type Args,
  type ConnectDependencies,
  type ReplayArgs,
  type Tx,
} from './context.ts';

const CLIENT = 'connect.api_client';
const SECRET = 'connect.api_client_secret';
const CHECK_VIOLATION = '23514';

export interface ClientParams {
  readonly params: { readonly clientId: string };
}

const clientColumns = [
  'id',
  'tenant_id',
  'name',
  'permissions',
  'ceiling',
  'requests_per_minute',
  'changes_approved_by',
  'changes_approved_at',
  'last_used_at',
  'revoked_at',
  'created_at',
  'updated_at',
] as const;

const secretColumns = ['id', 'client_id', 'created_at', 'expires_at', 'revoked_at'] as const;

interface SecretRow {
  readonly id: string;
  readonly client_id: string;
  readonly created_at: Date;
  readonly expires_at: Date;
  readonly revoked_at: Date | null;
}

const toSecret = (row: SecretRow): ClientSecret => ({
  id: row.id,
  createdAt: iso(row.created_at),
  expiresAt: iso(row.expires_at),
  revokedAt: isoOrNull(row.revoked_at),
});

/** What the funder calls each client, revoked ones included, for the audit log. Unknown ids are left out. */
export async function apiClientNames(
  tx: Tx,
  clientIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(clientIds)];
  if (ids.length === 0) return new Map();
  const rows = await connectDb(tx)
    .selectFrom(CLIENT)
    .select(['id', 'name'])
    .where('id', 'in', ids)
    .execute();
  return new Map(rows.map(({ id, name }) => [id, name]));
}

type Approvers = ReadonlyMap<string, { readonly name: string | null; readonly active: boolean }>;

export function clientHandlers(deps: ConnectDependencies) {
  const selectClients = (tx: Tx) => connectDb(tx).selectFrom(CLIENT).select(clientColumns);
  type ClientRow = Awaited<ReturnType<ReturnType<typeof selectClients>['executeTakeFirstOrThrow']>>;

  const secretsOf = async (tx: Tx, clientIds: readonly string[]): Promise<SecretRow[]> =>
    clientIds.length === 0
      ? []
      : connectDb(tx)
          .selectFrom(SECRET)
          .select(secretColumns)
          .where('client_id', 'in', clientIds)
          .orderBy('created_at', 'desc')
          .orderBy('id')
          .execute();

  /** Who approved each client's changes, with the name and whether they are still an active member. */
  async function approversOf(tx: Tx, rows: readonly ClientRow[]): Promise<Approvers> {
    const ids = [...new Set(rows.flatMap((row) => row.changes_approved_by ?? []))];
    if (ids.length === 0) return new Map();
    const members = await connectDb(tx)
      .selectFrom('app.membership')
      .select(['id', 'status'])
      .where('id', 'in', ids)
      .execute();
    const names = await deps.memberNames(tx, ids);
    return new Map(
      members.map(({ id, status }) => [
        id,
        { name: names.get(id) ?? null, active: status === 'active' },
      ]),
    );
  }

  const approved = (row: ClientRow, approvers: Approvers): Client['changesApproved'] =>
    row.changes_approved_by === null || row.changes_approved_at === null
      ? null
      : {
          at: iso(row.changes_approved_at),
          membershipId: row.changes_approved_by,
          name: approvers.get(row.changes_approved_by)?.name ?? null,
          active: approvers.get(row.changes_approved_by)?.active ?? false,
        };

  const toClient = (
    row: ClientRow,
    secrets: readonly SecretRow[],
    approvers: Approvers,
  ): Client => ({
    id: row.id,
    name: row.name,
    permissions: row.permissions as Client['permissions'],
    ceiling: row.ceiling as Client['ceiling'],
    requestsPerMinute: row.requests_per_minute,
    changesApproved: approved(row, approvers),
    lastUsedAt: isoOrNull(row.last_used_at),
    revokedAt: isoOrNull(row.revoked_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    secrets: secrets.filter((secret) => secret.client_id === row.id).map(toSecret),
  });

  const findRow = (tx: Tx, clientId: string, lock = false): Promise<ClientRow | undefined> => {
    const query = selectClients(tx).where('id', '=', clientId);
    return (lock ? query.forUpdate() : query).executeTakeFirst();
  };

  /** The client's row, locked for a change, or a 404. */
  async function readRow(tx: Tx, clientId: string, lock = false): Promise<ClientRow> {
    const row = await findRow(tx, clientId, lock);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  const readClient = async (tx: Tx, clientId: string): Promise<Client> => {
    const row = await readRow(tx, clientId);
    return toClient(row, await secretsOf(tx, [clientId]), await approversOf(tx, [row]));
  };

  /** The client's row, locked, refused with a 409 if it is revoked. */
  async function liveRow(tx: Tx, clientId: string): Promise<ClientRow> {
    const row = await readRow(tx, clientId, true);
    if (row.revoked_at !== null) throw deps.refuse(409, connectRefusals.revoked);
    return row;
  }

  async function unlessNameTaken<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      throw isTaken(error) ? deps.refuse(409, connectRefusals.nameTaken) : error;
    }
  }

  async function listClients({ tx }: Args<unknown>): Promise<ClientList> {
    const rows = await selectClients(tx)
      .orderBy((eb) => eb('revoked_at', 'is not', null))
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .execute();
    const secrets = await secretsOf(
      tx,
      rows.map((row) => row.id),
    );
    const approvers = await approversOf(tx, rows);
    return { clients: rows.map((row) => toClient(row, secrets, approvers)) };
  }

  const getClient = ({ tx, input }: Args<ClientParams>): Promise<Client> =>
    readClient(tx, input.params.clientId);

  async function createClient({
    tx,
    context,
    input,
  }: Args<{ body: ClientInput }>): Promise<Client> {
    const db = connectDb(tx);
    const { live } = await db
      .selectFrom(CLIENT)
      .select((eb) => eb.fn.countAll<string>().as('live'))
      .where('revoked_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(live) >= MAX_CLIENTS) throw deps.refuse(409, connectRefusals.tooManyClients);
    const actor = context.membership.id;
    const { name, permissions, ceiling, requestsPerMinute } = input.body;
    const { id } = await unlessNameTaken(() =>
      db
        .insertInto(CLIENT)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          name,
          permissions: [...permissions],
          ceiling,
          requests_per_minute: requestsPerMinute,
          changes_approved_by: changesRecords(permissions) ? actor : null,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await context.audit.record({
      action: 'connect.api_client.created',
      entityId: id,
      changes: {
        [`${CLIENT}.permissions`]: { after: [...permissions].sort() },
        [`${CLIENT}.ceiling`]: { after: ceiling },
        [`${CLIENT}.requests_per_minute`]: { after: requestsPerMinute },
      },
    });
    return readClient(tx, id);
  }

  async function updateClient({
    tx,
    context,
    input,
  }: Args<ClientParams & { body: ClientInput }>): Promise<Client> {
    const { clientId } = input.params;
    const row = await liveRow(tx, clientId);
    const before = {
      name: row.name,
      permissions: row.permissions as Client['permissions'],
      ceiling: row.ceiling as Client['ceiling'],
      requestsPerMinute: row.requests_per_minute,
    };
    const changed = clientChanges(before, input.body);
    if (changed.length === 0) return readClient(tx, clientId);
    const { name, permissions, ceiling, requestsPerMinute } = input.body;
    // Whoever chooses what a client may do approves it. A new name or limit is not that.
    const chosen = changed.includes('permissions') || changed.includes('ceiling');
    await unlessNameTaken(() =>
      connectDb(tx)
        .updateTable(CLIENT)
        .set({
          name,
          permissions: [...permissions],
          ceiling,
          requests_per_minute: requestsPerMinute,
          ...(chosen
            ? { changes_approved_by: changesRecords(permissions) ? context.membership.id : null }
            : {}),
          updated_by: context.membership.id,
        })
        .where('id', '=', clientId)
        .execute(),
    );
    await context.audit.record({
      action: 'connect.api_client.changed',
      entityId: clientId,
      changes: {
        // A name is the member's own words, so the event says only that it changed,
        // and what it was is kept beside it (ADR 0141).
        ...(changed.includes('name') ? { [`${CLIENT}.name`]: {} } : {}),
        ...(changed.includes('permissions')
          ? {
              [`${CLIENT}.permissions`]: {
                before: [...before.permissions].sort(),
                after: [...permissions].sort(),
              },
            }
          : {}),
        ...(changed.includes('ceiling')
          ? { [`${CLIENT}.ceiling`]: { before: before.ceiling, after: ceiling } }
          : {}),
        ...(changed.includes('requestsPerMinute')
          ? {
              [`${CLIENT}.requests_per_minute`]: {
                before: before.requestsPerMinute,
                after: requestsPerMinute,
              },
            }
          : {}),
      },
      earlier: changed.includes('name') ? { [`${CLIENT}.name`]: before.name } : {},
    });
    return readClient(tx, clientId);
  }

  /** A member looks again at what the client may change and answers for it from now on. */
  async function approveClientChanges({ tx, context, input }: Args<ClientParams>): Promise<Client> {
    const { clientId } = input.params;
    const row = await liveRow(tx, clientId);
    if (!changesRecords(row.permissions as Client['permissions'])) {
      throw deps.refuse(409, connectRefusals.changesNothing);
    }
    const actor = context.membership.id;
    await connectDb(tx)
      .updateTable(CLIENT)
      .set({ changes_approved_by: actor, updated_by: actor })
      .where('id', '=', clientId)
      .execute();
    await context.audit.record({
      action: 'connect.api_client.approved',
      entityId: clientId,
      changes: {
        [`${CLIENT}.permissions`]: { after: [...row.permissions].sort() },
        [`${CLIENT}.ceiling`]: { after: row.ceiling },
      },
    });
    return readClient(tx, clientId);
  }

  /**
   * Revokes the client and every secret it has. Its tokens stop at once,
   * because a token counts only while its client is live, and its webhooks
   * are sent nothing more. Revoking a revoked client changes nothing.
   */
  async function revokeClient({ tx, context, input }: Args<ClientParams>): Promise<Client> {
    const { clientId } = input.params;
    const row = await readRow(tx, clientId, true);
    if (row.revoked_at !== null) return readClient(tx, clientId);
    const db = connectDb(tx);
    await db
      .updateTable(SECRET)
      .set((eb) => ({ revoked_at: eb.fn<Date>('now', []) }))
      .where('client_id', '=', clientId)
      .where('revoked_at', 'is', null)
      .execute();
    await db
      .updateTable(CLIENT)
      .set((eb) => ({ revoked_at: eb.fn<Date>('now', []), updated_by: context.membership.id }))
      .where('id', '=', clientId)
      .execute();
    await context.audit.record({ action: 'connect.api_client.revoked', entityId: clientId });
    return readClient(tx, clientId);
  }

  async function createClientSecret({
    tx,
    context,
    input,
  }: Args<ClientParams>): Promise<NewClientSecret> {
    const { clientId } = input.params;
    const client = await liveRow(tx, clientId);
    const made = deps.newClientSecret(client.tenant_id);
    let row: SecretRow;
    try {
      row = await connectDb(tx)
        .insertInto(SECRET)
        .values({
          tenant_id: client.tenant_id,
          client_id: clientId,
          secret_hash: made.hash,
          created_by: context.membership.id,
        })
        .returning(secretColumns)
        .executeTakeFirstOrThrow();
    } catch (error) {
      // The database counts the secrets in use, under its lock on the client.
      if ((error as { code?: unknown }).code === CHECK_VIOLATION) {
        throw deps.refuse(409, connectRefusals.tooManySecrets);
      }
      throw error;
    }
    await context.audit.record({
      action: 'connect.api_client_secret.created',
      entityId: row.id,
      changes: { [`${SECRET}.client_id`]: { after: clientId } },
    });
    return { ...toSecret(row), secret: made.value };
  }

  /** Revokes one secret. A secret already revoked, or of a revoked client, stays as it is. */
  async function revokeClientSecret({
    tx,
    context,
    input,
  }: Args<{ params: { clientId: string; secretId: string } }>): Promise<undefined> {
    const { clientId, secretId } = input.params;
    await readRow(tx, clientId, true);
    const db = connectDb(tx);
    const secret = await db
      .selectFrom(SECRET)
      .select('revoked_at')
      .where('id', '=', secretId)
      .where('client_id', '=', clientId)
      .forUpdate()
      .executeTakeFirst();
    if (secret === undefined) throw deps.notFound();
    if (secret.revoked_at !== null) return undefined;
    await db
      .updateTable(SECRET)
      .set((eb) => ({ revoked_at: eb.fn<Date>('now', []) }))
      .where('id', '=', secretId)
      .execute();
    await context.audit.record({
      action: 'connect.api_client_secret.revoked',
      entityId: secretId,
      changes: { [`${SECRET}.client_id`]: { after: clientId } },
    });
    return undefined;
  }

  /** Answers a replayed create with the client as it reads now. */
  const replayClient = ({ tx, id }: ReplayArgs<unknown>): Promise<Client> =>
    id === null ? Promise.reject(deps.notFound()) : readClient(tx, id);

  return {
    listClients,
    getClient,
    createClient,
    updateClient,
    approveClientChanges,
    revokeClient,
    createClientSecret,
    revokeClientSecret,
    replayClient,
    /** The client's row, locked, refused if revoked: for the webhook handlers. */
    liveRow,
    /** The client's row, locked, or undefined: for a form that names a client. */
    findRow: (tx: Tx, clientId: string) => findRow(tx, clientId, true),
  };
}

export type ClientHandlers = ReturnType<typeof clientHandlers>;
