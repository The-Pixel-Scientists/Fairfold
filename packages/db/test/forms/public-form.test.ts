// SPDX-License-Identifier: AGPL-3.0-or-later
//
// forms.public_form() (migration 0114, ADR 0036), called as app_api with no
// tenant set: a published, open anonymous form answers its public fields
// and the version asked for; every not-found case, another tenant's form
// included, gives one identical answer; a closed or full form answers its
// title and closed message and no question (migration 0458); a version it
// does not take answers form_changed alone; app_api still reads no forms row directly; only
// app_api runs it; its owner is owner_forms_public_form and holds nothing
// beyond its grants; a caller's search_path changes nothing; and its down
// migration undoes its up.

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorRolledBack, withClient } from '../connect.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addFormsParts,
  DEFINITION,
  draftRow,
  formRow,
  publishVersion,
  responseRow,
  switchFormsOn,
  type FormsParts,
} from './fixtures.ts';

const SIGNATURE = 'forms.public_form(text, uuid, uuid)';
const OWNER = 'owner_forms_public_form';
const READ = 'SELECT * FROM forms.public_form($1, $2, $3)';
const DAY = 24 * 60 * 60 * 1000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

const NOTHING = {
  form_id: null,
  form_version_id: null,
  title: null,
  description: null,
  confirmation_message: null,
  closed_message: null,
  definition: null,
};
const NOT_FOUND = { code: 'not_found', ...NOTHING };
const FORM_CHANGED = { code: 'form_changed', ...NOTHING };

const TEXT = {
  title: 'Synthetic event feedback',
  description: 'Tell us about the synthetic event.',
  confirmation_message: 'Thank you for your synthetic answers.',
};

let a: TestTenant;
let b: TestTenant;
let partsA: FormsParts;
let partsB: FormsParts;
/** Form ids by case, each in tenant A, that answer not_found. */
const hidden: Record<string, string> = {};
let drafted: { form: string; published: string; draft: string };
let pinned: { form: string; signedIn: string; first: string; second: string };
let closed: string;

beforeAll(async () => {
  a = await createTestTenant();
  b = await createTestTenant();
  await asMigratorIn(a.id, async (client) => {
    await switchFormsOn(client, a);
    partsA = await addFormsParts(client, a, TEXT);
    const { member } = partsA;
    const form = (change: Row) => insertRow(client, 'forms.form', formRow(a, member, change));
    const published = async (change: Row) => {
      const id = await form(change);
      await publishVersion(client, a, id, member);
      return id;
    };
    hidden['signed-in only'] = await published({ respondents: 'signed_in' });
    hidden['archived'] = await published({});
    await client.query('UPDATE forms.form SET archived_at = now() WHERE id = $1', [
      hidden['archived'],
    ]);
    closed = await published({
      closes_at: iso(-DAY),
      closed_message: 'The synthetic event has been and gone.',
    });
    hidden['closed and archived'] = await published({ closes_at: iso(-DAY) });
    await client.query('UPDATE forms.form SET archived_at = now() WHERE id = $1', [
      hidden['closed and archived'],
    ]);
    hidden['not yet open'] = await published({ opens_at: iso(DAY) });
    const draftOnly = await form({});
    hidden['draft only'] = draftOnly;
    await insertRow(client, 'forms.form_version', draftRow(a, draftOnly, member));
    hidden['latest version signed-in'] = await published({ respondents: 'signed_in' });
    await client.query("UPDATE forms.form SET respondents = 'both' WHERE id = $1", [
      hidden['latest version signed-in'],
    ]);

    const withDraft = await form({});
    drafted = {
      form: withDraft,
      published: await publishVersion(client, a, withDraft, member),
      draft: await insertRow(
        client,
        'forms.form_version',
        draftRow(a, withDraft, member, { version: 2 }),
      ),
    };

    const pinnedForm = await form({ respondents: 'signed_in' });
    const signedIn = await publishVersion(client, a, pinnedForm, member);
    await client.query("UPDATE forms.form SET respondents = 'anonymous' WHERE id = $1", [
      pinnedForm,
    ]);
    pinned = {
      form: pinnedForm,
      signedIn,
      first: await publishVersion(client, a, pinnedForm, member, { version: 2 }),
      second: await publishVersion(client, a, pinnedForm, member, { version: 3 }),
    };
  });
  await asMigratorIn(b.id, async (client) => {
    await switchFormsOn(client, b);
    partsB = await addFormsParts(client, b);
  });
}, 120_000);

