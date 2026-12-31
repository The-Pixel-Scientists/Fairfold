// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the engage schema.

import type { SchemaCatalogue } from './index.ts';

const columns = (privilege: string, table: string, names: readonly string[]) =>
  names.map((name) => `${privilege} on column ${table}.${name}`);

export const engage: SchemaCatalogue = {
  executableBy: [
    // What a funder's public page shows, by slug, with no tenant set (ADR 0071).
    ['engage.public_funding(text, uuid, integer, text, integer)', ['app_api']],
    ['engage.public_stories(text, uuid, integer)', ['app_api']],
    ['engage.public_story_picture(text, uuid, uuid)', ['app_api']],
    // It follows party.erase_party in the erasure job (ADR 0027).
    ['engage.erase_subject(uuid)', ['app_worker']],
  ],
  definerFunctions: [
    [
      // Read only: released awards, by organisation name. Never a person, and never who decided.
      'engage.public_funding(text, uuid, integer, text, integer)',
      {
        owner: 'owner_engage_public_funding',
        rights: [
          'USAGE on schema app',
          'USAGE on schema engage',
          'USAGE on schema grants',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', [
            'id',
            'slug',
            'name',
            'status',
            'timezone',
            'fiscal_year_start_month',
          ]),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'engage.public_page', [
            'tenant_id',
            'heading',
            'introduction',
            'show_stories',
            'show_awards',
            'show_amounts',
            'include_individuals',
            'awards_from',
            'published',
          ]),
          ...columns('SELECT', 'engage.unlisted_award', ['tenant_id', 'application_id']),
          ...columns('SELECT', 'grants.decision', [
            'tenant_id',
            'id',
            'application_id',
            'outcome',
            'amount_minor',
            'currency',
            'released_at',
          ]),
          ...columns('SELECT', 'grants.application', [
            'tenant_id',
            'id',
            'round_id',
            'organisation_id',
            'applicant_kind',
          ]),
          ...columns('SELECT', 'grants.round', ['tenant_id', 'id', 'programme_id', 'title']),
          ...columns('SELECT', 'grants.programme', ['tenant_id', 'id', 'title']),
          ...columns('SELECT', 'grants.grant_status', [
            'tenant_id',
            'id',
            'application_id',
            'status',
            'effective_on',
            'created_at',
          ]),
          ...columns('SELECT', 'party.organisation', ['tenant_id', 'id', 'name']),
          ...columns('SELECT', 'party.party', ['tenant_id', 'id', 'status']),
        ],
        policies: [
          'app.tenant policy public_funding_select',
          'app.tenant_module policy public_funding_select',
          'engage.public_page policy public_funding_select',
          'engage.unlisted_award policy public_funding_select',
          'grants.decision policy public_funding_select',
          'grants.application policy public_funding_select',
          'grants.round policy public_funding_select',
          'grants.programme policy public_funding_select',
          'grants.grant_status policy public_funding_select',
          'party.organisation policy public_funding_select',
          'party.party policy public_funding_select',
        ],
      },
    ],
    [
      // Read only: published stories and what their pictures show. Never who is in them.
      'engage.public_stories(text, uuid, integer)',
      {
        owner: 'owner_engage_public_stories',
        rights: [
          'USAGE on schema app',
          'USAGE on schema engage',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'engage.public_page', [
            'tenant_id',
            'heading',
            'show_stories',
            'published',
          ]),
          ...columns('SELECT', 'party.party', ['tenant_id', 'id', 'status']),
          ...columns('SELECT', 'engage.story', [
            'tenant_id',
            'id',
            'title',
            'body',
            'state',
            'published_at',
          ]),
          ...columns('SELECT', 'engage.story_consent', [
            'tenant_id',
            'story_id',
            'person_id',
            'withdrawn_on',
          ]),
          ...columns('SELECT', 'engage.story_picture', [
            'tenant_id',
            'id',
            'story_id',
            'file_id',
            'alt_text',
            'caption',
            'credit',
            'created_at',
          ]),
          ...columns('SELECT', 'app.file', [
            'tenant_id',
            'id',
            'content_type',
            'scan_state',
            'released_at',
            'erased_at',
          ]),
        ],
        policies: [
          'app.tenant policy public_stories_select',
          'app.tenant_module policy public_stories_select',
          'engage.public_page policy public_stories_select',
          'engage.story policy public_stories_select',
          'engage.story_consent policy public_stories_select',
          'engage.story_picture policy public_stories_select',
          'party.party policy public_stories_select',
          'app.file policy public_stories_select',
        ],
      },
    ],
    [
      // Read only: where one clean picture of a published story is kept.
      'engage.public_story_picture(text, uuid, uuid)',
      {
        owner: 'owner_engage_public_story_picture',
        rights: [
          'USAGE on schema app',
          'USAGE on schema engage',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'app.tenant', ['id', 'slug', 'status']),
          ...columns('SELECT', 'app.tenant_module', ['tenant_id', 'module', 'enabled']),
          ...columns('SELECT', 'engage.public_page', ['tenant_id', 'show_stories', 'published']),
          ...columns('SELECT', 'party.party', ['tenant_id', 'id', 'status']),
          ...columns('SELECT', 'engage.story', ['tenant_id', 'id', 'state']),
          ...columns('SELECT', 'engage.story_consent', [
            'tenant_id',
            'story_id',
            'person_id',
            'withdrawn_on',
          ]),
          ...columns('SELECT', 'engage.story_picture', ['tenant_id', 'id', 'story_id', 'file_id']),
          ...columns('SELECT', 'app.file', [
            'tenant_id',
            'id',
            'scan_state',
            'released_at',
            'erased_at',
            'storage_key',
            'content_type',
            'size_bytes',
            'sha256',
          ]),
        ],
        policies: [
          'app.tenant policy public_story_picture_select',
          'app.tenant_module policy public_story_picture_select',
          'engage.public_page policy public_story_picture_select',
          'engage.story policy public_story_picture_select',
          'engage.story_consent policy public_story_picture_select',
          'engage.story_picture policy public_story_picture_select',
          'party.party policy public_story_picture_select',
          'app.file policy public_story_picture_select',
        ],
      },
    ],
    [
      // Clears the words of the stories an erased person is in, and lets go of their pictures.
      'engage.erase_subject(uuid)',
      {
        owner: 'owner_engage_erase_subject',
        rights: [
          'USAGE on schema app',
          'USAGE on schema engage',
          'USAGE on schema party',
          'EXECUTE on function app.current_tenant_id()',
          ...columns('SELECT', 'party.party', ['tenant_id', 'id', 'status']),
          'SELECT on engage.story',
          ...columns('UPDATE', 'engage.story', [
            'title',
            'body',
            'state',
            'withdrawn_at',
            'withdrawal_reason',
            'updated_at',
          ]),
          ...columns('SELECT', 'engage.story_consent', [
            'tenant_id',
            'id',
            'story_id',
            'person_id',
          ]),
          'SELECT on engage.story_picture',
          'DELETE on engage.story_picture',
          ...columns('UPDATE', 'engage.story_picture', [
            'file_id',
            'removed_at',
            'alt_text',
            'caption',
            'credit',
            'updated_at',
            'updated_by',
          ]),
          ...columns('SELECT', 'engage.story_picture_person', [
            'tenant_id',
            'picture_id',
            'consent_id',
          ]),
          // What a story and its pictures said before a change (migration 0663).
          'DELETE on app.earlier_value',
          ...columns('SELECT', 'app.earlier_value', ['tenant_id', 'entity_id']),
          ...columns('SELECT', 'app.file', ['tenant_id', 'id', 'released_at']),
          ...columns('UPDATE', 'app.file', ['released_at']),
          'EXECUTE on function app.release_file(uuid)',
          // Who is to be deleted at the mailing service (migration 0565).
          ...columns('SELECT', 'engage.service_person', [
            'tenant_id',
            'person_id',
            'external_id',
            'todo',
          ]),
          ...columns('UPDATE', 'engage.service_person', ['todo', 'wanted_ids']),
        ],
        policies: [],
      },
    ],
  ],
};
