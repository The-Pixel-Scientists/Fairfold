// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the decision handlers read from the platform (ADR 0016, ADR 0020).
// The platform has already checked the session, the permission, and for a
// release the recent sign-in. The acting member comes from the session alone.

import type { AuditChanges } from '@pixel-scientists/db';
import type { Governed, RequestAuthority } from '@pixel-scientists/domain/workflow';

import type { DecisionEmailErrorCode, GrantsAuditAction } from '../../contracts/index.ts';
import type { BoardDecisions } from '../programme/case.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';

/** What the mail sender answers. It never throws, and a failure is only a code. */
export interface MailSender {
  send(email: {
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly requestId?: string;
    /**
     * The conversation the email belongs to (ADR 0096): a mail program shows its emails together,
     * and a reply goes to `replyTo`. An `automatic` one says so, so that no auto-reply answers it.
     */
    readonly conversation?: {
      readonly id: string;
      readonly replyTo?: string;
      readonly automatic: boolean;
    };
  }): Promise<
    { readonly sent: true } | { readonly sent: false; readonly code: DecisionEmailErrorCode }
  >;
}

export interface DecisionDependencies extends Pick<
  GrantsDependencies,
  'notFound' | 'refuse' | 'publish' | 'tasks'
> {
  /**
   * Queues the job that sends one outbox row's email, in the request's transaction (ADR 0009).
   * The platform supplies it; the job commits or rolls back with the release. It answers whether
   * a job was queued: false when one for the same row is already waiting.
   */
  queueEmail(
    tx: Tx,
    decisionEmailId: string,
    by: { readonly requestId: string; readonly membershipId: string },
  ): Promise<boolean>;
  /** The applicant portal's origin, which the emails link to. */
  readonly portalOrigin: string;
  /** The console's address, which emails to staff link to. */
  readonly consoleBase: string;
  /** Governance's board decisions, which a board's award names (#334). */
  readonly boardDecisions: BoardDecisions;
}

export interface DecisionAudit {
  record(event: {
    readonly action: GrantsAuditAction;
    readonly entityId: string;
    readonly changes?: AuditChanges;
    /** What personal or free text said before, by field id (ADR 0141). */
    readonly earlier?: Readonly<Record<string, string | null>>;
  }): Promise<void>;
}

/**
 * The approval engine and the organisation's delegated authority, as the
 * platform hands them to an award (#334).
 */
export interface AwardWorkflow {
  request(input: { definitionKey: string; stepId: string; governed?: Governed }): Promise<string>;
  withdraw(requestId: string, reasonCode: 'changes_needed'): Promise<unknown>;
  authority(governed: Governed): Promise<RequestAuthority | null | 'none'>;
  holds(membershipId: string, authority: RequestAuthority): Promise<boolean>;
  describeAuthority(authority: RequestAuthority): Promise<{
    readonly roles: readonly string[];
    readonly teams: readonly string[];
    readonly boards: readonly string[];
  }>;
}

export interface DecisionContext {
  readonly requestId: string;
  readonly audit: DecisionAudit;
  readonly membership: { readonly id: string };
  readonly workflow: AwardWorkflow;
}

export interface DecisionArgs<I> {
  readonly tx: Tx;
  readonly context: DecisionContext;
  readonly input: I;
}
