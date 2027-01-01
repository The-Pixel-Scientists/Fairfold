// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one place that decides whether a caller may run a route (ADR 0004,
// ADR 0010, ADR 0016). It checks permissions, never role names: roles reach
// this code only through the domain's role map.
//
// It runs in three steps. checkSession() needs no database and runs before
// the request body is read: the right app, a session in the state the route
// needs, and re-authentication for step-up. checkMember() also runs before
// the body is read, so a caller who may not use a route is refused the same
// way whatever body it sends: an active membership, the module switched on
// and the permission. asMember() runs inside the session's tenant
// transaction: those checks again, then the route's scope rule.
//
// An API client (ADR 0044, ADR 0055) comes through the same three steps
// with its verified token in place of a session. It reaches a console route
// marked `outside` and nothing else, under the permissions its
// administrator chose, and only where the route carries no more than the
// client's ceiling. It has no membership, so no access row and no
// break-glass grant is ever its own: a restricted record reads as missing.
// Where it creates or changes a record (ADR 0066), the member who approved
// its changes answers for them: the record's own columns name that member,
// and the audit event names the client, with that member beside it.
//
// An agent's tool call (ADR 0048, ADR 0056) is its member's own request:
// the same membership, permissions and reach, read at that moment. It is
// narrowed to the one route the tool wraps and to the connection's
// ceiling, break-glass never counts for it, and its audit events name the
// connection beside the member.
//
// A refusal is an ApiError with a code for the log. Denials are logged, not
// audited. A caller learns no more from a refusal than it needs: 401 to sign
// in, 403 for a missing permission, 404 for anything it may not know exists.

import { nameApiClient, nameSessionToken } from '@pixel-scientists/db';
import {
  clientChange,
  clientReach,
  proposalName,
  proposalOf,
  toolName,
  toolReach,
  type RouteContract,
} from '@pixel-scientists/domain/api';
import {
  clientGrantable,
  clientReadFor,
  funderRolesFrom,
  permissionsFor,
  switchableModuleIds,
  type ModuleId,
  type Permission,
} from '@pixel-scientists/domain/platform';

import { trustedSessionUser } from '../../../../packages/db/src/tenant-context.ts';
import type { AuditActor } from '../audit/writer.ts';
import {
  auditFor,
  type AuditFor,
  type OwnTransaction,
  type PolicyContext,
  type RequestContext,
  type RequestSession,
} from '../context.ts';
import type { InTenant, TenantTransaction } from '../database.ts';
import { openTo } from '../membership-status.ts';
import { recordConfigVersion } from '../platform/config-versions.ts';
import { ApiError } from '../problems.ts';
import type { ScopeInput, ScopeResolvers } from './scopes.ts';

/** How long re-authentication counts as recent (ADR 0010). */
export const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

/** What the policy reads from the database; the migration is packages/db/migrations/0002_app_tenancy. */
type PolicyTables = {
  'app.membership': { id: string; user_id: string; roles: string[]; status: string };
  'app.tenant_module': { module: string; enabled: boolean };
  /** A funder's own permissions for its roles (migration 0199). */
  'app.tenant_role': { key: string; permissions: string[] };
};

type Reason =
  | 'no_session'
  | 'mfa_pending'
  | 'wrong_session'
  | 'step_up'
  | 'no_membership'
  | 'module_off'
  | 'no_permission'
  | 'out_of_scope'
  | 'client_route'
  | 'client_ceiling'
  | 'agent_route'
  | 'agent_ceiling';

function refuse(status: 401 | 403 | 404, reason: Reason, detail?: string): ApiError {
  return new ApiError(status, detail, { reason });
}

/** MFA is settled for staff by a code, and for applicants, who have none, not at all. */
function mfaSettled(session: RequestSession): boolean {
  return session.mfa === 'complete' || (session.mfa === 'not_required' && session.app === 'portal');
}

function mfaWaiting(session: RequestSession): boolean {
  return session.mfa === 'enrol' || session.mfa === 'verify';
}

/** Throws unless the session re-authenticated within the window; a future time never counts. */
function checkStepUp(session: RequestSession, now: number): void {
  const at = session.recentAuthAt?.getTime();
  if (at === undefined || now - at > STEP_UP_WINDOW_MS || at > now) {
    throw refuse(403, 'step_up', 'Confirm it is you again, then try again.');
  }
}

/** Throws unless the session is what the route needs. Reads nothing but the context. */
export function checkSession(
  route: RouteContract,
  context: RequestContext,
  now: number = Date.now(),
): void {
  if (route.audience === 'public') return;
  const { session } = context;

  // An API client first, so that no rule below can let one through by accident.
  if (session?.client !== undefined) {
    checkClient(route, session.client);
    return;
  }

  // An agent's call is the member's own request, narrowed to one tool's
  // route. Every check below still applies to the member.
  if (session?.agent !== undefined) checkAgent(route, session.agent);

  if (route.audience === 'auth') {
    if (route.session === 'none') return;
    if (session === null) throw refuse(401, 'no_session');
    if (context.app !== session.app) throw refuse(403, 'wrong_session');
    if (route.session === 'mfa_pending' && !mfaWaiting(session)) {
      throw refuse(403, 'wrong_session');
    }
    if (route.session === 'complete' && !mfaSettled(session)) throw refuse(401, 'mfa_pending');
    if (route.stepUp === true) checkStepUp(session, now);
    return;
  }

  if (session === null) throw refuse(401, 'no_session');
  if (!mfaSettled(session)) throw refuse(401, 'mfa_pending');
  if (context.app !== route.audience || session.app !== route.audience) {
    throw refuse(403, 'wrong_session');
  }
  if (route.stepUp === true) checkStepUp(session, now);
}

