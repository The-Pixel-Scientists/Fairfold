// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Agent access in the console (ADR 0048, ADR 0056). Administrators switch
// it on for the tenant, choose the tools and register the agents the tenant
// allows; any console member may then let a registered agent act for them,
// and end what they allowed. Every handler runs in the request's
// transaction, as the session's member, after the platform has checked the
// module switch, the permission and the step-up window.
//
// A connection grants tools by name and nothing wider. What a tool may do
// is decided again at every call, from the member's own permissions at that
// moment; this file only records what the member allowed. A code leaves
// the server once, in the address the browser is sent to, and only its
// hash is kept. Audit events hold ids, codes and tool names.

import { moduleIds, moduleOn, type ModuleId } from '@pixel-scientists/domain/platform';

import {
  MAX_AGENT_CLIENTS,
  connectRefusals,
  redirectUriMatches,
  type AgentAccess,
  type AgentAccessInput,
  type AgentAccessState,
  type AgentClient,
  type AgentClientInput,
  type AgentConnection,
  type AgentLimitInput,
  type AgentTool,
  type AgentToolInput,
  type Authorisation,
  type AuthorisationInput,
  type Consent,
  type ConsentQuery,
  type MyConnections,
  type RevokeReason,
} from '../contracts/index.ts';
import {
  connectDb,
  funderHere,
  iso,
  isoOrNull,
  isTaken,
  type Args,
  type ConnectDependencies,
  type ReplayArgs,
  type ToolEntry,
  type Tx,
} from './context.ts';

const SETTINGS = 'connect.agent_settings';
const TOOL = 'connect.agent_tool';
const CLIENT = 'connect.agent_client';
const CONNECTION = 'connect.agent_connection';

/** The most connections the administrator's screen lists, the newest first. */
const LISTED_CONNECTIONS = 200;

/** A tool nobody here has switched on is as shipped, so that the first change to it is checked too. */
const AS_SHIPPED = new Date(0);

/** When a tool was last switched on or changed here, held still for a save. One that is off is as shipped. */
export async function agentToolChange(tx: Tx, tool: string): Promise<Date> {
  const row = await connectDb(tx)
    .selectFrom(TOOL)
    .select('updated_at')
    .where('tool', '=', tool)
    .forUpdate()
    .executeTakeFirst();
  return row?.updated_at ?? AS_SHIPPED;
}

/** Whether agent access is on, and when the settings it is kept with last changed. */
async function readAccess(tx: Tx): Promise<AgentAccessState> {
  const row = await connectDb(tx)
    .selectFrom(SETTINGS)
    .select(['enabled', 'updated_at'])
    .executeTakeFirst();
  return { enabled: row?.enabled === true, updatedAt: isoOrNull(row?.updated_at ?? null) };
}

/** Whether agent access is on for the transaction's tenant (control 1). */
export async function agentAccessOn(tx: Tx): Promise<boolean> {
  const row = await connectDb(tx).selectFrom(SETTINGS).select('enabled').executeTakeFirst();
  return row?.enabled === true;
}

/**
 * Whether a tool's module is on, from the tenant's switched-on modules: the
 * platform and party are always on, so their tools need no switch.
 */
function isOn(switchedOn: readonly { readonly module: string }[]): (module: string) => boolean {
  const on = new Set(switchedOn.map((row) => row.module));
  return (module) =>
    (moduleIds as readonly string[]).includes(module) &&
    moduleOn(module as ModuleId, on.has(module));
}

/** A tool that is on for the tenant, and whether it may carry personal data there. */
export interface ToolHere extends ToolEntry {
  readonly personal: boolean;
}

/**
 * The catalogue's tools that are on for the transaction's tenant: enabled
 * by an administrator, and of a module that is itself switched on. A tool
 * of a module that is off does not exist here (control 1).
 */
export async function toolsOn(tx: Tx, catalogue: readonly ToolEntry[]): Promise<ToolHere[]> {
  const db = connectDb(tx);
  const modules = await db
    .selectFrom('app.tenant_module')
    .select('module')
    .where('enabled', '=', true)
    .execute();
  const on = isOn(modules);
  const rows = await db.selectFrom(TOOL).select(['tool', 'personal']).execute();
  const enabled = new Map(rows.map((row) => [row.tool, row.personal]));
  return catalogue
    .filter((tool) => on(tool.module) && enabled.has(tool.name))
    .map((tool) => ({
      ...tool,
      personal: tool.carries === 'personal' && enabled.get(tool.name) === true,
    }));
}

