// SPDX-License-Identifier: AGPL-3.0-or-later
//
// governance's audit action codes (architecture rule 4). Events hold ids,
// codes, counts and amounts: never minutes, an agenda item's notes or a
// decision's wording, nor what a declared interest is. A seat and a
// declared interest are about a person, so their events have that person
// as the subject. The others are about the organisation's business.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const governanceAuditActions = defineAuditActions('governance', [
  'governance.board.created',
  'governance.board.changed',
  'governance.board.archived',
  'governance.meeting.planned',
  'governance.meeting.changed',
  'governance.meeting.minutes_approved',
  // A board pack made for someone: a read, with the meeting's id.
  'governance.meeting.pack_downloaded',
  // Who was at a meeting, saved whole (migration 0308): the meeting's id only.
  'governance.meeting.attendance_recorded',
  'governance.decision_record.recorded',
  // A correction keeps the decision's id; the event names the fields changed.
  'governance.decision_record.corrected',
  'governance.decision_record.removed',
  'governance.delegation_rule.set',
  'governance.delegation_rule.changed',
  'governance.delegation_rule.removed',
  'governance.board_member.added',
  'governance.board_member.changed',
  'governance.board_member.removed',
  // A read of the register writes one for each entry it shows.
  'governance.declared_interest.viewed',
  'governance.declared_interest.recorded',
  'governance.declared_interest.changed',
  'governance.declared_interest.removed',
  // The registers (migration 0417). Each event holds ids, codes, dates and
  // numbers; wording is named and never kept.
  'governance.register_setting.changed',
  'governance.risk.added',
  'governance.risk.changed',
  'governance.risk.reviewed',
  'governance.risk.closed',
  'governance.risk.reopened',
  'governance.policy.added',
  'governance.policy.changed',
  'governance.policy.draft_saved',
  'governance.policy.draft_discarded',
  'governance.policy.approved',
  'governance.policy.retired',
  'governance.policy.read_confirmed',
  // A read of an incident writes one, as other sensitive reads do.
  'governance.incident.viewed',
  'governance.incident.recorded',
  'governance.incident.changed',
  'governance.incident.closed',
  'governance.incident.reopened',
  'governance.incident.notice_added',
  'governance.incident.notice_removed',
  'governance.interest_confirmation.recorded',
  'governance.trustee_access.invited',
  'governance.trustee_access.accepted',
  'governance.trustee_access.ended',
  // Deciding between meetings (migration 0471). The wording, a comment and how
  // somebody answered are named and never kept.
  'governance.proposal.opened',
  'governance.proposal.changed',
  'governance.proposal.withdrawn',
  'governance.proposal.decided',
  'governance.proposal.reopened',
  'governance.proposal.reminded',
  // Something staff said about it; a trustee's own comment is the last below.
  'governance.proposal.commented',
  // The worker's email to one member about it.
  'governance.proposal.emailed',
  'governance.proposal.email_not_sent',
  'governance.proposal_answer.given',
  'governance.proposal_comment.added',
  // A trustee's comment on a meeting's papers, and one from staff (migration 0478).
  'governance.meeting_comment.added',
  'governance.meeting.commented',
  // The worker's email to a trustee whose comment there staff have answered.
  'governance.meeting.emailed',
  'governance.meeting.email_not_sent',
]);

export type GovernanceAuditAction = (typeof governanceAuditActions)[number];
