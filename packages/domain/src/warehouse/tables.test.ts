// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, expectTypeOf, it } from 'vitest';

import type { WarehouseColumn, WarehouseTable } from './model.ts';
import {
  warehouseColumns,
  warehouseTableNames,
  warehouseTables,
  type ClassificationLookup,
  type WarehouseRow,
  type WarehouseTableOf,
} from './tables.ts';

const tables = Object.entries(warehouseTables) as [string, WarehouseTable][];

function columnsOf(table: WarehouseTable): [string, WarehouseColumn][] {
  return Object.entries(table.columns);
}

/** Every source the model names, at the level given, unless `levels` says otherwise. */
function classify(level: string, levels: Record<string, string> = {}): ClassificationLookup {
  const map: Record<string, Record<string, { sensitivity: string }>> = {};
  for (const [, table] of tables) {
    for (const [, { from }] of columnsOf(table)) {
      if (from === 'module') continue;
      for (const source of from) {
        const dot = source.lastIndexOf('.');
        (map[source.slice(0, dot)] ??= {})[source.slice(dot + 1)] = {
          sensitivity: levels[source] ?? level,
        };
      }
    }
  }
  return map;
}

describe('the warehouse model', () => {
  it('has the shared tables, then the grants, forms, impact, Payments, Governance, CRM, Due Diligence, Data Protection, Communications, Fund Accounting, Volunteers, Organisation Profile, Recruitment, Funding Map, Bid Manager and Membership tables', () => {
    expect(warehouseTableNames).toEqual([
      'organisation',
      'organisation_identifier',
      'organisation_field',
      'person',
      'programme',
      'commitment',
      'date',
      'commitment_month',
      'grants_round',
      'grants_application',
      'grants_score',
      'grants_application_country',
      'grants_application_field',
      'grants_budget_line',
      'grants_payment',
      'grants_agreement',
      'grants_award_condition',
      'grants_variation',
      'grants_closeout',
      'grants_fellowship',
      'grants_vote',
      'forms_form',
      'forms_response',
      'forms_answer',
      'impact_framework',
      'impact_outcome',
      'impact_indicator',
      'impact_target',
      'impact_result',
      'finance_payment',
      'finance_payment_run',
      'finance_payment_run_item',
      'finance_owed',
      'finance_owed_due',
      'finance_owed_receipt',
      'governance_board',
      'governance_seat',
      'governance_meeting',
      'governance_attendance',
      'governance_decision',
      'governance_vote',
      'governance_decision_organisation',
      'governance_delegation_rule',
      'governance_risk',
      'governance_risk_rating',
      'governance_policy',
      'governance_incident',
      'crm_list',
      'crm_list_member',
      'crm_interaction',
      'crm_relationship',
      'crm_merge',
      'assure_register_check',
      'assure_screening',
      'assure_screening_match',
      'assure_checklist',
      'assure_checklist_response',
      'assure_visit',
      'assure_rating',
      'assure_income',
      'privacy_rights_request',
      'privacy_breach',
      'privacy_dpia',
      'privacy_activity',
      'privacy_processor',
      'engage_mailing',
      'engage_delivery',
      'engage_story',
      'engage_event',
      'engage_event_attendee',
      'funds_period',
      'funds_fund',
      'funds_budget',
      'funds_accounts_figure',
      'funds_allocation',
      'funds_budget_move',
      'volunteer_role',
      'volunteer',
      'volunteer_involvement',
      'volunteer_shift',
      'volunteer_booking',
      'volunteer_hours',
      'volunteer_expense',
      'field_submission',
      'passport_document',
      'passport_year',
      'passport_share',
      'passport_request',
      'vacancy',
      'job_application',
      'job_application_move',
      'job_interview',
      'job_offer',
      'member_grade',
      'member',
      'member_application',
      'member_term',
      'member_charge',
      'member_payment',
      'member_booking',
      'member_activity',
      'member_review',
      'case_service',
      'case_month',
      'atlas_gap',
      'agent_proposal',
      'finder_opportunity',
      'finder_bid',
      'finder_report',
      'dca_project',
      'dca_milestone',
      'dca_partner',
      'dca_budget_line',
      'dca_cost',
      'dca_purchase',
      'dca_quote',
      'dca_contract',
      'dca_contract_payment',
      'dca_support',
      'fundraising_campaign',
      'fundraising_ask',
      'fundraising_promise',
      'fundraising_legacy',
      'fundraising_gift',
      'fundraising_given_back',
      'fundraising_claim',
    ]);
  });

  it('names tables and columns as plain SQL identifiers, and keys each table by a column', () => {
    const identifier = /^[a-z][a-z0-9_]{0,62}$/;
    for (const [name, table] of tables) {
      expect(name).toMatch(identifier);
      expect(Object.keys(table.columns)).toContain(table.key);
      expect(table.rows).not.toBe('');
      for (const [column] of columnsOf(table)) expect(column, name).toMatch(identifier);
    }
  });

  it('names a source column, as schema.table.column, for every column', () => {
    for (const [name, table] of tables) {
      for (const [column, { from }] of columnsOf(table)) {
        if (from === 'module') continue;
        expect(from.length, `${name}.${column}`).toBeGreaterThan(0);
        for (const source of from)
          expect(source).toMatch(
            /^(?:app|party|grants|forms|impact|finance|governance|crm|assure|privacy|engage|funds|volunteers|field|passport|people|cases|atlas|connect|finder|dca|fundraising|membership)\.[a-z_]+\.[a-z_]+$/,
          );
      }
    }
  });

  it('takes organisations and people from the party module only, keyed by the source id', () => {
    expect(warehouseTables.organisation.module).toBe('party');
    expect(warehouseTables.person.module).toBe('party');
    expect(warehouseTables.organisation.columns.id.from).toEqual(['party.organisation.id']);
    expect(warehouseTables.person.columns.id.from).toEqual(['party.person.id']);
  });

  it('gives source_module to the shared tables any module may feed, and to no other', () => {
    const withSourceModule = tables
      .filter(([, table]) => columnsOf(table).some(([, { from }]) => from === 'module'))
      .map(([name]) => name);
    expect(withSourceModule).toEqual(['programme', 'commitment']);
    expect(warehouseTables.programme.columns.source_module.type).toBe('text');
  });

  it('holds a commitment as an amount in minor units with a currency code', () => {
    const { amount_minor, currency } = warehouseTables.commitment.columns;
    expect(amount_minor).toMatchObject({ type: 'bigint', nullable: false });
    expect(currency).toMatchObject({ type: 'text', nullable: false });
  });

  it('shows a decision only once released', () => {
    // Commitments are released awards only, so each row is one.
    expect(warehouseTables.commitment.rows).toMatch(/^Released awards only/);
    // Anywhere else, every column from a decision depends on its release.
    for (const [name, table] of tables.filter(([other]) => other !== 'commitment')) {
      for (const [column, { from }] of columnsOf(table)) {
        if (from === 'module' || !from.some((source) => source.startsWith('grants.decision.'))) {
          continue;
        }
        expect(from, `${name}.${column}`).toContain('grants.decision.released_at');
      }
    }
  });

  it('shows what an award contracted and paid only once released, and no shared payment table', () => {
    const { grants_budget_line, grants_payment } = warehouseTables;
    for (const name of ['contracted_minor', 'actual_minor'] as const) {
      expect(grants_budget_line.columns[name].nullable).toBe(true);
      expect(grants_budget_line.columns[name].from).toContain('grants.decision.released_at');
    }
    expect(grants_budget_line.columns.planned_minor.nullable).toBe(false);
    expect(grants_payment.rows).toContain('released');
    expect(grants_payment.columns.id.from).toContain('grants.decision.released_at');
    // Paid by hand in grants, or sent to Payments, which holds the bank's date.
    expect(grants_payment.columns.paid_on.nullable).toBe(true);
    expect(grants_payment.columns.sent_at.nullable).toBe(true);
    expect(warehouseTableNames).not.toContain('payment');
  });

  it('leaves out drafts, which never reach the console, so every application was submitted', () => {
    const { rows, columns } = warehouseTables.grants_application;
    expect(rows).toBe(
      'Every submitted or withdrawn application, without its answers; drafts are left out.',
    );
    expect(columns.submitted_at.nullable).toBe(false);
  });

  it('leaves out application answers and review comments', () => {
    const sources = tables.flatMap(([, table]) =>
      columnsOf(table).flatMap(([, { from }]) => (from === 'module' ? [] : from)),
    );
    expect(sources).not.toContain('grants.application.answers');
    expect(sources).not.toContain('grants.score.comment');
  });

  it('holds an impact figure as a number with decimal places, and leaves out notes and evidence', () => {
    const { impact_target, impact_result, impact_indicator } = warehouseTables;
    expect(impact_target.columns.target).toMatchObject({ type: 'numeric', nullable: false });
    expect(impact_target.columns.baseline).toMatchObject({ type: 'numeric', nullable: true });
    expect(impact_result.columns.value).toMatchObject({ type: 'numeric', nullable: false });
    // Null for the funder as a whole, and for the funder's own measurement.
    expect(impact_result.columns.programme_id.nullable).toBe(true);
    expect(impact_result.columns.application_id.nullable).toBe(true);
    expect(impact_indicator.columns.unit_label.nullable).toBe(true);
    expect(impact_indicator.columns.currency.nullable).toBe(true);
    const sources = tables.flatMap(([, table]) =>
      columnsOf(table).flatMap(([, { from }]) => (from === 'module' ? [] : from)),
    );
    expect(sources).not.toContain('impact.result.note');
    expect(
      sources.filter((source) => /^impact\.(?:result_evidence|learning_note)\./.test(source)),
    ).toEqual([]);
    expect(sources.filter((source) => source.endsWith('.description'))).toEqual([]);
  });

  it('identifies no person in what CRM, Due Diligence, Data Protection and Communications send', () => {
    const theirs = tables.filter(([, { module }]) =>
      ['crm', 'assure', 'privacy', 'engage'].includes(module),
    );
    expect(theirs.length).toBeGreaterThan(0);
    for (const [name, table] of theirs) {
      for (const [column, { from }] of columnsOf(table)) {
        expect(column, name).not.toMatch(/person_id|party_id|member|_by$/);
        for (const source of from === 'module' ? [] : from) {
          expect(source, `${name}.${column}`).not.toMatch(
            /\.(?:person_id|subject_person_id|subject_party_id|officer_id|linked_by|[a-z]+_by)$/,
          );
          // A party's id goes only beside its kind, so a person's can be left out.
          if (/party_id$/.test(source)) {
            expect(column, name).toMatch(/organisation_id$/);
            expect(
              from === 'module' ? [] : from.filter((other) => /kind$/.test(other)),
            ).toHaveLength(1);
          }
        }
      }
    }
  });

  it('types each row by its columns, without source_module', () => {
    expectTypeOf<WarehouseRow<'commitment'>>().toEqualTypeOf<{
      readonly id: string;
      readonly programme_id: string;
      readonly organisation_id: string | null;
      readonly amount_minor: number;
      readonly current_amount_minor: number | null;
      readonly currency: string;
      readonly committed_on: string;
    }>();
    expectTypeOf<WarehouseRow<'organisation'>['org_id_verified']>().toEqualTypeOf<boolean | null>();
    expectTypeOf<WarehouseTableOf<'party'>>().toEqualTypeOf<
      'organisation' | 'organisation_identifier' | 'organisation_field' | 'person'
    >();
    expectTypeOf<WarehouseTableOf<'grants'>>().toEqualTypeOf<
      | 'programme'
      | 'commitment'
      | 'grants_round'
      | 'grants_application'
      | 'grants_score'
      | 'grants_budget_line'
      | 'grants_payment'
      | 'grants_application_country'
      | 'grants_application_field'
      | 'grants_agreement'
      | 'grants_award_condition'
      | 'grants_variation'
      | 'grants_closeout'
      | 'grants_fellowship'
      | 'grants_vote'
    >();
    expectTypeOf<WarehouseTableOf<'finance'>>().toEqualTypeOf<
      | 'finance_payment'
      | 'finance_payment_run'
      | 'finance_payment_run_item'
      | 'finance_owed'
      | 'finance_owed_due'
      | 'finance_owed_receipt'
    >();
    expectTypeOf<WarehouseTableOf<'field'>>().toEqualTypeOf<'field_submission'>();
    expectTypeOf<WarehouseTableOf<'cases'>>().toEqualTypeOf<'case_service' | 'case_month'>();
    expectTypeOf<WarehouseTableOf<'connect'>>().toEqualTypeOf<'agent_proposal'>();
    expectTypeOf<WarehouseTableOf<'governance'>>().toEqualTypeOf<
      | 'governance_board'
      | 'governance_seat'
      | 'governance_meeting'
      | 'governance_attendance'
      | 'governance_decision'
      | 'governance_vote'
      | 'governance_decision_organisation'
      | 'governance_delegation_rule'
      | 'governance_risk'
      | 'governance_risk_rating'
      | 'governance_policy'
      | 'governance_incident'
    >();
    expectTypeOf<WarehouseTableOf<'crm'>>().toEqualTypeOf<
      'crm_list' | 'crm_list_member' | 'crm_interaction' | 'crm_relationship' | 'crm_merge'
    >();
    expectTypeOf<WarehouseTableOf<'assure'>>().toEqualTypeOf<
      | 'assure_register_check'
      | 'assure_screening'
      | 'assure_screening_match'
      | 'assure_checklist'
      | 'assure_checklist_response'
      | 'assure_visit'
      | 'assure_rating'
      | 'assure_income'
    >();
    expectTypeOf<WarehouseTableOf<'privacy'>>().toEqualTypeOf<
      | 'privacy_rights_request'
      | 'privacy_breach'
      | 'privacy_dpia'
      | 'privacy_activity'
      | 'privacy_processor'
    >();
    expectTypeOf<WarehouseTableOf<'engage'>>().toEqualTypeOf<
      | 'engage_mailing'
      | 'engage_delivery'
      | 'engage_story'
      | 'engage_event'
      | 'engage_event_attendee'
    >();
    expectTypeOf<WarehouseTableOf<'funds'>>().toEqualTypeOf<
      | 'funds_period'
      | 'funds_fund'
      | 'funds_budget'
      | 'funds_accounts_figure'
      | 'funds_allocation'
      | 'funds_budget_move'
    >();
    expectTypeOf<WarehouseTableOf<'passport'>>().toEqualTypeOf<
      'passport_document' | 'passport_year' | 'passport_share' | 'passport_request'
    >();
    expectTypeOf<WarehouseTableOf<'atlas'>>().toEqualTypeOf<'atlas_gap'>();
    expectTypeOf<WarehouseTableOf<'finder'>>().toEqualTypeOf<
      'finder_opportunity' | 'finder_bid' | 'finder_report'
    >();
    expectTypeOf<WarehouseRow<'governance_decision'>['votes_for']>().toEqualTypeOf<number | null>();
    expectTypeOf<WarehouseRow<'grants_budget_line'>['contracted_minor']>().toEqualTypeOf<
      number | null
    >();
    expectTypeOf<WarehouseRow<'grants_payment'>['paid_on']>().toEqualTypeOf<string | null>();
    expectTypeOf<WarehouseRow<'impact_target'>['baseline']>().toEqualTypeOf<number | null>();
    expectTypeOf<WarehouseRow<'impact_result'>['value']>().toEqualTypeOf<number>();
  });
});

