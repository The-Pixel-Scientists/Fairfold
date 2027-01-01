// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An agent's tokens (ADR 0048, control 2; ADR 0056). None of this needs a
// session: a code, a refresh token and an access token each name their
// tenant, so each is looked up by its hash in that tenant's own
// transaction, under row-level security.
//
// - A code is exchanged once, within 60 seconds, by the agent that asked
//   for it, with the verifier of its S256 challenge and the same return
//   address. A second use ends the connection.
// - A refresh token is used once and replaced. A second use ends the
//   connection, since someone else may hold the first one's successors.
// - An access token works for 15 minutes, and only while everything it
//   rests on still holds, read at every call: agent access and connect are
//   on for the tenant, the agent is still registered, the connection is
//   not ended or run out, the membership is active, and the member's
//   sessions have not been revoked or their password reset since they
//   approved it.
//
// Every refusal is the same 401, with nothing about why. A token's value
// leaves the server once and only its hash is kept.

import type { ClientToken } from '@pixel-scientists/domain/api';

import { AGENT_TOKEN_SECONDS, type RevokeReason } from '../contracts/index.ts';
import { agentAccessOn, endConnection, toolsOn, type ToolHere } from './agents.ts';
import { connectDb, funderOf, type ToolEntry, type Tx } from './context.ts';
import { saveDraft as writeDraft, type DraftOutcome } from './drafts.ts';

const CONNECTION = 'connect.agent_connection';
const CODE = 'connect.agent_code';
const TOKEN = 'connect.agent_token';

type Kind = 'code' | 'access' | 'refresh';

interface Named {
  readonly tenantId: string;
  readonly hash: Buffer;
}

export interface GrantDependencies {
  /** The tenant and hash a credential of this kind names, or null if it is not in that form. */
  readonly readCredential: (kind: Kind, value: string) => Named | null;
  /** A new token for the tenant: its value, sent once, and the hash to keep. */
  readonly newCredential: (
    kind: 'access' | 'refresh',
    tenantId: string,
  ) => { readonly value: string; readonly hash: Buffer };
  /** The S256 challenge of a PKCE verifier (RFC 7636): its SHA-256 as base64url. */
  readonly challengeOf: (verifier: string) => string;
  /** Runs `work` in one transaction for the tenant a credential names. */
  readonly inTenant: <T>(tenantId: string, work: (tx: Tx) => Promise<T>) => Promise<T>;
  /**
   * Whether the account lost its access after `since`: its sessions were
   * revoked, or its password was reset (ADR 0010). The auth module answers.
   */
  readonly accessLostSince: (userId: string, tenantId: string, since: Date) => Promise<boolean>;
  /** Records that the server ended a connection, as the system. */
  readonly auditEnded: (tx: Tx, connectionId: string, reason: RevokeReason) => Promise<void>;
  /** Records one tool call, as the member, with the connection named and what it did. */
  readonly auditCall: (
    tx: Tx,
    caller: {
      readonly membershipId: string;
      readonly connectionId: string;
      readonly requestId: string;
    },
    callId: string,
    changes: CallChanges,
  ) => Promise<void>;
  /** The address of a funder's MCP endpoint: the only `resource` its tokens are given for (RFC 8707). */
  readonly endpointOf: (funder: string) => string;
  readonly tools: () => readonly ToolEntry[];
  /** The one refusal: 401, with nothing about why. */
  readonly refuse: () => Error;
  readonly now: () => Date;
}

/** The member an access token acts for, and what it may call right now. */
export interface AgentCaller {
  readonly tenantId: string;
  readonly connectionId: string;
  readonly membershipId: string;
  readonly userId: string;
  /** The slug of the tenant, which the endpoint's address must name. */
  readonly funder: string;
  readonly ceiling: 'internal' | 'personal';
  /** The tools granted, still on for the tenant, and within the ceiling. */
  readonly tools: readonly ToolHere[];
  /** The most tool calls the connection may make in an hour, as an administrator set it for the agent. */
  readonly callsPerHour: number;
  /** The tool calls it has made in the last hour, not counting those refused for the limit. */
  readonly callsInHour: number;
}

/** The status a tool call over its connection's limit is recorded with. */
export const OVER_LIMIT = 429;

interface CodeGrant {
  readonly code: string;
  readonly code_verifier: string;
  readonly client_id: string;
  readonly redirect_uri: string;
  readonly resource?: string | undefined;
}

interface RefreshGrant {
  readonly refresh_token: string;
  readonly client_id: string;
  readonly resource?: string | undefined;
}

/** One tool call, for the record: ids and codes only. */
export interface CallRecord {
  readonly tool: string;
  /** The status the wrapped route answered. */
  readonly status: number;
  readonly recordIds: readonly string[];
  /** The id of the agent's request, which the audit event carries. */
  readonly requestId: string;
}

/** What the audit log says of one tool call (control 5), by field id. */
export type CallChanges = Readonly<
  Record<string, { readonly after: string | number | readonly string[] }>
>;