/** The function's one row, called as app_api with no tenant set. */
function read(slug: string, formId: string, formVersionId: string | null = null): Promise<Row> {
  return withClient('app_api', async (client) => {
    const { rows } = await client.query<Row>(READ, [slug, formId, formVersionId]);
    expect(rows).toHaveLength(1);
    return rows[0] ?? {};
  });
}

const ok = (formId: string, formVersionId: string) => ({
  code: 'ok',
  form_id: formId,
  form_version_id: formVersionId,
  ...TEXT,
  closed_message: null,
  definition: DEFINITION,
});

describe('forms.public_form()', { timeout: 120_000 }, () => {
  it("answers a published, open form's public fields and its latest version", async () => {
    expect(await read(a.slug, partsA.form)).toEqual(ok(partsA.form, partsA.version));
    expect(await read(a.slug, partsA.form, partsA.version)).toEqual(
      ok(partsA.form, partsA.version),
    );
  });

  it('answers the version asked for, and never a draft', async () => {
    const text = { title: TEXT.title, description: null, confirmation_message: '' };
    expect(await read(a.slug, pinned.form)).toMatchObject({
      code: 'ok',
      form_version_id: pinned.second,
      ...text,
    });
    expect(await read(a.slug, pinned.form, pinned.first)).toMatchObject({
      code: 'ok',
      form_version_id: pinned.first,
      ...text,
    });
    expect(await read(a.slug, drafted.form)).toMatchObject({
      code: 'ok',
      form_version_id: drafted.published,
    });
  });

  it('gives one identical answer for every not-found case', async () => {
    const suspended = await createTestTenant();
    const off = await createTestTenant();
    const none = await createTestTenant();
    const forms: Record<string, string> = {};
    for (const tenant of [suspended, off, none]) {
      await asMigratorIn(tenant.id, async (client) => {
        if (tenant !== none) await switchFormsOn(client, tenant, tenant !== off);
        forms[tenant.slug] = (await addFormsParts(client, tenant)).form;
      });
    }
    await asMigratorIn(suspended.id, (client) =>
      client.query("UPDATE app.tenant SET status = 'suspended' WHERE id = $1", [suspended.id]),
    );
    const cases: Record<string, [string, string, (string | null)?]> = {
      'unknown slug': ['test-no-such-tenant', partsA.form],
      'slug in another case': [a.slug.toUpperCase(), partsA.form],
      'suspended tenant': [suspended.slug, forms[suspended.slug] ?? ''],
      'forms switched off': [off.slug, forms[off.slug] ?? ''],
      'forms never switched on': [none.slug, forms[none.slug] ?? ''],
      'unknown form': [a.slug, randomUUID()],
      "A's slug with B's form": [a.slug, partsB.form],
      "B's slug with A's form": [b.slug, partsA.form],
      "A's slug with B's form and version": [a.slug, partsB.form, partsB.version],
      ...Object.fromEntries(
        Object.entries(hidden).map(([name, formId]): [string, [string, string]] => [
          name,
          [a.slug, formId],
        ]),
      ),
    };
    for (const [name, [slug, formId, version]] of Object.entries(cases)) {
      expect(await read(slug, formId, version ?? null), name).toEqual(NOT_FOUND);
    }
  });

  it('answers a closed form with its title and closed message, and no question', async () => {
    const answer = {
      code: 'closed',
      ...NOTHING,
      form_id: closed,
      title: TEXT.title,
      closed_message: 'The synthetic event has been and gone.',
    };
    expect(await read(a.slug, closed)).toEqual(answer);
    expect(await read(a.slug, closed, partsA.version)).toEqual(answer);
    expect(await read(b.slug, closed)).toEqual(NOT_FOUND);
  });

  it('says a form is full once its places are taken, but not to a submission', async () => {
    const full = await asMigratorIn(a.id, async (client) => {
      const id = await insertRow(
        client,
        'forms.form',
        formRow(a, partsA.member, { response_limit: 1 }),
      );
      const parts = { ...partsA, form: id };
      const version = await publishVersion(client, a, id, partsA.member);
      await insertRow(client, 'forms.response', responseRow(a, { ...parts, version }));
      return { id, version };
    });
    expect(await read(a.slug, full.id)).toEqual({
      code: 'full',
      ...NOTHING,
      form_id: full.id,
      title: TEXT.title,
      closed_message: '',
    });
    expect(await read(a.slug, full.id, full.version)).toMatchObject({ code: 'ok' });
  });

  it('answers form_changed alone for a version it does not take', async () => {
    const cases: Record<string, [string, string]> = {
      'a draft': [drafted.form, drafted.draft],
      "another form's version": [partsA.form, pinned.first],
      "another tenant's version": [partsA.form, partsB.version],
      'a version for signed-in respondents': [pinned.form, pinned.signedIn],
      'an unknown version': [partsA.form, randomUUID()],
    };
    for (const [name, [formId, version]] of Object.entries(cases)) {
      expect(await read(a.slug, formId, version), name).toEqual(FORM_CHANGED);
    }
  });

  it("answers by the slug alone, whatever tenant the caller's transaction sets", async () => {
    const asB = await asRoleIn('app_api', b.id, async (client) => {
      const found = await client.query<Row>(READ, [a.slug, partsA.form, null]);
      const crossed = await client.query<Row>(READ, [b.slug, partsA.form, null]);
      return [found.rows, crossed.rows];
    });
    expect(asB).toEqual([[ok(partsA.form, partsA.version)], [NOT_FOUND]]);
  });

  it('leaves app_api reading no forms row directly with no tenant set', async () => {
    const counts = await withClient('app_api', async (client) => {
      const { rows } = await client.query<Row>(
        `SELECT (SELECT count(*)::int FROM forms.form) AS forms,
                (SELECT count(*)::int FROM forms.form_version) AS versions`,
      );
      return rows[0];
    });
    expect(counts).toEqual({ forms: 0, versions: 0 });
    const seen = await asRoleIn('app_api', b.id, async (client) => {
      const { rows } = await client.query<Row>(
        'SELECT count(*)::int AS rows FROM forms.form WHERE id = $1',
        [partsA.form],
      );
      return rows[0];
    });
    expect(seen).toEqual({ rows: 0 });
  });

  it('returns only its code and the public fields, never a tenant id', async () => {
    const outputs = await withClient('app_api', async (client) => {
      const { rows } = await client.query<{ name: string; type: string }>(
        `SELECT a.name, pg_catalog.format_type(a.type, NULL) AS type
           FROM pg_catalog.pg_proc p,
                ROWS FROM (pg_catalog.unnest(p.proargnames), pg_catalog.unnest(p.proallargtypes),
                           pg_catalog.unnest(p.proargmodes)) AS a(name, type, mode)
          WHERE p.oid = $1::regprocedure AND a.mode = 'o'`,
        [SIGNATURE],
      );
      return rows;
    });
    expect(outputs).toEqual([
      { name: 'code', type: 'text' },
      { name: 'form_id', type: 'uuid' },
      { name: 'form_version_id', type: 'uuid' },
      { name: 'title', type: 'text' },
      { name: 'description', type: 'text' },
      { name: 'confirmation_message', type: 'text' },
      { name: 'closed_message', type: 'text' },
      { name: 'definition', type: 'jsonb' },
    ]);
    expect(JSON.stringify(await read(a.slug, partsA.form))).not.toContain(a.id);
  });

  it('runs for app_api alone, never PUBLIC', async () => {
    for (const role of ['app_worker', 'app_auth', 'app_queue'] as const) {
      const code = await asRoleIn(role, a.id, (client) =>
        outcome(client, READ, [a.slug, partsA.form, null]),
      );
      expect(code, role).toBe('42501');
    }
    const granted = await withClient('app_api', async (client) => {
      const { rows } = await client.query<{ grantee: string }>(
        `SELECT CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE g.grantee::regrole::text END AS grantee
           FROM pg_catalog.pg_proc p,
                pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) g
          WHERE p.oid = $1::regprocedure AND g.privilege_type = 'EXECUTE'
          ORDER BY 1`,
        [SIGNATURE],
      );
      return rows.map((row) => row.grantee);
    });
    expect(granted).toEqual(['app_api', OWNER]);
  });

  it('is a stable definer function with a pinned search_path, owned by the new role', async () => {
    const rows = await withClient('app_api', async (client) => {
      const result = await client.query<Row>(
        `SELECT r.rolname AS owner, p.prosecdef AS definer, p.provolatile AS volatility,
                p.proconfig AS config, r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolcreaterole
           FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
          WHERE p.oid = $1::regprocedure`,
        [SIGNATURE],
      );
      return result.rows;
    });
    expect(rows).toEqual([
      {
        owner: OWNER,
        definer: true,
        volatility: 's',
        config: ['search_path=pg_catalog, pg_temp'],
        rolcanlogin: false,
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
      },
    ]);
  });

  it("holds nothing beyond its owner's grants", async () => {
    await asRoleIn('migrator', a.id, async (client: pg.Client) => {
      await client.query(`SET LOCAL ROLE ${OWNER}`);
      const refused = [
        'SELECT name FROM app.tenant',
        'SELECT created_by FROM forms.form',
        'SELECT retention_months FROM forms.form',
        'SELECT published_by, config_version_id FROM forms.form_version',
        'SELECT answers FROM forms.response',
        'SELECT token_hash FROM forms.respondent_token',
        'SELECT id FROM app.membership',
        'SELECT id FROM app.audit_event',
        'SELECT app.current_tenant_id()',
        "UPDATE forms.form SET title = 'Changed'",
        'DELETE FROM forms.form_version',
        "UPDATE app.tenant_module SET enabled = false WHERE module = 'forms'",
      ];
      for (const statement of refused) {
        expect(await outcome(client, statement), statement).toBe('42501');
      }
    });
  });

  it('gives the same answer when the caller puts shadowing objects first on its search_path', () =>
    asMigratorRolledBack(async (client) => {
      await client.query('CREATE SCHEMA shadow');
      await client.query('CREATE TABLE shadow.tenant (id uuid, slug text, status text)');
      await client.query("INSERT INTO shadow.tenant VALUES ($1, $2, 'active')", [b.id, a.slug]);
      await client.query(`CREATE FUNCTION shadow.now() RETURNS timestamptz LANGUAGE sql
                            RETURN '2000-01-01T00:00:00Z'::timestamptz`);
      // migrator may act as the owner only to let itself call the function here.
      await client.query(`SET LOCAL ROLE ${OWNER}`);
      await client.query(`GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO migrator`);
      await client.query('RESET ROLE');
      await client.query('SET LOCAL search_path = shadow, pg_catalog, forms, app');
      const found = await client.query<Row>(READ, [a.slug, partsA.form, null]);
      const stillClosed = await client.query<Row>(READ, [a.slug, closed, null]);
      expect(found.rows).toEqual([ok(partsA.form, partsA.version)]);
      expect(stillClosed.rows).toMatchObject([{ code: 'closed' }]);
    }));

  it('is removed by its down migration and restored by its up migration', () =>
    asMigratorRolledBack(async (client) => {
      const folder = join(MIGRATIONS_FOLDER, '0114_forms_public_form');
      // Migration 0458 builds on it, so it goes first.
      const later = join(MIGRATIONS_FOLDER, '0458_forms_places_and_follow_up');
      await client.query(await readFile(join(later, 'down.sql'), 'utf8'));
      const state = async () =>
        (
          await client.query<Row>(
            `SELECT pg_catalog.to_regprocedure($1) IS NOT NULL AS function,
                    (SELECT r.rolname FROM pg_catalog.pg_proc p
                       JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
                      WHERE p.oid = pg_catalog.to_regprocedure($1)) AS owner,
                    (SELECT count(*)::int FROM pg_catalog.pg_policy
                      WHERE polname = 'public_form_select') AS policies,
                    pg_catalog.has_schema_privilege($2, 'forms', 'USAGE') AS forms,
                    pg_catalog.has_column_privilege($2, 'forms.form_version', 'definition',
                                                    'SELECT') AS definition`,
            [SIGNATURE, OWNER],
          )
        ).rows[0];
      await client.query(await readFile(join(folder, 'down.sql'), 'utf8'));
      expect(await state()).toEqual({
        function: false,
        owner: null,
        policies: 0,
        forms: false,
        definition: false,
      });
      await client.query(await readFile(join(folder, 'up.sql'), 'utf8'));
      expect(await state()).toEqual({
        function: true,
        owner: OWNER,
        policies: 4,
        forms: true,
        definition: true,
      });
    }));
});
