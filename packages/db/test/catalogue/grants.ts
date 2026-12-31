// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the grants schema.

import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

const PUBLIC_VOTE = 'grants.public_vote(text, uuid, bytea)';
const JOIN_VOTE = 'grants.join_vote(text, uuid, text, text, text, bytea, uuid)';
const CAST_VOTE = 'grants.cast_vote(text, uuid, bytea, uuid[], uuid)';
const EVENT = [
  'tenant_id',
  'request_id',
  'actor_kind',
  'action',
  'entity_type',
  'entity_id',
  'changes',
];

/** The owner of both functions a visitor reads open rounds through (ADR 0035, ADR 0116). */
const PUBLIC_ROUNDS_OWNER = {
  owner: 'owner_grants_public_open_rounds',
  // Read only, and never a round's budget or late policy, a programme's
  // description, or a form version's publisher. A form version's id and
  // the round's monitoring form are read only to pass over that form
  // (migration 0122), and never returned.
  rights: [
    'USAGE on schema app',
    'USAGE on schema grants',
    ...['id', 'slug', 'status'].map((column) => `SELECT on column app.tenant.${column}`),
    ...['tenant_id', 'module', 'enabled'].map(
      (column) => `SELECT on column app.tenant_module.${column}`,
    ),
    ...['tenant_id', 'id', 'title', 'summary', 'status'].map(
      (column) => `SELECT on column grants.programme.${column}`,
    ),
    ...[
      'tenant_id',
      'id',
      'programme_id',
      'title',
      'opens_at',
      'closes_at',
      'timezone',
      'award_min_minor',
      'award_max_minor',
      'currency',
      'monitoring_form_version_id',
    ].map((column) => `SELECT on column grants.round.${column}`),
    ...['tenant_id', 'id', 'round_id', 'version', 'status', 'definition'].map(
      (column) => `SELECT on column grants.form_version.${column}`,
    ),
    // To leave out a round only invited organisations may enter (migration 0287),
    // and to say whether the others take organisations or individuals (0531).
    ...['tenant_id', 'round_id', 'access', 'applicants'].map(
      (column) => `SELECT on column grants.round_entry.${column}`,
    ),
    // Where the programme funds, which is published too (0531).
    ...['tenant_id', 'programme_id', 'words', 'postcodes'].map(
      (column) => `SELECT on column grants.programme_area.${column}`,
    ),
  ],
  policies: [
    'app.tenant',
    'app.tenant_module',
    'grants.programme',
    'grants.round',
    'grants.form_version',
    'grants.round_entry',
    'grants.programme_area',
  ].map((table) => `${table} policy public_open_rounds_select`),
};