const callChanges = (
  connectionId: string,
  { tool, status, recordIds }: Pick<CallRecord, 'tool' | 'status' | 'recordIds'>,
): CallChanges => ({
  'connect.agent_call.tool': { after: tool },
  'connect.agent_call.connection_id': { after: connectionId },
  'connect.agent_call.record_ids': { after: recordIds },
  'connect.agent_call.status': { after: status },
});

/**
 * The tool calls the audit log is about to show, each with the name its agent
 * has now. The changes are for the events written before they held them (#1201).
 */
export async function agentCallsById(
  tx: Tx,
  callIds: readonly string[],
): Promise<ReadonlyMap<string, { readonly agent: string; readonly changes: CallChanges }>> {
  if (callIds.length === 0) return new Map();
  const rows = await connectDb(tx)
    .selectFrom('connect.agent_call as call')
    .innerJoin('connect.agent_connection as connection', 'connection.id', 'call.connection_id')
    .innerJoin('connect.agent_client as client', 'client.id', 'connection.agent_client_id')
    .select(['call.id', 'call.connection_id', 'call.tool', 'call.status', 'call.record_ids'])
    .select('client.name')
    .where('call.id', 'in', [...callIds])
    .execute();
  return new Map(
    rows.map((row) => [
      row.id,
      {
        agent: row.name,
        changes: callChanges(row.connection_id, {
          tool: row.tool,
          status: row.status,
          recordIds: row.record_ids,
        }),
      },
    ]),
  );
}

