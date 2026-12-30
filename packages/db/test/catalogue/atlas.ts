// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The catalogue test's allowlists for the atlas schema (migrations 0439,
// 0440 and 0560). Open grants data is the same for every tenant and only the
// loader's five functions write it (ADR 0086).

import type { DefinerFunction, SchemaCatalogue } from './index.ts';

const on = (privilege: string, table: string, names?: readonly string[]) =>
  names === undefined
    ? [`${privilege} on atlas.${table}`]
    : names.map((name) => `${privilege} on column atlas.${table}.${name}`);

/** `policies` are "<table> <command>", each named after its command. */
const owned = (
  name: string,
  policies: readonly string[],
  rights: readonly string[],
): DefinerFunction => ({
  owner: `owner_atlas_${name}`,
  rights: ['USAGE on schema atlas', ...rights],
  policies: policies.map((policy) => `atlas.${policy.replace(' ', ' policy loader_')}`),
});

/** Which of two sources a grant counts from is worked out again with either's rights. */
const countsOnce = [
  'EXECUTE on function atlas.count_open_grants_once()',
  ...on('SELECT', 'open_grant'),
  ...on('DELETE', 'open_grant'),
  ...on('UPDATE', 'open_grant', ['counted']),
];

/** Reading aids with no rights of their own. */
const readers = [
  'atlas.size_of(bigint, bigint[])',
  'atlas.theme_query(text[])',
  'atlas.themes_of(text[])',
  'atlas.year_of(date, integer)',
] as const;

const same = 'ADR 0086: open grants data, the same for every tenant. App roles read it only.';

const definerFunctions: SchemaCatalogue['definerFunctions'] = [
  [
    'atlas.set_open_sources(jsonb)',
    owned(
      'set_open_sources',
      [
        'source select',
        'source insert',
        'source update',
        'source_load select',
        'source_load update',
        'open_grant select',
        'open_grant update',
        'open_grant delete',
      ],
      [
        ...on('SELECT', 'source'),
        ...on('INSERT', 'source'),
        ...on('UPDATE', 'source'),
        ...on('SELECT', 'source_load'),
        ...on('UPDATE', 'source_load', ['etag', 'replaced_at']),
        ...countsOnce,
      ],
    ),
  ],
  [
    'atlas.start_open_load(text)',
    owned(
      'start_open_load',
      [
        'source select',
        'source_load select',
        'source_load insert',
        'source_load update',
        'open_grant select',
        'open_grant delete',
      ],
      [
        ...on('SELECT', 'source'),
        ...on('SELECT', 'source_load'),
        ...on('INSERT', 'source_load', ['source_id', 'since']),
        ...on('UPDATE', 'source_load', ['abandoned_at']),
        ...on('SELECT', 'open_grant'),
        ...on('DELETE', 'open_grant'),
      ],
    ),
  ],
  [
    'atlas.add_open_grants(uuid, jsonb)',
    owned(
      'add_open_grants',
      [
        'source_load select',
        'source_load update',
        'open_funder select',
        'open_funder insert',
        'open_funder update',
        'open_grant insert',
      ],
      [
        ...on('SELECT', 'source_load'),
        ...on('UPDATE', 'source_load', ['grants']),
        ...on('SELECT', 'open_funder'),
        ...on('INSERT', 'open_funder', ['ref', 'name']),
        ...on('UPDATE', 'open_funder', ['name']),
        ...on('INSERT', 'open_grant', [
          'load_id',
          'id',
          'grant_ref',
          'funder_id',
          'recipient_kind',
          'recipient_name',
          'recipient_ref',
          'title',
          'description',
          'programme',
          'subjects',
          'currency',
          'amount_minor',
          'awarded_on',
          'region_code',
          'place_name',
          'place_key',
          'placed_by',
          'licence',
          'licence_url',
          'publisher',
          'recipient_charity',
          'recipient_company',
          'recipient_key',
        ]),
      ],
    ),
  ],
  [
    'atlas.finish_open_load(uuid, bytea, text, jsonb)',
    owned(
      'finish_open_load',
      [
        'source select',
        'source update',
        'source_load select',
        'source_load update',
        'open_grant select',
        'open_grant update',
        'open_grant delete',
      ],
      [
        ...on('SELECT', 'source'),
        ...on('UPDATE', 'source', ['current_load_id', 'last_checked_at', 'last_failure']),
        ...on('SELECT', 'source_load'),
        ...on('UPDATE', 'source_load', [
          'finished_at',
          'replaced_at',
          'abandoned_at',
          'sha256',
          'etag',
          'left_out',
        ]),
        ...countsOnce,
      ],
    ),
  ],
  [
    'atlas.record_open_check(text, text)',
    owned(
      'record_open_check',
      [
        'source select',
        'source update',
        'source_load select',
        'source_load update',
        'open_grant select',
        'open_grant delete',
      ],
      [
        ...on('SELECT', 'source'),
        ...on('UPDATE', 'source', ['last_checked_at', 'last_failure']),
        ...on('SELECT', 'source_load'),
        ...on('UPDATE', 'source_load', ['abandoned_at']),
        ...on('SELECT', 'open_grant'),
        ...on('DELETE', 'open_grant'),
      ],
    ),
  ],
];

export const atlas: SchemaCatalogue = {
  executableBy: [
    ...definerFunctions.map(([name]) => [name, ['app_worker']] as const),
    ...readers.map((name) => [name, ['app_api', 'app_worker']] as const),
  ],
  definerFunctions,
  nonTenantTables: [
    ['atlas.source', same],
    ['atlas.source_load', same],
    ['atlas.open_funder', same],
    ['atlas.open_grant', same],
  ],
};
