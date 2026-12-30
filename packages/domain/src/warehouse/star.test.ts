// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { ClassificationLookup } from './index.ts';
import type { WarehouseColumn, WarehouseTable } from './model.ts';
import {
  currentView,
  keepsHistory,
  refColumn,
  starColumns,
  starKey,
  starName,
  starTables,
  type StarTable,
} from './star.ts';
import { warehouseTableNames, warehouseTables } from './tables.ts';

/** Every source the model names, as internal. */
function everything(): ClassificationLookup {
  const map: Record<string, Record<string, { sensitivity: string }>> = {};
  for (const table of Object.values<WarehouseTable>(warehouseTables)) {
    for (const { from } of Object.values<WarehouseColumn>(table.columns)) {
      if (from === 'module') continue;
      for (const source of from) {
        const dot = source.lastIndexOf('.');
        (map[source.slice(0, dot)] ??= {})[source.slice(dot + 1)] = { sensitivity: 'internal' };
      }
    }
  }
  return map;
}

describe('the star schema', () => {
  it('publishes every table under a fixed name, which changes only with the model version', () => {
    expect(warehouseTableNames.map(starName)).toEqual([
      'dim_organisation',
      'brg_organisation_identifier',
      'brg_organisation_field',
      'dim_person',
      'dim_programme',
      'fct_commitment',
      'dim_date',
      'agg_commitment_month',
      'dim_round',
      'fct_application',
      'fct_score',
      'brg_application_country',
      'brg_application_field',
      'fct_budget_line',
      'fct_instalment',
      'fct_agreement',
      'fct_award_condition',
      'fct_variation',
      'fct_closeout',
      'fct_fellowship',
      'fct_community_vote',
      'dim_form',
      'fct_form_response',
      'fct_form_answer',
      'dim_framework',
      'dim_outcome',
      'dim_indicator',
      'fct_target',
      'fct_result',
      'fct_payment',
      'fct_payment_run',
      'brg_payment_run_item',
      'dim_owed',
      'fct_owed_due',
      'fct_owed_receipt',
      'dim_board',
      'brg_seat',
      'fct_meeting',
      'fct_attendance',
      'fct_decision',
      'fct_vote',
      'brg_decision_organisation',
      'dim_delegation_rule',
      'dim_risk',
      'fct_risk_rating',
      'dim_policy',
      'fct_incident',
      'dim_list',
      'brg_list_member',
      'fct_interaction',
      'brg_relationship',
      'fct_merge',
      'fct_register_check',
      'fct_screening',
      'fct_screening_match',
      'dim_checklist',
      'fct_checklist_response',
      'fct_visit',
      'fct_rating',
      'fct_stated_income',
      'fct_rights_request',
      'fct_breach',
      'fct_dpia',
      'dim_processing_activity',
      'dim_processor',
      'dim_mailing',
      'fct_delivery',
      'fct_story',
      'dim_event',
      'fct_event_attendee',
      'dim_fund_period',
      'dim_fund',
      'fct_fund_budget',
      'fct_fund_accounts_figure',
      'fct_fund_allocation',
      'fct_fund_budget_move',
      'dim_volunteer_role',
      'dim_volunteer',
      'fct_volunteer_involvement',
      'fct_volunteer_shift',
      'brg_volunteer_booking',
      'fct_volunteer_hours',
      'fct_volunteer_expense',
      'fct_field_submission',
      'dim_profile_document',
      'fct_profile_year',
      'fct_share',
      'fct_profile_request',
      'dim_vacancy',
      'fct_job_application',
      'fct_job_application_move',
      'fct_job_interview',
      'fct_job_offer',
      'dim_member_grade',
      'dim_member',
      'fct_member_application',
      'fct_member_term',
      'fct_member_charge',
      'fct_member_payment',
      'fct_member_booking',
      'fct_member_activity',
      'fct_member_review',
      'dim_case_service',
      'fct_case_month',
      'fct_funding_gap',
      'fct_agent_proposal',
      'dim_opportunity',
      'fct_bid',
      'fct_bid_report',
      'dim_project',
      'fct_project_milestone',
      'brg_project_partner',
      'fct_project_budget_line',
      'fct_project_cost',
      'dim_purchase',
      'fct_purchase_quote',
      'dim_supplier_contract',
      'fct_supplier_contract_payment',
      'fct_grantee_support',
      'dim_fundraising_campaign',
      'fct_fundraising_ask',
      'fct_promised_gift',
      'fct_legacy',
      'fct_gift',
      'fct_gift_given_back',
      'fct_gift_aid_claim',
    ]);
  });

  it('keeps history for every table but the calendar and the rollups, each with a view of its current rows', () => {
    expect(warehouseTableNames.filter((name) => !keepsHistory(name))).toEqual([
      'date',
      'commitment_month',
    ]);
    expect(currentView('organisation')).toBe('dim_organisation_current');
  });

  it('gives a table with history its surrogate key, its Fairfold id and its period', () => {
    const names = starColumns('programme', everything()).map(({ name }) => name);
    expect(names).toEqual([
      'programme_sk',
      'programme_id',
      'source_module',
      'title',
      'summary',
      'status',
      'created_at',
      'valid_from',
      'valid_to',
      'is_current',
    ]);
    expect(starKey('programme')).toBe('programme_sk');
    // An older version may predate a column, so only the keys and the period are always there.
    expect(
      starColumns('programme', everything())
        .filter(({ nullable }) => !nullable)
        .map(({ name }) => name),
    ).toEqual(['programme_sk', 'programme_id', 'valid_from', 'is_current']);
    expect(starKey('date')).toBe('date');
    expect(starColumns('date', everything()).map(({ name }) => name)).not.toContain('date_sk');
  });

  it("puts a dimension's surrogate key beside each id that names one", () => {
    const columns = starColumns('grants_application', everything());
    const names = columns.map(({ name }) => name);
    for (const column of [
      'round_id',
      'organisation_id',
      'applicant_person_id',
      'host_organisation_id',
    ]) {
      expect(names.indexOf(refColumn(column)), column).toBe(names.indexOf(column) + 1);
    }
    expect(columns.find(({ name }) => name === 'round_sk')).toMatchObject({
      type: 'bigint',
      nullable: true,
      source: { kind: 'ref', column: 'round_id', dimension: 'grants_round' },
    });
    expect(refColumn('applicant_person_id')).toBe('applicant_person_sk');
  });

  it('refers only to dimensions, by columns the table has, and dates facts by a column it has', () => {
    for (const name of warehouseTableNames) {
      const star = starTables[name] as StarTable;
      const columns = Object.keys(warehouseTables[name].columns);
      for (const [column, dimension] of Object.entries(star.refs ?? {})) {
        expect(columns, `${name}.${column}`).toContain(column);
        expect(column).toMatch(/_id$/);
        if (dimension !== undefined) {
          expect((starTables[dimension] as StarTable).kind, `${name}.${column}`).toBe('dim');
          expect(keepsHistory(dimension)).toBe(true);
        }
      }
      if (star.at !== undefined) expect(columns, `${name} at`).toContain(star.at);
      expect(starName(name)).toMatch(/^(dim|fct|brg|agg)_[a-z][a-z0-9_]*$/);
      // Each published column name is a plain identifier, used once.
      const published = starColumns(name, everything()).map(({ name: column }) => column);
      expect(new Set(published).size, name).toBe(published.length);
    }
  });
});
