// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.warehouse_feed and app.warehouse_run (migration 0294, #214): denied
// across tenants, never deleted, a sealed credential the API writes but
// never reads back, an archived feed that holds none, one waiting run a
// feed, a finished run that never changes, and app_warehouse, which reads
// the model's source tables by column (migration 0556) and writes nothing.

import { beforeAll, describe, expect, it } from 'vitest';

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
import { withClient } from '../connect.ts';

const feedRow = (tenant: TestTenant, member: string) => ({
  tenant_id: tenant.id,
  name: 'Finance warehouse',
  kind: 'postgres',
  target: JSON.stringify({
    host: 'warehouse.example.org',
    port: 5432,
    database: 'analytics',
    schema: 'fairfold',
    user: 'feed',
    tls: true,
  }),
  credential: 'password',
  sealed_credential: Buffer.alloc(64, 7),
  key_version: 1,
  schedule: 'daily',
  created_by: member,
  updated_by: member,
});

let tenant: TestTenant;
let member: string;
let feed: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
  feed = await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.warehouse_feed', feedRow(tenant, member)),
  );
}, 60_000);

describe('app.warehouse_feed', { timeout: 30_000 }, () => {
  it('runs soon after a change, hourly, daily or not at all, and no other way', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const set = (schedule: string) =>
        outcome(client, 'UPDATE app.warehouse_feed SET schedule = $2 WHERE id = $1', [
          feed,
          schedule,
        ]);
      for (const schedule of ['changes', 'hourly', 'paused', 'daily']) {
        expect(await set(schedule)).toBe('ok');
      }
      expect(await set('weekly')).toBe('23514');
    });
  });

  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.warehouse_feed', async (client, row) =>
      feedRow(row, await addMember(client, row)),
    ));

  it('lets the API keep a sealed credential but never read it back, and delete nothing', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(client, 'SELECT sealed_credential FROM app.warehouse_feed WHERE id = $1', [
          feed,
        ]),
      ).toBe('42501');
      expect(
        await outcome(client, 'SELECT name, credential FROM app.warehouse_feed WHERE id = $1', [
          feed,
        ]),
      ).toBe('ok');
      expect(await outcome(client, 'DELETE FROM app.warehouse_feed WHERE id = $1', [feed])).toBe(
        '42501',
      );
    });
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(
        await outcome(client, 'SELECT sealed_credential FROM app.warehouse_feed WHERE id = $1', [
          feed,
        ]),
      ).toBe('ok');
      expect(
        await outcome(client, "UPDATE app.warehouse_feed SET name = 'x' WHERE id = $1", [feed]),
      ).toBe('42501');
    });
  });

  it('holds a credential only while live, and a key only with its version', async () => {
    const insert = (values: Record<string, unknown>) =>
      asMigratorIn(tenant.id, (client) =>
        outcome(
          client,
          `INSERT INTO app.warehouse_feed (${Object.keys(values).join(', ')})
           VALUES (${Object.keys(values)
             .map((_, index) => `$${String(index + 1)}`)
             .join(', ')})`,
          Object.values(values),
        ),
      );
    const row = feedRow(tenant, member);
    expect(await insert({ ...row, sealed_credential: null, key_version: null })).toBe('23514');
    expect(await insert({ ...row, key_version: null })).toBe('23514');
    expect(await insert({ ...row, kind: 'bigquery' })).toBe('23514');
    expect(await insert({ ...row, kind: 'bigquery', credential: 'hosting' })).toBe('23514');
    expect(
      await insert({
        ...row,
        kind: 'bigquery',
        credential: 'hosting',
        sealed_credential: null,
        key_version: null,
      }),
    ).toBe('ok');
    expect(await insert({ ...row, archived_at: '2026-12-15T09:00:00Z', archived_by: member })).toBe(
      '23514',
    );
  });
});

