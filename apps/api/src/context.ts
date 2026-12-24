// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the API knows about a request once the auth module has read its
// session. The auth module fills it (S02-07); nothing in the policy or the
// handlers reads cookies or headers. The acting user and tenant come only
// from here, never from a request body or URL (architecture rule 6).

import type { TenantId } from '@pixel-scientists/db';
import type { OutsideCeiling } from '@pixel-scientists/domain/api';
import type { App, Permission } from '@pixel-scientists/domain/platform';
import type { ConfigDiff, ConfigEntityType } from '@pixel-scientists/domain/platform/settings';
import { grantsSubjectRules } from '@pixel-scientists/grants/server';
import { governanceSubjectRules } from '@pixel-scientists/governance/server';
import { impactSubjectRules } from '@pixel-scientists/impact/server';
import { partySubjectRules, type SubjectRule } from '@pixel-scientists/party/server';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';

import {
  createAuditWriter,
  type AuditActor,
  type AuditEvent,
  type SubjectRules,
} from './audit/writer.ts';
import type { TenantTransaction } from './database.ts';
import type { RequestWorkflow } from './platform/approvals/index.ts';
import type { RequestFiles } from './platform/files/index.ts';

/** Where the session stands on MFA, as in the session the apps read. */
export type MfaState = 'enrol' | 'verify' | 'complete' | 'not_required';

/**
 * An API client, from its verified access token (ADR 0044, ADR 0055): what
 * its administrator let it read and change. The policy lets it reach only
 * console routes marked `outside`.
 */
export interface RequestClient {
  readonly id: string;
  readonly permissions: readonly Permission[];
  /** The most sensitive data a response to it may carry. */
  readonly ceiling: OutsideCeiling;
  /** The most requests it may make in a minute, as an administrator set it (migration 0221). */
  readonly requestsPerMinute: number;
  /** The membership that approved what it may change (ADR 0066), or null for a client that only reads. */
  readonly changesApprovedBy: string | null;
}

/**
 * An agent's connection, for one tool call (ADR 0048, ADR 0056). The
 * session is the member's own, so every permission and reach rule applies
 * as it does to them; this narrows it to the one route the tool wraps.
 */
export interface RequestAgent {
  readonly connectionId: string;
  /** The tool being called, such as `grants_list_submissions`. */
  readonly tool: string;
  /** The most sensitive data the connection may be given. */
  readonly ceiling: OutsideCeiling;
  /**
   * The tool proposes a change (ADR 0082): the checks are the change
   * route's, and nothing but keeping the proposal follows them. The route's
   * handler never runs for such a session.
   */
  readonly proposing?: true;
}

export interface RequestSession {
  /** The account, or for an API client the client's own id, which is no account's. */
  readonly userId: string;
  /** The app the session was created in. */
  readonly app: App;
  /** The tenant the session is active in, from a verified session. */
  readonly tenant: TenantId;
  readonly mfa: MfaState;
  /** When the user last signed in or re-authenticated, or null if they have not. */
  readonly recentAuthAt: Date | null;
  /** The account's email address, for the party module. Read it only where it is needed. */
  readonly email: () => Promise<string>;
  /** Set when the caller is an API client and not a signed-in member. */
  readonly client?: RequestClient;
  /** Set when a member's agent makes the request, through the MCP endpoint and no other way. */
  readonly agent?: RequestAgent;
}

export interface RequestContext {
  /** Quote this when asking for help; it is also on every log line. */
  readonly requestId: string;
  /** The app the request is for, from the host or path prefix. Null if it did not resolve. */
  readonly app: App | null;
  readonly session: RequestSession | null;
}

/** The audit writer bound to the request's transaction and the acting membership. */
export interface RequestAudit {
  /** Record a state change in the request's transaction. */
  record(event: AuditEvent): Promise<void>;
  /** Record a sensitive read. */
  read(entity: Pick<AuditEvent, 'action' | 'entityId' | 'subjectPartyId'>): Promise<void>;
}

/** The built-in modules' rules for the party an event is about (ADR 0027), by action. */
const builtInRules: ReadonlyMap<string, SubjectRule> = new Map(
  Object.entries({
    ...partySubjectRules,
    ...grantsSubjectRules,
    ...impactSubjectRules,
    ...governanceSubjectRules,
  }),
);

