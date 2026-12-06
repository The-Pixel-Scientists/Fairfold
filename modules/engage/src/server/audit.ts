// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027): none. A mailing
// is the funder's own message to many people, and its events hold ids,
// states and counts. Who it went to is each delivery row, which a person's
// subject access reads. See the party module's audit.ts for the rules the
// platform applies.

import type { EngageAuditAction } from '../contracts/index.ts';

/** The no-subject half of the party module's SubjectRule: the reason there is none. */
interface SubjectRule {
  readonly none: string;
}

const mailing: SubjectRule = { none: "The funder's own message to many people, not one person." };

export const engageSubjectRules: Readonly<Record<EngageAuditAction, SubjectRule>> = {
  'engage.mailing.created': mailing,
  'engage.mailing.changed': mailing,
  'engage.mailing.removed': mailing,
  'engage.mailing.queued': mailing,
  'engage.mailing.cancelled': mailing,
};
