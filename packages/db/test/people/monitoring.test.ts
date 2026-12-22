// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who can reach people.monitoring_response (migration 0415, ADR 0032). Only
// the API for its own module, the worker for a copy someone asks for, the
// backup, and the function that clears a candidate, which deletes and never
// reads. No view, foreign key or other function touches it, so no list, score
// or report can carry an equality answer beside a candidate.

import { describe, expect, it } from 'vitest';

import { BACKUP_ROLE } from '../../scripts/roles.ts';
import { withClient } from '../connect.ts';

const TABLE = 'people.monitoring_response';

describe(TABLE, () => {
  it('is reached by no view or foreign key, and by the clearing function alone', async () => {
    await withClient('migrator', async (client) => {
      const { rows } = await client.query(
        `SELECT
           (SELECT count(*)::integer FROM pg_catalog.pg_depend d
              JOIN pg_catalog.pg_rewrite r
                ON r.oid = d.objid AND d.classid = 'pg_catalog.pg_rewrite'::regclass
             WHERE d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = $1::regclass
               AND r.ev_class <> $1::regclass) AS views,
           (SELECT count(*)::integer FROM pg_catalog.pg_constraint c
             WHERE c.contype = 'f' AND c.confrelid = $1::regclass) AS foreign_keys,
           (SELECT coalesce(array_agg(p.pronamespace::regnamespace::text || '.' || p.proname), '{}')
              FROM pg_catalog.pg_proc p
             WHERE p.prosrc ~ 'people\\.monitoring_response') AS functions`,
        [TABLE],
      );
      expect(rows[0]).toEqual({
        views: 0,
        foreign_keys: 0,
        functions: ['people.clear_candidate'],
      });
    });
  });

  it('is changed by no one once given, and read by the API, the worker and the backup', async () => {
    await withClient('migrator', async (client) => {
      const { rows } = await client.query<{ grantee: string; rights: string[] }>(
        `SELECT held.grantee::regrole::text AS grantee,
                array_agg(DISTINCT held.privilege_type::text ORDER BY held.privilege_type::text)
                  AS rights
           FROM pg_catalog.pg_class c
           CROSS JOIN LATERAL (
             SELECT (pg_catalog.aclexplode(c.relacl)).*
             UNION ALL
             SELECT (pg_catalog.aclexplode(a.attacl)).*
               FROM pg_catalog.pg_attribute a
              WHERE a.attrelid = c.oid AND a.attacl IS NOT NULL
           ) AS held
          WHERE c.oid = $1::regclass AND held.grantee <> c.relowner
          GROUP BY 1 ORDER BY 1`,
        [TABLE],
      );
      const rights = Object.fromEntries(rows.map((row) => [row.grantee, row.rights]));
      expect(rights).toEqual({
        app_api: ['DELETE', 'INSERT', 'SELECT'],
        app_worker: ['SELECT'],
        [BACKUP_ROLE]: ['SELECT'],
        owner_people_clear_candidate: ['DELETE', 'SELECT'],
      });
    });
  });
});