/**
 * Throws unless an API client may call the route: a console read or change
 * marked `outside`, under a permission a client may hold and this one does,
 * that carries no more than the client's ceiling. A change answers with the
 * record, so it also needs the permission to read one, and a member who
 * approved this client's changes.
 */
function checkClient(route: RouteContract, client: NonNullable<RequestSession['client']>): void {
  const carries = clientReach(route);
  if (carries === null || route.audience !== 'console' || route.stepUp === true) {
    throw refuse(403, 'client_route');
  }
  if (!clientGrantable(route.permission) || !client.permissions.includes(route.permission)) {
    throw refuse(403, 'no_permission');
  }
  if (carries === 'personal' && client.ceiling !== 'personal') throw refuse(403, 'client_ceiling');
  if (!clientChange(route)) return;
  const reads = clientReadFor(route.permission);
  if (reads === null || !client.permissions.includes(reads)) throw refuse(403, 'no_permission');
  if (client.changesApprovedBy === null) throw refuse(403, 'client_route');
}

/** The member who answers for what a client does through the route, or null where it only reads. */
function approverOf(
  route: RouteContract,
  client: NonNullable<RequestSession['client']>,
): string | null {
  return clientChange(route) ? client.changesApprovedBy : null;
}

/**
 * Throws unless the route is the one the agent's tool wraps (ADR 0048,
 * control 3), or the change it proposes (ADR 0082), carrying no more than
 * the connection's ceiling. A route that needs step-up refuses below, since
 * a connection never has it. A proposing session is made by the agent
 * endpoint for the checks a proposal needs, and is never given to a route's
 * own handler: the agent asks, and only a member's own session changes.
 */
function checkAgent(route: RouteContract, agent: NonNullable<RequestSession['agent']>): void {
  const proposing = agent.proposing === true;
  const carries = proposing ? (proposalOf(route)?.carries ?? null) : toolReach(route);
  const name = proposing ? proposalName(route) : toolName(route);
  if (carries === null || name !== agent.tool) throw refuse(403, 'agent_route');
  if (carries === 'personal' && agent.ceiling !== 'personal') throw refuse(403, 'agent_ceiling');
}

export interface MemberRequest {
  readonly route: Extract<RouteContract, { audience: 'console' | 'portal' }>;
  readonly context: RequestContext;
  readonly input: ScopeInput;
  readonly resolvers: ScopeResolvers;
  /** The audit writer with the modules' subject rules, from `auditFor`. Without it, only the built-in modules' rules apply. */
  readonly audit?: AuditFor;
  /** The auth module's proof of a session, for the database (ADR 0038). Without it, none is set. */
  readonly sessionProof?: SessionProof;
}

/** The hash of a verified session's token, or undefined for a session the auth module did not read. */
export type SessionProof = (session: RequestSession) => Buffer | undefined;

/**
 * Names the caller's session to the database for the rest of the
 * transaction, so app.session_actor() can prove which member acts and when
 * they last signed in again (ADR 0038). Only a console session is named:
 * the approval triggers act for staff alone. The setting is local to the
 * transaction, and the session is the request's own, which the auth module
 * has verified; the hash is never taken from a body, a URL or a header.
 */
async function nameSession(
  tx: TenantTransaction,
  session: RequestSession,
  proofOf: SessionProof | undefined,
): Promise<void> {
  if (session.app !== 'console') return;
  const proof = proofOf?.(session);
  if (proof === undefined) return;
  await nameSessionToken(tx, proof.toString('hex'));
}

/** The caller's membership, open to this app, and its permissions, once the module is on and the permission held; otherwise throws. */
async function admit(
  tx: TenantTransaction,
  session: RequestSession,
  route: MemberRequest['route'],
): Promise<{ id: string; permissions: Set<Permission> }> {
  const db = tx.$extendTables<PolicyTables>();

  // The platform and party are always on; a switchable module is on only
  // where its row says so, and a missing row is off (ADR 0024).
  const moduleOn = async (): Promise<void> => {
    if (!(switchableModuleIds as readonly ModuleId[]).includes(route.module)) return;
    const switched = await db
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', route.module)
      .executeTakeFirst();
    if (switched?.enabled !== true) throw refuse(404, 'module_off');
  };

  if (session.agent !== undefined) checkAgent(route, session.agent);

  const { client } = session;
  if (client !== undefined) {
    // The token was verified, with the client's permissions, as the request arrived.
    checkClient(route, client);
    await moduleOn();
    // A record a client makes or changes names the member who approved that. A read names no one.
    const id = approverOf(route, client) ?? client.id;
    return { id, permissions: new Set(client.permissions.filter(clientGrantable)) };
  }

  const membership = await db
    .selectFrom('app.membership')
    .select(['id', 'roles'])
    .where('user_id', '=', session.userId)
    .where(openTo(session.app))
    .executeTakeFirst();
  if (membership === undefined) throw refuse(403, 'no_membership');
  await moduleOn();

  const funder = funderRolesFrom(
    await db.selectFrom('app.tenant_role').select(['key', 'permissions']).execute(),
  );
  const permissions = new Set<Permission>(permissionsFor(membership.roles, session.app, funder));
  if (!permissions.has(route.permission)) throw refuse(403, 'no_permission');
  return { id: membership.id, permissions };
}