describe('warehouseColumns', () => {
  it('lets every column through when its sources are public or internal', () => {
    for (const name of warehouseTableNames) {
      expect(warehouseColumns(name, classify('internal'))).toEqual(
        Object.keys(warehouseTables[name].columns),
      );
      expect(warehouseColumns(name, classify('public'))).toEqual(
        Object.keys(warehouseTables[name].columns),
      );
    }
  });

  it('leaves out a column with any personal or special category source', () => {
    for (const level of ['personal', 'special_category', 'secret']) {
      const map = classify('internal', { 'party.organisation_identifier.verified_at': level });
      expect(warehouseColumns('organisation', map)).toEqual([
        'id',
        'status',
        'name',
        'legal_form',
        'website',
        'org_id',
        'created_at',
      ]);
      const name = classify('internal', { 'party.organisation.name': level });
      expect(warehouseColumns('organisation', name)).not.toContain('name');
    }
  });

  it('fails for a column whose source the classification map does not list', () => {
    const map = classify('internal');
    const { score, ...rest } = map['grants.score'] ?? {};
    expect(score).toBeDefined();
    expect(() => warehouseColumns('grants_score', { ...map, 'grants.score': rest })).toThrow(
      'grants_score.score comes from grants.score.score, which the classification map does not list.',
    );
    const { 'grants.round': round, ...withoutRound } = map;
    expect(round).toBeDefined();
    expect(() => warehouseColumns('grants_round', withoutRound)).toThrow(/does not list/);
  });

  it('reads only the map’s own entries', () => {
    const map = classify('internal');
    const inherited = Object.create(map['party.organisation'] ?? null) as Record<
      string,
      { sensitivity: string }
    >;
    expect(() =>
      warehouseColumns('organisation', { ...map, 'party.organisation': inherited }),
    ).toThrow(/does not list/);
  });

  it('fails rather than leave out a table’s key', () => {
    const map = classify('internal', { 'party.person.id': 'personal' });
    expect(() => warehouseColumns('person', map)).toThrow(
      'The key person.id has a source that is neither public nor internal.',
    );
  });
});
