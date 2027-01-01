// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the passport schema (migrations 0420
// and 0421). Its four definer functions are the only way from one workspace
// to another (ADR 0084).

import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

/** Each checks that both workspaces are active and have the tool on. */
const bothSides = [
  'USAGE on schema app',
  'USAGE on schema passport',
  'EXECUTE on function app.current_tenant_id()',
  ...columns('SELECT', 'app.tenant', ['id', 'name', 'status']),
  ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
];

export const passport: SchemaCatalogue = {
  executableBy: [
    // Its trigger links a document's file to its version.
    ['passport.link_file()', ['app_api']],
    ['passport.ask_again(uuid)', ['app_api']],
    ['passport.copy_shared_file(uuid)', ['app_worker']],
    ['passport.deliver_share(uuid)', ['app_api']],
    ['passport.open_request(bytea)', ['app_api']],
  ],
  definerFunctions: [
    // The funder's request without a code: it adds a waiting share to the organisation it names, and reads no more of that side than the connection.
    [
      'passport.ask_again(uuid)',
      {
        owner: 'owner_passport_ask_again',
        rights: [
          ...bothSides,
          ...columns('SELECT', 'passport.funder_connection', [
            'tenant_id',
            'id',
            'funder_tenant_id',
            'stopped_at',
          ]),
          ...columns('UPDATE', 'passport.profile_request', ['opened_at']),
          ...columns('SELECT', 'passport.profile_request', [
            'tenant_id',
            'id',
            'purpose',
            'sections',
            'documents',
            'closes_on',
            'token_hash',
            'asked_from',
            'status',
            'opened_at',
          ]),
          ...columns('SELECT', 'passport.received_profile', [
            'tenant_id',
            'id',
            'source_tenant_id',
          ]),
          ...columns('SELECT', 'passport.share', [
            'tenant_id',
            'connection_id',
            'closes_on',
            'status',
          ]),
          ...columns('INSERT', 'passport.share', [
            'tenant_id',
            'connection_id',
            'request_id',
            'purpose',
            'asked_sections',
            'asked_documents',
            'closes_on',
            'sections',
          ]),
        ],
        policies: [
          'app.tenant policy ask_again_select',
          'app.tenant_module policy ask_again_select',
          'passport.funder_connection policy ask_again_select',
          'passport.share policy ask_again_insert',
          'passport.share policy ask_again_select',
        ],
      },
    ],
    // The document copy job: the funder's own file row, and its place in the copy.
    [
      'passport.copy_shared_file(uuid)',
      {
        owner: 'owner_passport_copy_shared_file',
        rights: [
          ...bothSides,
          ...columns('UPDATE', 'app.file', [
            'sha256',
            'storage_key',
            'scan_state',
            'scan_version',
            'linked_at',
          ]),
          ...columns('SELECT', 'app.file', [
            'tenant_id',
            'id',
            'name',
            'content_type',
            'size_bytes',
            'sha256',
            'scan_state',
            'scan_version',
            'linked_at',
            'erased_at',
          ]),
          // The file trigger asks whether a file is still arriving in parts (migration 0430).
          ...columns('SELECT', 'app.file_upload', ['tenant_id', 'id']),
          ...columns('INSERT', 'app.file', [
            'tenant_id',
            'id',
            'name',
            'content_type',
            'size_bytes',
            'created_by',
          ]),
          ...columns('SELECT', 'passport.document_version', ['tenant_id', 'id', 'file_id']),
          ...columns('SELECT', 'passport.funder_connection', [
            'tenant_id',
            'id',
            'funder_tenant_id',
          ]),
          ...columns('SELECT', 'passport.profile_request', [
            'tenant_id',
            'id',
            'status',
            'created_by',
          ]),
          ...columns('UPDATE', 'passport.received_document', ['file_id']),
          ...columns('SELECT', 'passport.received_document', [
            'tenant_id',
            'source_document_id',
            'file_id',
          ]),
          ...columns('SELECT', 'passport.received_profile', [
            'tenant_id',
            'id',
            'request_id',
            'source_tenant_id',
          ]),
          ...columns('SELECT', 'passport.share', [
            'tenant_id',
            'id',
            'connection_id',
            'request_id',
            'status',
          ]),
          ...columns('UPDATE', 'passport.share_document', ['delivered_at']),
          ...columns('SELECT', 'passport.share_document', [
            'tenant_id',
            'id',
            'share_id',
            'version_id',
            'delivered_at',
          ]),
        ],
        policies: [
          'app.file policy copy_shared_file_insert',
          'app.file policy copy_shared_file_select',
          'app.file policy copy_shared_file_update',
          'app.tenant policy copy_shared_file_select',
          'app.tenant_module policy copy_shared_file_select',
          'passport.profile_request policy copy_shared_file_select',
          'passport.received_document policy copy_shared_file_select',
          'passport.received_document policy copy_shared_file_update',
          'passport.received_profile policy copy_shared_file_select',
        ],
      },
    ],
    // The organisation's answer: it closes the funder's request and writes its copy, and can read neither back.
    [
      'passport.deliver_share(uuid)',
      {
        owner: 'owner_passport_deliver_share',
        rights: [
          ...bothSides,
          'USAGE on schema party',
          'EXECUTE on function party.is_erased(uuid,uuid)',
          ...columns('SELECT', 'passport.document_version', ['tenant_id', 'id', 'approved_on']),
          ...columns('SELECT', 'passport.funder_connection', [
            'tenant_id',
            'id',
            'funder_tenant_id',
            'stopped_at',
          ]),
          ...columns('UPDATE', 'passport.profile_request', ['status', 'answered_at']),
          ...columns('SELECT', 'passport.profile_request', [
            'tenant_id',
            'id',
            'organisation_id',
            'closes_on',
            'status',
            'opened_at',
          ]),
          ...columns('INSERT', 'passport.received_document', [
            'tenant_id',
            'received_id',
            'position',
            'title',
            'approved_on',
            'expires_on',
            'not_held',
            'source_document_id',
          ]),
          ...columns('INSERT', 'passport.received_person', [
            'tenant_id',
            'received_id',
            'position',
            'name',
            'role',
            'is_trustee',
            'is_main_contact',
            'is_signatory',
            'started_on',
          ]),
          ...columns('INSERT', 'passport.received_profile', [
            'tenant_id',
            'id',
            'request_id',
            'source_tenant_id',
            'sections',
            'shared_content',
          ]),
          ...columns('SELECT', 'passport.share', [
            'tenant_id',
            'id',
            'connection_id',
            'request_id',
            'sections',
            'status',
            'shared_content',
          ]),
          ...columns('SELECT', 'passport.share_document', [
            'tenant_id',
            'id',
            'share_id',
            'position',
            'version_id',
            'title',
            'expires_on',
            'not_held',
          ]),
          ...columns('SELECT', 'passport.share_person', [
            'tenant_id',
            'share_id',
            'position',
            'name',
            'role',
            'is_trustee',
            'is_main_contact',
            'is_signatory',
            'started_on',
          ]),
        ],
        policies: [
          'app.tenant policy deliver_share_select',
          'app.tenant_module policy deliver_share_select',
          'passport.profile_request policy deliver_share_select',
          'passport.profile_request policy deliver_share_update',
          'passport.received_document policy deliver_share_insert',
          'passport.received_person policy deliver_share_insert',
          'passport.received_profile policy deliver_share_insert',
        ],
      },
    ],
    // The organisation opens the request a code names, which spends the code.
    [
      'passport.open_request(bytea)',
      {
        owner: 'owner_passport_open_request',
        rights: [
          ...bothSides,
          ...columns('UPDATE', 'passport.profile_request', [
            'token_hash',
            'token_expires_at',
            'opened_at',
          ]),
          ...columns('SELECT', 'passport.profile_request', [
            'tenant_id',
            'id',
            'purpose',
            'sections',
            'documents',
            'closes_on',
            'token_hash',
            'token_expires_at',
            'status',
            'opened_at',
          ]),
        ],
        policies: [
          'app.tenant policy open_request_select',
          'app.tenant_module policy open_request_select',
          'passport.profile_request policy open_request_select',
          'passport.profile_request policy open_request_update',
        ],
      },
    ],
  ],
};
