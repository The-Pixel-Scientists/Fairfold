// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The warehouse as a funder sees it (#214): a star schema. Every table the
// model defines is published under a fixed name that says what it is:
// `dim_` for things, `fct_` for events and amounts, `brg_` for many-to-many
// bridges and `agg_` for prebuilt rollups. These names, and the columns
// starColumns() gives each table, are what a funder's own queries and
// dashboards are built on, so they change only with the model version and a
// line in the release notes.
//
// Every table but `dim_date` and the `agg_` rollups keeps history: Fairfold
// keeps a version of a row each time it changes, so each row of a published
// table is one version, with a surrogate key `<entity>_sk`, the Fairfold id
// as `<entity>_id`, and `valid_from`, `valid_to` and `is_current`. A fact
// points at the version of each dimension in force when it happened, as
// `<dimension>_sk` beside the dimension's id. A view, `<table>_current`,
// holds each table's current rows alone.
//
// The model's own table names (`organisation`, `grants_application`) stay
// the internal ids that saved reports and data contracts use.

import type { WarehouseColumn, WarehouseType } from './model.ts';
import {
  warehouseColumns,
  warehouseTables,
  type ClassificationLookup,
  type WarehouseTableName,
} from './tables.ts';

export const starKinds = ['dim', 'fct', 'brg', 'agg'] as const;
export type StarKind = (typeof starKinds)[number];

export interface StarTable {
  readonly kind: StarKind;
  /** The thing one row is: `organisation` names `organisation_sk` and `organisation_id`. */
  readonly entity: string;
  /**
   * Columns holding the id of a dimension, by the model's table name of that
   * dimension: each gains a `_sk` column beside it, the dimension version in
   * force when the row happened.
   */
  readonly refs?: Readonly<Partial<Record<string, WarehouseTableName>>>;
  /** The column that says when a fact happened; the version's own start otherwise. */
  readonly at?: string;
}

