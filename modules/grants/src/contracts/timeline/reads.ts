// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What grants says now about one application or one decision, for crm's
// timeline handler (ADR 0016, ADR 0034). crm runs it as the worker in the
// event's tenant transaction, so row-level security keeps every answer in
// the tenant, under the events' own read permission. Ids and times only:
// no status, outcome, amount or answers. A decision is returned only once
// it is released (rule 8), so its type has no unreleased form. Neither read
// writes an audit event.

import { idSchema, type Id } from '@pixel-scientists/domain';
import type { ReadTerms } from '@pixel-scientists/party/contracts';
import { z } from 'zod';

export const timelineApplicationSchema = z.strictObject({
  organisationId: idSchema,
  applicantPersonId: idSchema,
  submittedAt: z.date(),
});

export type TimelineApplication = z.infer<typeof timelineApplicationSchema>;

export const timelineDecisionSchema = z.strictObject({
  organisationId: idSchema,
  /** The person the decision was released to: the application's applicant. */
  recipientPersonId: idSchema,
  releasedAt: z.date(),
});

export type TimelineDecision = z.infer<typeof timelineDecisionSchema>;

export const timelineReadTerms = {
  application: {
    permission: 'grants.applications.read',
    classification: {
      organisationId: 'internal',
      applicantPersonId: 'internal',
      submittedAt: 'internal',
    },
  },
  releasedDecision: {
    permission: 'grants.applications.read',
    classification: {
      organisationId: 'internal',
      recipientPersonId: 'internal',
      releasedAt: 'internal',
    },
  },
} as const satisfies {
  application: ReadTerms<TimelineApplication>;
  releasedDecision: ReadTerms<TimelineDecision>;
};

export interface GrantsTimelineReads<Tx> {
  /** Null when the tenant has no such application or it is still a draft. */
  application(tx: Tx, applicationId: Id): Promise<TimelineApplication | null>;
  /** Null when the tenant has no such decision or it is not released yet. */
  releasedDecision(tx: Tx, decisionId: Id): Promise<TimelineDecision | null>;
}
