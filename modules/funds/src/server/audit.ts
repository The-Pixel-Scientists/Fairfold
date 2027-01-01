// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027). A fund, a
// budget and a period are the organisation's own plans, so their events
// have no subject: a fund's event names the donor field when it changes,
// and never who the donor is, and an event about what a donor said holds
// the answer and never the donor or the note. Which funds an award draws on is a choice
// about money, kept with the award.

import type { FundsAuditAction } from '../contracts/index.ts';

/** The party module's SubjectRule, for an action about no party. */
type SubjectRule = { readonly none: string };

const plans: SubjectRule = { none: "The organisation's own funds and budgets." };
const settings: SubjectRule = { none: "The organisation's settings." };
const choice: SubjectRule = { none: 'Which funds pay for an award, not who it is for.' };

export const fundsSubjectRules: Readonly<Record<FundsAuditAction, SubjectRule>> = {
  'funds.settings.changed': settings,
  'funds.period.created': plans,
  'funds.period.changed': plans,
  'funds.period.closed': plans,
  'funds.period.reopened': plans,
  'funds.fund.created': plans,
  'funds.fund.changed': plans,
  'funds.fund.closed': plans,
  'funds.fund.reopened': plans,
  'funds.fund.budget_set': plans,
  'funds.fund.figure_added': plans,
  'funds.fund.figure_removed': plans,
  'funds.fund.entry_added': plans,
  'funds.fund.entry_removed': plans,
  'funds.fund.charge_started': plans,
  'funds.fund.charge_ended': plans,
  'funds.fund.donor_view_added': plans,
  'funds.fund.donor_view_removed': plans,
  'funds.fund.award_added': choice,
  'funds.fund.award_changed': choice,
  'funds.fund.award_removed': choice,
  'funds.fund.project_added': choice,
  'funds.fund.project_changed': choice,
  'funds.fund.project_removed': choice,
  'funds.charge_rule.created': plans,
  'funds.charge_rule.changed': plans,
  'funds.allocation.set': choice,
  'funds.budget_move.requested': plans,
  'funds.budget_move.applied': plans,
  'funds.budget_move.rejected': plans,
  'funds.budget_move.withdrawn': plans,
};
