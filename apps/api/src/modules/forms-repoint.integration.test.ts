// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's part of a party merge against the test database, as
// app_api (the role the merge runs as), each call in its own tenant
// transaction: a signed-in person's responses move to the survivor with
// nothing else about them changed, an anonymous response is never touched, a
// draft stays where the survivor already has a draft of the same form, an
// organisation merge moves nothing, nothing of another tenant moves, and a
// restore always refuses.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addFormsParts,
  anonymousRow,
  responseRow,
  type FormsParts,
} from '../../../../packages/db/test/forms/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { formsRepoint } from './forms-repoint.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly parts: FormsParts;
  readonly survivor: string;
  readonly submitted: string;
  readonly loserDraft: string;
  readonly survivorDraft: string;
  readonly anonymous: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addFormsParts(client, tenant);
    const survivor = await addPerson(client, tenant);
    const draft = { status: 'draft' } as const;
    return {
      tenant,
      parts,
      survivor,
      submitted: await insertRow(client, 'forms.response', responseRow(tenant, parts)),
      loserDraft: await insertRow(client, 'forms.response', responseRow(tenant, parts, draft)),
      survivorDraft: await insertRow(
        client,
        'forms.response',
        responseRow(tenant, { ...parts, person: survivor }, draft),
      ),
      anonymous: await insertRow(client, 'forms.response', anonymousRow(tenant, parts)),
    };
  });
}

const repoint = (
  fixture: Fixture,
  loserId: string,
  survivorId: string,
  kind: 'person' | 'organisation' = 'person',
) =>
  withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
    formsRepoint.repoint(tx, { loserId, survivorId, kind }),
  );

const respondents = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string; respondent_person_id: string | null }>(
      'SELECT id, respondent_person_id FROM forms.response',
    );
    return new Map(rows.map((row) => [row.id, row.respondent_person_id]));
  });

beforeAll(() => {
  const { host, port, database, password } = databaseSettings('app_api', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
}, 120_000);

afterAll(async () => {
  await db.destroy();
});

describe('the forms re-point', { timeout: 120_000 }, () => {
  it("moves the person's responses and nothing else of them, leaving an anonymous response alone", async () => {
    const fixture = await addFixture();
    const columns = 'status, answers, submitted_at, retain_until, form_version_id';
    const before = await asMigratorIn(fixture.tenant.id, async (client) =>
      client.query(`SELECT ${columns} FROM forms.response WHERE id = $1`, [fixture.submitted]),
    );

    const result = await repoint(fixture, fixture.parts.person, fixture.survivor);

    expect(result).toEqual({
      ok: true,
      rows: [{ table: 'forms.response', rowId: fixture.submitted, change: 'repointed' }],
    });
    const held = await respondents(fixture);
    expect(held.get(fixture.submitted)).toBe(fixture.survivor);
    expect(held.get(fixture.anonymous)).toBeNull();
    const after = await asMigratorIn(fixture.tenant.id, async (client) =>
      client.query(`SELECT ${columns} FROM forms.response WHERE id = $1`, [fixture.submitted]),
    );
    expect(after.rows).toEqual(before.rows);
  });

  it('keeps a draft on the loser when the survivor has a draft of the same form', async () => {
    const fixture = await addFixture();

    await repoint(fixture, fixture.parts.person, fixture.survivor);

    const held = await respondents(fixture);
    expect(held.get(fixture.loserDraft)).toBe(fixture.parts.person);
    expect(held.get(fixture.survivorDraft)).toBe(fixture.survivor);
  });

  it('moves nothing in an organisation merge', async () => {
    const fixture = await addFixture();

    const result = await repoint(fixture, fixture.parts.person, fixture.survivor, 'organisation');

    expect(result).toEqual({ ok: true, rows: [] });
    expect((await respondents(fixture)).get(fixture.submitted)).toBe(fixture.parts.person);
  });

  it("moves nothing of another tenant's, whatever party it is given", async () => {
    const [mine, theirs] = await Promise.all([addFixture(), addFixture()]);

    const result = await repoint(mine, theirs.parts.person, mine.survivor);

    expect(result).toEqual({ ok: true, rows: [] });
    const held = await respondents(theirs);
    expect(held.get(theirs.submitted)).toBe(theirs.parts.person);
    expect(held.get(theirs.loserDraft)).toBe(theirs.parts.person);
  });

  it('refuses to restore a row of a table it never moves', async () => {
    const fixture = await addFixture();

    const result = await withTenant(db, trustedTenantId(fixture.tenant.id), (tx) =>
      formsRepoint.restore(tx, {
        loserId: fixture.parts.person,
        survivorId: fixture.survivor,
        kind: 'person',
        rows: [
          {
            table: 'crm.interaction',
            rowId: '00000000-0000-4000-8000-000000000001',
            change: 'repointed',
          },
        ],
      }),
    );

    expect(result).toEqual({ ok: false, conflict: 'module_refused' });
  });
});