/** Each model table's published shape. Its name is `<kind>_<entity>`. */
export const starTables = {
  organisation: { kind: 'dim', entity: 'organisation' },
  organisation_identifier: {
    kind: 'brg',
    entity: 'organisation_identifier',
    refs: { organisation_id: 'organisation' },
  },
  organisation_field: {
    kind: 'brg',
    entity: 'organisation_field',
    refs: { organisation_id: 'organisation' },
  },
  person: { kind: 'dim', entity: 'person' },
  programme: { kind: 'dim', entity: 'programme' },
  commitment: {
    kind: 'fct',
    entity: 'commitment',
    refs: { programme_id: 'programme', organisation_id: 'organisation' },
    at: 'committed_on',
  },
  date: { kind: 'dim', entity: 'date' },
  commitment_month: { kind: 'agg', entity: 'commitment_month' },
  grants_round: { kind: 'dim', entity: 'round', refs: { programme_id: 'programme' } },
  grants_application: {
    kind: 'fct',
    entity: 'application',
    refs: {
      round_id: 'grants_round',
      organisation_id: 'organisation',
      applicant_person_id: 'person',
      host_organisation_id: 'organisation',
    },
    at: 'submitted_at',
  },
  grants_score: {
    kind: 'fct',
    entity: 'score',
    refs: { round_id: 'grants_round' },
    at: 'submitted_at',
  },
  grants_application_country: { kind: 'brg', entity: 'application_country' },
  grants_application_field: { kind: 'brg', entity: 'application_field' },
  grants_budget_line: { kind: 'fct', entity: 'budget_line' },
  grants_payment: { kind: 'fct', entity: 'instalment', at: 'due_on' },
  grants_agreement: { kind: 'fct', entity: 'agreement', at: 'offered_at' },
  grants_award_condition: { kind: 'fct', entity: 'award_condition' },
  grants_variation: { kind: 'fct', entity: 'variation', at: 'created_at' },
  grants_closeout: { kind: 'fct', entity: 'closeout', at: 'closed_at' },
  grants_fellowship: {
    kind: 'fct',
    entity: 'fellowship',
    refs: { host_organisation_id: 'organisation' },
    at: 'starts_on',
  },
  grants_vote: {
    kind: 'fct',
    entity: 'community_vote',
    refs: { round_id: 'grants_round' },
    at: 'closes_at',
  },
  forms_form: { kind: 'dim', entity: 'form' },
  forms_response: {
    kind: 'fct',
    entity: 'form_response',
    refs: { form_id: 'forms_form', respondent_person_id: 'person' },
    at: 'submitted_at',
  },
  forms_answer: { kind: 'fct', entity: 'form_answer', refs: { form_id: 'forms_form' } },
  impact_framework: { kind: 'dim', entity: 'framework' },
  impact_outcome: {
    kind: 'dim',
    entity: 'outcome',
    refs: { framework_id: 'impact_framework' },
  },
  impact_indicator: {
    kind: 'dim',
    entity: 'indicator',
    refs: { framework_id: 'impact_framework', outcome_id: 'impact_outcome' },
  },
  impact_target: {
    kind: 'fct',
    entity: 'target',
    refs: {
      framework_id: 'impact_framework',
      indicator_id: 'impact_indicator',
      programme_id: 'programme',
    },
    at: 'period_start',
  },
  impact_result: {
    kind: 'fct',
    entity: 'result',
    refs: {
      framework_id: 'impact_framework',
      indicator_id: 'impact_indicator',
      programme_id: 'programme',
      project_id: 'dca_project',
    },
    at: 'recorded_at',
  },
  finance_payment: { kind: 'fct', entity: 'payment', at: 'requested_at' },
  finance_payment_run: { kind: 'fct', entity: 'payment_run', at: 'created_at' },
  finance_payment_run_item: { kind: 'brg', entity: 'payment_run_item' },
  finance_owed: { kind: 'dim', entity: 'owed' },
  finance_owed_due: {
    kind: 'fct',
    entity: 'owed_due',
    refs: { owed_id: 'finance_owed' },
    at: 'due_on',
  },
  finance_owed_receipt: {
    kind: 'fct',
    entity: 'owed_receipt',
    refs: { owed_id: 'finance_owed' },
    at: 'received_on',
  },
  governance_board: { kind: 'dim', entity: 'board' },
  governance_seat: {
    kind: 'brg',
    entity: 'seat',
    refs: { board_id: 'governance_board', person_id: 'person' },
  },
  governance_meeting: {
    kind: 'fct',
    entity: 'meeting',
    refs: { board_id: 'governance_board' },
    at: 'held_on',
  },
  governance_attendance: {
    kind: 'fct',
    entity: 'attendance',
    refs: { board_id: 'governance_board', person_id: 'person' },
    at: 'held_on',
  },
  governance_decision: {
    kind: 'fct',
    entity: 'decision',
    refs: { board_id: 'governance_board' },
    at: 'decided_on',
  },
  governance_vote: {
    kind: 'fct',
    entity: 'vote',
    refs: { board_id: 'governance_board', person_id: 'person' },
    at: 'decided_on',
  },
  governance_decision_organisation: {
    kind: 'brg',
    entity: 'decision_organisation',
    refs: { organisation_id: 'organisation' },
  },
  governance_delegation_rule: {
    kind: 'dim',
    entity: 'delegation_rule',
    refs: { holder_board_id: 'governance_board' },
  },
  governance_risk: { kind: 'dim', entity: 'risk', refs: { board_id: 'governance_board' } },
  governance_risk_rating: {
    kind: 'fct',
    entity: 'risk_rating',
    refs: { risk_id: 'governance_risk' },
    at: 'rated_on',
  },
  governance_policy: { kind: 'dim', entity: 'policy', refs: { board_id: 'governance_board' } },
  governance_incident: {
    kind: 'fct',
    entity: 'incident',
    refs: { risk_id: 'governance_risk' },
    at: 'happened_on',
  },
  crm_list: { kind: 'dim', entity: 'list' },
  crm_list_member: {
    kind: 'brg',
    entity: 'list_member',
    refs: { list_id: 'crm_list', organisation_id: 'organisation' },
  },
  crm_interaction: {
    kind: 'fct',
    entity: 'interaction',
    refs: { organisation_id: 'organisation' },
    at: 'occurred_at',
  },
  crm_relationship: {
    kind: 'brg',
    entity: 'relationship',
    refs: { from_organisation_id: 'organisation', to_organisation_id: 'organisation' },
  },
  crm_merge: { kind: 'fct', entity: 'merge', at: 'merged_at' },
  assure_register_check: {
    kind: 'fct',
    entity: 'register_check',
    refs: { organisation_id: 'organisation' },
    at: 'fetched_at',
  },
  assure_screening: {
    kind: 'fct',
    entity: 'screening',
    refs: { organisation_id: 'organisation' },
    at: 'created_at',
  },
  assure_screening_match: { kind: 'fct', entity: 'screening_match', at: 'raised_at' },
  assure_checklist: { kind: 'dim', entity: 'checklist', refs: { programme_id: 'programme' } },
  assure_checklist_response: {
    kind: 'fct',
    entity: 'checklist_response',
    refs: { checklist_id: 'assure_checklist' },
    at: 'started_at',
  },
  assure_visit: {
    kind: 'fct',
    entity: 'visit',
    refs: { organisation_id: 'organisation' },
    at: 'visited_on',
  },
  assure_rating: {
    kind: 'fct',
    entity: 'rating',
    refs: { organisation_id: 'organisation' },
    at: 'rated_at',
  },
  assure_income: {
    kind: 'fct',
    entity: 'stated_income',
    refs: { organisation_id: 'organisation' },
    at: 'year_end',
  },
  privacy_rights_request: { kind: 'fct', entity: 'rights_request', at: 'received_on' },
  privacy_breach: { kind: 'fct', entity: 'breach', at: 'became_aware_at' },
  privacy_dpia: { kind: 'fct', entity: 'dpia', at: 'created_at' },
  privacy_activity: { kind: 'dim', entity: 'processing_activity' },
  privacy_processor: { kind: 'dim', entity: 'processor' },
  engage_mailing: { kind: 'dim', entity: 'mailing' },
  engage_delivery: {
    kind: 'fct',
    entity: 'delivery',
    refs: { mailing_id: 'engage_mailing' },
    at: 'attempted_at',
  },
  engage_story: { kind: 'fct', entity: 'story', at: 'created_at' },
  engage_event: { kind: 'dim', entity: 'event', refs: { programme_id: 'programme' } },
  engage_event_attendee: {
    kind: 'fct',
    entity: 'event_attendee',
    refs: { event_id: 'engage_event', organisation_id: 'organisation' },
    at: 'starts_on',
  },
  funds_period: { kind: 'dim', entity: 'fund_period' },
  funds_fund: { kind: 'dim', entity: 'fund' },
  funds_budget: {
    kind: 'fct',
    entity: 'fund_budget',
    refs: { fund_id: 'funds_fund', period_id: 'funds_period' },
  },
  funds_accounts_figure: {
    kind: 'fct',
    entity: 'fund_accounts_figure',
    refs: { fund_id: 'funds_fund' },
    at: 'as_at',
  },
  funds_allocation: {
    kind: 'fct',
    entity: 'fund_allocation',
    refs: { fund_id: 'funds_fund' },
    at: 'created_at',
  },
  funds_budget_move: {
    kind: 'fct',
    entity: 'fund_budget_move',
    refs: {
      from_fund_id: 'funds_fund',
      from_period_id: 'funds_period',
      to_fund_id: 'funds_fund',
      to_period_id: 'funds_period',
    },
    at: 'created_at',
  },
  volunteer_role: { kind: 'dim', entity: 'volunteer_role' },
  volunteer: { kind: 'dim', entity: 'volunteer', refs: { person_id: 'person' } },
  volunteer_involvement: {
    kind: 'fct',
    entity: 'volunteer_involvement',
    refs: { volunteer_id: 'volunteer', role_id: 'volunteer_role' },
    at: 'created_at',
  },
  volunteer_shift: {
    kind: 'fct',
    entity: 'volunteer_shift',
    refs: { role_id: 'volunteer_role' },
    at: 'starts_at',
  },
  volunteer_booking: {
    kind: 'brg',
    entity: 'volunteer_booking',
    refs: { volunteer_id: 'volunteer' },
  },
  volunteer_hours: {
    kind: 'fct',
    entity: 'volunteer_hours',
    refs: { volunteer_id: 'volunteer', role_id: 'volunteer_role' },
    at: 'worked_on',
  },
  volunteer_expense: {
    kind: 'fct',
    entity: 'volunteer_expense',
    refs: { volunteer_id: 'volunteer' },
    at: 'created_at',
  },
  field_submission: { kind: 'fct', entity: 'field_submission', at: 'created_at' },
  passport_document: { kind: 'dim', entity: 'profile_document' },
  passport_year: { kind: 'fct', entity: 'profile_year', at: 'ended_on' },
  passport_share: { kind: 'fct', entity: 'share', at: 'opened_at' },
  passport_request: {
    kind: 'fct',
    entity: 'profile_request',
    refs: { organisation_id: 'organisation' },
    at: 'created_at',
  },
  vacancy: { kind: 'dim', entity: 'vacancy' },
  job_application: {
    kind: 'fct',
    entity: 'job_application',
    refs: { vacancy_id: 'vacancy' },
    at: 'applied_at',
  },
  job_application_move: { kind: 'fct', entity: 'job_application_move', refs: {}, at: 'created_at' },
  job_interview: {
    kind: 'fct',
    entity: 'job_interview',
    refs: { vacancy_id: 'vacancy' },
    at: 'starts_at',
  },
  job_offer: { kind: 'fct', entity: 'job_offer', refs: {}, at: 'created_at' },
  member_grade: { kind: 'dim', entity: 'member_grade' },
  member: {
    kind: 'dim',
    entity: 'member',
    refs: { person_id: 'person', organisation_id: 'organisation', grade_id: 'member_grade' },
  },
  member_application: {
    kind: 'fct',
    entity: 'member_application',
    refs: { member_id: 'member', grade_id: 'member_grade' },
    at: 'created_at',
  },
  member_term: {
    kind: 'fct',
    entity: 'member_term',
    refs: { member_id: 'member', grade_id: 'member_grade' },
    at: 'starts_on',
  },
  member_charge: {
    kind: 'fct',
    entity: 'member_charge',
    refs: { member_id: 'member', grade_id: 'member_grade' },
    at: 'due_on',
  },
  member_payment: { kind: 'fct', entity: 'member_payment', refs: {}, at: 'paid_on' },
  member_booking: {
    kind: 'fct',
    entity: 'member_booking',
    refs: { event_id: 'engage_event', member_id: 'member' },
    at: 'created_at',
  },
  member_activity: {
    kind: 'fct',
    entity: 'member_activity',
    refs: { member_id: 'member' },
    at: 'done_on',
  },
  member_review: {
    kind: 'fct',
    entity: 'member_review',
    refs: { member_id: 'member' },
    at: 'year_starts_on',
  },
  case_service: { kind: 'dim', entity: 'case_service' },
  case_month: {
    kind: 'fct',
    entity: 'case_month',
    refs: { service_id: 'case_service' },
    at: 'month',
  },
  atlas_gap: { kind: 'fct', entity: 'funding_gap', at: 'created_at' },
  agent_proposal: { kind: 'fct', entity: 'agent_proposal', at: 'created_at' },
  finder_opportunity: { kind: 'dim', entity: 'opportunity' },
  finder_bid: {
    kind: 'fct',
    entity: 'bid',
    refs: { opportunity_id: 'finder_opportunity' },
    at: 'created_at',
  },
  finder_report: {
    kind: 'fct',
    entity: 'bid_report',

    at: 'due_on',
  },
  dca_project: { kind: 'dim', entity: 'project' },
  dca_milestone: {
    kind: 'fct',
    entity: 'project_milestone',
    refs: { project_id: 'dca_project' },
    at: 'due_on',
  },
  dca_partner: { kind: 'brg', entity: 'project_partner', refs: { project_id: 'dca_project' } },
  dca_budget_line: {
    kind: 'fct',
    entity: 'project_budget_line',
    refs: { project_id: 'dca_project' },
  },
  dca_cost: {
    kind: 'fct',
    entity: 'project_cost',
    refs: { project_id: 'dca_project' },
    at: 'spent_on',
  },
  dca_purchase: { kind: 'dim', entity: 'purchase', refs: { project_id: 'dca_project' } },
  dca_quote: {
    kind: 'fct',
    entity: 'purchase_quote',
    refs: { purchase_id: 'dca_purchase' },
    at: 'received_on',
  },
  dca_contract: {
    kind: 'dim',
    entity: 'supplier_contract',
    refs: { project_id: 'dca_project', purchase_id: 'dca_purchase' },
  },
  dca_contract_payment: {
    kind: 'fct',
    entity: 'supplier_contract_payment',
    refs: { contract_id: 'dca_contract' },
    at: 'due_on',
  },
  dca_support: {
    kind: 'fct',
    entity: 'grantee_support',
    refs: { project_id: 'dca_project' },
    at: 'given_on',
  },
  fundraising_campaign: { kind: 'dim', entity: 'fundraising_campaign' },
  fundraising_ask: {
    kind: 'fct',
    entity: 'fundraising_ask',
    refs: { campaign_id: 'fundraising_campaign', fund_id: 'funds_fund' },
    at: 'created_at',
  },
  fundraising_promise: {
    kind: 'fct',
    entity: 'promised_gift',
    refs: { campaign_id: 'fundraising_campaign', fund_id: 'funds_fund' },
    at: 'starts_on',
  },
  fundraising_legacy: {
    kind: 'fct',
    entity: 'legacy',
    refs: { campaign_id: 'fundraising_campaign', fund_id: 'funds_fund' },
    at: 'told_on',
  },
  fundraising_gift: {
    kind: 'fct',
    entity: 'gift',
    refs: { campaign_id: 'fundraising_campaign', fund_id: 'funds_fund' },
    at: 'received_on',
  },
  fundraising_given_back: {
    kind: 'fct',
    entity: 'gift_given_back',
    refs: { campaign_id: 'fundraising_campaign', fund_id: 'funds_fund' },
    at: 'given_back_on',
  },
  fundraising_claim: { kind: 'fct', entity: 'gift_aid_claim', at: 'to_on' },
} as const satisfies Record<WarehouseTableName, StarTable>;