/**
 * `audit` with each event given the party it is about, found in the request's
 * transaction by the action's rule: the built-in modules' rules, and
 * `moduleRules` from the compositions. An action whose rule says it has a
 * subject is refused without one; platform actions and actions with no
 * subject pass unchanged.
 */
export function withSubjects(
  tx: TenantTransaction,
  audit: RequestAudit,
  moduleRules: SubjectRules = {},
): RequestAudit {
  async function subjected<E extends Pick<AuditEvent, 'action' | 'entityId' | 'changes'>>(
    event: E,
  ): Promise<E & Pick<AuditEvent, 'subjectPartyId'>> {
    const rule = Object.hasOwn(moduleRules, event.action)
      ? moduleRules[event.action]
      : builtInRules.get(event.action);
    if (rule === undefined || 'none' in rule) return event;
    const subjectPartyId = await rule.subject(tx, event);
    if (subjectPartyId === null) throw new Error('The audit event has no subject.');
    return { ...event, subjectPartyId };
  }
  return {
    record: async (event) => audit.record(await subjected(event)),
    read: async (entity) => audit.read(await subjected(entity)),
  };
}

/**
 * The audit of a request or of its own transactions: the writer with the
 * modules' subject rules, bound to the transaction and the acting member.
 * The writer refuses a module rule that repeats a built-in one.
 */
export type AuditFor = (tx: TenantTransaction, actor: AuditActor) => RequestAudit;

export function auditFor(moduleRules: SubjectRules = {}): AuditFor {
  const writer = createAuditWriter(moduleRules);
  return (tx, actor) =>
    withSubjects(
      tx,
      {
        record: (event) => writer.record(tx, actor, event),
        read: (entity) => writer.read(tx, actor, entity),
      },
      moduleRules,
    );
}

/** The configuration version writer bound to the request's transaction and the acting membership. */
export interface RequestConfig {
  /**
   * Write the entity's next `app.config_version` in the request's
   * transaction (architecture rule 10). The diff is checked against the
   * entity type's schema. A change made at the same time to the same entity
   * fails with a 409.
   */
  record<T extends ConfigEntityType>(
    entityType: T,
    entityId: string,
    diff: ConfigDiff<T>,
  ): Promise<void>;
}

/**
 * Runs `work` in a transaction of its own, as the acting member, with the
 * audit writer bound to it. Each call commits on its own.
 */
export type OwnTransaction = <T>(
  work: (tx: TenantTransaction, audit: RequestAudit) => Promise<T>,
) => Promise<T>;

/** What the policy builds for a console or portal route, once it has let the caller in. */
export interface PolicyContext extends RequestContext {
  readonly app: App;
  readonly session: RequestSession;
  readonly audit: RequestAudit;
  readonly config: RequestConfig;
  /**
   * Queues `work` to run once the request's transaction has committed, and
   * only then, before the response is sent. A failure of the request's
   * transaction drops it. The handler's answer is encoded after the work
   * has run, so the work may complete it.
   */
  afterCommit(work: (own: OwnTransaction) => Promise<void>): void;
  readonly membership: {
    readonly id: string;
    /** What the caller's roles give in this app, from the role map. */
    readonly permissions: ReadonlySet<Permission>;
  };
}

/**
 * The context of a console or portal route: the policy's, and the file and
 * workflow services bound to the request's transaction.
 */
export interface MemberContext extends PolicyContext {
  readonly files: RequestFiles;
  readonly workflow: RequestWorkflow;
}

export interface SessionRead {
  readonly app: App | null;
  readonly session: RequestSession | null;
}

/** What the API needs from the auth module. */
export interface AuthModule {
  /** Registers the auth module's hooks and anything else it needs on the app. */
  plugin: FastifyPluginAsync;
  /** The app a request is for and its live session, or none. */
  readSession(request: FastifyRequest): Promise<SessionRead>;
  /**
   * The hash of the token of a session that readSession() returned, which
   * proves to the database which session a transaction acts for (ADR 0038).
   */
  sessionProof?(session: RequestSession): Buffer | undefined;
}
