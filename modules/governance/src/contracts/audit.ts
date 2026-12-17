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
]);

export type GovernanceAuditAction = (typeof governanceAuditActions)[number];
