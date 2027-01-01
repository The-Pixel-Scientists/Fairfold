// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a permission needs beside it before it is of any use (#1190, #1191).
// The rules themselves are where the work is done: the page that opens, the
// route that reads too, `checkApprovalDecision`. This says them in one place
// for the role form, and for whoever counts the people who can approve. It
// grants nothing and refuses nothing: a role may lack what is named here,
// because the person may hold it through another role.

import type { Permission } from './access.ts';
import type { ModuleId } from './modules.ts';

/** What deciding any request takes, beside the permission for its step. */
export const DECIDING: Permission = 'platform.approvals.decide';

/** What each permission needs straight away. One that is not here works alone. */
export const permissionNeeds: Partial<Record<Permission, readonly Permission[]>> = {
  'party.records.manage': ['party.records.read'],

  'grants.applications.triage': ['grants.applications.read'],
  'grants.applications.message': ['grants.applications.read'],
  'grants.applications.export': ['grants.applications.read'],
  'grants.applications.assist': ['grants.applications.read'],
  'grants.reviews.assign': ['grants.applications.read'],
  'grants.decisions.record': ['grants.applications.read'],
  'grants.decisions.release': ['grants.decisions.record', DECIDING],
  'grants.payments.request': ['grants.applications.read'],
  'grants.adjustments.manage': ['grants.applications.read'],
  'grants.variations.approve': ['grants.applications.read', DECIDING],
  'grants.stage_moves.approve': ['grants.applications.read', DECIDING],
  'grants.programmes.approve': ['grants.programmes.manage', DECIDING],

  'crm.records.manage': ['crm.records.read'],
  'crm.duplicates.review': ['crm.records.read'],
  'crm.parties.merge': ['crm.records.read', 'crm.duplicates.review'],
  'crm.lists.manage': ['crm.records.read'],
  'crm.segments.manage': ['crm.records.read'],
  'crm.imports.run': ['crm.records.read'],

  'assure.lookup.run': ['assure.lookup.read'],
  'assure.lookup.link': ['assure.lookup.read'],
  'assure.screening.run': ['assure.screening.read'],
  'assure.screening.decide': ['assure.screening.read'],

  'forms.forms.publish': ['forms.forms.manage'],
  'forms.responses.manage': ['forms.responses.read'],
  'forms.responses.export': ['forms.responses.read'],

  'insight.reports.manage': ['insight.reports.read'],
  'insight.monitoring.report': ['insight.reports.read'],

  'impact.frameworks.manage': ['impact.frameworks.read'],
  'impact.results.manage': ['impact.frameworks.read'],

  'finance.bank_details.propose': ['finance.payees.read'],
  'finance.bank_details.reveal': ['finance.payees.read'],
  'finance.account_names.read': ['finance.payees.read'],
  'finance.bank_details.approve': ['finance.payees.read', DECIDING],
  'finance.payment_runs.prepare': ['finance.payments.read'],
  'finance.payment_runs.release': ['finance.payments.read'],
  'finance.payment_runs.approve': ['finance.payments.read', DECIDING],
  'finance.owed.manage': ['finance.payments.read'],
  'finance.write_offs.approve': ['finance.payments.read', DECIDING],
  'finance.accounts.manage': ['finance.payments.read'],
  'finance.accounts.send': ['finance.payments.read'],

  'funds.funds.manage': ['funds.records.read'],
  'funds.uses.manage': ['funds.records.read'],
  'funds.moves.request': ['funds.records.read'],
  'funds.moves.approve': ['funds.records.read', DECIDING],

  'governance.meetings.manage': ['governance.records.read'],
  'governance.risks.manage': ['governance.records.read'],
  'governance.policies.manage': ['governance.policies.read'],
  'governance.incidents.manage': ['governance.incidents.read'],

  'passport.requests.manage': ['passport.received.read', 'party.records.read'],

  'atlas.gaps.manage': ['atlas.map.read'],
  'atlas.matches.manage': ['atlas.map.read'],

  'finder.bids.manage': ['finder.bids.read'],
  'finder.bids.sign_off': ['finder.bids.read', DECIDING],

  'dca.projects.manage': ['dca.records.read'],
  'dca.buying.manage': ['dca.records.read'],
  'dca.settings.manage': ['dca.records.read'],
  'dca.purchases.approve': ['dca.records.read', DECIDING],

  'fundraising.gifts.manage': ['fundraising.records.read'],
  'fundraising.campaigns.manage': ['fundraising.records.read'],
  'fundraising.claims.manage': ['fundraising.records.read'],
  'fundraising.settings.manage': ['fundraising.records.read'],

  'engage.mailings.manage': ['engage.mailings.read'],
  'engage.mailings.send': ['engage.mailings.read'],
  'engage.service.manage': ['engage.mailings.read'],
  'engage.stories.manage': ['engage.mailings.read'],
  'engage.events.manage': ['engage.mailings.read'],

  'volunteers.records.manage': ['volunteers.records.read'],
  'volunteers.roles.manage': ['volunteers.records.read'],
  'volunteers.expenses.check': ['volunteers.records.read'],
  'volunteers.expenses.approve': ['volunteers.records.read', DECIDING],
  'volunteers.settings.manage': ['volunteers.records.read'],

  'field.sends.oversee': ['field.work.use'],

  'people.vacancies.manage': ['people.vacancies.read'],
  'people.vacancies.approve': ['people.vacancies.read', DECIDING],
  'people.candidates.read': ['people.vacancies.read'],
  'people.candidates.manage': ['people.candidates.read'],
  'people.settings.manage': ['people.vacancies.read'],

  'membership.records.manage': ['membership.records.read'],
  'membership.applications.decide': ['membership.records.read', DECIDING],
  'membership.money.manage': ['membership.records.read'],
  'membership.events.manage': ['membership.records.read'],
  'membership.settings.manage': ['membership.records.read'],
  'membership.development.read': ['membership.records.read'],
  'membership.development.manage': ['membership.development.read'],

  'cases.cases.write': ['cases.cases.read'],
  'cases.cases.allocate': ['cases.cases.read'],
};

/** Everything a permission needs, and what those need in turn, each before what needs it. */
export function allNeedsOf(permission: Permission): Permission[] {
  const found = new Set<Permission>();
  const add = (id: Permission) => {
    for (const need of permissionNeeds[id] ?? []) {
      if (found.has(need)) continue;
      add(need);
      found.add(need);
    }
  };
  add(permission);
  return [...found];
}

const moduleOf = (permission: Permission) => permission.split('.', 1)[0] as ModuleId;

/** The permissions of each tool, in the order given: first those that work without another of its own. */
export function permissionsByTool(
  ids: readonly Permission[],
): { module: ModuleId; permissions: Permission[] }[] {
  return [...Map.groupBy(ids, moduleOf)].map(([module, own]) => {
    const needsOwn = (id: Permission) =>
      (permissionNeeds[id] ?? []).some((need) => moduleOf(need) === module);
    return {
      module,
      permissions: [...own.filter((id) => !needsOwn(id)), ...own.filter(needsOwn)],
    };
  });
}
