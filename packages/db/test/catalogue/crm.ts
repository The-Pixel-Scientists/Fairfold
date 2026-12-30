// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the crm schema (migrations 0063 and 0295), and
// app_worker's rights in it (test/subject-export/worker-reads.test.ts).

import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

export const crm: SchemaCatalogue = {
  executableBy: [
    // The erasure job clears a subject's crm data (ADR 0027).
    ['crm.erase_subject(uuid)', ['app_worker']],
    // The public route a mail relay posts a logged email to (ADR 0062).
    ['crm.receive_logged_email(text, bytea, uuid)', ['app_api']],
  ],
  definerFunctions: [
    [
      'crm.erase_subject(uuid)',
      {
        owner: 'owner_crm_erase_subject',
        // Never DELETE, nor any column that says who a row is about.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema crm',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'party.party', ['tenant_id', 'id', 'status']),
          ...columns('SELECT', 'crm.interaction', [
            'tenant_id',
            'party_id',
            'summary',
            'logged_email_id',
          ]),
          'UPDATE on column crm.interaction.summary',
          ...columns('SELECT', 'crm.import_row', [
            'tenant_id',
            'created_party_id',
            'duplicate_party_id',
            'matched_party_id',
            'cells',
          ]),
          ...columns('UPDATE', 'crm.import_row', ['cells', 'compared']),
          ...columns('SELECT', 'crm.external_reference', [
            'tenant_id',
            'id',
            'party_id',
            'external_id',
            'url',
          ]),
          ...columns('UPDATE', 'crm.external_reference', ['external_id', 'url']),
          // Migration 0295: an email about the party loses what was written in it.
          ...columns('SELECT', 'crm.logged_email', [
            'tenant_id',
            'id',
            'subject',
            'body',
            'from_name',
            'from_address',
            'to_addresses',
            'cc_addresses',
            'message_id',
            'erased_at',
          ]),
          ...columns('UPDATE', 'crm.logged_email', [
            'subject',
            'body',
            'from_name',
            'from_address',
            'to_addresses',
            'cc_addresses',
            'message_id',
            'erased_at',
          ]),
          ...columns('SELECT', 'crm.logged_email_party', ['tenant_id', 'email_id', 'party_id']),
          // Migration 0521: so do the names of what was attached to it.
          ...columns('SELECT', 'crm.logged_email_file', ['tenant_id', 'email_id', 'name']),
          'UPDATE on column crm.logged_email_file.name',
        ],
        policies: [],
      },
    ],
    [
      'crm.receive_logged_email(text, bytea, uuid)',
      {
        owner: 'owner_crm_receive_logged_email',
        // No tenant is set, so its policies are what admit it. It reads no
        // message and no personal value, and inserts only a waiting one.
        rights: [
          'USAGE on schema app',
          'USAGE on schema crm',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', ['id', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'crm.mail_log_address', ['tenant_id', 'token', 'enabled']),
          ...columns('SELECT', 'crm.mail_inbox', ['tenant_id', 'status']),
          ...columns('INSERT', 'crm.mail_inbox', ['tenant_id', 'message', 'request_id']),
          // A reply to a conversation on an application (migration 0491).
          'USAGE on schema grants',
          ...columns('SELECT', 'grants.message_address', ['tenant_id', 'id', 'token']),
          ...columns('SELECT', 'grants.reply_inbox', ['tenant_id', 'status']),
          ...columns('INSERT', 'grants.reply_inbox', [
            'tenant_id',
            'address_id',
            'message',
            'request_id',
          ]),
        ],
        policies: [
          'app.tenant policy receive_logged_email_select',
          'app.tenant_module policy receive_logged_email_select',
          'crm.mail_log_address policy receive_logged_email_select',
          'crm.mail_inbox policy receive_logged_email_select',
          'crm.mail_inbox policy receive_logged_email_insert',
          'grants.message_address policy receive_logged_email_select',
          'grants.reply_inbox policy receive_logged_email_select',
          'grants.reply_inbox policy receive_logged_email_insert',
        ],
      },
    ],
  ],
};

/**
 * Every right app_worker holds in the crm schema: the timeline's event-fed
 * rows and the import parse job (0063), the erasure, and the subject access
 * export's reads (0115), which are the columns `crmSubjectData` lists.
 */
export const CRM_WORKER_RIGHTS: readonly string[] = [
  'USAGE on schema crm',
  'EXECUTE on function crm.erase_subject(uuid)',
  // An email kept before somebody was in the records is linked as they are erased (migration 0586).
  ...columns('INSERT', 'crm.logged_email_party', ['tenant_id', 'email_id', 'party_id', 'role']),
  ...columns('INSERT', 'crm.interaction', [
    'tenant_id',
    'party_id',
    'kind',
    'occurred_at',
    'source_module',
    'source_entity_type',
    'source_entity_id',
  ]),
  'SELECT on crm.import_job',
  ...columns('UPDATE', 'crm.import_job', ['state', 'row_count', 'valid_count', 'error_code']),
  'SELECT on crm.import_row',
  ...columns('INSERT', 'crm.import_row', [
    'tenant_id',
    'job_id',
    'row_number',
    'cells',
    'errors',
    'duplicate_party_id',
    'matched_party_id',
    'changed_fields',
    'compared',
  ]),
  ...columns('SELECT', 'crm.list_member', [
    'tenant_id',
    'id',
    'list_id',
    'party_id',
    'added_by',
    'created_at',
    'updated_at',
  ]),
  // Who a mailing service is sent (ADR 0131): never a list's or a segment's name.
  ...columns('SELECT', 'crm.list', ['tenant_id', 'id', 'archived_at']),
  ...columns('SELECT', 'crm.segment', ['tenant_id', 'id', 'definition', 'archived_at']),
  ...columns('SELECT', 'crm.interaction', [
    'tenant_id',
    'id',
    'party_id',
    'kind',
    'occurred_at',
    'source_module',
    'source_entity_type',
    'source_entity_id',
    'recorded_by',
    'logged_email_id',
    'created_at',
    'updated_at',
    'summary',
  ]),
  ...columns('SELECT', 'crm.merge_record', [
    'tenant_id',
    'id',
    'kind',
    'action',
    'loser_id',
    'survivor_id',
    'repointed_counts',
    'preview_hash',
    'loser_prior_status',
    'reverses_id',
    'merged_by',
    'merged_at',
  ]),
  ...columns('SELECT', 'crm.duplicate_dismissal', [
    'tenant_id',
    'id',
    'kind',
    'party_id',
    'other_party_id',
    'reason',
    'created_at',
    'updated_at',
    'created_by',
    'updated_by',
  ]),
  ...columns('SELECT', 'crm.external_reference', [
    'tenant_id',
    'id',
    'party_id',
    'system',
    'source_id',
    'added_by',
    'created_at',
    'updated_at',
    'external_id',
    'url',
  ]),
  // Migration 0295: subject access reads logged emails, and erasure their attachments.
  'SELECT on crm.logged_email',
  'SELECT on crm.logged_email_party',
  'SELECT on crm.logged_email_file',
  ...columns('SELECT', 'crm.relationship', [
    'tenant_id',
    'id',
    'kind',
    'custom_kind_id',
    'from_party_id',
    'from_kind',
    'to_party_id',
    'to_kind',
    'starts_on',
    'ends_on',
    'created_at',
    'created_by',
    'updated_at',
    'updated_by',
  ]),
];
