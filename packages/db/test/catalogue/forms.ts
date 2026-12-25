// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the forms schema (migrations 0079 and
// 0114), and app_worker's rights in it (test/subject-export/worker-reads.test.ts).

import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

const SUBMIT =
  'forms.submit_public_response(text, uuid, uuid, jsonb, bytea, bytea, bytea, bytea, uuid)';
const PUBLIC_FORM = 'forms.public_form(text, uuid, uuid)';
const CLEAN = 'EXECUTE on function forms.answers_are_clean(jsonb)';

export const forms: SchemaCatalogue = {
  executableBy: [
    // The check on every write of answers.
    ['forms.answers_are_clean(jsonb)', ['app_api']],
    // The one write path for anonymous responses (ADR 0036).
    [SUBMIT, ['app_api']],
    // The one read of a form before it is answered anonymously (ADR 0036).
    [PUBLIC_FORM, ['app_api']],
    // The erasure job clears a subject's answers (ADR 0027).
    ['forms.erase_subject(uuid)', ['app_worker']],
  ],
  definerFunctions: [
    [
      // The one write path for anonymous responses; resolves the tenant from
      // the slug and sets none.
      SUBMIT,
      {
        owner: 'owner_forms_submit_public_response',
        // Never UPDATE or DELETE, and only the columns it and the triggers
        // it fires read or write.
        rights: [
          'USAGE on schema app',
          'USAGE on schema forms',
          'EXECUTE on function app.current_tenant_id()',
          CLEAN,
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'forms.form', [
            'tenant_id',
            'id',
            'respondents',
            'opens_at',
            'closes_at',
            'retention_months',
            'archived_at',
            'response_limit',
            'waiting_list',
            'one_each',
          ]),
          ...columns('SELECT', 'forms.form_version', [
            'tenant_id',
            'id',
            'form_id',
            'version',
            'status',
            'respondents',
          ]),
          ...columns('SELECT', 'forms.response', [
            'tenant_id',
            'id',
            'form_id',
            'route',
            'status',
            'retain_until',
            'idempotency_key_hash',
            'request_hash',
            // To count a form's places: never who sent a response.
            'spam_reason',
            'place',
          ]),
          ...columns('INSERT', 'forms.response', [
            'tenant_id',
            'form_id',
            'form_version_id',
            'route',
            'status',
            'answers',
            'idempotency_key_hash',
            'request_hash',
            'proof_hash',
          ]),
          ...columns('INSERT', 'forms.respondent_token', [
            'tenant_id',
            'response_id',
            'token_hash',
          ]),
          ...columns('SELECT', 'app.retention_policy', ['tenant_id', 'policy', 'days']),
          // Never occurred_at, retain_until, actor_id or subject_party_id.
          ...columns('INSERT', 'app.audit_event', [
            'tenant_id',
            'request_id',
            'actor_kind',
            'action',
            'entity_type',
            'entity_id',
            'changes',
          ]),
        ],
        policies: [
          'app.tenant policy submit_public_response_select',
          'app.tenant_module policy submit_public_response_select',
          'app.retention_policy policy submit_public_response_select',
          'app.audit_event policy submit_public_response_insert',
          'forms.form policy submit_public_response_select',
          'forms.form_version policy submit_public_response_select',
          'forms.response policy submit_public_response_select',
          'forms.response policy submit_public_response_insert',
          'forms.respondent_token policy submit_public_response_insert',
        ],
      },
    ],
    [
      // A published, open anonymous form or one of its anonymous versions by
      // slug and id, with no tenant set.
      PUBLIC_FORM,
      {
        owner: 'owner_forms_public_form',
        // SELECT only, on the columns it reads.
        rights: [
          'USAGE on schema app',
          'USAGE on schema forms',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'forms.form', [
            'tenant_id',
            'id',
            'title',
            'description',
            'respondents',
            'opens_at',
            'closes_at',
            'confirmation_message',
            'archived_at',
            'response_limit',
            'closed_message',
          ]),
          // To count a form's places, and nothing else about a response.
          ...columns('SELECT', 'forms.response', [
            'tenant_id',
            'form_id',
            'status',
            'spam_reason',
            'place',
          ]),
          ...columns('SELECT', 'forms.form_version', [
            'tenant_id',
            'id',
            'form_id',
            'version',
            'status',
            'respondents',
            'definition',
          ]),
        ],
        policies: [
          'app.tenant policy public_form_select',
          'app.tenant_module policy public_form_select',
          'forms.form policy public_form_select',
          'forms.form_version policy public_form_select',
          'forms.response policy public_form_select',
        ],
      },
    ],
    [
      'forms.erase_subject(uuid)',
      {
        owner: 'owner_forms_erase_subject',
        // Never DELETE of a response, and what staff wrote about one only to remove it.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema forms',
          'EXECUTE on function app.current_tenant_id()',
          CLEAN,
          ...columns('SELECT', 'party.party', ['tenant_id', 'id', 'status']),
          ...columns('SELECT', 'forms.form_version', ['tenant_id', 'id', 'definition']),
          ...columns('SELECT', 'forms.response', [
            'tenant_id',
            'id',
            'form_version_id',
            'respondent_person_id',
            'answers',
          ]),
          'UPDATE on column forms.response.answers',
          ...columns('SELECT', 'forms.response_note', ['tenant_id', 'response_id']),
          'DELETE on forms.response_note',
        ],
        policies: [],
      },
    ],
  ],
};

/**
 * Every right app_worker holds in the forms schema: the erasure (0079), and
 * the subject access export's reads (0115, 0458), which are the columns
 * `formsSubjectData` lists and each pinned definition, and the emails about
 * new responses (0458). Never a response's anonymous hashes.
 */
export const FORMS_WORKER_RIGHTS: readonly string[] = [
  'USAGE on schema forms',
  'EXECUTE on function forms.erase_subject(uuid)',
  ...columns('SELECT', 'forms.response', [
    'tenant_id',
    'id',
    'form_id',
    'form_version_id',
    'route',
    'respondent_person_id',
    'status',
    'submitted_at',
    'retain_until',
    'spam_reason',
    'place',
    'spam_marked_by',
    'spam_marked_at',
    'follow_up',
    'assigned_to',
    'followed_up_at',
    'followed_up_by',
    'created_at',
    'created_by',
    'updated_at',
    'updated_by',
    'answers',
  ]),
  ...columns('SELECT', 'forms.form_version', ['tenant_id', 'id', 'definition']),
  ...columns('SELECT', 'forms.response_note', [
    'tenant_id',
    'id',
    'response_id',
    'body',
    'author_id',
    'retain_until',
    'created_at',
  ]),
  // The emails about new responses (0458): which form, and who asked.
  ...columns('SELECT', 'forms.form', [
    'tenant_id',
    'id',
    'title',
    'archived_at',
    'confirmation_message',
  ]),
  ...columns('SELECT', 'forms.form_watcher', [
    'tenant_id',
    'id',
    'form_id',
    'membership_id',
    'how_often',
    'told_until',
  ]),
  'UPDATE on column forms.form_watcher.told_until',
];
