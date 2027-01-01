// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a row last changed, for refusing a save made from an older copy of it
// (ADR 0089).

import { sql, type Transaction } from 'kysely';

/** Every table whose saves are checked. Each is named here, and never built at run time. */
const TABLES = {
  'app.import_source': sql.table('app.import_source'),
  'app.question_bank': sql.table('app.question_bank'),
  'app.task': sql.table('app.task'),
  'app.team': sql.table('app.team'),
  'app.tenant_role': sql.table('app.tenant_role'),
  'app.warehouse_feed': sql.table('app.warehouse_feed'),
  'app.warehouse_source': sql.table('app.warehouse_source'),
  'assure.monitoring_visit': sql.table('assure.monitoring_visit'),
  'atlas.gap': sql.table('atlas.gap'),
  'atlas.gap_stage': sql.table('atlas.gap_stage'),
  'atlas.theme': sql.table('atlas.theme'),
  'cases.action': sql.table('cases.action'),
  'cases.appointment': sql.table('cases.appointment'),
  'cases.assessment': sql.table('cases.assessment'),
  'cases.assessment_form': sql.table('cases.assessment_form'),
  'cases.case': sql.table('cases.case'),
  'cases.client': sql.table('cases.client'),
  'cases.flag': sql.table('cases.flag'),
  'cases.goal': sql.table('cases.goal'),
  'cases.service': sql.table('cases.service'),
  'connect.agent_client': sql.table('connect.agent_client'),
  'connect.api_client': sql.table('connect.api_client'),
  'connect.webhook': sql.table('connect.webhook'),
  'crm.list': sql.table('crm.list'),
  'crm.relationship': sql.table('crm.relationship'),
  'crm.segment': sql.table('crm.segment'),
  'dca.contract': sql.table('dca.contract'),
  'dca.contract_payment': sql.table('dca.contract_payment'),
  'dca.milestone': sql.table('dca.milestone'),
  'dca.project': sql.table('dca.project'),
  'dca.purchase': sql.table('dca.purchase'),
  'dca.shared_cost': sql.table('dca.shared_cost'),
  'dca.support': sql.table('dca.support'),
  'engage.event': sql.table('engage.event'),
  'engage.event_attendee': sql.table('engage.event_attendee'),
  'engage.mailing': sql.table('engage.mailing'),
  'engage.mailing_template': sql.table('engage.mailing_template'),
  'engage.story': sql.table('engage.story'),
  'engage.story_picture': sql.table('engage.story_picture'),
  'finance.owed': sql.table('finance.owed'),
  'finder.answer': sql.table('finder.answer'),
  'finder.bid': sql.table('finder.bid'),
  'finder.bid_question': sql.table('finder.bid_question'),
  'finder.bid_report': sql.table('finder.bid_report'),
  'finder.choice': sql.table('finder.choice'),
  'finder.fit_question': sql.table('finder.fit_question'),
  'finder.fund': sql.table('finder.fund'),
  'finder.funder': sql.table('finder.funder'),
  'finder.funder_contact': sql.table('finder.funder_contact'),
  'finder.stage': sql.table('finder.stage'),
  'fundraising.ask': sql.table('fundraising.ask'),
  'fundraising.campaign': sql.table('fundraising.campaign'),
  'fundraising.claim': sql.table('fundraising.claim'),
  'fundraising.declaration': sql.table('fundraising.declaration'),
  'fundraising.gift': sql.table('fundraising.gift'),
  'fundraising.legacy': sql.table('fundraising.legacy'),
  'fundraising.payment_source': sql.table('fundraising.payment_source'),
  'fundraising.promise': sql.table('fundraising.promise'),
  'forms.form': sql.table('forms.form'),
  'forms.response': sql.table('forms.response'),
  'funds.charge_rule': sql.table('funds.charge_rule'),
  'funds.fund': sql.table('funds.fund'),
  'funds.fund_charge': sql.table('funds.fund_charge'),
  'funds.period': sql.table('funds.period'),
  'governance.board': sql.table('governance.board'),
  'governance.board_member': sql.table('governance.board_member'),
  'governance.decision_record': sql.table('governance.decision_record'),
  'governance.declared_interest': sql.table('governance.declared_interest'),
  'governance.delegation_rule': sql.table('governance.delegation_rule'),
  'governance.incident': sql.table('governance.incident'),
  'governance.meeting': sql.table('governance.meeting'),
  'governance.policy': sql.table('governance.policy'),
  'governance.proposal': sql.table('governance.proposal'),
  'governance.risk': sql.table('governance.risk'),
  'grants.application': sql.table('grants.application'),
  'grants.application_partner': sql.table('grants.application_partner'),
  'grants.fellowship_person': sql.table('grants.fellowship_person'),
  'grants.form_version': sql.table('grants.form_version'),
  'grants.history_import': sql.table('grants.history_import'),
  'grants.label': sql.table('grants.label'),
  'grants.programme': sql.table('grants.programme'),
  'grants.round': sql.table('grants.round'),
  'grants.risk': sql.table('grants.risk'),
  'grants.saved_view': sql.table('grants.saved_view'),
  'grants.stage': sql.table('grants.stage'),
  'grants.vote': sql.table('grants.vote'),
  'grants.vote_option': sql.table('grants.vote_option'),
  'impact.framework': sql.table('impact.framework'),
  'impact.result': sql.table('impact.result'),
  'impact.target': sql.table('impact.target'),
  'insight.report_definition': sql.table('insight.report_definition'),
  'membership.charge': sql.table('membership.charge'),
  'membership.event': sql.table('membership.event'),
  'membership.member': sql.table('membership.member'),
  'party.organisation': sql.table('party.organisation'),
  'party.organisation_identifier': sql.table('party.organisation_identifier'),
  'party.person': sql.table('party.person'),
  'passport.bank_evidence': sql.table('passport.bank_evidence'),
  'passport.document': sql.table('passport.document'),
  'passport.document_kind': sql.table('passport.document_kind'),
  'passport.document_version': sql.table('passport.document_version'),
  'passport.extra_detail': sql.table('passport.extra_detail'),
  'passport.profile_person': sql.table('passport.profile_person'),
  'passport.profile_year': sql.table('passport.profile_year'),
  'passport.received_person': sql.table('passport.received_person'),
  'passport.request_template': sql.table('passport.request_template'),
  'passport.share': sql.table('passport.share'),
  'people.candidate': sql.table('people.candidate'),
  'people.slot': sql.table('people.slot'),
  'people.vacancy': sql.table('people.vacancy'),
  'privacy.breach': sql.table('privacy.breach'),
  'privacy.dpia': sql.table('privacy.dpia'),
  'privacy.legal_hold': sql.table('privacy.legal_hold'),
  'privacy.processing_activity': sql.table('privacy.processing_activity'),
  'privacy.processor': sql.table('privacy.processor'),
  'privacy.request_task': sql.table('privacy.request_task'),
  'privacy.rights_request': sql.table('privacy.rights_request'),
  'volunteers.evidence': sql.table('volunteers.evidence'),
  'volunteers.expense_claim': sql.table('volunteers.expense_claim'),
  'volunteers.hours': sql.table('volunteers.hours'),
  'volunteers.role': sql.table('volunteers.role'),
  'volunteers.shift': sql.table('volunteers.shift'),
  'volunteers.volunteer': sql.table('volunteers.volunteer'),
} as const;

