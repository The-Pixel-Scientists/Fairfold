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
  // Money recorded on a fund, or taken out again: the event is the fund's.
  'funds.fund.entry_added',
  'funds.fund.entry_removed',
  // A charge put on a fund, or ended.
  'funds.fund.charge_started',
  'funds.fund.charge_ended',
  'funds.charge_rule.created',
  'funds.charge_rule.changed',
  // What a fund's donor said about an award: the event is the fund's, and never holds the note.
  'funds.fund.donor_view_added',
  'funds.fund.donor_view_removed',
  // An award or a project put on a fund, changed or taken off: the event is the fund's.
  'funds.fund.award_added',
  'funds.fund.award_changed',
  'funds.fund.award_removed',
  'funds.fund.project_added',
  'funds.fund.project_changed',
  'funds.fund.project_removed',
  // The funds an award or a payment draws on, saved whole. The event is the award's.
  'funds.allocation.set',
  'funds.budget_move.requested',
  'funds.budget_move.applied',
  'funds.budget_move.rejected',
  'funds.budget_move.withdrawn',
]);

export type FundsAuditAction = (typeof fundsAuditActions)[number];