/** The published name of a model table: `dim_organisation` for `organisation`. */
export function starName(table: WarehouseTableName): string {
  const { kind, entity } = starTables[table] as StarTable;
  return `${kind}_${entity}`;
}

/** The view of a table's current rows. */
export const currentView = (table: WarehouseTableName): string => `${starName(table)}_current`;

/**
 * Whether Fairfold keeps each version of the table's rows. The calendar and
 * the rollups are rebuilt whole from current rows each time instead.
 */
export function keepsHistory(table: WarehouseTableName): boolean {
  const { kind } = starTables[table] as StarTable;
  return kind !== 'agg' && table !== 'date';
}

/** Where a published column's value comes from. */
export type StarSource =
  /** The version's surrogate key. */
  | { readonly kind: 'sk' }
  /** A model column, under its own name or, for the key, `<entity>_id`. */
  | { readonly kind: 'column'; readonly column: string }
  /** The surrogate key of the dimension version a ref column names. */
  | { readonly kind: 'ref'; readonly column: string; readonly dimension: WarehouseTableName }
  | { readonly kind: 'valid_from' }
  | { readonly kind: 'valid_to' }
  | { readonly kind: 'is_current' };

export interface StarColumn {
  readonly name: string;
  readonly type: WarehouseType;
  readonly nullable: boolean;
  readonly source: StarSource;
}

