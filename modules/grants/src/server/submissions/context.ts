// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the submission handlers read from the platform (ADR 0016). The
// platform has already checked the session, the permission and the scope
// rule. The acting member comes from the session alone, never from a request.

import type { AuditChanges } from '@pixel-scientists/db';
import type { Permission } from '@pixel-scientists/domain/platform';

import type { OutsideCaller } from '@pixel-scientists/domain/api';
import type { GrantsAuditAction } from '../../contracts/index.ts';
import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';

export type SubmissionDependencies = Pick<
  GrantsDependencies,
  'notFound' | 'refuse' | 'publish' | 'tasks'
>;

/** What a handler reads from the request context. */
export interface SubmissionContext {
  readonly requestId: string;
  readonly audit: {
    record(event: {
      readonly action: GrantsAuditAction;
      readonly entityId: string;
      readonly changes?: AuditChanges;
      /** What personal or free text said before, by field id (ADR 0141). */
      readonly earlier?: Readonly<Record<string, string | null>>;
    }): Promise<void>;
    /** Records a sensitive read. */
    read(event: { readonly action: GrantsAuditAction; readonly entityId: string }): Promise<void>;
  };
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<Permission> };
  readonly session: OutsideCaller;
}

export interface SubmissionArgs<I> {
  readonly tx: Tx;
  readonly context: SubmissionContext;
  readonly input: I;
}
