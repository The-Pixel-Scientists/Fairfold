// SPDX-License-Identifier: AGPL-3.0-or-later
//
// dca's audit action codes (architecture rule 4). Events hold ids, codes,
// dates and amounts: never a note, a reason or what was said to a grantee.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const dcaAuditActions = defineAuditActions('dca', [
  'dca.settings.changed',
  'dca.project.created',
  'dca.project.changed',
  'dca.project.closed',
  'dca.project.reopened',
  // The project's own events, for what is kept under it.
  'dca.project.budget_set',
  'dca.project.milestone_added',
  'dca.project.milestone_changed',
  'dca.project.milestone_removed',
  'dca.project.member_added',
  'dca.project.member_removed',
  'dca.project.partner_added',
  'dca.project.partner_removed',
  'dca.project.cost_recorded',
  'dca.project.cost_voided',
  'dca.purchase.created',
  'dca.purchase.changed',
  'dca.purchase.cancelled',
  'dca.purchase.quote_added',
  'dca.purchase.quote_removed',
  'dca.purchase.approval_requested',
  'dca.purchase.approved',
  'dca.purchase.rejected',
  'dca.purchase.withdrawn',
  'dca.contract.created',
  'dca.contract.changed',
  'dca.contract.ended',
  'dca.contract.payment_planned',
  'dca.contract.payment_changed',
  'dca.contract.payment_removed',
  'dca.contract.payment_asked',
  'dca.contract.payment_recalled',
  'dca.contract.payment_recorded',
  'dca.document.added',
  'dca.document.removed',
  'dca.support.recorded',
  'dca.support.changed',
  'dca.support.removed',
  'dca.shared_cost.added',
  'dca.shared_cost.changed',
  'dca.shared_cost.removed',
]);

export type DcaAuditAction = (typeof dcaAuditActions)[number];
