// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the crm schema (migration 0063), and
// app_worker's rights in it (test/subject-export/worker-reads.test.ts).

import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

export const crm: SchemaCatalogue = {
  executableBy: [
    // The erasure job clears a subject's crm data (ADR 0027).
    ['crm.erase_subject(uuid)', ['app_worker']],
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
          ...columns('SELECT', 'crm.interaction', ['tenant_id', 'party_id', 'summary']),
          'UPDATE on column crm.interaction.summary',
          ...columns('SELECT', 'crm.import_row', [
            'tenant_id',
            'created_party_id',
            'duplicate_party_id',
            'cells',
          ]),
          'UPDATE on column crm.import_row.cells',
          ...columns('SELECT', 'crm.external_reference', [
            'tenant_id',
            'id',
            'party_id',
            'external_id',
            'url',
          ]),
          ...columns('UPDATE', 'crm.external_reference', ['external_id', 'url']),
        ],
        policies: [],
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
    'added_by',
    'created_at',
    'updated_at',
    'external_id',
    'url',
  ]),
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
