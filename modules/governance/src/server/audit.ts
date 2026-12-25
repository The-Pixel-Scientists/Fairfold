// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027). A board, a
// meeting, a decision and a delegation rule are about how the organisation
// is governed, so their events have no subject. A seat and a declared
// interest are about a person: the subject is the person the row names,
// read in the request's transaction, never taken from the request. See the
// party module's audit.ts for the rules the platform applies.

import type { GovernanceAuditAction } from '../contracts/index.ts';
import { governanceDb, type Tx } from './context.ts';

/** The party module's SubjectRule: how an action finds its subject, or why it has none. */
type SubjectRule =
  | {
      readonly subject: (tx: Tx, event: { readonly entityId: string }) => Promise<string | null>;
    }
  | { readonly none: string };

const structure: SubjectRule = { none: "The organisation's boards and delegated authority." };
const business: SubjectRule = { none: "A record of a group's business, not of a person." };

/** The seat's person. A removal is recorded before the row goes. */
const seat: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.board_member')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

/** The person who declared the interest. A removal is recorded before the row goes. */
const interest: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.declared_interest')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

/** The person who confirmed their own declarations. */
const confirmation: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.interest_confirmation')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

/** The person let into the trustees' pages. */
const access: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.trustee_access')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

/** The member of the group who answered, or who wrote a comment. */
const answer: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.proposal_answer')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};
const comment: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.proposal_comment')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};
const meetingComment: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await governanceDb(tx)
        .selectFrom('governance.meeting_comment')
        .select('person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.person_id ?? null,
};

const register: SubjectRule = { none: "The organisation's own risks, policies and settings." };
const incident: SubjectRule = {
  none: 'An incident links to nobody on the shared record, though its words may name someone.',
};

export const governanceSubjectRules: Readonly<Record<GovernanceAuditAction, SubjectRule>> = {
  'governance.board.created': structure,
  'governance.board.changed': structure,
  'governance.board.archived': structure,
  'governance.meeting.planned': business,
  'governance.meeting.changed': business,
  'governance.meeting.minutes_approved': business,
  'governance.meeting.pack_downloaded': business,
  'governance.meeting.attendance_recorded': business,
  // A decision's event has no subject even where its votes are named: the
  // event holds the counts, and the votes themselves are in subject access.
  'governance.decision_record.recorded': business,
  'governance.decision_record.corrected': business,
  'governance.decision_record.removed': business,
  'governance.delegation_rule.set': structure,
  'governance.delegation_rule.changed': structure,
  'governance.delegation_rule.removed': structure,
  'governance.board_member.added': seat,
  'governance.board_member.changed': seat,
  'governance.board_member.removed': seat,
  'governance.declared_interest.viewed': interest,
  'governance.declared_interest.recorded': interest,
  'governance.declared_interest.changed': interest,
  'governance.declared_interest.removed': interest,
  'governance.register_setting.changed': register,
  'governance.risk.added': register,
  'governance.risk.changed': register,
  'governance.risk.reviewed': register,
  'governance.risk.closed': register,
  'governance.risk.reopened': register,
  'governance.policy.added': register,
  'governance.policy.changed': register,
  'governance.policy.draft_saved': register,
  'governance.policy.draft_discarded': register,
  'governance.policy.approved': register,
  'governance.policy.retired': register,
  'governance.policy.read_confirmed': register,
  'governance.incident.viewed': incident,
  'governance.incident.recorded': incident,
  'governance.incident.changed': incident,
  'governance.incident.closed': incident,
  'governance.incident.reopened': incident,
  'governance.incident.notice_added': incident,
  'governance.incident.notice_removed': incident,
  'governance.interest_confirmation.recorded': confirmation,
  'governance.trustee_access.invited': access,
  'governance.trustee_access.accepted': access,
  'governance.trustee_access.ended': access,
  'governance.proposal.opened': business,
  'governance.proposal.changed': business,
  'governance.proposal.withdrawn': business,
  'governance.proposal.decided': business,
  'governance.proposal.reopened': business,
  'governance.proposal.reminded': business,
  'governance.proposal.commented': business,
  // The job names the member it wrote to.
  'governance.proposal.emailed': business,
  'governance.proposal.email_not_sent': business,
  'governance.proposal_answer.given': answer,
  'governance.proposal_comment.added': comment,
  'governance.meeting_comment.added': meetingComment,
  'governance.meeting.commented': business,
  'governance.meeting.emailed': business,
  'governance.meeting.email_not_sent': business,
};
