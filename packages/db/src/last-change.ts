// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When a row last changed, for refusing a save made from an older copy of it
// (ADR 0089).

import { sql, type Transaction } from 'kysely';

/** Every table whose saves are checked. Each is named here, and never built at run time. */
const TABLES = {
  'app.tenant_role': sql.table('app.tenant_role'),
  'assure.monitoring_visit': sql.table('assure.monitoring_visit'),
  'atlas.gap': sql.table('atlas.gap'),
  'cases.action': sql.table('cases.action'),
  'cases.appointment': sql.table('cases.appointment'),
  'cases.assessment': sql.table('cases.assessment'),
  'cases.case': sql.table('cases.case'),
  'cases.client': sql.table('cases.client'),
  'cases.flag': sql.table('cases.flag'),
  'cases.goal': sql.table('cases.goal'),
  'crm.relationship': sql.table('crm.relationship'),
  'crm.segment': sql.table('crm.segment'),
  'dca.contract': sql.table('dca.contract'),
  'dca.project': sql.table('dca.project'),
  'dca.purchase': sql.table('dca.purchase'),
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
  'finder.funder': sql.table('finder.funder'),
  'fundraising.ask': sql.table('fundraising.ask'),
  'fundraising.campaign': sql.table('fundraising.campaign'),
  'fundraising.gift': sql.table('fundraising.gift'),
  'fundraising.legacy': sql.table('fundraising.legacy'),
  'fundraising.payment_source': sql.table('fundraising.payment_source'),
  'fundraising.promise': sql.table('fundraising.promise'),
  'forms.form': sql.table('forms.form'),
  'forms.response': sql.table('forms.response'),
  'funds.charge_rule': sql.table('funds.charge_rule'),
  'funds.fund': sql.table('funds.fund'),
  'funds.period': sql.table('funds.period'),
  'governance.board': sql.table('governance.board'),
  'governance.decision_record': sql.table('governance.decision_record'),
  'governance.declared_interest': sql.table('governance.declared_interest'),
  'governance.delegation_rule': sql.table('governance.delegation_rule'),
  'governance.incident': sql.table('governance.incident'),
  'governance.meeting': sql.table('governance.meeting'),
  'governance.policy': sql.table('governance.policy'),
  'governance.proposal': sql.table('governance.proposal'),
  'governance.risk': sql.table('governance.risk'),
  'grants.application': sql.table('grants.application'),
  'grants.form_version': sql.table('grants.form_version'),
  'grants.programme': sql.table('grants.programme'),
  'grants.round': sql.table('grants.round'),
  'grants.risk': sql.table('grants.risk'),
  'grants.stage': sql.table('grants.stage'),
  'impact.framework': sql.table('impact.framework'),
  'impact.result': sql.table('impact.result'),
  'insight.report_definition': sql.table('insight.report_definition'),
  'membership.member': sql.table('membership.member'),
  'party.organisation': sql.table('party.organisation'),
  'party.person': sql.table('party.person'),
  'people.candidate': sql.table('people.candidate'),
  'people.slot': sql.table('people.slot'),
  'people.vacancy': sql.table('people.vacancy'),
  'privacy.breach': sql.table('privacy.breach'),
  'privacy.dpia': sql.table('privacy.dpia'),
  'privacy.legal_hold': sql.table('privacy.legal_hold'),
  'privacy.processing_activity': sql.table('privacy.processing_activity'),
  'privacy.processor': sql.table('privacy.processor'),
  'privacy.rights_request': sql.table('privacy.rights_request'),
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
  'assure.risk_setting': sql.table('assure.risk_setting'),
  'atlas.setting': sql.table('atlas.setting'),
  'cases.setting': sql.table('cases.setting'),
  'dca.settings': sql.table('dca.settings'),
  'finance.ledger_layout': sql.table('finance.ledger_layout'),
  'finance.owed_settings': sql.table('finance.owed_settings'),
  'finder.setting': sql.table('finder.setting'),
  'fundraising.settings': sql.table('fundraising.settings'),
  'funds.settings': sql.table('funds.settings'),
  'grants.change_setting': sql.table('grants.change_setting'),
  'grants.reference_setting': sql.table('grants.reference_setting'),
  'grants.decision_reason_setting': sql.table('grants.decision_reason_setting'),
  'grants.agreement_setting': sql.table('grants.agreement_setting'),
  'grants.rating_setting': sql.table('grants.rating_setting'),
  'governance.register_setting': sql.table('governance.register_setting'),
  'insight.disclosure_rule': sql.table('insight.disclosure_rule'),
  'membership.setting': sql.table('membership.setting'),
  'people.setting': sql.table('people.setting'),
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