/**
 * Throws unless the caller is an active member, the route's module is on and
 * the caller holds its permission. Runs before the request body is read; the
 * scope rule waits for asMember(), as it may need the body.
 */
export async function checkMember(
  inTenant: InTenant,
  route: MemberRequest['route'],
  context: RequestContext,
): Promise<void> {
  const { session } = context;
  if (session === null || context.app === null) throw refuse(401, 'no_session');
  await inTenant(session.tenant, (tx) => admit(tx, session, route));
}

/**
 * Runs `run` in the session's tenant transaction, as a member who may make
 * this request, or throws. The tenant is the session's own, so row-level
 * security shows only that tenant's memberships and module switches. The
 * handler's own work is in the same transaction and commits with it. Work it
 * queues with afterCommit() runs in order once that transaction has committed.
 */
export async function asMember<T>(
  inTenant: InTenant,
  { route, context, input, resolvers, audit: auditOf = auditFor(), sessionProof }: MemberRequest,
  run: (tx: TenantTransaction, caller: PolicyContext) => Promise<T>,
): Promise<T> {
  const { session } = context;
  if (session === null || context.app === null) throw refuse(401, 'no_session');

  // An API client is no member, so it reaches no restricted record.
  const member = session.client === undefined ? trustedSessionUser(session.userId) : undefined;
  const afterCommit: (() => Promise<void>)[] = [];
  const result = await inTenant(
    session.tenant,
    async (tx) => {
      const membership = await admit(tx, session, route);
      await nameSession(tx, session, sessionProof);
      if (session.client !== undefined) await nameApiClient(tx, session.client.id);

      const resolver = resolvers[route.scope];
      if (resolver === undefined) throw new Error(`The scope rule ${route.scope} has no resolver.`);
      const inScope = await resolver({
        tx,
        userId: session.userId,
        membershipId: membership.id,
        input,
        method: route.method,
        record: route.record,
        ...(session.agent === undefined ? {} : { viaAgent: true as const }),
      });
      if (!inScope) throw refuse(404, 'out_of_scope');

      const actor: AuditActor =
        session.client !== undefined
          ? {
              kind: 'client',
              clientId: session.client.id,
              requestId: context.requestId,
              approvedBy: approverOf(route, session.client),
            }
          : {
              kind: 'user',
              membershipId: membership.id,
              requestId: context.requestId,
              ...(session.agent === undefined ? {} : { connectionId: session.agent.connectionId }),
            };
      const own: OwnTransaction = (work) =>
        inTenant(
          session.tenant,
          async (own) => {
            await nameSession(own, session, sessionProof);
            if (session.client !== undefined) await nameApiClient(own, session.client.id);
            return work(own, auditOf(own, actor));
          },
          member,
        );
      return run(tx, {
        ...context,
        app: session.app,
        session,
        audit: auditOf(tx, actor),
        afterCommit: (work) => {
          afterCommit.push(() => work(own));
        },
        config: {
          record: (entityType, entityId, diff) =>
            session.client === undefined && session.agent === undefined
              ? recordConfigVersion(tx, membership.id, entityType, entityId, diff)
              : Promise.reject(new Error('An API client or an agent changes no configuration.')),
        },
        membership,
      });
    },
    member,
  );
  for (const work of afterCommit) await work();
  return result;
}

/**
 * Checks, inside a member's request, that they may also make another: the
 * change an agent proposed, which the member is about to be shown or to
 * make (ADR 0082). It is every check asMember() makes for the route, on the
 * member's own session, in the transaction they are already in.
 */
export async function alsoMay(
  tx: TenantTransaction,
  { route, context, input, resolvers }: Omit<MemberRequest, 'audit' | 'sessionProof'>,
): Promise<void> {
  const { session } = context;
  checkSession(route, context);
  if (session === null) throw refuse(401, 'no_session');
  const membership = await admit(tx, session, route);
  const resolver = resolvers[route.scope];
  if (resolver === undefined) throw new Error(`The scope rule ${route.scope} has no resolver.`);
  const inScope = await resolver({
    tx,
    userId: session.userId,
    membershipId: membership.id,
    input,
    method: route.method,
    record: route.record,
  });
  if (!inScope) throw refuse(404, 'out_of_scope');
}
