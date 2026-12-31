// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The audit writer (architecture rule 4). Handlers record state changes,
// decisions, permission changes and sensitive reads through it, in the
// request's own transaction, so an event is written exactly when its change
// commits. It accepts only action codes from the modules' closed lists
// (defineAuditActions() in packages/domain), refuses an action whose
// module rule gives it a subject (ADR 0027) when the event has none, and
// insertAuditEvent() keeps a value only for a public or internal field (D12).

import { randomUUID } from 'node:crypto';

import {
  insertAuditEvent,
  type AuditChanges,
  type EarlierValues,
  type Transaction,
} from '@pixel-scientists/db';
import { idSchema } from '@pixel-scientists/domain';
import {
  auditEntityType,
  isAuditAction,
  type AuditAction,
} from '@pixel-scientists/domain/platform';
import { grantsSubjectRules } from '@pixel-scientists/grants/server';
import { governanceSubjectRules } from '@pixel-scientists/governance/server';
import { impactSubjectRules } from '@pixel-scientists/impact/server';
import { partySubjectRules, type SubjectRule } from '@pixel-scientists/party/server';

/**
 * Who acted, from the request context, or for a job from the worker's job
 * context: never from a request body, URL or job payload a handler chose.
 */
export type AuditActor =
  | UserActor
  | { readonly kind: 'system' | 'operator'; readonly requestId: string }
  | ClientActor
  | JobActor;

/**
 * A member. `connectionId` is set when they acted through an agent's
 * connection (ADR 0048, control 5): the event is still the member's, with
 * the connection named beside them.
 */
export interface UserActor {
  readonly kind: 'user';
  readonly membershipId: string;
  readonly requestId: string;
  readonly connectionId?: string;
}

/**
 * An API client (ADR 0044): recorded as the system, with the client's id
 * from its verified token. The administrator who made the client is on the
 * client's own record, and the one who approved its changes is beside the
 * event, neither ever the actor.
 */
export interface ClientActor {
  readonly kind: 'client';
  readonly clientId: string;
  readonly requestId: string;
  /** For a change, the member who approved the client's changes (ADR 0066), named beside it. */
  readonly approvedBy: string | null;
}

/**
 * A job (ADR 0009): recorded as the system, with the pg-boss job id and the
 * membership whose request caused it, or null for a scheduled job. The
 * event gets a request id of its own, never the job id.
 */
export interface JobActor {
  readonly kind: 'job';
  readonly jobId: string;
  readonly originMembershipId: string | null;
}

export interface AuditEvent {
  readonly action: AuditAction;
  readonly entityId: string;
  /** Keyed by field id, such as `app.membership.roles`. */
  readonly changes?: AuditChanges;
  /**
   * What personal or free text said before, by field id (ADR 0141). It shows
   * on the record's own history and never in the audit log.
   */
  readonly earlier?: EarlierValues;
  /**
   * The party the event is about (ADR 0027), from the record the handler
   * loaded: never from a request body or URL.
   */
  readonly subjectPartyId?: string;
}

/** The rules for the party an event is about, by action. */
export type SubjectRules = Readonly<Record<string, SubjectRule>>;

export interface AuditWriter {
  /** Record a change in the transaction's tenant. */
  readonly record: <DB>(
    trx: Transaction<DB>,
    actor: AuditActor,
    event: AuditEvent,
  ) => Promise<void>;
  /** Record a sensitive read, such as `grants.application.viewed`. */
  readonly read: <DB>(
    trx: Transaction<DB>,
    actor: AuditActor,
    entity: Pick<AuditEvent, 'action' | 'entityId' | 'subjectPartyId'>,
  ) => Promise<void>;
}

const builtInRules: SubjectRules = {
  ...partySubjectRules,
  ...grantsSubjectRules,
  ...impactSubjectRules,
  ...governanceSubjectRules,
};

/**
 * What an event must pass before it is written, with the modules' subject
 * rules beside the built-in ones. A module rule for an action that already
 * has a rule is refused.
 */
export function auditEventCheck(moduleRules: SubjectRules): (event: AuditEvent) => void {
  for (const action of Object.keys(moduleRules)) {
    if (Object.hasOwn(builtInRules, action)) {
      throw new Error(`The audit subject rule for ${action} is defined twice.`);
    }
  }
  const subjectBearing: ReadonlySet<string> = new Set(
    Object.entries({ ...builtInRules, ...moduleRules })
      .filter(([, rule]) => !('none' in rule))
      .map(([action]) => action),
  );
  return (event) => {
    if (!isAuditAction(event.action)) {
      throw new Error("Audit action is not in any module's list.");
    }
    if (event.subjectPartyId !== undefined && !idSchema.safeParse(event.subjectPartyId).success) {
      throw new Error('Audit subject party id is not a UUID.');
    }
    if (event.subjectPartyId === undefined && subjectBearing.has(event.action)) {
      throw new Error('The audit event has no subject.');
    }
  };
}

/** The audit writer, with the modules' subject rules (ADR 0027) beside the built-in ones. */
export function createAuditWriter(moduleRules: SubjectRules): AuditWriter {
  const check = auditEventCheck(moduleRules);
  async function record<DB>(
    trx: Transaction<DB>,
    actor: AuditActor,
    event: AuditEvent,
  ): Promise<void> {
    check(event);
    const by =
      actor.kind === 'job'
        ? {
            requestId: randomUUID(),
            actorKind: 'system' as const,
            actorId: null,
            job: { jobId: actor.jobId, originMembershipId: actor.originMembershipId },
          }
        : actor.kind === 'client'
          ? {
              requestId: actor.requestId,
              actorKind: 'system' as const,
              actorId: null,
              client: { clientId: actor.clientId, approvedBy: actor.approvedBy },
            }
          : actor.kind === 'user'
            ? {
                requestId: actor.requestId,
                actorKind: actor.kind,
                actorId: actor.membershipId,
                ...(actor.connectionId === undefined ? {} : { connectionId: actor.connectionId }),
              }
            : { requestId: actor.requestId, actorKind: actor.kind, actorId: null };
    await insertAuditEvent(trx, {
      ...by,
      action: event.action,
      entityType: auditEntityType(event.action),
      entityId: event.entityId,
      changes: event.changes ?? {},
      ...(event.earlier === undefined ? {} : { earlier: event.earlier }),
      subjectPartyId: event.subjectPartyId ?? null,
    });
  }
  function read<DB>(
    trx: Transaction<DB>,
    actor: AuditActor,
    {
      action,
      entityId,
      subjectPartyId,
    }: Pick<AuditEvent, 'action' | 'entityId' | 'subjectPartyId'>,
  ): Promise<void> {
    return record(trx, actor, { action, entityId, subjectPartyId });
  }
  return { record, read };
}

/** The writer with the built-in subject rules only. */
export const { record: recordAudit, read: recordRead } = createAuditWriter({});