export const grants: SchemaCatalogue = {
  // They follow party.erase_party in the erasure job (ADR 0027).
  executableBy: [
    ['grants.clear_answer_fields(uuid, text[])', ['app_worker']],
    ['grants.erase_reminders(uuid)', ['app_worker']],
    // Public fields of a tenant's open rounds by slug, with no tenant set (ADR 0035).
    ['grants.public_open_rounds(text)', ['app_api']],
    // What each of those rounds checks, for a visitor's browser to compare (ADR 0116).
    ['grants.public_round_checks(text)', ['app_api']],
    // What a signer agrees to, read as the caller, so tenant isolation applies (migration 0540).
    ['grants.agreement_digest(uuid)', ['app_api']],
    // What the agreement said when it was signed, kept with it (migration 0540).
    ['grants.agreement_says(uuid)', ['app_api']],
    // The payment and report behind each condition, kept beside it (migration 0567).
    ['grants.agreement_holds(uuid)', ['app_api']],
    // A community vote's page, sign-up and ballot, with no tenant set (ADR 0068).
    [PUBLIC_VOTE, ['app_api']],
    [JOIN_VOTE, ['app_api']],
    [CAST_VOTE, ['app_api']],
    // Whether an application is open for changes (migration 0300), read by the triggers on
    // applications and their files, as the role that changes them.
    ['grants.application_in_revision(uuid, uuid)', ['app_api', 'app_worker']],
    // Whether a person works on an application, as its applicant or an accepted colleague
    // (migration 0381), read by the check on applicant messages as the role that writes them.
    ['grants.works_on_application(uuid, uuid, uuid)', ['app_api', 'app_mail_log', 'app_worker']],
  ],
  definerFunctions: [
    [
      // Read only: never an address, a ballot, or who made or changed anything.
      PUBLIC_VOTE,
      {
        owner: 'owner_grants_public_vote',
        rights: [
          'USAGE on schema app',
          'USAGE on schema grants',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'name', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'grants.round', ['tenant_id', 'id', 'currency']),
          ...columns('SELECT', 'grants.vote', [
            'tenant_id',
            'id',
            'round_id',
            'title',
            'introduction',
            'eligibility',
            'kind',
            'max_choices',
            'budget_minor',
            'opens_at',
            'closes_at',
            'timezone',
            'sign_up',
            'postcode_areas',
            'status',
            'outcome_note',
          ]),
          ...columns('SELECT', 'grants.vote_option', [
            'tenant_id',
            'id',
            'vote_id',
            'application_id',
            'position',
            'title',
            'summary',
            'cost_minor',
            'goes_forward',
          ]),
          // Its policy lets it see withdrawn applications alone (migration 0611).
          ...columns('SELECT', 'grants.application', ['tenant_id', 'id', 'status']),
          ...columns('SELECT', 'grants.vote_voter', ['tenant_id', 'id', 'vote_id', 'key_hash']),
          ...columns('SELECT', 'grants.vote_mark', ['tenant_id', 'voter_id']),
          ...columns('SELECT', 'grants.vote_count', [
            'tenant_id',
            'vote_id',
            'number',
            'voters',
            'ballots',
            'results',
          ]),
        ],
        policies: [
          'app.tenant policy public_vote_select',
          'app.tenant_module policy public_vote_select',
          'grants.round policy public_vote_select',
          'grants.vote policy public_vote_select',
          'grants.vote_option policy public_vote_select',
          'grants.application policy public_vote_select',
          'grants.vote_voter policy public_vote_select',
          'grants.vote_mark policy public_vote_select',
          'grants.vote_count policy public_vote_select',
        ],
      },
    ],
    [
      // Adds a voter or replaces their key. Never reads an address back, only its comparison form.
      JOIN_VOTE,
      {
        owner: 'owner_grants_join_vote',
        rights: [
          'USAGE on schema app',
          'USAGE on schema grants',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'name', 'status', 'formats']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'grants.vote', [
            'tenant_id',
            'id',
            'title',
            'opens_at',
            'closes_at',
            'timezone',
            'sign_up',
            'postcode_areas',
            'status',
          ]),
          ...columns('SELECT', 'grants.vote_voter', [
            'tenant_id',
            'id',
            'vote_id',
            'email_key',
            'links_sent',
            'link_sent_at',
          ]),
          ...columns('INSERT', 'grants.vote_voter', [
            'tenant_id',
            'vote_id',
            'route',
            'email',
            'email_key',
            'key_hash',
            'link_state',
            'links_sent',
            'link_sent_at',
          ]),
          ...columns('UPDATE', 'grants.vote_voter', [
            'key_hash',
            'link_state',
            'links_sent',
            'link_sent_at',
          ]),
          ...columns('SELECT', 'grants.vote_mark', ['tenant_id', 'voter_id']),
          ...columns('SELECT', 'app.retention_policy', ['tenant_id', 'policy', 'days']),
          ...columns('INSERT', 'app.audit_event', EVENT),
        ],
        policies: [
          'app.tenant policy join_vote_select',
          'app.tenant_module policy join_vote_select',
          'app.retention_policy policy join_vote_select',
          'app.audit_event policy join_vote_insert',
          'grants.vote policy join_vote_select',
          'grants.vote_voter policy join_vote_select',
          'grants.vote_voter policy join_vote_insert',
          'grants.vote_voter policy join_vote_update',
          'grants.vote_mark policy join_vote_select',
        ],
      },
    ],
    [
      // The one write path for a ballot. It cannot read a mark or a ballot back.
      CAST_VOTE,
      {
        owner: 'owner_grants_cast_vote',
        rights: [
          'USAGE on schema app',
          'USAGE on schema grants',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'grants.vote', [
            'tenant_id',
            'id',
            'kind',
            'max_choices',
            'budget_minor',
            'opens_at',
            'closes_at',
            'timezone',
            'status',
          ]),
          ...columns('SELECT', 'grants.vote_option', ['tenant_id', 'id', 'vote_id', 'cost_minor']),
          ...columns('SELECT', 'grants.vote_voter', ['tenant_id', 'id', 'vote_id', 'key_hash']),
          ...columns('INSERT', 'grants.vote_mark', ['tenant_id', 'voter_id', 'vote_id']),
          ...columns('INSERT', 'grants.vote_ballot', ['tenant_id', 'vote_id', 'choices']),
          ...columns('SELECT', 'grants.vote_day', ['tenant_id', 'vote_id', 'day', 'ballots']),
          ...columns('INSERT', 'grants.vote_day', ['tenant_id', 'vote_id', 'day', 'ballots']),
          'UPDATE on column grants.vote_day.ballots',
          ...columns('SELECT', 'app.retention_policy', ['tenant_id', 'policy', 'days']),
          ...columns('INSERT', 'app.audit_event', EVENT),
        ],
        policies: [
          'app.tenant policy cast_vote_select',
          'app.tenant_module policy cast_vote_select',
          'app.retention_policy policy cast_vote_select',
          'app.audit_event policy cast_vote_insert',
          'grants.vote policy cast_vote_select',
          'grants.vote_option policy cast_vote_select',
          'grants.vote_voter policy cast_vote_select',
          'grants.vote_mark policy cast_vote_insert',
          'grants.vote_ballot policy cast_vote_insert',
          'grants.vote_day policy cast_vote_select',
          'grants.vote_day policy cast_vote_insert',
          'grants.vote_day policy cast_vote_update',
        ],
      },
    ],
    [
      'grants.clear_answer_fields(uuid, text[])',
      {
        owner: 'owner_grants_clear_answer_fields',
        rights: [
          'USAGE on schema app',
          'USAGE on schema grants',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'applicant_person_id', 'answers'].map(
            (column) => `SELECT on column grants.application.${column}`,
          ),
          'UPDATE on column grants.application.answers',
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
        ],
        policies: [],
      },
    ],
    [
      'grants.erase_reminders(uuid)',
      {
        owner: 'owner_grants_erase_reminders',
        // Never DELETE, and of a reminder only the recipient it clears.
        rights: [
          'USAGE on schema app',
          'USAGE on schema grants',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...['tenant_id', 'id', 'status'].map(
            (column) => `SELECT on column party.party.${column}`,
          ),
          ...['tenant_id', 'recipient_person_id'].map(
            (column) => `SELECT on column grants.reminder_email.${column}`,
          ),
          'UPDATE on column grants.reminder_email.recipient_person_id',
        ],
        policies: [],
      },
    ],
    ['grants.public_open_rounds(text)', PUBLIC_ROUNDS_OWNER],
    ['grants.public_round_checks(text)', PUBLIC_ROUNDS_OWNER],
  ],
};
