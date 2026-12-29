// SPDX-License-Identifier: AGPL-3.0-or-later
//
// funds' audit action codes (architecture rule 4). Events hold ids, codes,
// dates and amounts: never what a donor asked for, a note or a reason.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const fundsAuditActions = defineAuditActions('funds', [
  'funds.settings.changed',
  'funds.period.created',
  'funds.period.changed',
  'funds.period.closed',
  'funds.period.reopened',
  'funds.fund.created',
  'funds.fund.changed',
  'funds.fund.closed',
  'funds.fund.reopened',
  // A budget set or changed: the event is the fund's, with the period it is for.
  'funds.fund.budget_set',
  // A figure copied from the accounts, or taken out: the event is the fund's.
  'funds.fund.figure_added',
  'funds.fund.figure_removed',
  // The funds an award or a payment draws on, saved whole. The event is the award's.
  'funds.allocation.set',
  'funds.budget_move.requested',
  'funds.budget_move.applied',
  'funds.budget_move.rejected',
  'funds.budget_move.withdrawn',
]);

export type FundsAuditAction = (typeof fundsAuditActions)[number];
