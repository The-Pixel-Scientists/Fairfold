// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The re-point's rights (migrations 0116, 0117 and 0124): of the grants,
// forms, privacy and assure columns that hold a party key, app_api may update
// exactly REPOINT_COLUMNS and assure's SET_ONCE_COLUMNS, and app_worker none.
// The organisation snapshot is not a party key (ADR 0017). Every other
// assure party key is on a record, which keeps its party (ADR 0025).

import { describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { REPOINT_COLUMNS, SET_ONCE_COLUMNS } from './fixtures.ts';

describe('the re-point rights', () => {
  it('let app_api update exactly the party keys a merge moves, and set-once links', () =>
    withClient('migrator', async (client) => {
      const { rows } = await client.query<{ role: string; key: string }>(
        `SELECT r.role, n.nspname || '.' || c.relname || '.' || a.attname AS key
           FROM pg_catalog.pg_constraint k
           JOIN pg_catalog.pg_class c ON c.oid = k.conrelid
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
          CROSS JOIN pg_catalog.unnest(ARRAY['app_api', 'app_worker']) AS r(role)
          WHERE k.contype = 'f'
            AND k.confrelid IN ('party.party'::pg_catalog.regclass,
                                'party.organisation'::pg_catalog.regclass,
                                'party.person'::pg_catalog.regclass)
            AND n.nspname IN ('grants', 'forms', 'privacy', 'assure')
            AND a.attname <> 'tenant_id'
            AND pg_catalog.has_column_privilege(r.role, c.oid, a.attnum, 'UPDATE')
          GROUP BY 1, 2`,
      );
      const keys = rows.filter(({ role }) => role === 'app_api').map(({ key }) => key);
      expect(keys.sort()).toEqual([...REPOINT_COLUMNS, ...SET_ONCE_COLUMNS].sort());
      expect(rows.filter(({ role }) => role === 'app_worker')).toEqual([]);
    }));
});
