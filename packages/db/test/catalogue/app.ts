// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the app schema.

import { RIGHTS_ROLES } from '../connect.ts';
import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

/**
 * app.current_tenant_id() as pg_get_functiondef prints it with search_path
 * set to pg_catalog alone (ADR 0003, row-level security rule 5).
 */
export const CURRENT_TENANT_ID_DEFINITION = `CREATE OR REPLACE FUNCTION app.current_tenant_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE PARALLEL SAFE
RETURN (NULLIF(current_setting('app.tenant_id'::text, true), ''::text))::uuid
`;

/** Who made and last changed a row: a volunteer's own account goes when they are cleared. */
const OWN = ['created_by', 'updated_by'];

export const app: SchemaCatalogue = {
  executableBy: [
    // Every tenant policy calls it, whichever role runs the query.
    ['app.current_tenant_id()', RIGHTS_ROLES],
    // Public tenant pages and sign-in, with no tenant set (ADR 0019).
    ['app.public_tenant(text)', ['app_api', 'app_auth']],
    ['app.public_tenant_logo(text)', ['app_api']],
    // A funder's own CSS for its portal by slug, with no tenant set (ADR 0046).
    ['app.public_portal_css(text, uuid)', ['app_api']],
    // A tenant's allowed embedding origins by slug, with no tenant set (ADR 0035).
    ['app.embed_origins(text)', ['app_api']],
    // The operator command alone (ADR 0019).
    ['app.create_tenant(text, text)', ['app_worker']],
    // The bounded purges of expired keys and counters (ADR 0028).
    ['app.delete_expired_idempotency_keys(integer)', ['app_worker']],
    ['app.delete_expired_request_limits(integer)', ['app_worker']],
    // The worker's per-tenant fan-out (ADR 0009).
    ['app.tenant_ids()', ['app_worker']],
    // The audit retention purge (ADR 0003), per tenant and once with none set.
    ['app.purge_expired_audit()', ['app_worker']],
    // Every other retention policy, per tenant (ADR 0003).
    ['app.apply_retention(text)', ['app_worker']],
    // What was read under one emergency access grant, for its reviewer (ADR 0081).
    ['app.break_glass_reads(uuid)', ['app_api']],
    // The erasure job, once the party is erased (ADR 0027).
    ['app.destroy_subject_key(uuid)', ['app_worker']],
    // A restore's one-off worker process, in restore mode alone (ADR 0011).
    ['app.reapply_erasure_ledger()', ['app_worker']],
    // A join table's triggers link and release a file (ADR 0030); the
    // worker links a signed file and its evidence (ADR 0040).
    // The mail log's role links what came with an email it reads (migration 0491).
    ['app.link_file(uuid)', ['app_api', 'app_mail_log', 'app_worker']],
    ['app.release_file(uuid)', ['app_api']],
    // The file sweep and file erasure (ADR 0030).
    ['app.delete_swept_file(uuid)', ['app_worker']],
    ['app.erase_file(uuid, uuid)', ['app_worker']],
    // The job request expiry, which deletes the output's row (ADR 0009).
    ['app.expire_job_request(uuid)', ['app_worker']],
    // The erasure job clears a subject's notes and messages (ADR 0027).
    ['app.erase_subject_notes(uuid)', ['app_worker']],
    // The approval triggers' acting member, from the verified session (ADR 0038).
    ['app.session_actor()', ['app_api']],
    // The signature callback route, with no tenant set (ADR 0040).
    ['app.resolve_signature_callback(bytea)', ['app_api']],
    // The erasure job erases a subject's signature documents (ADR 0027).
    ['app.erase_subject_documents(uuid)', ['app_worker']],
    // The role check on memberships and invitations, which each role that
    // writes one runs (migration 0199).
    ['app.known_role_keys(text[], text[])', ['app_api', 'app_worker']],
  ],
  definerFunctions: [
    [
      'app.public_tenant(text)',
      {
        owner: 'owner_app_public_tenant',
        rights: [
          'USAGE on schema app',
          ...['id', 'slug', 'name', 'status', 'formats'].map(
            (column) => `SELECT on column app.tenant.${column}`,
          ),
          ...['tenant_id', 'brand_colour', 'preset', 'logo_type', 'tokens'].map(
            (column) => `SELECT on column app.tenant_theme.${column}`,
          ),
          ...['tenant_id', 'css'].map((column) => `SELECT on column app.portal_css.${column}`),
        ],
        policies: [
          'app.tenant policy public_tenant_select',
          'app.tenant_theme policy public_tenant_select',
          'app.portal_css policy public_tenant_select',
        ],
      },
    ],
    [
      'app.public_portal_css(text, uuid)',
      {
        owner: 'owner_app_public_portal_css',
        rights: [
          'USAGE on schema app',
          ...['id', 'slug', 'status'].map((column) => `SELECT on column app.tenant.${column}`),
          ...['tenant_id', 'css', 'draft', 'draft_id'].map(
            (column) => `SELECT on column app.portal_css.${column}`,
          ),
        ],
        policies: [
          'app.tenant policy public_portal_css_select',
          'app.portal_css policy public_portal_css_select',
        ],
      },
    ],
    [
      'app.public_tenant_logo(text)',
      {
        owner: 'owner_app_public_tenant_logo',
        rights: [
          'USAGE on schema app',
          ...['id', 'slug', 'status'].map((column) => `SELECT on column app.tenant.${column}`),
          ...['tenant_id', 'logo', 'logo_type'].map(
            (column) => `SELECT on column app.tenant_theme.${column}`,
          ),
        ],
        policies: [
          'app.tenant policy public_tenant_logo_select',
          'app.tenant_theme policy public_tenant_logo_select',
        ],
      },
    ],
    [
      'app.embed_origins(text)',
      {
        owner: 'owner_app_embed_origins',
        rights: [
          'USAGE on schema app',
          ...['id', 'slug', 'status'].map((column) => `SELECT on column app.tenant.${column}`),
          ...['tenant_id', 'module', 'enabled'].map(
            (column) => `SELECT on column app.tenant_module.${column}`,
          ),
          ...['tenant_id', 'origin'].map((column) => `SELECT on column app.embed_origin.${column}`),
        ],
        policies: ['app.tenant', 'app.tenant_module', 'app.embed_origin'].map(
          (table) => `${table} policy embed_origins_select`,
        ),
      },
    ],
    [
      'app.create_tenant(text, text)',
      {
        owner: 'owner_app_create_tenant',
        rights: [
          'USAGE on schema app',
          ...['id', 'slug', 'name'].map((column) => `INSERT on column app.tenant.${column}`),
        ],
        policies: ['app.tenant policy create_tenant_insert'],
      },
    ],
    [
      'app.tenant_ids()',
      {
        owner: 'owner_app_tenant_ids',
        rights: [
          'USAGE on schema app',
          ...['id', 'status'].map((column) => `SELECT on column app.tenant.${column}`),
          // In restore mode it lists every tenant (migration 0392).
          'SELECT on column app.restore_mode.active',
        ],
        policies: [
          'app.tenant policy tenant_ids_select',
          'app.restore_mode policy restore_mode_tenant_ids_select',
        ],
      },
    ],
    [
      'app.purge_expired_audit()',
      {
        owner: 'owner_app_purge_expired_audit',
        // Never INSERT on occurred_at, retain_until or actor_member_kind,
        // which the database sets (ADR 0003, "Audit retention").
        rights: [
          'USAGE on schema app',
          'USAGE on schema auth',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'policy', 'days'].map(
            (column) => `SELECT on column app.retention_policy.${column}`,
          ),
          'DELETE on app.audit_event',
          ...['id', 'tenant_id', 'retain_until'].map(
            (column) => `SELECT on column app.audit_event.${column}`,
          ),
          ...[
            'tenant_id',
            'request_id',
            'actor_kind',
            'action',
            'entity_type',
            'entity_id',
            'changes',
          ].map((column) => `INSERT on column app.audit_event.${column}`),
          'DELETE on auth.audit_event',
          ...['id', 'retain_until'].map((column) => `SELECT on column auth.audit_event.${column}`),
          // Emergency access past its day, with all that hangs from it (migration 0468).
          'USAGE on schema cases',
          'DELETE on app.break_glass',
          ...columns('SELECT', 'app.break_glass', ['tenant_id', 'id', 'retain_until']),
          ...['app.break_glass_review', 'app.access_alert', 'cases.case_access'].flatMap(
            (table) => [
              `DELETE on ${table}`,
              ...columns('SELECT', table, ['tenant_id', 'break_glass_id']),
            ],
          ),
          ...['request_id', 'code', 'purged_count'].map(
            (column) => `INSERT on column auth.audit_event.${column}`,
          ),
        ],
        policies: [
          ...['app.audit_event', 'auth.audit_event'].flatMap((table) =>
            ['select', 'delete', 'insert'].map(
              (command) => `${table} policy purge_expired_audit_${command}`,
            ),
          ),
          ...[
            'app.break_glass',
            'app.break_glass_review',
            'app.access_alert',
            'cases.case_access',
          ].map((table) => `${table} policy purge_expired_delete`),
        ],
      },
    ],
    [
      'app.apply_retention(text)',
      {
        owner: 'owner_app_apply_retention',
        // Its targets are the crm import tables (migration 0064) and form
        // responses and their tokens (migration 0113), closed rights
        // requests, lifted legal holds and old breaches (migration 0435), and
        // the names and addresses Gift Aid was claimed with, which it empties
        // and never deletes (migration 0447), and who a volunteer was once the
        // organisation's time is up (migration 0465), and what a former member
        // wrote (migration 0466), and bank details years after they last
        // paid anybody (migration 0468), and Due Diligence's records (migration
        // 0495). It reads the tenant's settings,
        // writes its own event, and releases a deleted job's file; never a
        // column the database sets.
        rights: [
          'USAGE on schema app',
          'USAGE on schema assure',
          'USAGE on schema crm',
          'USAGE on schema finance',
          'USAGE on schema forms',
          'USAGE on schema fundraising',
          'USAGE on schema grants',
          'USAGE on schema party',
          'USAGE on schema privacy',
          'USAGE on schema volunteers',
          'EXECUTE on function app.current_tenant_id()',
          // The earlier words of a record it deletes or empties (migration 0599).
          ...columns('SELECT', 'app.earlier_value', ['tenant_id', 'entity_id']),
          'DELETE on app.earlier_value',
          'EXECUTE on function app.release_file(uuid)',
          'EXECUTE on function party.is_erased(uuid,uuid)',
          'EXECUTE on function assure.clear_due_records(integer)',
          'EXECUTE on function assure.on_hold(uuid,uuid)',
          ...Object.entries({
            match_decision: ['tenant_id', 'id', 'match_id', 'decided_at'],
            screening_match: [
              'tenant_id',
              'id',
              'run_id',
              'party_id',
              'subject_party_id',
              'created_at',
            ],
            screening_run: ['tenant_id', 'id', 'party_id', 'created_at'],
            lookup_officer: ['tenant_id', 'id', 'snapshot_id', 'person_id', 'created_at'],
            lookup_snapshot: ['tenant_id', 'id', 'fetched_at'],
            organisation_income: ['tenant_id', 'id', 'created_at'],
            organisation_rating: ['tenant_id', 'id', 'created_at'],
          }).flatMap(([table, read]) => [
            ...columns('SELECT', `assure.${table}`, read),
            `DELETE on assure.${table}`,
          ]),
          'EXECUTE on function grants.clear_due_references(integer)',
          'EXECUTE on function grants.application_over(uuid,uuid,timestamp with time zone)',
          'EXECUTE on function grants.applicant_on_hold(uuid,uuid)',
          ...columns('SELECT', 'grants.application', [
            'tenant_id',
            'id',
            'applicant_person_id',
            'round_id',
            'status',
            'withdrawn_at',
          ]),
          ...columns('SELECT', 'grants.decision', ['tenant_id', 'application_id', 'released_at']),
          ...columns('SELECT', 'grants.round', ['tenant_id', 'id', 'closes_at']),
          ...Object.entries({
            reference: [
              'tenant_id',
              'id',
              'application_id',
              'email',
              'status',
              'asked_at',
              'expires_at',
            ],
            reference_answer: ['tenant_id', 'id', 'reference_id', 'created_at'],
            named_referee: ['tenant_id', 'id', 'application_id', 'email', 'created_at'],
          }).flatMap(([table, read]) => [
            ...columns('SELECT', `grants.${table}`, read),
            `DELETE on grants.${table}`,
          ]),
          'EXECUTE on function finance.clear_due_details(integer)',
          'EXECUTE on function finance.details_due(uuid,uuid)',
          ...columns('SELECT', 'finance.bank_account_version', [
            'tenant_id',
            'id',
            'payee_party_id',
            'status',
            'active_from',
            'closed_at',
            'account_number',
            'details_deleted_at',
          ]),
          'UPDATE on column finance.bank_account_version.account_number',
          ...columns('SELECT', 'finance.payment_run', ['tenant_id', 'id', 'paid_on']),
          ...columns('SELECT', 'finance.payment_run_item', [
            'tenant_id',
            'run_id',
            'bank_account_version_id',
          ]),
          'EXECUTE on function volunteers.clear_due_records(integer)',
          'EXECUTE on function volunteers.is_cleared(uuid,uuid)',
          'EXECUTE on function volunteers.stopped_on(uuid,uuid,date,date)',
          ...Object.entries({
            setting: [['tenant_id', 'keep_years'], []],
            volunteer: [
              ['tenant_id', 'id', 'person_id', 'left_on', 'back_on', 'note', 'cleared_at', ...OWN],
              ['person_id', 'note', 'cleared_at', ...OWN],
            ],
            involvement: [
              ['tenant_id', 'id', 'volunteer_id', 'ended_on', 'message', 'response_id', ...OWN],
              ['message', 'response_id', ...OWN],
            ],
            stage_move: [
              ['tenant_id', 'id', 'involvement_id', 'note', 'created_by'],
              ['note', 'created_by'],
            ],
            booking: [['tenant_id', 'id', 'volunteer_id', ...OWN], [...OWN]],
            hours: [
              ['tenant_id', 'id', 'volunteer_id', 'status', 'note', 'return_note', ...OWN],
              ['note', 'return_note', ...OWN],
            ],
            expense_claim: [
              ['tenant_id', 'id', 'volunteer_id', 'status', 'note', 'return_note', ...OWN],
              ['note', 'return_note', ...OWN],
            ],
            expense_item: [
              ['tenant_id', 'id', 'claim_id', 'detail', 'created_by'],
              ['detail', 'created_by'],
            ],
            evidence: [['tenant_id', 'id', 'volunteer_id'], []],
            thanks: [['tenant_id', 'id', 'volunteer_id'], []],
            receipt: [['tenant_id', 'id', 'claim_id'], []],
          }).flatMap(([table, [read = [], cleared = []]]) => [
            ...read.map((column) => `SELECT on column volunteers.${table}.${column}`),
            ...cleared.map((column) => `UPDATE on column volunteers.${table}.${column}`),
          ]),
          ...['evidence', 'thanks', 'receipt'].map((table) => `DELETE on volunteers.${table}`),
          // Whose own account is whose, to take it off a cleared volunteer's rows.
          ...['app.membership', 'party.person'].flatMap((table) =>
            ['tenant_id', 'id', 'user_id'].map((column) => `SELECT on column ${table}.${column}`),
          ),
          'USAGE on schema membership',
          'EXECUTE on function membership.clear_due_writing(integer)',
          'EXECUTE on function membership.is_due(uuid,uuid)',
          'EXECUTE on function membership.stopped_on(uuid,uuid)',
          ...Object.entries({
            setting: [['tenant_id', 'keep_years'], []],
            charge: [['tenant_id', 'member_id', 'status'], []],
            member: [
              [
                'tenant_id',
                'id',
                'person_id',
                'organisation_id',
                'status',
                'ended_on',
                'note',
                'cleared_at',
              ],
              ['note', 'cleared_at'],
            ],
            application: [
              [
                'tenant_id',
                'member_id',
                'status',
                'decided_at',
                'message',
                'response_id',
                'decision_words',
              ],
              ['message', 'response_id', 'decision_words'],
            ],
            plan: [
              ['tenant_id', 'member_id', 'aims', 'looking_back'],
              ['aims', 'looking_back'],
            ],
            goal: [
              ['tenant_id', 'member_id', 'words', 'how', 'came_of_it'],
              ['words', 'how', 'came_of_it'],
            ],
            activity: [
              ['tenant_id', 'member_id', 'title', 'learned'],
              ['title', 'learned'],
            ],
            review_member: [
              ['tenant_id', 'member_id', 'answer', 'note'],
              ['answer', 'note'],
            ],
            contact: [['tenant_id', 'member_id', 'person_id'], []],
            evidence: [['tenant_id', 'member_id', 'file_id'], []],
            directory_entry: [['tenant_id', 'member_id'], []],
          }).flatMap(([table, [read = [], cleared = []]]) => [
            ...read.map((column) => `SELECT on column membership.${table}.${column}`),
            ...cleared.map((column) => `UPDATE on column membership.${table}.${column}`),
          ]),
          ...['contact', 'evidence', 'directory_entry'].map(
            (table) => `DELETE on membership.${table}`,
          ),
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          ...['tenant_id', 'id', 'donor_party_id', 'keep_until', 'emptied_at'].map(
            (column) => `SELECT on column fundraising.claim_line.${column}`,
          ),
          ...['title', 'first_name', 'last_name', 'house', 'postcode', 'emptied_at'].map(
            (column) => `UPDATE on column fundraising.claim_line.${column}`,
          ),
          ...[
            'tenant_id',
            'id',
            'donor_party_id',
            'gift_id',
            'ended_on',
            'keep_until',
            'emptied_at',
          ].map((column) => `SELECT on column fundraising.declaration.${column}`),
          ...['title', 'first_name', 'last_name', 'house', 'address', 'postcode', 'emptied_at'].map(
            (column) => `UPDATE on column fundraising.declaration.${column}`,
          ),
          'EXECUTE on function fundraising.clear_due_payers(integer)',
          ...columns('SELECT', 'fundraising.payment', [
            'tenant_id',
            'id',
            'status',
            'gift_id',
            'decided_at',
            'created_at',
            'payer_name',
            'payer_email',
            'payer_ref',
            'detail',
          ]),
          ...columns('UPDATE', 'fundraising.payment', [
            'payer_name',
            'payer_email',
            'payer_ref',
            'detail',
          ]),
          ...['tenant_id', 'policy', 'days'].map(
            (column) => `SELECT on column app.retention_policy.${column}`,
          ),
          ...['tenant_id', 'id', 'job_id'].map(
            (column) => `SELECT on column crm.import_row.${column}`,
          ),
          'DELETE on crm.import_row',
          ...['tenant_id', 'id', 'updated_at'].map(
            (column) => `SELECT on column crm.import_job.${column}`,
          ),
          'DELETE on crm.import_job',
          ...['tenant_id', 'id', 'response_id', 'expires_at'].map(
            (column) => `SELECT on column forms.respondent_token.${column}`,
          ),
          'DELETE on forms.respondent_token',
          ...['tenant_id', 'id', 'response_id', 'retain_until'].map(
            (column) => `SELECT on column forms.response_note.${column}`,
          ),
          'DELETE on forms.response_note',
          ...['tenant_id', 'id', 'retain_until', 'respondent_person_id'].map(
            (column) => `SELECT on column forms.response.${column}`,
          ),
          ...Object.entries({
            rights_request: ['tenant_id', 'id', 'subject_person_id', 'clock_state'],
            request_clock_event: ['tenant_id', 'request_id', 'kind', 'created_at'],
            request_task: ['tenant_id', 'request_id'],
            request_message: ['tenant_id', 'request_id'],
            request_file: ['tenant_id', 'id', 'request_id', 'created_at'],
            request_reminder: ['tenant_id', 'request_id'],
            deadline_reminder: ['tenant_id', 'id', 'breach_id', 'updated_at'],
            legal_hold: ['tenant_id', 'id', 'person_id', 'lifted_at'],
            breach: ['tenant_id', 'id', 'updated_at'],
            breach_assessment: ['tenant_id', 'breach_id', 'created_at'],
          }).flatMap(([table, columns]) => [
            ...columns.map((column) => `SELECT on column privacy.${table}.${column}`),
            `DELETE on privacy.${table}`,
          ]),
          'DELETE on forms.response',
          ...['tenant_id', 'id', 'released_at'].map(
            (column) => `SELECT on column app.file.${column}`,
          ),
          'UPDATE on column app.file.released_at',
          ...[
            'tenant_id',
            'request_id',
            'actor_kind',
            'action',
            'entity_type',
            'entity_id',
            'changes',
          ].map((column) => `INSERT on column app.audit_event.${column}`),
        ],
        policies: [
          'crm.import_row policy retention_delete',
          'crm.import_job policy retention_delete',
          'forms.respondent_token policy retention_delete',
          'forms.response_note policy retention_delete',
          'forms.response policy retention_delete',
          ...[
            'rights_request',
            'request_clock_event',
            'request_task',
            'request_message',
            'request_file',
            'request_reminder',
            'deadline_reminder',
            'legal_hold',
            'breach',
            'breach_assessment',
          ].map((table) => `privacy.${table} policy retention_delete`),
          ...[
            'match_decision',
            'screening_match',
            'screening_run',
            'lookup_officer',
            'lookup_snapshot',
            'organisation_income',
            'organisation_rating',
          ].map((table) => `assure.${table} policy retention_delete`),
          ...['reference', 'reference_answer', 'named_referee'].map(
            (table) => `grants.${table} policy retention_delete`,
          ),
          'finance.bank_account_version policy retention_clear',
          'fundraising.claim_line policy retention_empty',
          'fundraising.declaration policy retention_empty',
          'fundraising.payment policy retention_empty',
          ...[
            'volunteer',
            'involvement',
            'stage_move',
            'booking',
            'evidence',
            'thanks',
            'hours',
            'expense_claim',
            'expense_item',
            'receipt',
          ].map((table) => `volunteers.${table} policy retention_clear`),
          ...[
            'member',
            'application',
            'contact',
            'plan',
            'goal',
            'activity',
            'evidence',
            'review_member',
            'directory_entry',
          ].map((table) => `membership.${table} policy retention_clear`),
          'app.audit_event policy retention_insert',
        ],
      },
    ],
    [
      'app.destroy_subject_key(uuid)',
      {
        owner: 'owner_app_destroy_subject_key',
        // Never INSERT on occurred_at, retain_until or actor_member_kind,
        // nor on wrapped_key: it only ever clears a key.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          ...['tenant_id', 'subject_party_id', 'id', 'destroyed_at'].map(
            (column) => `SELECT on column app.subject_key.${column}`,
          ),
          ...['tenant_id', 'subject_party_id', 'destroyed_at'].map(
            (column) => `INSERT on column app.subject_key.${column}`,
          ),
          ...['wrapped_key', 'destroyed_at'].map(
            (column) => `UPDATE on column app.subject_key.${column}`,
          ),
          ...['tenant_id', 'policy', 'days'].map(
            (column) => `SELECT on column app.retention_policy.${column}`,
          ),
          ...[
            'tenant_id',
            'request_id',
            'actor_kind',
            'action',
            'entity_type',
            'entity_id',
            'subject_party_id',
            'changes',
          ].map((column) => `INSERT on column app.audit_event.${column}`),
          // The ledger trigger runs as it (migration 0047); never erased_at.
          ...['tenant_id', 'subject_party_id', 'kind', 'subject_key_id', 'audit_event_id'].map(
            (column) => `INSERT on column app.erasure_ledger.${column}`,
          ),
          // A ledger row is its authority in restore mode (migration 0049).
          'SELECT on column app.restore_mode.active',
          ...['tenant_id', 'subject_party_id', 'kind'].map(
            (column) => `SELECT on column app.erasure_ledger.${column}`,
          ),
        ],
        // The tenant policies, TO PUBLIC, admit it; the app roles' UPDATE
        // and DELETE denials do not name it.
        policies: ['app.restore_mode policy restore_mode_select'],
      },
    ],
    [
      'app.reapply_erasure_ledger()',
      {
        owner: 'owner_app_reapply_erasure_ledger',
        // Never INSERT on occurred_at, retain_until or actor_member_kind,
        // which the database sets (ADR 0003, "Audit retention").
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema grants',
          'USAGE on schema cases',
          'EXECUTE on function app.current_tenant_id()',
          'EXECUTE on function party.erase_party(uuid,uuid)',
          'EXECUTE on function app.destroy_subject_key(uuid)',
          'EXECUTE on function grants.clear_answer_fields(uuid,text[])',
          'EXECUTE on function app.erase_file(uuid,uuid)',
          'EXECUTE on function cases.erase(text,uuid,uuid)',
          // Its membership updates run the role check (migration 0199).
          'EXECUTE on function app.known_role_keys(text[],text[])',
          ...['active', 'request_id'].map(
            (column) => `SELECT on column app.restore_mode.${column}`,
          ),
          ...['tenant_id', 'id', 'subject_party_id', 'kind', 'erased_at'].map(
            (column) => `SELECT on column app.erasure_ledger.${column}`,
          ),
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          ...['tenant_id', 'id', 'user_id'].map(
            (column) => `SELECT on column party.person.${column}`,
          ),
          ...['tenant_id', 'id', 'user_id', 'status', 'roles'].map(
            (column) => `SELECT on column app.membership.${column}`,
          ),
          'UPDATE on column app.membership.status',
          'UPDATE on column app.membership.roles',
          ...['tenant_id', 'key'].map((column) => `SELECT on column app.tenant_role.${column}`),
          ...['tenant_id', 'id', 'applicant_person_id', 'form_version_id', 'answers'].map(
            (column) => `SELECT on column grants.application.${column}`,
          ),
          ...['tenant_id', 'application_id', 'file_id'].map(
            (column) => `SELECT on column grants.application_file.${column}`,
          ),
          ...['tenant_id', 'id', 'definition'].map(
            (column) => `SELECT on column grants.form_version.${column}`,
          ),
          ...['tenant_id', 'policy', 'days'].map(
            (column) => `SELECT on column app.retention_policy.${column}`,
          ),
          ...[
            'tenant_id',
            'request_id',
            'actor_kind',
            'action',
            'entity_type',
            'entity_id',
            'changes',
          ].map((column) => `INSERT on column app.audit_event.${column}`),
        ],
        policies: ['app.restore_mode policy restore_mode_select'],
      },
    ],
    [
      'app.delete_swept_file(uuid)',
      {
        owner: 'owner_app_delete_swept_file',
        rights: [
          'USAGE on schema app',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'scan_state', 'scanned_at', 'linked_at', 'released_at'].map(
            (column) => `SELECT on column app.file.${column}`,
          ),
          ...['tenant_id', 'id', 'created_at'].map(
            (column) => `SELECT on column app.file_upload.${column}`,
          ),
          'DELETE on app.file',
        ],
        policies: ['app.file policy sweep_delete'],
      },
    ],
    [
      'app.expire_job_request(uuid)',
      {
        owner: 'owner_app_expire_job_request',
        rights: [
          'USAGE on schema app',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'status', 'expires_at', 'output_file_id'].map(
            (column) => `SELECT on column app.job_request.${column}`,
          ),
          'UPDATE on column app.job_request.status',
          ...['tenant_id', 'id', 'job_output', 'linked_at', 'storage_key'].map(
            (column) => `SELECT on column app.file.${column}`,
          ),
          'DELETE on app.file',
        ],
        policies: ['app.file policy expire_job_request_delete'],
      },
    ],
    [
      'app.erase_file(uuid, uuid)',
      {
        owner: 'owner_app_erase_file',
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema grants',
          'USAGE on schema crm',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'erased_at'].map(
            (column) => `SELECT on column app.file.${column}`,
          ),
          'UPDATE on column app.file.erased_at',
          ...['tenant_id', 'id', 'kind', 'permission', 'status', 'filters'].map(
            (column) => `SELECT on column app.job_request.${column}`,
          ),
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          // A ledger row is its authority in restore mode (migration 0049).
          'SELECT on column app.restore_mode.active',
          ...['tenant_id', 'subject_party_id', 'kind'].map(
            (column) => `SELECT on column app.erasure_ledger.${column}`,
          ),
          ...['tenant_id', 'application_id', 'file_id'].map(
            (column) => `SELECT on column grants.application_file.${column}`,
          ),
          ...['tenant_id', 'id', 'applicant_person_id'].map(
            (column) => `SELECT on column grants.application.${column}`,
          ),
          // An email logged against the person, and its attachments (migration 0392).
          ...['tenant_id', 'email_id', 'file_id'].map(
            (column) => `SELECT on column crm.logged_email_file.${column}`,
          ),
          ...['tenant_id', 'email_id', 'party_id'].map(
            (column) => `SELECT on column crm.logged_email_party.${column}`,
          ),
          // A receipt with a volunteer's expense claim (migration 0462).
          'USAGE on schema volunteers',
          ...['tenant_id', 'claim_id', 'file_id'].map(
            (column) => `SELECT on column volunteers.receipt.${column}`,
          ),
          ...['tenant_id', 'id', 'volunteer_id'].map(
            (column) => `SELECT on column volunteers.expense_claim.${column}`,
          ),
          ...['tenant_id', 'id', 'person_id'].map(
            (column) => `SELECT on column volunteers.volunteer.${column}`,
          ),
          // A file handed to someone through their rights request (migration 0467).
          'USAGE on schema privacy',
          ...['tenant_id', 'request_id', 'file_id'].map(
            (column) => `SELECT on column privacy.request_file.${column}`,
          ),
          ...['tenant_id', 'id', 'subject_person_id'].map(
            (column) => `SELECT on column privacy.rights_request.${column}`,
          ),
          // A file that came with a reply to a conversation (migration 0491).
          ...['tenant_id', 'email_id', 'file_id'].map(
            (column) => `SELECT on column grants.message_email_file.${column}`,
          ),
          ...['tenant_id', 'id', 'thread_id', 'person_id'].map(
            (column) => `SELECT on column grants.message_email.${column}`,
          ),
          // Whoever else is in that reply (migration 0586).
          ...['tenant_id', 'email_id', 'person_id'].map(
            (column) => `SELECT on column grants.message_email_party.${column}`,
          ),
          ...['tenant_id', 'thread_id', 'application_id', 'audience_person_id'].map(
            (column) => `SELECT on column grants.application_message.${column}`,
          ),
        ],
        policies: ['app.restore_mode policy restore_mode_select'],
      },
    ],
    [
      'app.erase_subject_notes(uuid)',
      {
        owner: 'owner_app_erase_notes',
        // Never DELETE, nor the columns that say who a row is about but the
        // notification's recipient, which it clears.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema grants',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          ...['tenant_id', 'id', 'applicant_person_id'].map(
            (column) => `SELECT on column grants.application.${column}`,
          ),
          ...['tenant_id', 'note_id', 'application_id'].map(
            (column) => `SELECT on column grants.application_note.${column}`,
          ),
          ...['tenant_id', 'thread_id', 'application_id', 'audience_person_id'].map(
            (column) => `SELECT on column grants.application_message.${column}`,
          ),
          ...['tenant_id', 'id', 'body'].map((column) => `SELECT on column app.note.${column}`),
          'UPDATE on column app.note.body',
          ...['tenant_id', 'id', 'thread_id', 'body', 'author_person_id'].map(
            (column) => `SELECT on column app.message.${column}`,
          ),
          'UPDATE on column app.message.body',
          ...['tenant_id', 'recipient_person_id', 'status', 'error_code'].map(
            (column) => `SELECT on column grants.message_notification.${column}`,
          ),
          ...['recipient_person_id', 'status', 'error_code'].map(
            (column) => `UPDATE on column grants.message_notification.${column}`,
          ),
          // Conversations, and the emails that came to them (migration 0491).
          ...['tenant_id', 'id', 'subject'].map(
            (column) => `SELECT on column app.message_thread.${column}`,
          ),
          'UPDATE on column app.message_thread.subject',
          ...['tenant_id', 'id', 'thread_id', 'person_id'].map(
            (column) => `SELECT on column grants.message_address.${column}`,
          ),
          ...[
            'tenant_id',
            'id',
            'thread_id',
            'person_id',
            'message_id',
            'header_message_id',
            'from_name',
            'from_address',
            'body',
          ].map((column) => `SELECT on column grants.message_email.${column}`),
          // The emails somebody is in that are filed under another (migration 0586).
          ...['tenant_id', 'email_id', 'person_id'].map(
            (column) => `SELECT on column grants.message_email_party.${column}`,
          ),
          ...['header_message_id', 'from_name', 'from_address', 'body'].map(
            (column) => `UPDATE on column grants.message_email.${column}`,
          ),
          ...['tenant_id', 'email_id', 'name'].map(
            (column) => `SELECT on column grants.message_email_file.${column}`,
          ),
          'UPDATE on column grants.message_email_file.name',
          ...['tenant_id', 'address_id', 'status'].map(
            (column) => `SELECT on column grants.reply_inbox.${column}`,
          ),
          ...['message', 'status', 'problem', 'finished_at'].map(
            (column) => `UPDATE on column grants.reply_inbox.${column}`,
          ),
        ],
        policies: [],
      },
    ],
    [
      'app.resolve_signature_callback(bytea)',
      {
        owner: 'owner_app_resolve_signature_callback',
        rights: [
          'USAGE on schema app',
          ...['id', 'status'].map((column) => `SELECT on column app.tenant.${column}`),
          ...['tenant_id', 'id', 'status', 'callback_reference_hash', 'callback_key_version'].map(
            (column) => `SELECT on column app.signature_connection.${column}`,
          ),
        ],
        policies: [
          'app.tenant policy resolve_signature_callback_select',
          'app.signature_connection policy resolve_signature_callback_select',
        ],
      },
    ],
    [
      'app.erase_subject_documents(uuid)',
      {
        owner: 'owner_app_erase_documents',
        // Never DELETE, nor any column of a request or signer but the links it follows.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          ...['tenant_id', 'signature_request_id', 'person_id'].map(
            (column) => `SELECT on column app.signature_signer.${column}`,
          ),
          ...['tenant_id', 'signature_request_id', 'file_id'].map(
            (column) => `SELECT on column app.signature_request_file.${column}`,
          ),
          ...['tenant_id', 'id', 'erased_at'].map(
            (column) => `SELECT on column app.file.${column}`,
          ),
          'UPDATE on column app.file.erased_at',
        ],
        policies: [],
      },
    ],
    [
      'app.open_break_glass(uuid, text, uuid, uuid, text, bytea, uuid, uuid[])',
      {
        owner: 'owner_app_open_break_glass',
        // A module's own open function is its only caller (ADR 0081).
        rights: [
          'USAGE on schema app',
          'USAGE on schema auth',
          'EXECUTE on function app.current_tenant_id()',
          'EXECUTE on function app.current_membership_id()',
          ...columns('SELECT', 'app.membership', ['tenant_id', 'id', 'user_id', 'status', 'roles']),
          ...columns('SELECT', 'auth.session', [
            'user_id',
            'app',
            'mfa_state',
            'active_tenant_id',
            'revoked_at',
            'expires_at',
            'reauthenticated_at',
          ]),
          ...columns('SELECT', 'app.break_glass', [
            'tenant_id',
            'id',
            'membership_id',
            'granted_at',
          ]),
          ...columns('INSERT', 'app.break_glass', [
            'tenant_id',
            'id',
            'membership_id',
            'record_type',
            'record_id',
            'reason_code',
            'reason_text_ciphertext',
          ]),
          ...columns('SELECT', 'app.retention_policy', ['tenant_id', 'policy', 'days']),
          ...columns('INSERT', 'app.audit_event', [
            'tenant_id',
            'request_id',
            'actor_kind',
            'actor_id',
            'action',
            'entity_type',
            'entity_id',
            'changes',
            'subject_party_id',
            'reach_record_type',
            'reach_record_id',
          ]),
          ...columns('INSERT', 'app.access_alert', [
            'tenant_id',
            'kind',
            'break_glass_id',
            'recipient_membership_id',
          ]),
        ],
        policies: ['auth.session policy open_break_glass_select'],
      },
    ],
    [
      'app.break_glass_reads(uuid)',
      {
        owner: 'owner_app_break_glass_reads',
        // For a reviewer, whose own reads of the audit log leave these events out (ADR 0081).
        rights: [
          'USAGE on schema app',
          'EXECUTE on function app.current_tenant_id()',
          'EXECUTE on function app.current_membership_id()',
          ...columns('SELECT', 'app.membership', ['tenant_id', 'id', 'status', 'roles']),
          ...columns('SELECT', 'app.break_glass', [
            'tenant_id',
            'id',
            'membership_id',
            'record_type',
            'record_id',
            'granted_at',
            'expires_at',
          ]),
          ...columns('SELECT', 'app.audit_event', [
            'tenant_id',
            'id',
            'action',
            'occurred_at',
            'actor_id',
            'reach_record_type',
            'reach_record_id',
          ]),
        ],
        policies: [],
      },
    ],
  ],
  nonTenantTables: [
    [
      'app.request_limit',
      'Hashed client keys and counters for rate limits; holds no tenant data (ADR 0028).',
    ],
    [
      'app.job_queue',
      "The queue register, platform configuration that only migrator writes; part of ADR 0009's named exception to rule 2.",
    ],
    [
      'app.restore_mode',
      "One row for the cell (ADR 0011): whether it is being restored. Only migrator writes it, so no tenant's data is in it.",
    ],
  ],
  tenantKeyedById: [
    [
      'app.tenant',
      'Each row is a tenant, so its policies use id = app.current_tenant_id() (ADR 0003).',
    ],
  ],
  auditTables: ['app.audit_event'],
};
