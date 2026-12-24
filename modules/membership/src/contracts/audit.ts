// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's audit action codes (architecture rule 4). Events
// hold ids, codes, days, amounts and counts: never a name, a message, a
// note, a payment reference or what someone learned.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const membershipAuditActions = defineAuditActions('membership', [
  'membership.setting.set_up',
  'membership.setting.changed',
  // A member, from the day they first applied.
  'membership.member.added',
  'membership.member.changed',
  'membership.member.grade_changed',
  'membership.member.lapsed',
  'membership.member.left',
  // Someone read a member's page, which holds staff's note and what they owe.
  'membership.member.read',
  'membership.application.sent',
  'membership.application.added',
  'membership.application.withdrawn',
  // The approval engine records each decision; these say what became of the application.
  'membership.application.asked',
  'membership.application.taken_back',
  'membership.application.accepted',
  'membership.application.refused',
  'membership.term.started',
  'membership.charge.asked',
  'membership.charge.changed',
  'membership.charge.paid',
  'membership.charge.reopened',
  'membership.charge.written_off',
  'membership.charge.cancelled',
  'membership.payment.recorded',
  'membership.payment.refunded',
  'membership.payment.corrected',
  'membership.event.created',
  'membership.event.changed',
  'membership.event.cancelled',
  'membership.booking.made',
  'membership.booking.cancelled',
  'membership.booking.attended',
  'membership.plan.changed',
  'membership.goal.added',
  'membership.goal.changed',
  'membership.goal.removed',
  'membership.activity.logged',
  'membership.activity.changed',
  'membership.activity.removed',
  'membership.evidence.added',
  'membership.evidence.removed',
  // Someone other than the member read their plan and activity.
  'membership.development.read',
  'membership.review.drawn',
  'membership.review.closed',
  'membership.review_member.sent',
  'membership.review_member.decided',
  'membership.directory_entry.changed',
]);

export type MembershipAuditAction = (typeof membershipAuditActions)[number];
