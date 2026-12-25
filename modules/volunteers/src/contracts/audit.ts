// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's audit action codes (architecture rule 4). Events
// hold ids, codes, days and counts: never a name, a note, a message or what
// a reference said.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const volunteersAuditActions = defineAuditActions('volunteers', [
  'volunteers.setting.set_up',
  'volunteers.setting.changed',
  'volunteers.role.created',
  'volunteers.role.changed',
  'volunteers.role.opened',
  'volunteers.role.closed',
  'volunteers.role.removed',
  // The rest are about a person, except a shift as a whole.
  'volunteers.volunteer.added',
  'volunteers.volunteer.changed',
  'volunteers.volunteer.left',
  'volunteers.volunteer.returned',
  'volunteers.involvement.applied',
  'volunteers.involvement.added',
  'volunteers.involvement.moved',
  'volunteers.involvement.withdrawn',
  'volunteers.evidence.recorded',
  'volunteers.evidence.changed',
  'volunteers.evidence.removed',
  'volunteers.thanks.given',
  'volunteers.thanks.removed',
  'volunteers.shift.created',
  'volunteers.shift.changed',
  'volunteers.shift.cancelled',
  'volunteers.booking.made',
  'volunteers.booking.changed',
  'volunteers.hours.logged',
  'volunteers.hours.changed',
  'volunteers.hours.confirmed',
  'volunteers.hours.returned',
  'volunteers.hours.removed',
  'volunteers.expense_claim.made',
  'volunteers.expense_claim.changed',
  'volunteers.receipt.added',
  'volunteers.receipt.removed',
  'volunteers.expense_claim.returned',
  'volunteers.expense_claim.withdrawn',
  // A member checked it and asked for approval; the approval engine records each decision.
  'volunteers.expense_claim.checked',
  'volunteers.expense_claim.approved',
  'volunteers.expense_claim.refused',
  'volunteers.expense_claim.paid',
]);

export type VolunteersAuditAction = (typeof volunteersAuditActions)[number];
