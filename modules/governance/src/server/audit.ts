// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027): none. A board,
// a meeting, a decision and a delegation rule are about how the
// organisation is governed, and no governance table names a party. See the
// party module's audit.ts for the rules the platform applies.

import type { GovernanceAuditAction } from '../contracts/index.ts';

/** The no-subject half of the party module's SubjectRule: the reason there is none. */
interface SubjectRule {
  readonly none: string;
}

const structure: SubjectRule = { none: "The organisation's boards and delegated authority." };
const business: SubjectRule = { none: "A record of a group's business, not of a person." };

export const governanceSubjectRules: Readonly<Record<GovernanceAuditAction, SubjectRule>> = {
  'governance.board.created': structure,
  'governance.board.changed': structure,
  'governance.board.archived': structure,
  'governance.meeting.planned': business,
  'governance.meeting.changed': business,
  'governance.meeting.minutes_approved': business,
  'governance.decision_record.recorded': business,
  'governance.decision_record.corrected': business,
  'governance.decision_record.removed': business,
  'governance.delegation_rule.set': structure,
  'governance.delegation_rule.changed': structure,
  'governance.delegation_rule.removed': structure,
};
