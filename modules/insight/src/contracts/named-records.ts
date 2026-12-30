// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The records a report can name, so an id reads "Young Makers Fund". Only
// records whose names are public or internal by their data contract are here.
// A person is never named (ADR 0016).

import type { WarehouseTableName } from '@pixel-scientists/domain/warehouse';

/** A column holding a record's id, and the table and column that name that record. */
export const namedRecords: Readonly<
  Record<string, readonly [table: WarehouseTableName, name: string]>
> = {
  programme_id: ['programme', 'title'],
  round_id: ['grants_round', 'title'],
  organisation_id: ['organisation', 'name'],
  host_organisation_id: ['organisation', 'name'],
  payer_party_id: ['organisation', 'name'],
  board_id: ['governance_board', 'name'],
  holder_board_id: ['governance_board', 'name'],
  meeting_id: ['governance_meeting', 'title'],
  from_organisation_id: ['organisation', 'name'],
  to_organisation_id: ['organisation', 'name'],
  checklist_id: ['assure_checklist', 'name'],
  mailing_id: ['engage_mailing', 'name'],
  event_id: ['engage_event', 'title'],
  fund_id: ['funds_fund', 'name'],
  from_fund_id: ['funds_fund', 'name'],
  to_fund_id: ['funds_fund', 'name'],
  period_id: ['funds_period', 'name'],
  from_period_id: ['funds_period', 'name'],
  to_period_id: ['funds_period', 'name'],
  role_id: ['volunteer_role', 'title'],
  vacancy_id: ['vacancy', 'title'],
  grade_id: ['member_grade', 'name'],
  project_id: ['dca_project', 'name'],
  purchase_id: ['dca_purchase', 'title'],
  contract_id: ['dca_contract', 'title'],
  supplier_party_id: ['organisation', 'name'],
  grantee_party_id: ['organisation', 'name'],
  campaign_id: ['fundraising_campaign', 'name'],
  donor_party_id: ['organisation', 'name'],
  form_id: ['forms_form', 'title'],
  framework_id: ['impact_framework', 'name'],
  outcome_id: ['impact_outcome', 'name'],
  indicator_id: ['impact_indicator', 'name'],
  service_id: ['case_service', 'name'],
  case_service_id: ['case_service', 'name'],
  opportunity_id: ['finder_opportunity', 'name'],
  risk_id: ['governance_risk', 'title'],
};

/** Whether a column holds ids a report can show by name. */
export const namesRecords = (column: string): boolean => Object.hasOwn(namedRecords, column);
