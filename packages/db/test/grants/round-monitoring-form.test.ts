// SPDX-License-Identifier: AGPL-3.0-or-later
//
// grants.round.monitoring_form_version_id (migration 0121): a round's
// monitoring form is one of its own published form versions, in its own
// tenant, or none; no tenant reads or sets another's choice; and only
// app_api may set it, by update.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { RIGHTS_ROLES, withClient } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addProgramme, addRound, roundRow } from './fixtures.ts';

const CHOOSE = 'UPDATE grants.round SET monitoring_form_version_id = $2 WHERE id = $1';

const DEFINITION = {
  sections: [
    {
      id: 's_about',
      title: 'About you',
      fields: [{ id: 'f_age', type: 'short_text', label: 'Your age', required: false }],
    },
  ],
};

/** Version `version` of `round`'s form, published unless `draft`. */
function addForm(
  client: pg.ClientBase,
  tenant: TestTenant,
  round: string,
  member: string,
  version: number,
  draft = false,
): Promise<string> {
  return insertRow(client, 'grants.form_version', {
    tenant_id: tenant.id,
    round_id: round,
    version,
    definition: DEFINITION,
    ...(draft ? {} : { status: 'published', published_at: new Date(), published_by: member }),
  });
}

interface Setup {
  readonly round: string;
  readonly published: string;
  readonly draft: string;
  readonly otherRoundForm: string;
}

/** A round with a published version and a draft, and another round's published version. */
async function addSetup(client: pg.ClientBase, tenant: TestTenant): Promise<Setup> {
  const member = await addMember(client, tenant);
  const round = await addRound(client, tenant);
  await addForm(client, tenant, round, member, 1);
  return {
    round,
    published: await addForm(client, tenant, round, member, 2),
    draft: await addForm(client, tenant, round, member, 3, true),
    otherRoundForm: await addForm(client, tenant, await addRound(client, tenant), member, 1),
  };
}

let tenant: TestTenant;
let stranger: TestTenant;
let ours: Setup;
let theirs: Setup;
beforeAll(async () => {
  tenant = await createTestTenant();
  stranger = await createTestTenant();
  ours = await asMigratorIn(tenant.id, (client) => addSetup(client, tenant));
  theirs = await asMigratorIn(stranger.id, (client) => addSetup(client, stranger));
}, 60_000);

describe('grants.round monitoring form', { timeout: 30_000 }, () => {
  it("keeps each tenant's rounds from every other tenant", async () => {
    await expectCrossTenantDenial('grants.round', async (client, owner) =>
      roundRow(owner, await addProgramme(client, owner)),
    );
  });

  it('starts with none, and lets app_api choose a published version of the round or none', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query<{ chosen: string | null }>(
        'SELECT monitoring_form_version_id AS chosen FROM grants.round WHERE id = $1',
        [ours.round],
      );
      expect(rows).toEqual([{ chosen: null }]);
      expect(await outcome(client, CHOOSE, [ours.round, ours.published]), 'chosen').toBe('ok');
      await client.query(CHOOSE, [ours.round, ours.published]);
      expect(await outcome(client, CHOOSE, [ours.round, null]), 'none').toBe('ok');
    });
  });

  it("refuses another tenant's form version, either way round", async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, CHOOSE, [ours.round, theirs.published])).toBe('23503');
    });
    await asRoleIn('app_api', stranger.id, async (client) => {
      expect(await outcome(client, CHOOSE, [theirs.round, ours.published])).toBe('23503');
    });
  });

  it("neither reads nor sets another tenant's choice", async () => {
    await asMigratorIn(tenant.id, (client) => client.query(CHOOSE, [ours.round, ours.published]));
    try {
      await asRoleIn('app_api', stranger.id, async (client) => {
        const read = await client.query(
          'SELECT monitoring_form_version_id FROM grants.round WHERE id = $1',
          [ours.round],
        );
        expect(read.rowCount, 'read').toBe(0);
        expect((await client.query(CHOOSE, [ours.round, null])).rowCount, 'cleared').toBe(0);
        expect((await client.query(CHOOSE, [ours.round, theirs.published])).rowCount, 'set').toBe(
          0,
        );
      });
      const { rows } = await asMigratorIn(tenant.id, (client) =>
        client.query<{ chosen: string | null }>(
          'SELECT monitoring_form_version_id AS chosen FROM grants.round WHERE id = $1',
          [ours.round],
        ),
      );
      expect(rows).toEqual([{ chosen: ours.published }]);
    } finally {
      await asMigratorIn(tenant.id, (client) => client.query(CHOOSE, [ours.round, null]));
    }
  });

  it("refuses another round's version, a draft and an unknown id", async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, CHOOSE, [ours.round, ours.otherRoundForm]), 'other').toBe(
        '23503',
      );
      expect(await outcome(client, CHOOSE, [ours.round, ours.draft]), 'draft').toBe('55000');
      expect(await outcome(client, CHOOSE, [ours.round, randomUUID()]), 'unknown').toBe('23503');
    });
  });

  it('lets only app_api set the choice, and only by update', async () => {
    await withClient('migrator', async (client) => {
      const { rows } = await client.query<{ role: string; insert: boolean; update: boolean }>(
        `SELECT r.role,
                pg_catalog.has_column_privilege(r.role, 'grants.round', 'monitoring_form_version_id', 'INSERT') AS insert,
                pg_catalog.has_column_privilege(r.role, 'grants.round', 'monitoring_form_version_id', 'UPDATE') AS update
           FROM pg_catalog.unnest($1::text[]) AS r(role)`,
        [RIGHTS_ROLES],
      );
      expect(rows.filter(({ insert }) => insert)).toEqual([]);
      expect(rows.filter(({ update }) => update).map(({ role }) => role)).toEqual(['app_api']);
    });
  });
});