describe('app.warehouse_run', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.warehouse_run', async (client, row) => {
      const by = await addMember(client, row);
      const id = await insertRow(client, 'app.warehouse_feed', feedRow(row, by));
      return { tenant_id: row.id, feed_id: id, reason: 'schedule' };
    }));

  it('waits once a feed, finishes once, and then never changes', async () => {
    const own = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.warehouse_feed', feedRow(tenant, member)),
    );
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const run = await insertRow(client, 'app.warehouse_run', {
        tenant_id: tenant.id,
        feed_id: own,
        reason: 'schedule',
      });
      expect(
        await outcome(
          client,
          "INSERT INTO app.warehouse_run (tenant_id, feed_id, reason) VALUES ($1, $2, 'schedule')",
          [tenant.id, own],
        ),
      ).toBe('23505');
      expect(
        await outcome(
          client,
          "UPDATE app.warehouse_run SET status = 'succeeded', finished_at = now() WHERE id = $1",
          [run],
        ),
      ).toBe('23514');
      // How far it read goes with what it read, and neither before it has finished.
      for (const change of [
        "read_through = now(), read_all = false, read_tools = '{grants}'",
        "status = 'failed', finished_at = now(), problem = 'internal', read_through = now()",
        "status = 'failed', finished_at = now(), problem = 'internal', read_all = true, read_tools = '{}'",
      ]) {
        expect(
          await outcome(client, `UPDATE app.warehouse_run SET ${change} WHERE id = $1`, [run]),
        ).toBe('23514');
      }
      await client.query(
        `UPDATE app.warehouse_run SET status = 'succeeded', finished_at = now(), row_count = 3,
           whole = true, sent_from = 0, sent_through = 9, generation = 1, model_version = 7,
           read_through = now(), read_all = false, read_tools = '{grants,finance}'
         WHERE id = $1`,
        [run],
      );
      expect(
        await outcome(client, "UPDATE app.warehouse_run SET problem = 'internal' WHERE id = $1", [
          run,
        ]),
      ).toBe('55000');
      expect(await outcome(client, 'DELETE FROM app.warehouse_run WHERE id = $1', [run])).toBe(
        '42501',
      );
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          "INSERT INTO app.warehouse_run (tenant_id, feed_id, reason) VALUES ($1, $2, 'manual')",
          [tenant.id, own],
        ),
      ).toBe('23514');
      expect(
        await outcome(
          client,
          "INSERT INTO app.warehouse_run (tenant_id, feed_id, reason, requested_by) VALUES ($1, $2, 'manual', $3)",
          [tenant.id, own, member],
        ),
      ).toBe('ok');
    });
  });
});

describe('app.warehouse_personal_choice', { timeout: 30_000 }, () => {
  const add = 'INSERT INTO app.warehouse_personal_choice (tenant_id, allowed, chosen_by)';

  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.warehouse_personal_choice', async (client, row) => ({
      tenant_id: row.id,
      allowed: true,
      chosen_by: await addMember(client, row),
    })));

  it('is added to by the API, which dates nothing itself, and never changed or deleted', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, `${add} VALUES ($1, true, $2)`, [tenant.id, member])).toBe('ok');
      expect(
        await outcome(
          client,
          `INSERT INTO app.warehouse_personal_choice (tenant_id, allowed, chosen_by, chosen_at)
           VALUES ($1, true, $2, now())`,
          [tenant.id, member],
        ),
      ).toBe('42501');
      expect(
        await outcome(client, 'UPDATE app.warehouse_personal_choice SET allowed = false'),
      ).toBe('42501');
      expect(await outcome(client, 'DELETE FROM app.warehouse_personal_choice')).toBe('42501');
    });
  });

  it('is read by the worker, which makes no choice', async () => {
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await outcome(client, 'SELECT allowed FROM app.warehouse_personal_choice')).toBe('ok');
      expect(await outcome(client, `${add} VALUES ($1, true, $2)`, [tenant.id, member])).toBe(
        '42501',
      );
    });
  });
});

