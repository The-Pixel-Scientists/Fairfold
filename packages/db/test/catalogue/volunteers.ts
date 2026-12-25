// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers schema's entries in the catalogue test (index.ts).

import type { SchemaCatalogue } from './index.ts';

export const volunteers: SchemaCatalogue = {
  executableBy: [
    // An organisation's open roles by slug, with no tenant set (ADR 0035, migration 0412).
    ['volunteers.public_roles(text)', ['app_api']],
    // The day someone's keeping time runs from. The other two are the
    // retention function's owner's alone (migration 0465).
    ['volunteers.stopped_on(uuid, uuid, date, date)', ['app_api']],
  ],
  definerFunctions: [
    [
      'volunteers.public_roles(text)',
      {
        owner: 'owner_volunteers_public_roles',
        // Read only, and never who looks after a role, which form it asks
        // for, how many places it has or anything about a volunteer.
        rights: [
          'USAGE on schema app',
          'USAGE on schema volunteers',
          ...['id', 'slug', 'status', 'timezone'].map(
            (column) => `SELECT on column app.tenant.${column}`,
          ),
          ...['tenant_id', 'module', 'enabled'].map(
            (column) => `SELECT on column app.tenant_module.${column}`,
          ),
          ...[
            'tenant_id',
            'id',
            'title',
            'summary',
            'description',
            'place',
            'commitment',
            'status',
            'closes_on',
            'opened_at',
          ].map((column) => `SELECT on column volunteers.role.${column}`),
          ...['tenant_id', 'intro'].map(
            (column) => `SELECT on column volunteers.setting.${column}`,
          ),
        ],
        policies: ['app.tenant', 'app.tenant_module', 'volunteers.role', 'volunteers.setting'].map(
          (table) => `${table} policy public_roles_select`,
        ),
      },
    ],
  ],
};