export type CheckedTable = keyof typeof TABLES;

/**
 * The row's `updated_at`, or null where the caller cannot see such a row. It
 * is locked for the rest of `trx`, so two saves at the same moment take turns
 * and the second reads what the first left.
 */
export async function lockLastChange<DB>(
  trx: Transaction<DB>,
  table: CheckedTable,
  id: string,
): Promise<Date | null> {
  const { rows } = await sql<{ updated_at: Date }>`
    SELECT updated_at FROM ${TABLES[table]} WHERE id = ${id} FOR UPDATE
  `.execute(trx);
  return rows[0]?.updated_at ?? null;
}

/** Every tool's settings, of which an organisation has one row. */
const SETTINGS = {
  'app.portal_css': sql.table('app.portal_css'),
  'app.tenant_theme': sql.table('app.tenant_theme'),
  'assure.risk_setting': sql.table('assure.risk_setting'),
  'atlas.setting': sql.table('atlas.setting'),
  'cases.setting': sql.table('cases.setting'),
  'connect.agent_settings': sql.table('connect.agent_settings'),
  'crm.mail_log_address': sql.table('crm.mail_log_address'),
  'dca.settings': sql.table('dca.settings'),
  'field.setting': sql.table('field.setting'),
  'finance.ledger_layout': sql.table('finance.ledger_layout'),
  'finance.owed_settings': sql.table('finance.owed_settings'),
  'finder.setting': sql.table('finder.setting'),
  'fundraising.settings': sql.table('fundraising.settings'),
  'funds.settings': sql.table('funds.settings'),
  'grants.change_setting': sql.table('grants.change_setting'),
  'grants.publisher_setting': sql.table('grants.publisher_setting'),
  'grants.reference_setting': sql.table('grants.reference_setting'),
  'grants.decision_reason_setting': sql.table('grants.decision_reason_setting'),
  'grants.agreement_setting': sql.table('grants.agreement_setting'),
  'grants.rating_setting': sql.table('grants.rating_setting'),
  'governance.register_setting': sql.table('governance.register_setting'),
  'insight.disclosure_rule': sql.table('insight.disclosure_rule'),
  'membership.setting': sql.table('membership.setting'),
  'passport.profile': sql.table('passport.profile'),
  'people.setting': sql.table('people.setting'),
  'privacy.portal_setting': sql.table('privacy.portal_setting'),
  'volunteers.setting': sql.table('volunteers.setting'),
} as const;

export type SettingsTable = keyof typeof SETTINGS;

/** The same for a tool's settings: null until the organisation saves some. */
export async function lockSettingsChange<DB>(
  trx: Transaction<DB>,
  table: SettingsTable,
): Promise<Date | null> {
  const { rows } = await sql<{ updated_at: Date }>`
    SELECT updated_at FROM ${SETTINGS[table]} WHERE tenant_id = app.current_tenant_id() FOR UPDATE
  `.execute(trx);
  return rows[0]?.updated_at ?? null;
}

/** The same for what the organisation itself is set up with, such as its name, words and days off: one row for all of it. */
export async function lockTenantChange<DB>(trx: Transaction<DB>): Promise<Date | null> {
  const { rows } = await sql<{ updated_at: Date }>`
    SELECT updated_at FROM app.tenant WHERE id = app.current_tenant_id() FOR UPDATE
  `.execute(trx);
  return rows[0]?.updated_at ?? null;
}

/**
 * The member whose request this transaction runs, as withTenant() set them, or
 * null. For a record that is each member's own, such as how they follow a form.
 */
export const theMember = sql<string>`NULLIF(pg_catalog.current_setting('app.membership_id', true), '')::uuid`;