describe('app_warehouse', () => {
  it('is entered by app_worker only, reads the source tables and writes none', async () => {
    await withClient('app_worker', async (client) => {
      await client.query('BEGIN');
      try {
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        expect(await outcome(client, 'SELECT count(*) FROM grants.score')).toBe('42501');
        await client.query('SET LOCAL ROLE app_warehouse');
        expect(await outcome(client, 'SELECT count(*) FROM grants.score')).toBe('ok');
        expect(await outcome(client, 'SELECT count(*) FROM party.person')).toBe('ok');
        expect(await outcome(client, 'UPDATE grants.programme SET id = id')).toBe('42501');
        expect(await outcome(client, 'SELECT count(*) FROM app.membership')).toBe('42501');
        // The funder's own field definitions (migration 0324), and nothing else of the tenant's set-up.
        expect(await outcome(client, 'SELECT custom_fields FROM app.tenant')).toBe('ok');
        expect(await outcome(client, 'SELECT wording FROM app.tenant')).toBe('42501');
        // Governance's contract columns (migration 0389), never minutes or the register of interests.
        expect(
          await outcome(client, 'SELECT id, board_id, held_on, status FROM governance.meeting'),
        ).toBe('ok');
        expect(await outcome(client, 'SELECT minutes FROM governance.meeting')).toBe('42501');
        expect(await outcome(client, 'SELECT body FROM governance.decision_record')).toBe('42501');
        expect(await outcome(client, 'SELECT conflict_interest_id FROM governance.vote')).toBe(
          '42501',
        );
        expect(await outcome(client, 'SELECT count(*) FROM governance.declared_interest')).toBe(
          '42501',
        );
        // The registers' dates and numbers (migration 0417), never what an incident was.
        expect(await outcome(client, 'SELECT id, severity FROM governance.incident')).toBe('ok');
        expect(await outcome(client, 'SELECT title FROM governance.incident')).toBe('42501');
        expect(await outcome(client, 'SELECT count(*) FROM governance.trustee_access')).toBe(
          '42501',
        );
        // CRM's, Due Diligence's, Data Protection's, Communications' and Organisation Profile's
        // contract columns (migrations 0405 and 0422), never who a row is about or what was written.
        for (const allowed of [
          'SELECT id, party_id, kind FROM crm.interaction',
          'SELECT id, status, matches_raised FROM assure.screening_run',
          'SELECT id, kind, clock_state, due_on FROM privacy.rights_request',
          'SELECT id, mailing_id, state FROM engage.delivery',
          'SELECT id, status, purpose FROM passport.share',
        ]) {
          expect(await outcome(client, allowed), allowed).toBe('ok');
        }
        for (const refused of [
          'SELECT summary FROM crm.interaction',
          'SELECT name FROM crm.list',
          'SELECT count(*) FROM crm.logged_email',
          'SELECT screened_name FROM assure.screening_match',
          'SELECT subject_party_id FROM assure.screening_match',
          'SELECT findings FROM assure.monitoring_visit',
          'SELECT answers FROM assure.checklist_response',
          'SELECT count(*) FROM assure.lookup_officer',
          'SELECT subject_person_id FROM privacy.rights_request',
          'SELECT summary FROM privacy.rights_request',
          'SELECT description FROM privacy.breach',
          'SELECT person_id FROM engage.delivery',
          'SELECT person_id FROM engage.event_attendee',
          'SELECT title FROM engage.story',
          'SELECT count(*) FROM engage.story_consent',
          'SELECT count(*) FROM passport.profile',
          'SELECT title FROM passport.document',
          'SELECT shared_content FROM passport.share',
          'SELECT count(*) FROM passport.share_person',
          'SELECT count(*) FROM passport.received_profile',
        ]) {
          expect(await outcome(client, refused), refused).toBe('42501');
        }
      } finally {
        await client.query('ROLLBACK');
      }
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, 'SET LOCAL ROLE app_warehouse')).toBe('42501');
    });
  });

  it('is granted its tables by column, the first feeds as the newer ones (migration 0556)', async () => {
    // No table, view or sequence is granted whole, so a new feed names its columns too.
    const whole = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ object: string; privilege: string }>(
        `SELECT n.nspname || '.' || c.relname AS object, a.privilege_type AS privilege
           FROM pg_catalog.pg_class c
           JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
           CROSS JOIN LATERAL pg_catalog.aclexplode(c.relacl) a
          WHERE a.grantee = 'app_warehouse'::regrole
          ORDER BY 1, 2`,
      );
      return rows;
    });
    expect(whole).toEqual([]);

    await withClient('app_worker', async (client) => {
      await client.query('BEGIN');
      try {
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        await client.query('SET LOCAL ROLE app_warehouse');
        // What the first feeds read (the readers beside each module's contract).
        for (const allowed of [
          'SELECT id, status FROM party.party',
          'SELECT id, name, legal_form, website, custom FROM party.organisation',
          'SELECT id, created_at FROM party.person',
          'SELECT id, round_id, organisation_id, status, custom FROM grants.application',
          'SELECT id, application_id, outcome, amount_minor, released_at FROM grants.decision',
          'SELECT id, assignment_id, criterion_id, score FROM grants.score',
          'SELECT id, application_id, state, offered_at, accepted_at FROM grants.agreement',
          'SELECT id, form_id, form_version_id, answers FROM forms.response',
          'SELECT id, definition FROM forms.form_version',
          'SELECT id, indicator_id, value, source FROM impact.result',
          'SELECT id, source_id, status, paid_on, again_of FROM finance.payment_request',
          'SELECT id, run_id, request_id FROM finance.payment_run_item',
        ]) {
          expect(await outcome(client, allowed), allowed).toBe('ok');
        }
        // Columns no feed reads.
        for (const refused of [
          'SELECT * FROM party.organisation',
          'SELECT address_line1 FROM party.organisation',
          'SELECT given_name FROM party.person',
          'SELECT email FROM party.person',
          'SELECT answers FROM grants.application',
          'SELECT comment FROM grants.score',
          'SELECT recorded_by FROM grants.decision',
          'SELECT terms FROM grants.agreement',
          'SELECT spam_reason FROM forms.response',
          'SELECT returned_note FROM finance.payment_request',
          'SELECT note FROM impact.result',
        ]) {
          expect(await outcome(client, refused), refused).toBe('42501');
        }
      } finally {
        await client.query('ROLLBACK');
      }
    });
  });
});
