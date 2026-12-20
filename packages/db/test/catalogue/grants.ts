// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the grants schema.

import type { SchemaCatalogue } from './index.ts';

export const grants: SchemaCatalogue = {
  // They follow party.erase_party in the erasure job (ADR 0027).
  executableBy: [
    ['grants.clear_answer_fields(uuid, text[])', ['app_worker']],
    ['grants.erase_reminders(uuid)', ['app_worker']],
    // Public fields of a tenant's open rounds by slug, with no tenant set (ADR 0035).
    ['grants.public_open_rounds(text)', ['app_api']],
    // Whether an application is open for changes (migration 0300), read by the triggers on
    // applications and their files, as the role that changes them.
    ['grants.application_in_revision(uuid, uuid)', ['app_api', 'app_worker']],
    // Whether a person works on an application, as its applicant or an accepted colleague
    // (migration 0363), read by the check on applicant messages as the role that writes them.
    ['grants.works_on_application(uuid, uuid, uuid)', ['app_api', 'app_worker']],
  ],
  definerFunctions: [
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
    [
      'grants.public_open_rounds(text)',
      {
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
          // Only to leave out a round only invited organisations may enter (migration 0287).
          ...['tenant_id', 'round_id', 'access'].map(
            (column) => `SELECT on column grants.round_entry.${column}`,
          ),
        ],
        policies: [
          'app.tenant',
          'app.tenant_module',
          'grants.programme',
          'grants.round',
          'grants.form_version',
          'grants.round_entry',
        ].map((table) => `${table} policy public_open_rounds_select`),
      },
    ],
  ],
};