export function grantHandlers(deps: GrantDependencies) {
  const end = async (tx: Tx, connectionId: string, reason: RevokeReason): Promise<void> => {
    if (await endConnection(tx, connectionId, reason)) {
      await deps.auditEnded(tx, connectionId, reason);
    }
  };

  /**
   * The connection, if everything it rests on still holds; otherwise null.
   * A connection whose member has lost their access is ended here, so the
   * transaction that finds it out must commit.
   */
  async function live(tx: Tx, connectionId: string) {
    const db = connectDb(tx);
    const found = await db
      .selectFrom(`${CONNECTION} as n`)
      .innerJoin('connect.agent_client as c', (join) =>
        join.onRef('c.tenant_id', '=', 'n.tenant_id').onRef('c.id', '=', 'n.agent_client_id'),
      )
      .innerJoin('app.membership as m', 'm.id', 'n.membership_id')
      .select([
        'n.id',
        'n.tenant_id',
        'n.agent_client_id',
        'n.membership_id',
        'n.tools',
        'n.ceiling',
        'n.created_at',
        'c.calls_per_hour',
        'm.user_id',
        'm.status',
      ])
      .where('n.id', '=', connectionId)
      .where('n.revoked_at', 'is', null)
      .where('n.expires_at', '>', deps.now())
      .where('c.removed_at', 'is', null)
      .executeTakeFirst();
    if (found === undefined || !(await agentAccessOn(tx))) return null;
    const switched = await db
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'connect')
      .executeTakeFirst();
    if (switched?.enabled !== true) return null;
    if (
      found.status !== 'active' ||
      (await deps.accessLostSince(found.user_id, found.tenant_id, found.created_at))
    ) {
      await end(tx, found.id, 'access_lost');
      return null;
    }
    return found;
  }

  type Live = NonNullable<Awaited<ReturnType<typeof live>>>;

  /** A new access token and refresh token for the connection. */
  async function issue(tx: Tx, connection: Live): Promise<ClientToken> {
    const db = connectDb(tx);
    const access = deps.newCredential('access', connection.tenant_id);
    const refresh = deps.newCredential('refresh', connection.tenant_id);
    const row = { tenant_id: connection.tenant_id, connection_id: connection.id };
    await db
      .insertInto(TOKEN)
      .values([
        { ...row, kind: 'access', token_hash: access.hash },
        { ...row, kind: 'refresh', token_hash: refresh.hash },
      ])
      .execute();
    await db
      .updateTable(CONNECTION)
      .set({ last_used_at: deps.now() })
      .where('id', '=', connection.id)
      .execute();
    const scope = [...connection.tools, ...(connection.ceiling === 'personal' ? ['personal'] : [])];
    return {
      access_token: access.value,
      token_type: 'Bearer',
      expires_in: AGENT_TOKEN_SECONDS,
      refresh_token: refresh.value,
      scope: scope.join(' '),
    };
  }

  /** Whether a grant that names a `resource` names this funder's endpoint. One that names none is for it. */
  const forThisFunder = async (tx: Tx, resource: string | undefined): Promise<boolean> => {
    if (resource === undefined) return true;
    const funder = await funderOf(tx);
    return funder !== undefined && resource === deps.endpointOf(funder);
  };

  /** A member's approval, turned into the connection's first tokens. */
  async function exchangeCode(grant: CodeGrant): Promise<ClientToken> {
    const named = deps.readCredential('code', grant.code);
    if (named === null) throw deps.refuse();
    const answer = await deps.inTenant(named.tenantId, async (tx) => {
      if (!(await forThisFunder(tx, grant.resource))) return null;
      const db = connectDb(tx);
      const code = await db
        .selectFrom(CODE)
        .select(['id', 'connection_id', 'challenge', 'redirect_uri', 'used_at', 'expires_at'])
        .where('code_hash', '=', named.hash)
        .forUpdate()
        .executeTakeFirst();
      if (code === undefined) return null;
      if (code.used_at !== null) {
        await end(tx, code.connection_id, 'code_reused');
        return null;
      }
      const connection = await live(tx, code.connection_id);
      if (
        connection === null ||
        code.expires_at <= deps.now() ||
        connection.agent_client_id !== grant.client_id ||
        code.redirect_uri !== grant.redirect_uri ||
        deps.challengeOf(grant.code_verifier) !== code.challenge
      ) {
        return null;
      }
      await db.updateTable(CODE).set({ used_at: deps.now() }).where('id', '=', code.id).execute();
      return issue(tx, connection);
    });
    if (answer === null) throw deps.refuse();
    return answer;
  }

  /** A refresh token, used once, for the next access token and refresh token. */
  async function refresh(grant: RefreshGrant): Promise<ClientToken> {
    const named = deps.readCredential('refresh', grant.refresh_token);
    if (named === null) throw deps.refuse();
    const answer = await deps.inTenant(named.tenantId, async (tx) => {
      if (!(await forThisFunder(tx, grant.resource))) return null;
      const db = connectDb(tx);
      const token = await db
        .selectFrom(TOKEN)
        .select(['id', 'connection_id', 'used_at', 'expires_at'])
        .where('token_hash', '=', named.hash)
        .where('kind', '=', 'refresh')
        .forUpdate()
        .executeTakeFirst();
      if (token === undefined) return null;
      if (token.used_at !== null) {
        await end(tx, token.connection_id, 'token_reused');
        return null;
      }
      if (token.expires_at <= deps.now()) return null;
      const connection = await live(tx, token.connection_id);
      if (connection === null || connection.agent_client_id !== grant.client_id) return null;
      await db.updateTable(TOKEN).set({ used_at: deps.now() }).where('id', '=', token.id).execute();
      return issue(tx, connection);
    });
    if (answer === null) throw deps.refuse();
    return answer;
  }

  /** Who an access token acts for and what it may call now; null for any token that does not count. */
  async function readAccess(value: string): Promise<AgentCaller | null> {
    const named = deps.readCredential('access', value);
    if (named === null) return null;
    return deps.inTenant(named.tenantId, async (tx) => {
      const token = await connectDb(tx)
        .selectFrom(TOKEN)
        .select('connection_id')
        .where('token_hash', '=', named.hash)
        .where('kind', '=', 'access')
        .where('expires_at', '>', deps.now())
        .executeTakeFirst();
      if (token === undefined) return null;
      const connection = await live(tx, token.connection_id);
      if (connection === null) return null;
      const funder = await funderOf(tx);
      if (funder === undefined) return null;
      const ceiling = connection.ceiling === 'personal' ? 'personal' : 'internal';
      const tools = (await toolsOn(tx, deps.tools())).filter(
        (tool) =>
          connection.tools.includes(tool.name) &&
          (tool.carries === 'internal' || (tool.personal && ceiling === 'personal')),
      );
      const { calls } = await connectDb(tx)
        .selectFrom('connect.agent_call')
        .select((eb) => eb.fn.countAll<string>().as('calls'))
        .where('connection_id', '=', connection.id)
        .where('created_at', '>', new Date(deps.now().getTime() - 3_600_000))
        .where('status', '<>', OVER_LIMIT)
        .executeTakeFirstOrThrow();
      return {
        tenantId: connection.tenant_id,
        connectionId: connection.id,
        membershipId: connection.membership_id,
        userId: connection.user_id,
        funder,
        ceiling,
        tools,
        callsPerHour: connection.calls_per_hour,
        callsInHour: Number(calls),
      };
    });
  }

  /** Records a tool call and its audit event (control 5), and that the connection was used. */
  async function recordCall(caller: AgentCaller, call: CallRecord): Promise<void> {
    await deps.inTenant(caller.tenantId, async (tx) => {
      const db = connectDb(tx);
      const { id } = await db
        .insertInto('connect.agent_call')
        .values({
          tenant_id: caller.tenantId,
          connection_id: caller.connectionId,
          tool: call.tool,
          status: call.status,
          record_ids: [...call.recordIds],
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await db
        .updateTable(CONNECTION)
        .set({ last_used_at: deps.now() })
        .where('id', '=', caller.connectionId)
        .where('revoked_at', 'is', null)
        .execute();
      await deps.auditCall(
        tx,
        {
          membershipId: caller.membershipId,
          connectionId: caller.connectionId,
          requestId: call.requestId,
        },
        id,
        callChanges(caller.connectionId, call),
      );
    });
  }

  /**
   * The drafting tool (issue #127): saves a draft for the caller's member,
   * in the caller's tenant. The draft waits for that member and changes
   * nothing else.
   */
  function saveDraft(caller: AgentCaller, args: unknown): Promise<DraftOutcome> {
    return deps.inTenant(caller.tenantId, (tx) => writeDraft(tx, caller, args));
  }

  return { exchangeCode, refresh, readAccess, recordCall, saveDraft };
}

export type GrantHandlers = ReturnType<typeof grantHandlers>;