/**
 * Ends a connection, at once: its tokens count only while it is live. A
 * connection that has already ended stays as it is. Returns whether this
 * call ended it.
 */
export async function endConnection(
  tx: Tx,
  connectionId: string,
  reason: RevokeReason,
): Promise<boolean> {
  const ended = await connectDb(tx)
    .updateTable(CONNECTION)
    .set({ revoked_at: new Date(), revoke_reason: reason })
    .where('id', '=', connectionId)
    .where('revoked_at', 'is', null)
    .executeTakeFirst();
  return ended.numUpdatedRows > 0n;
}

export function agentHandlers(deps: ConnectDependencies) {
  const selectClients = (tx: Tx) =>
    connectDb(tx)
      .selectFrom(CLIENT)
      .select([
        'id',
        'name',
        'redirect_uris',
        'calls_per_hour',
        'removed_at',
        'created_at',
        'updated_at',
      ]);

  type ClientRow = Awaited<ReturnType<ReturnType<typeof selectClients>['executeTakeFirstOrThrow']>>;

  const toClient = (row: ClientRow): AgentClient => ({
    id: row.id,
    name: row.name,
    redirectUris: row.redirect_uris,
    callsPerHour: row.calls_per_hour,
    removedAt: isoOrNull(row.removed_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  });

  const selectConnections = (tx: Tx) =>
    connectDb(tx)
      .selectFrom(`${CONNECTION} as n`)
      .innerJoin(`${CLIENT} as c`, (join) =>
        join.onRef('c.tenant_id', '=', 'n.tenant_id').onRef('c.id', '=', 'n.agent_client_id'),
      )
      .select([
        'n.id',
        'n.agent_client_id',
        'c.name',
        'n.membership_id',
        'n.tools',
        'n.ceiling',
        'n.created_at',
        'n.last_used_at',
        'n.expires_at',
        'n.revoked_at',
        'n.revoke_reason',
      ])
      .orderBy('n.created_at', 'desc')
      .orderBy('n.id');

  type ConnectionRow = Awaited<
    ReturnType<ReturnType<typeof selectConnections>['executeTakeFirstOrThrow']>
  >;

  const toConnection = (row: ConnectionRow, reader: string): AgentConnection => ({
    id: row.id,
    client: { id: row.agent_client_id, name: row.name },
    membershipId: row.membership_id,
    mine: row.membership_id === reader,
    tools: row.tools,
    ceiling: row.ceiling as AgentConnection['ceiling'],
    createdAt: iso(row.created_at),
    lastUsedAt: isoOrNull(row.last_used_at),
    expiresAt: iso(row.expires_at),
    revokedAt: isoOrNull(row.revoked_at),
    revokeReason: row.revoke_reason as RevokeReason | null,
  });

  /** Every tool of a module that is on here, with whether an administrator has enabled it. */
  async function toolsHere(tx: Tx): Promise<AgentTool[]> {
    const db = connectDb(tx);
    const modules = await db
      .selectFrom('app.tenant_module')
      .select('module')
      .where('enabled', '=', true)
      .execute();
    const on = isOn(modules);
    const rows = await db.selectFrom(TOOL).select(['tool', 'personal', 'updated_at']).execute();
    const enabled = new Map(rows.map((row) => [row.tool, row]));
    return deps
      .tools()
      .filter((tool) => on(tool.module))
      .map((tool) => ({
        ...tool,
        enabled: enabled.has(tool.name),
        personal: tool.carries === 'personal' && enabled.get(tool.name)?.personal === true,
        updatedAt: iso(enabled.get(tool.name)?.updated_at ?? AS_SHIPPED),
      }));
  }

  async function getAgentAccess({ tx, context }: Args<unknown>): Promise<AgentAccess> {
    const clients = await selectClients(tx)
      .orderBy((eb) => eb('removed_at', 'is not', null))
      .orderBy('name')
      .execute();
    const connections = await selectConnections(tx).limit(LISTED_CONNECTIONS).execute();
    return {
      ...(await readAccess(tx)),
      endpoint: deps.endpointOf(await funderHere(tx)),
      tools: await toolsHere(tx),
      clients: clients.map(toClient),
      connections: connections.map((row) => toConnection(row, context.membership.id)),
    };
  }

  /**
   * Switches agent access on or off for the tenant. Off refuses every
   * connection at once, because each call reads the switch; connections
   * are kept, and work again if it is switched back on before they lapse.
   */
  async function setAgentAccess({
    tx,
    context,
    input,
  }: Args<{ body: AgentAccessInput }>): Promise<AgentAccessState> {
    const db = connectDb(tx);
    const { enabled } = input.body;
    const actor = context.membership.id;
    const before = await db
      .selectFrom(SETTINGS)
      .select(['id', 'enabled'])
      .forUpdate()
      .executeTakeFirst();
    if (before?.enabled === enabled) return readAccess(tx);
    if (before === undefined && !enabled) return readAccess(tx);
    const { id } =
      before === undefined
        ? await db
            .insertInto(SETTINGS)
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              enabled,
              updated_by: actor,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable(SETTINGS)
            .set({ enabled, updated_by: actor })
            .where('id', '=', before.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'connect.agent_access.changed',
      entityId: id,
      changes: { [`${SETTINGS}.enabled`]: { before: before?.enabled ?? false, after: enabled } },
    });
    return readAccess(tx);
  }

  /** Switches one tool on or off for the tenant. A tool the server does not offer here is a 404. */
  async function setAgentTool({
    tx,
    context,
    input,
  }: Args<{ body: AgentToolInput }>): Promise<AgentTool> {
    const db = connectDb(tx);
    const name = input.body.tool;
    const known = (await toolsHere(tx)).find((tool) => tool.name === name);
    if (known === undefined) throw deps.notFound();
    const personal = input.body.personal && known.carries === 'personal';
    const actor = context.membership.id;
    const before = await db
      .selectFrom(TOOL)
      .select(['id', 'personal'])
      .where('tool', '=', name)
      .forUpdate()
      .executeTakeFirst();

    if (!input.body.enabled) {
      if (before !== undefined) {
        await db.deleteFrom(TOOL).where('id', '=', before.id).execute();
        await context.audit.record({
          action: 'connect.agent_tool.disabled',
          entityId: before.id,
          changes: { [`${TOOL}.tool`]: { before: name } },
        });
      }
      return { ...known, enabled: false, personal: false, updatedAt: iso(AS_SHIPPED) };
    }

    if (before === undefined) {
      const { id } = await db
        .insertInto(TOOL)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          tool: name,
          personal,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'connect.agent_tool.enabled',
        entityId: id,
        changes: { [`${TOOL}.tool`]: { after: name }, [`${TOOL}.personal`]: { after: personal } },
      });
    } else if (before.personal !== personal) {
      await db
        .updateTable(TOOL)
        .set({ personal, updated_by: actor })
        .where('id', '=', before.id)
        .execute();
      await context.audit.record({
        action: 'connect.agent_tool.enabled',
        entityId: before.id,
        changes: {
          [`${TOOL}.tool`]: { after: name },
          [`${TOOL}.personal`]: { before: before.personal, after: personal },
        },
      });
    }
    return { ...known, enabled: true, personal, updatedAt: iso(await agentToolChange(tx, name)) };
  }

  async function createAgentClient({
    tx,
    context,
    input,
  }: Args<{ body: AgentClientInput }>): Promise<AgentClient> {
    const db = connectDb(tx);
    const { live } = await db
      .selectFrom(CLIENT)
      .select((eb) => eb.fn.countAll<string>().as('live'))
      .where('removed_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(live) >= MAX_AGENT_CLIENTS) {
      throw deps.refuse(409, connectRefusals.tooManyAgentClients);
    }
    const actor = context.membership.id;
    let id: string;
    try {
      ({ id } = await db
        .insertInto(CLIENT)
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          name: input.body.name,
          redirect_uris: [...input.body.redirectUris],
          calls_per_hour: input.body.callsPerHour,
          created_by: actor,
          updated_by: actor,
        }))
        .returning('id')
        .executeTakeFirstOrThrow());
    } catch (error) {
      if (isTaken(error)) throw deps.refuse(409, connectRefusals.agentNameTaken);
      throw error;
    }
    await context.audit.record({ action: 'connect.agent_client.created', entityId: id });
    return toClient(await selectClients(tx).where('id', '=', id).executeTakeFirstOrThrow());
  }

  /** Answers a replayed registration with the agent as it reads now. */
  async function replayAgentClient({ tx, id }: ReplayArgs<unknown>): Promise<AgentClient> {
    const row =
      id === null ? undefined : await selectClients(tx).where('id', '=', id).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return toClient(row);
  }

  /** Changes how many tool calls an hour each connection of a live agent may make. */
  async function setAgentLimit({
    tx,
    context,
    input,
  }: Args<{ params: { agentClientId: string }; body: AgentLimitInput }>): Promise<AgentClient> {
    const { agentClientId } = input.params;
    const row = await selectClients(tx)
      .where('id', '=', agentClientId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.removed_at !== null) throw deps.refuse(409, connectRefusals.agentRemoved);
    const { callsPerHour } = input.body;
    if (row.calls_per_hour === callsPerHour) return toClient(row);
    await connectDb(tx)
      .updateTable(CLIENT)
      .set({ calls_per_hour: callsPerHour, updated_by: context.membership.id })
      .where('id', '=', agentClientId)
      .execute();
    await context.audit.record({
      action: 'connect.agent_client.changed',
      entityId: agentClientId,
      changes: {
        [`${CLIENT}.calls_per_hour`]: { before: row.calls_per_hour, after: callsPerHour },
      },
    });
    return toClient(
      await selectClients(tx).where('id', '=', agentClientId).executeTakeFirstOrThrow(),
    );
  }

  /** Removes a registered agent and ends every connection made through it. */
  async function removeAgentClient({
    tx,
    context,
    input,
  }: Args<{ params: { agentClientId: string } }>): Promise<AgentClient> {
    const db = connectDb(tx);
    const { agentClientId } = input.params;
    const row = await selectClients(tx)
      .where('id', '=', agentClientId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (row.removed_at !== null) return toClient(row);
    const live = await db
      .selectFrom(CONNECTION)
      .select('id')
      .where('agent_client_id', '=', agentClientId)
      .where('revoked_at', 'is', null)
      .execute();
    for (const connection of live) {
      await endConnection(tx, connection.id, 'client_removed');
      await context.audit.record({
        action: 'connect.agent_connection.revoked',
        entityId: connection.id,
        changes: { [`${CONNECTION}.revoke_reason`]: { after: 'client_removed' } },
      });
    }
    await db
      .updateTable(CLIENT)
      .set({ removed_at: new Date(), updated_by: context.membership.id })
      .where('id', '=', agentClientId)
      .execute();
    await context.audit.record({ action: 'connect.agent_client.removed', entityId: agentClientId });
    return toClient(
      await selectClients(tx).where('id', '=', agentClientId).executeTakeFirstOrThrow(),
    );
  }

  /** Ends a connection for `reason`, or a 404 when `only` names a member whose connection it is not. */
  async function revoke(
    tx: Tx,
    context: Args<unknown>['context'],
    connectionId: string,
    reason: RevokeReason,
    only?: string,
  ): Promise<AgentConnection> {
    const read = () => selectConnections(tx).where('n.id', '=', connectionId).executeTakeFirst();
    const row = await read();
    if (row === undefined || (only !== undefined && row.membership_id !== only)) {
      throw deps.notFound();
    }
    if (await endConnection(tx, connectionId, reason)) {
      await context.audit.record({
        action: 'connect.agent_connection.revoked',
        entityId: connectionId,
        changes: { [`${CONNECTION}.revoke_reason`]: { after: reason } },
      });
    }
    return toConnection((await read()) ?? row, context.membership.id);
  }

  const revokeAgentConnection = ({
    tx,
    context,
    input,
  }: Args<{ params: { connectionId: string } }>): Promise<AgentConnection> =>
    revoke(tx, context, input.params.connectionId, 'by_administrator');

  const revokeMyAgentConnection = ({
    tx,
    context,
    input,
  }: Args<{ params: { connectionId: string } }>): Promise<AgentConnection> =>
    revoke(tx, context, input.params.connectionId, 'by_member', context.membership.id);

  async function listMyAgentConnections({ tx, context }: Args<unknown>): Promise<MyConnections> {
    const rows = await selectConnections(tx)
      .where('n.membership_id', '=', context.membership.id)
      .limit(LISTED_CONNECTIONS)
      .execute();
    return {
      connections: rows.map((row) => toConnection(row, context.membership.id)),
      tools: deps.tools().map(({ name, title, does }) => ({ name, title, does })),
    };
  }

  /**
   * The registered agent a request names, with the tools on offer, or a
   * refusal in plain words. An agent that is not registered, or a return
   * address that is not one of its own, is refused here and the browser is
   * never sent to it (OAuth 2.1, section 4.1.2.1).
   */
  async function offered(tx: Tx, query: ConsentQuery) {
    if (!(await agentAccessOn(tx))) throw deps.refuse(409, connectRefusals.agentAccessOff);
    const client = await selectClients(tx)
      .where('id', '=', query.clientId)
      .where('removed_at', 'is', null)
      .executeTakeFirst();
    if (client === undefined || !redirectUriMatches(client.redirect_uris, query.redirectUri)) {
      throw deps.refuse(409, connectRefusals.agentNotRegistered);
    }
    return { client, tools: await toolsOn(tx, deps.tools()) };
  }

  /** Only the tools the member's own role can use, so nobody agrees to what could never happen (#1205). */
  async function getAgentConsent({
    tx,
    context,
    input,
  }: Args<{ query: ConsentQuery }>): Promise<Consent> {
    const { client, tools } = await offered(tx, input.query);
    const { permissions } = context.membership;
    return {
      client: { id: client.id, name: client.name },
      issuer: deps.endpointOf(await funderHere(tx)),
      tools: tools.filter(({ needs }) => needs.every((permission) => permissions.has(permission))),
    };
  }

  /**
   * Records the member's approval as a connection, and answers where to
   * send their browser: the agent's return address with a code that works
   * once, for 60 seconds, and only with the verifier of the challenge the
   * agent sent (PKCE, S256).
   */
  async function authoriseAgent({
    tx,
    context,
    input,
  }: Args<{ body: AuthorisationInput }>): Promise<Authorisation> {
    const db = connectDb(tx);
    const { body } = input;
    const { client, tools } = await offered(tx, body);
    const chosen = tools.filter((tool) => body.tools.includes(tool.name));
    if (chosen.length !== body.tools.length) {
      throw deps.refuse(409, connectRefusals.toolNotEnabled);
    }
    if (body.personal && !chosen.some((tool) => tool.personal)) {
      throw deps.refuse(409, connectRefusals.personalNotAllowed);
    }
    const ceiling = body.personal ? 'personal' : 'internal';
    const granted = chosen.map((tool) => tool.name).sort();

    const connection = await db
      .insertInto(CONNECTION)
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        agent_client_id: client.id,
        membership_id: context.membership.id,
        tools: granted,
        ceiling,
      }))
      .returning(['id', 'tenant_id'])
      .executeTakeFirstOrThrow();
    const code = deps.newAgentCode(connection.tenant_id);
    await db
      .insertInto('connect.agent_code')
      .values({
        tenant_id: connection.tenant_id,
        connection_id: connection.id,
        code_hash: code.hash,
        challenge: body.codeChallenge,
        redirect_uri: body.redirectUri,
      })
      .execute();
    await context.audit.record({
      action: 'connect.agent_connection.created',
      entityId: connection.id,
      changes: {
        [`${CONNECTION}.agent_client_id`]: { after: client.id },
        [`${CONNECTION}.tools`]: { after: granted },
        [`${CONNECTION}.ceiling`]: { after: ceiling },
      },
    });

    const redirectTo = new URL(body.redirectUri);
    redirectTo.searchParams.set('code', code.value);
    if (body.state !== undefined) redirectTo.searchParams.set('state', body.state);
    redirectTo.searchParams.set('iss', deps.endpointOf(await funderHere(tx)));
    return { redirectTo: redirectTo.href };
  }

  return {
    getAgentAccess,
    setAgentAccess,
    setAgentTool,
    createAgentClient,
    replayAgentClient,
    removeAgentClient,
    setAgentLimit,
    revokeAgentConnection,
    listMyAgentConnections,
    revokeMyAgentConnection,
    getAgentConsent,
    authoriseAgent,
  };
}
