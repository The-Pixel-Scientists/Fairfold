// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership schema's entries in the catalogue test (index.ts).

import type { SchemaCatalogue } from './index.ts';

const columns = (verb: string, table: string, names: readonly string[]) =>
  names.map((column) => `${verb} on column ${table}.${column}`);

export const membership: SchemaCatalogue = {
  executableBy: [
    // The members who chose to be found, for other members, under the caller's own rights (ADR 0078).
    ['membership.directory_page(uuid, text, uuid, text, uuid, integer, boolean)', ['app_api']],
    // The same people and what joining costs, by slug, with no tenant set (ADR 0035).
    ['membership.public_directory(text, text, uuid, text, uuid, integer)', ['app_api']],
    ['membership.public_grades(text)', ['app_api']],
    // Deleting the evidence of a member who is erased.
    ['membership.erase_evidence(uuid)', ['app_worker']],
    // The day a member's keeping time runs from. The other two are the
    // retention function's owner's alone (migration 0466).
    ['membership.stopped_on(uuid, uuid)', ['app_api']],
  ],
  definerFunctions: [
    [
      'membership.public_directory(text, text, uuid, text, uuid, integer)',
      {
        owner: 'owner_membership_public_directory',
        // Read only: a name, and a member's own entry, and an address to write
        // to only where the entry says to show it.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema membership',
          'EXECUTE on function membership.directory_page(uuid,text,uuid,text,uuid,integer,boolean)',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status', 'timezone']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'party.person', [
            'tenant_id',
            'id',
            'given_name',
            'family_name',
            'email',
          ]),
          ...columns('SELECT', 'party.organisation', ['tenant_id', 'id', 'name']),
          ...columns('SELECT', 'membership.setting', ['tenant_id', 'directory', 'grace_days']),
          ...columns('SELECT', 'membership.member', [
            'tenant_id',
            'id',
            'person_id',
            'organisation_id',
            'status',
            'grade_id',
            'returned_on',
          ]),
          ...columns('SELECT', 'membership.grade', ['tenant_id', 'id', 'name', 'post_nominals']),
          ...columns('SELECT', 'membership.list_item', ['tenant_id', 'id', 'name', 'position']),
          ...columns('SELECT', 'membership.term', [
            'tenant_id',
            'member_id',
            'starts_on',
            'ends_on',
          ]),
          ...columns('SELECT', 'membership.directory_entry', [
            'tenant_id',
            'member_id',
            'shown',
            'for_anyone',
            'about',
            'place',
            'link',
            'show_email',
            'interest_ids',
          ]),
        ],
        policies: [
          'app.tenant',
          'app.tenant_module',
          'party.person',
          'party.organisation',
          'membership.setting',
          'membership.member',
          'membership.grade',
          'membership.list_item',
          'membership.term',
          'membership.directory_entry',
        ].map((table) => `${table} policy public_directory_select`),
      },
    ],
    [
      'membership.public_grades(text)',
      {
        owner: 'owner_membership_public_grades',
        // Read only, and nothing about a member.
        rights: [
          'USAGE on schema app',
          'USAGE on schema membership',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'membership.setting', [
            'tenant_id',
            'currency',
            'intro',
            'directory',
          ]),
          ...columns('SELECT', 'membership.grade', [
            'tenant_id',
            'id',
            'name',
            'who',
            'summary',
            'criteria',
            'post_nominals',
            'price_minor',
            'joining_minor',
            'months',
            'open',
            'position',
            'archived_at',
          ]),
        ],
        policies: ['app.tenant', 'app.tenant_module', 'membership.setting', 'membership.grade'].map(
          (table) => `${table} policy public_grades_select`,
        ),
      },
    ],
    [
      'membership.erase_evidence(uuid)',
      {
        owner: 'owner_membership_erase_evidence',
        // It deletes the evidence of an erased member and releases the files, and
        // reads neither the activity nor a file's name.
        rights: [
          'USAGE on schema app',
          'USAGE on schema party',
          'USAGE on schema membership',
          'EXECUTE on function app.current_tenant_id()',
          'EXECUTE on function app.release_file(uuid)',
          'EXECUTE on function party.is_erased(uuid,uuid)',
          ...columns('SELECT', 'membership.member', [
            'tenant_id',
            'id',
            'person_id',
            'organisation_id',
          ]),
          ...columns('SELECT', 'membership.evidence', ['tenant_id', 'member_id', 'file_id']),
          'DELETE on membership.evidence',
          ...columns('SELECT', 'app.file', ['tenant_id', 'id', 'released_at']),
          ...columns('UPDATE', 'app.file', ['released_at']),
        ],
        policies: [],
      },
    ],
  ],
};