/** A ref column's surrogate key column: `applicant_person_id` gains `applicant_person_sk`. */
export const refColumn = (column: string): string => column.replace(/_id$/, '_sk');

/**
 * A table's published columns, in order, under the classification map: the
 * surrogate key, the Fairfold id, each column warehouseColumns() allows with
 * the surrogate key of any dimension it names after it, then the history.
 * In a table with history every column but the keys and the period may be
 * null, since an older version may predate a column. The calendar and
 * rollups have their own columns and no history.
 */
export function starColumns(
  table: WarehouseTableName,
  classification: ClassificationLookup,
): StarColumn[] {
  const model = warehouseTables[table];
  const star = starTables[table] as StarTable;
  const allowed = new Set(warehouseColumns(table, classification));
  const modelColumns = Object.entries(model.columns as Record<string, WarehouseColumn>).filter(
    ([name]) => allowed.has(name),
  );
  const history = keepsHistory(table);
  const columns: StarColumn[] = [];
  if (history) {
    columns.push({
      name: `${star.entity}_sk`,
      type: 'bigint',
      nullable: false,
      source: { kind: 'sk' },
    });
  }
  for (const [name, { type, nullable }] of modelColumns) {
    const key = name === model.key;
    const published = history && key ? `${star.entity}_id` : name;
    columns.push({
      name: published,
      type,
      // A version kept before a column was added to the model, or while the
      // classification map withheld it, has no value for it.
      nullable: history && !key ? true : nullable,
      source: { kind: 'column', column: name },
    });
    const dimension = star.refs?.[name];
    if (dimension !== undefined) {
      columns.push({
        name: refColumn(name),
        type: 'bigint',
        nullable: true,
        source: { kind: 'ref', column: name, dimension },
      });
    }
  }
  if (history) {
    columns.push(
      { name: 'valid_from', type: 'timestamptz', nullable: false, source: { kind: 'valid_from' } },
      { name: 'valid_to', type: 'timestamptz', nullable: true, source: { kind: 'valid_to' } },
      { name: 'is_current', type: 'boolean', nullable: false, source: { kind: 'is_current' } },
    );
  }
  return columns;
}

/** A published table's primary key column. */
export function starKey(table: WarehouseTableName): string {
  const model = warehouseTables[table];
  return keepsHistory(table) ? `${(starTables[table] as StarTable).entity}_sk` : model.key;
}
