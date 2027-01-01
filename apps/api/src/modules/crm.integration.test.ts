// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The crm routes through the whole API against the test database, as app_api:
// sessions, the policy, the module switch, row-level security, replays and the
// audit log, for two tenants. The handlers' own rules are tested with crm.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { eventRow } from '../../../../packages/db/test/crm/fixtures.ts';
import { addReleased } from '../../../../packages/db/test/grants/decision-fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, createTestTenant, insertRow } from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { expectChecksItsCopy } from '../../test/opened-at.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig, Secret } from '../config.ts';
import { openDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const NAME = 'Quillfeather';

const { database: settings } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41131',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const auth = testAuth();
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  ...composeModules({
    publicTenants: database.publicTenants,
    settings: {
      crm: { previewSecret: new Secret('a-test-secret-that-is-at-least-32-bytes') },
      marketing: undefined,
      forms: undefined,
      assure: { registryKeys: {}, sanctionsListUrl: undefined },
    },
  }),
});

type Tenant = Awaited<ReturnType<typeof createTestTenant>>;

let tenantA: Tenant;
let tenantB: Tenant;
let tenantOff: Tenant;
let managerA: Member;
let reviewerA: Member;
let managerB: Member;
let managerOff: Member;

beforeAll(async () => {
  [tenantA, tenantB, tenantOff] = await Promise.all([
    createTestTenant(),
    createTestTenant(),
    createTestTenant(),
  ]);
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  reviewerA = await addMember(tenantA, 'console', 'reviewer');
  managerB = await addMember(tenantB, 'console', 'programme_manager');
  managerOff = await addMember(tenantOff, 'console', 'programme_manager');
  await switchModule(tenantA, 'crm');
  await switchModule(tenantB, 'crm');
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** A request as `member`, with an idempotency key on a POST and a recent sign-in when asked. */
const send = (
  member: Member,
  method: Method,
  url: string,
  payload?: unknown,
  {
    key = randomUUID(),
    recent = false,
    openedAt,
  }: { key?: string; recent?: boolean; openedAt?: string | undefined } = {},
) =>
  api.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...(method === 'POST' ? { 'idempotency-key': key } : {}),
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
      ...auth.as({
        app: member.app,
        session: testSession({
          app: member.app,
          userId: member.userId,
          tenant: member.tenant.id,
          recentAuthAt: recent ? new Date() : null,
        }),
      }),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

async function answer<T>(response: ReturnType<typeof send>, status = 200): Promise<T> {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  return answered.json<T>();
}

const org = (tenant: Tenant, name: string) =>
  asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant, { name }));
const person = (tenant: Tenant, change: Record<string, unknown> = {}) =>
  asMigratorIn(tenant.id, (client) => addPerson(client, tenant, change));
const count = async (tenant: Tenant, table: string) =>
  Number((await rowsOf<{ n: string }>(tenant, `SELECT count(*) AS n FROM ${table}`))[0]?.n);

describe('who may reach the crm routes', () => {
  it('refuses a member without the permission, and answers 404 for a tenant with crm off', async () => {
    expect((await send(reviewerA, 'POST', '/console/crm/search', { term: NAME })).statusCode).toBe(
      403,
    );
    const off = await send(managerOff, 'POST', '/console/crm/search', { term: NAME });
    expect(off.statusCode).toBe(404);
  });

  it('refuses a request with no session', async () => {
    const response = await api.inject({ method: 'GET', url: '/api/console/crm/lists' });
    expect(response.statusCode).toBe(401);
  });
});

describe('search and records', () => {
  it('finds a record in the tenant only, and reads its record, audited with the person as subject', async () => {
    const [harbour, ada] = [
      await org(tenantA, `${NAME} Gardens`),
      await person(tenantA, {
        given_name: 'Zephyrine',
        family_name: NAME,
        email: 'zq@example.test',
      }),
    ];
    await org(tenantB, `${NAME} Gardens Elsewhere`);

    const found = await answer<{ results: { id: string }[] }>(
      send(managerA, 'POST', '/console/crm/search', { term: NAME, limit: 25 }),
    );
    expect(found.results.map(({ id }) => id).sort()).toEqual([harbour, ada].sort());
    expect((await events(tenantA, 'crm.party.found')).map((e) => e.entity_id)).toContain(ada);

    await answer(send(managerA, 'GET', `/console/crm/organisations/${harbour}`));
    expect((await events(tenantA, 'crm.party.viewed')).map((e) => e.entity_id)).toContain(harbour);
  });

  it('answers another tenant’s record as it answers a missing one', async () => {
    const theirs = await org(tenantB, 'Elsewhere Trust');
    expectLooksMissing(
      await send(managerA, 'GET', `/console/crm/organisations/${theirs}`),
      await send(managerA, 'GET', `/console/crm/organisations/${randomUUID()}`),
    );
  });
});

describe('timeline', () => {
  it('records an interaction once for a repeated key, audits it, and keeps it out of other tenants', async () => {
    const harbour = await org(tenantA, 'Timeline Harbour');
    const body = {
      kind: 'note',
      occurredAt: '2026-11-01T10:00:00Z',
      summary: 'Spoke to the chair.',
    };
    const key = randomUUID();
    const url = `/console/crm/parties/${harbour}/interactions`;

    const first = await answer<{ id: string }>(send(managerA, 'POST', url, body, { key }), 201);
    const again = await answer<{ id: string }>(send(managerA, 'POST', url, body, { key }), 201);

    expect(again.id).toBe(first.id);
    expect(await count(tenantA, 'crm.interaction')).toBeGreaterThanOrEqual(1);
    expect(
      (await events(tenantA, 'crm.interaction.recorded')).filter((e) => e.entity_id === first.id),
    ).toHaveLength(1);
    const timeline = await answer<{ interactions: { id: string }[] }>(
      send(managerA, 'GET', `/console/crm/parties/${harbour}/timeline`),
    );
    expect(timeline.interactions.map(({ id }) => id)).toEqual([first.id]);
    expect(
      (await send(managerB, 'GET', `/console/crm/parties/${harbour}/timeline`)).statusCode,
    ).toBe(404);
    expect((await send(managerB, 'POST', url, body)).statusCode).toBe(404);
  });

  it('says what an application and its decision were about to a member who may read applications (#732)', async () => {
    const made = await asMigratorIn(tenantA.id, (client) => addReleased(client, tenantA));
    const gone = randomUUID();
    await asMigratorIn(tenantA.id, async (client) => {
      const item = (change: Record<string, unknown>) =>
        insertRow(client, 'crm.interaction', eventRow(tenantA, made.parts.organisation, change));
      await item({ occurred_at: '2026-11-02T10:00:00Z', source_entity_id: made.application });
      await item({
        kind: 'decision_released',
        occurred_at: '2026-11-03T10:00:00Z',
        source_entity_type: 'grants.decision',
        source_entity_id: made.decision,
      });
      // One whose application is no longer there.
      await item({ occurred_at: '2026-11-01T10:00:00Z', source_entity_id: gone });
    });
    const url = `/console/crm/parties/${made.parts.organisation}/timeline`;
    type Page = { interactions: { kind: string; about: unknown }[] };
    const about = { applicationId: made.application, title: 'Community Spaces Fund, Spring 2027' };

    await switchModule(tenantA, 'grants');
    const told = await answer<Page>(send(managerA, 'GET', url));
    expect(told.interactions.map(({ kind, about }) => ({ kind, about }))).toEqual([
      { kind: 'decision_released', about: { ...about, outcome: 'accepted' } },
      { kind: 'application_submitted', about: { ...about, outcome: null } },
      { kind: 'application_submitted', about: null },
    ]);

    // A member who may not read applications is told only that it happened.
    const coordinator = await addMember(tenantA, 'console', 'volunteer_coordinator');
    const untold = await answer<Page>(send(coordinator, 'GET', url));
    expect(untold.interactions.map(({ about }) => about)).toEqual([null, null, null]);

    // And nobody is told while Grants is switched off.
    await switchModule(tenantA, 'grants', false);
    const off = await answer<Page>(send(managerA, 'GET', url));
    expect(off.interactions.map(({ about }) => about)).toEqual([null, null, null]);
  });
});

describe('adding a record by hand', () => {
  const organisation = (name: string) => ({
    kind: 'organisation',
    input: {
      name,
      legalForm: 'registered_charity',
      identifiers: [],
      registeredAddress: {
        line1: '4 Quay Street',
        town: 'Hollinsea',
        postcode: 'HS1 2AB',
        countryCode: 'GB',
      },
    },
  });

  it('shows the records like a new one, then adds it once for a repeated key with its audit event', async () => {
    const existing = await org(tenantA, 'Harbourside Rowing Club');
    await org(tenantB, 'Harbourside Rowing Club');

    const similar = await answer<{ similar: { id: string; label: string; signals: string[] }[] }>(
      send(
        managerA,
        'POST',
        '/console/crm/new-records/similar',
        organisation('Harbourside Rowing Club'),
      ),
    );
    expect(similar.similar).toEqual([
      { id: existing, kind: 'organisation', label: 'Harbourside Rowing Club', signals: ['name'] },
    ]);
    expect(await count(tenantA, 'party.organisation')).toBeGreaterThan(0);

    const key = randomUUID();
    const body = organisation('Harbourside Rowing Club Juniors');
    const added = await answer<{ id: string; kind: string }>(
      send(managerA, 'POST', '/console/crm/new-records', body, { key }),
      201,
    );
    const again = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/new-records', body, { key }),
      201,
    );
    expect(again.id).toBe(added.id);
    expect(added.kind).toBe('organisation');
    const created = (await events(tenantA, 'party.organisation.created')).filter(
      (e) => e.entity_id === added.id,
    );
    expect(created).toHaveLength(1);
    await answer(send(managerA, 'GET', `/console/crm/organisations/${added.id}`));
    expect((await send(managerB, 'GET', `/console/crm/organisations/${added.id}`)).statusCode).toBe(
      404,
    );
  });

  it('audits a person among the similar records, and refuses a member who may not change records', async () => {
    const pat = await person(tenantA, {
      given_name: 'Perpetua',
      family_name: 'Quayle',
      email: 'perpetua.quayle@example.test',
    });
    const newPerson = {
      kind: 'person',
      input: { givenName: 'Pet', familyName: 'Quayle', email: 'perpetua.quayle@example.test' },
    };
    const similar = await answer<{ similar: { id: string; label: string }[] }>(
      send(managerA, 'POST', '/console/crm/new-records/similar', newPerson),
    );
    expect(similar.similar).toEqual([
      { id: pat, kind: 'person', label: 'Perpetua Quayle', signals: ['email'] },
    ]);
    expect((await events(tenantA, 'crm.duplicate.viewed')).map((e) => e.entity_id)).toContain(pat);

    expect((await send(reviewerA, 'POST', '/console/crm/new-records', newPerson)).statusCode).toBe(
      403,
    );
    const invalid = await send(managerA, 'POST', '/console/crm/new-records', {
      kind: 'person',
      input: { givenName: 'No', familyName: 'Email' },
    });
    expect(invalid.statusCode).toBe(400);
  });
});

describe('lists', () => {
  it('creates a list, adds and removes members, and replays each repeated key', async () => {
    const harbour = await org(tenantA, 'List Harbour');
    const key = randomUUID();
    const body = { name: `Funders ${randomUUID()}` };

    const list = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/lists', body, { key }),
      201,
    );
    const replayed = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/lists', body, { key }),
      201,
    );
    expect(replayed.id).toBe(list.id);
    expect(await events(tenantA, 'crm.list.created')).toContainEqual(
      expect.objectContaining({ entity_id: list.id }),
    );
    const opened = await answer<{ name: string; members: number; archivedAt: string | null }>(
      send(managerA, 'GET', `/console/crm/lists/${list.id}`),
    );
    expect(opened).toMatchObject({ name: body.name, members: 0, archivedAt: null });
    expect((await send(managerB, 'GET', `/console/crm/lists/${list.id}`)).statusCode).toBe(404);

    const members = `/console/crm/lists/${list.id}/members`;
    const change = { partyIds: [harbour] };
    const addKey = randomUUID();
    expect(await answer(send(managerA, 'POST', members, change, { key: addKey }))).toEqual({
      changed: 1,
      unchanged: 0,
    });
    expect(await answer(send(managerA, 'POST', members, change, { key: addKey }))).toEqual({
      changed: 0,
      unchanged: 1,
    });
    const read = await answer<{ members: { partyId: string }[] }>(send(managerA, 'GET', members));
    expect(read.members.map(({ partyId }) => partyId)).toEqual([harbour]);
    expect(await answer(send(managerA, 'POST', `${members}/removal`, change))).toEqual({
      changed: 1,
      unchanged: 0,
    });
  });

  it('refuses a rename from a copy that is out of date, and its event says what it was called', async () => {
    const name = `Partners ${randomUUID()}`;
    const { id } = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/lists', { name }),
      201,
    );
    const path = `/console/crm/lists/${id}`;
    await expectChecksItsCopy<{ updatedAt: string }>({
      read: () => answer(send(managerA, 'GET', path)),
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) =>
        send(managerA, 'PATCH', path, { name: `${name} ${String(turn)}` }, { openedAt }),
    });
    const { rows } = await asMigratorIn(tenantA.id, (client) =>
      client.query<{ was: string }>(
        `SELECT changes #>> '{crm.list.name,before}' AS was FROM app.audit_event
          WHERE action = 'crm.list.updated' AND entity_id = $1 ORDER BY occurred_at`,
        [id],
      ),
    );
    expect(rows.map(({ was }) => was)).toEqual([name, `${name} 1`]);
  });

  it('keeps a list, and a party, inside the tenant', async () => {
    const list = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/lists', { name: `Private ${randomUUID()}` }),
      201,
    );
    const theirs = await org(tenantB, 'Their Harbour');

    expect((await send(managerB, 'GET', `/console/crm/lists/${list.id}/members`)).statusCode).toBe(
      404,
    );
    expect(
      (
        await send(managerA, 'POST', `/console/crm/lists/${list.id}/members`, {
          partyIds: [theirs],
        })
      ).statusCode,
    ).toBeGreaterThanOrEqual(400);
    const names = await answer<{ lists: { id: string }[] }>(
      send(managerB, 'GET', '/console/crm/lists'),
    );
    expect(names.lists.map(({ id }) => id)).not.toContain(list.id);
  });
});

describe('segments', () => {
  it('saves a segment with its configuration version and audit event, and reads its members', async () => {
    const ada = await person(tenantA, { given_name: 'Seg', family_name: 'Person' });
    const body = {
      name: `People ${randomUUID()}`,
      filters: { [randomUUID()]: { field: 'kind', operator: 'eq', value: 'person' } },
    };
    const key = randomUUID();

    const segment = await answer<{ id: string; version: number }>(
      send(managerA, 'POST', '/console/crm/segments', body, { key }),
      201,
    );
    const replayed = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/segments', body, { key }),
      201,
    );

    expect(replayed.id).toBe(segment.id);
    expect(segment.version).toBe(1);
    const stored = await rowsOf<{ version: number; author_id: string }>(
      tenantA,
      `SELECT version, author_id FROM app.config_version
        WHERE entity_type = 'crm.segment' AND entity_id = $1`,
      [segment.id],
    );
    expect(stored).toEqual([{ version: 1, author_id: managerA.membershipId }]);
    expect(await events(tenantA, 'crm.segment.saved')).toContainEqual(
      expect.objectContaining({ entity_id: segment.id, actor_id: managerA.membershipId }),
    );
    const members = await answer<{ members: { partyId: string }[] }>(
      send(managerA, 'GET', `/console/crm/segments/${segment.id}/members`),
    );
    expect(members.members.map(({ partyId }) => partyId)).toContain(ada);
    expect((await send(managerB, 'GET', `/console/crm/segments/${segment.id}`)).statusCode).toBe(
      404,
    );
  });
});

describe('segments by the funder’s own fields', () => {
  it('offers list and yes-or-no fields with their choices, and finds organisations by them', async () => {
    const tenant = await createTestTenant();
    const manager = await addMember(tenant, 'console', 'programme_manager');
    await switchModule(tenant, 'crm');
    const fields = {
      fields: [
        {
          key: 'region',
          label: 'Region',
          type: 'choice',
          records: ['organisation'],
          classification: 'public',
          options: [
            { key: 'coast', label: 'Coast' },
            { key: 'town', label: 'Town' },
          ],
        },
        {
          key: 'themes',
          label: 'Themes',
          type: 'multi_choice',
          records: ['organisation'],
          classification: 'internal',
          options: [
            { key: 'digital', label: 'Digital' },
            { key: 'arts', label: 'Arts' },
          ],
        },
        {
          key: 'charity',
          label: 'Registered charity',
          type: 'yes_no',
          records: ['organisation'],
          classification: 'internal',
        },
        {
          key: 'notes',
          label: 'Notes',
          type: 'text',
          records: ['organisation'],
          classification: 'internal',
        },
      ],
    };
    const [coast, town, ada] = await asMigratorIn(tenant.id, async (client) => {
      await client.query('UPDATE app.tenant SET custom_fields = $1', [JSON.stringify(fields)]);
      return [
        await addOrganisation(client, tenant, {
          name: 'Coast Trust',
          custom: JSON.stringify({ region: 'coast', themes: ['digital', 'arts'], charity: true }),
        }),
        await addOrganisation(client, tenant, {
          name: 'Town Trust',
          custom: JSON.stringify({ region: 'town', themes: ['arts'], charity: false }),
        }),
        await addPerson(client, tenant, {}),
      ];
    });

    const offered = await answer<{ fields: { key: string; choices: { value: string }[] }[] }>(
      send(manager, 'GET', '/console/crm/own-field-filters'),
    );
    expect(offered.fields.map(({ key }) => key)).toEqual(['region', 'themes', 'charity']);
    expect(offered.fields[2]?.choices.map(({ value }) => value)).toEqual([
      'charity=yes',
      'charity=no',
    ]);

    const members = async (operator: string, value: string) => {
      const segment = await answer<{ id: string }>(
        send(manager, 'POST', '/console/crm/segments', {
          name: `Own ${randomUUID()}`,
          filters: { [randomUUID()]: { field: 'own_field', operator, value } },
        }),
        201,
      );
      const page = await answer<{ members: { partyId: string }[] }>(
        send(manager, 'GET', `/console/crm/segments/${segment.id}/members`),
      );
      return page.members.map(({ partyId }) => partyId).sort();
    };
    expect(await members('eq', 'region=coast')).toEqual([coast]);
    expect(await members('eq', 'themes=arts')).toEqual([coast, town].sort());
    expect(await members('eq', 'charity=no')).toEqual([town]);
    expect(await members('ne', 'region=coast')).toEqual([town]);
    expect(await members('eq', 'region=nowhere')).toEqual([]);
    expect(await members('eq', 'notes=coast')).toEqual([]);
    expect(ada).toBeTruthy();
  });
});

describe('duplicates', () => {
  it('lists a pair in the tenant and never one that spans tenants', async () => {
    const [x, y] = [await org(tenantA, 'Dupewell Trust'), await org(tenantA, 'Dupewell Trust')];
    const other = await org(tenantB, 'Dupewell Trust');

    const found = await answer<{ pairs: { partyId: string; otherPartyId: string }[] }>(
      send(managerA, 'GET', `/console/crm/parties/${x}/duplicates`),
    );
    const ids = found.pairs.flatMap((pair) => [pair.partyId, pair.otherPartyId]);
    expect(ids).toEqual(expect.arrayContaining([x, y]));
    expect(ids).not.toContain(other);
    expect(
      (await send(managerA, 'GET', `/console/crm/parties/${other}/duplicates`)).statusCode,
    ).toBe(404);
    expect((await send(reviewerA, 'GET', `/console/crm/parties/${x}/duplicates`)).statusCode).toBe(
      403,
    );
  });
});

describe('merge', () => {
  /** An open duplicate flag between two parties of the tenant, as migrator. */
  const flag = (tenant: Tenant, member: Member, party: string, other: string) =>
    asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'assure.duplicate_flag', {
        tenant_id: tenant.id,
        id: randomUUID(),
        party_id: party,
        other_party_id: other,
        signal: 'similar_name',
        created_by: member.membershipId,
        updated_by: member.membershipId,
      }),
    );
  const flagsOf = (tenant: Tenant, ids: string[]) =>
    rowsOf<{ id: string; dismiss_reason: string | null; dismissed_by: string | null }>(
      tenant,
      'SELECT id, dismiss_reason, dismissed_by FROM assure.duplicate_flag WHERE id = ANY($1) ORDER BY id',
      [ids],
    );

  it('needs a recent sign-in, previews with a signed token, audits the preview, and confirms a merge that closes assure’s open flags as the member', async () => {
    const [loser, survivor, third] = [
      await org(tenantA, 'Mergewell One'),
      await org(tenantA, 'Mergewell Two'),
      await org(tenantA, 'Mergewell Three'),
    ];
    const flags = [
      await flag(tenantA, managerA, loser, survivor),
      await flag(tenantA, managerA, third, loser),
    ];
    const [otherA, otherB] = [
      await org(tenantB, 'Mergewell Four'),
      await org(tenantB, 'Mergewell Five'),
    ];
    const theirFlag = await flag(tenantB, managerB, otherA, otherB);
    const choice = { loserId: loser, survivorId: survivor, kind: 'organisation' };

    expect((await send(managerA, 'POST', '/console/crm/merges/preview', choice)).statusCode).toBe(
      403,
    );
    const preview = await answer<{
      token: string;
      conflicts: string[];
      counts: Record<string, Record<string, number>>;
    }>(send(managerA, 'POST', '/console/crm/merges/preview', choice, { recent: true }));
    expect(preview.token).toMatch(/^\d+\./);
    expect((await events(tenantA, 'crm.merge.previewed')).map((e) => e.entity_id)).toEqual(
      expect.arrayContaining([loser, survivor]),
    );
    expect(preview.conflicts).toEqual([]);
    expect(preview.counts['assure']).toMatchObject({ 'assure.duplicate_flag': 2 });
    // The preview rehearses the merge and changes nothing.
    expect((await flagsOf(tenantA, flags)).map((row) => row.dismiss_reason)).toEqual([null, null]);
    expect(await count(tenantA, 'crm.merge_record')).toBe(0);

    const record = await answer<{ id: string; counts: Record<string, unknown> }>(
      send(
        managerA,
        'POST',
        '/console/crm/merges',
        { ...choice, token: preview.token },
        { recent: true },
      ),
      201,
    );
    expect(record.counts['assure']).toMatchObject({ 'assure.duplicate_flag': 2 });
    const [stored] = await rowsOf<{ repointed_counts: Record<string, unknown> }>(
      tenantA,
      'SELECT repointed_counts FROM crm.merge_record WHERE loser_id = $1',
      [loser],
    );
    expect(stored?.repointed_counts['assure']).toMatchObject({ 'assure.duplicate_flag': 2 });
    expect(await count(tenantA, 'crm.merge_record')).toBe(1);
    const [merged] = await rowsOf<{ status: string; merged_into: string }>(
      tenantA,
      'SELECT status, merged_into FROM party.party WHERE id = $1',
      [loser],
    );
    expect(merged).toEqual({ status: 'merged', merged_into: survivor });
    const confirmed = (await events(tenantA, 'crm.merge.confirmed')).find(
      (event) => event.entity_id === record.id,
    );
    expect(confirmed?.actor_id).toBe(managerA.membershipId);
    expect(confirmed?.changes['crm.merge_record.repointed_counts']?.after).toContain(
      'assure.duplicate_flag:2',
    );
    expect(await flagsOf(tenantA, flags)).toEqual(
      flags
        .sort()
        .map((id) => ({ id, dismiss_reason: 'merged', dismissed_by: managerA.membershipId })),
    );
    expect(await flagsOf(tenantB, [theirFlag])).toEqual([
      { id: theirFlag, dismiss_reason: null, dismissed_by: null },
    ]);

    // Undoing the merge reopens the flags it closed, and only those.
    const kept = await flag(tenantA, managerA, survivor, third);
    await rowsOf(
      tenantA,
      `UPDATE assure.duplicate_flag SET dismiss_reason = 'merged', dismissed_by = $2, updated_by = $2
        WHERE id = $1`,
      [kept, managerA.membershipId],
    );
    const undone = await answer<{ counts: Record<string, unknown> }>(
      send(managerA, 'POST', `/console/crm/merges/${record.id}/reversal`, undefined, {
        recent: true,
      }),
      201,
    );
    expect(undone.counts['assure']).toMatchObject({ 'assure.duplicate_flag': 2 });
    expect(await flagsOf(tenantA, flags)).toEqual(
      flags.sort().map((id) => ({ id, dismiss_reason: null, dismissed_by: null })),
    );
    // A flag the merge did not close stays as it is.
    expect((await flagsOf(tenantA, [kept]))[0]?.dismiss_reason).toBe('merged');
  });

  it('answers two previews of the same pair asked at the same moment', async () => {
    // The record to merge away sorts after the one kept: a rehearsal locks
    // both in the order of their ids, and the preview's audit rows must take
    // them in that order too, or two previews can each wait on the other.
    const [survivor = '', loser = ''] = [
      await org(tenantA, 'Twiceasked One'),
      await org(tenantA, 'Twiceasked Two'),
    ].sort();
    await flag(tenantA, managerA, loser, survivor);
    const choice = { loserId: loser, survivorId: survivor, kind: 'organisation' };
    const ask = () =>
      send(managerA, 'POST', '/console/crm/merges/preview', choice, { recent: true });
    const answers = await Promise.all([ask(), ask(), ask(), ask(), ask(), ask()]);
    expect(answers.map((response) => response.statusCode)).toEqual(answers.map(() => 200));
    // Every one of them rehearsed the merge, and none made it.
    expect(
      await rowsOf(tenantA, 'SELECT status FROM party.party WHERE id = ANY($1) ORDER BY id', [
        [loser, survivor],
      ]),
    ).toEqual([{ status: 'active' }, { status: 'active' }]);
  });

  it('answers another tenant’s parties as missing', async () => {
    const [mine, theirs] = [await org(tenantA, 'Mine'), await org(tenantB, 'Theirs')];
    const response = await send(
      managerA,
      'POST',
      '/console/crm/merges/preview',
      { loserId: theirs, survivorId: mine, kind: 'organisation' },
      { recent: true },
    );
    expect(response.statusCode).toBe(404);
    expect(await count(tenantB, 'crm.merge_record')).toBe(0);
  });
});

describe('dismissing a duplicate', () => {
  type Pair = { partyId: string; otherPartyId: string };

  /** Every pair the tenant list finds for organisations, page by page. */
  async function tenantPairs(member: Member): Promise<Pair[]> {
    const pairs: Pair[] = [];
    let cursor: string | undefined;
    do {
      const page: { pairs: Pair[]; nextCursor: string | null } = await answer(
        send(member, 'POST', '/console/crm/duplicates/query', { kind: 'organisation', cursor }),
      );
      pairs.push(...page.pairs);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    return pairs;
  }

  const holds = (pairs: Pair[], ids: string[]) =>
    pairs.some((pair) => ids.includes(pair.partyId) && ids.includes(pair.otherPartyId));

  it('hides the pair from both lists, audits it, and answers a repeat with the same dismissal', async () => {
    const ids = [await org(tenantA, 'Dismisswell Trust'), await org(tenantA, 'Dismisswell Trust')];
    expect(holds(await tenantPairs(managerA), ids)).toBe(true);
    const body = { partyId: ids[1], otherPartyId: ids[0], reason: 'different_organisation' };
    const key = randomUUID();

    const first = await answer<{ id: string; partyId: string; otherPartyId: string }>(
      send(managerA, 'POST', '/console/crm/duplicate-dismissals', body, { key }),
      201,
    );
    const replayed = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/duplicate-dismissals', body, { key }),
      201,
    );
    const repeated = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/duplicate-dismissals', body),
      201,
    );

    expect([replayed.id, repeated.id]).toEqual([first.id, first.id]);
    expect([first.partyId, first.otherPartyId]).toEqual([...ids].sort());
    expect(await events(tenantA, 'crm.duplicate.dismissed')).toEqual([
      expect.objectContaining({ entity_id: first.id, actor_id: managerA.membershipId }),
    ]);
    expect(await count(tenantA, 'crm.duplicate_dismissal')).toBe(1);
    const own = await answer<{ pairs: Pair[] }>(
      send(managerA, 'GET', `/console/crm/parties/${ids[0]}/duplicates`),
    );
    expect(holds(own.pairs, ids)).toBe(false);
    expect(holds(await tenantPairs(managerA), ids)).toBe(false);
  });

  it('refuses a reason that does not fit, two kinds of record, and a member without the permission', async () => {
    const [a, b] = [await org(tenantA, 'Fitwell One'), await org(tenantA, 'Fitwell Two')];
    const ada = await person(tenantA, { given_name: 'Fit', family_name: 'Person' });
    const url = '/console/crm/duplicate-dismissals';
    const dismiss = (member: Member, partyId: string, otherPartyId: string, reason: string) =>
      send(member, 'POST', url, { partyId, otherPartyId, reason });

    expect((await dismiss(managerA, a, b, 'different_person')).statusCode).toBe(400);
    expect((await dismiss(managerA, a, ada, 'related_but_separate')).statusCode).toBe(400);
    expect((await dismiss(managerA, a, a, 'duplicate_allowed')).statusCode).toBe(400);
    expect((await dismiss(reviewerA, a, b, 'duplicate_allowed')).statusCode).toBe(403);
    expect(await count(tenantA, 'crm.duplicate_dismissal')).toBe(1);
  });

  it('answers another tenant’s party as missing and writes nothing', async () => {
    const [mine, theirs] = [await org(tenantA, 'Mine Again'), await org(tenantB, 'Theirs Again')];
    const response = await send(managerA, 'POST', '/console/crm/duplicate-dismissals', {
      partyId: mine,
      otherPartyId: theirs,
      reason: 'duplicate_allowed',
    });

    expect(response.statusCode).toBe(404);
    expect(await count(tenantB, 'crm.duplicate_dismissal')).toBe(0);
  });
});

describe('external references', () => {
  const urlOf = (partyId: string) => `/console/crm/parties/${partyId}/external-references`;
  const reference = (externalId: string) => ({
    system: 'twenty',
    externalId,
    url: 'https://crm.example.test/record',
  });

  it('adds, lists and removes a reference, audits each change without the id, and replays a repeated key', async () => {
    const harbour = await org(tenantA, 'Reference Harbour');
    const externalId = `ref-${randomUUID()}`;
    const key = randomUUID();

    const added = await answer<{ id: string; externalId: string; url: string }>(
      send(managerA, 'POST', urlOf(harbour), reference(externalId), { key }),
      201,
    );
    const replayed = await answer<{ id: string }>(
      send(managerA, 'POST', urlOf(harbour), reference(externalId), { key }),
      201,
    );
    expect(replayed.id).toBe(added.id);
    expect(added).toMatchObject({ externalId, url: 'https://crm.example.test/record' });

    const listed = await answer<{ references: { id: string }[] }>(
      send(managerA, 'GET', urlOf(harbour)),
    );
    expect(listed.references.map(({ id }) => id)).toEqual([added.id]);
    const viewed = (await events(tenantA, 'crm.party.viewed')).filter(
      (e) => e.entity_id === harbour,
    );
    expect(viewed.length).toBeGreaterThan(0);
    expect(viewed.at(-1)?.actor_id).toBe(managerA.membershipId);
    expect(JSON.stringify(viewed)).not.toContain(externalId);
    const [event] = (await events(tenantA, 'crm.external_reference.added')).filter(
      (e) => e.entity_id === added.id,
    );
    expect(event?.actor_id).toBe(managerA.membershipId);
    expect(JSON.stringify(event?.changes)).not.toContain(externalId);

    expect((await send(managerA, 'DELETE', `${urlOf(harbour)}/${added.id}`)).statusCode).toBe(204);
    expect(
      (await events(tenantA, 'crm.external_reference.removed')).map((e) => e.entity_id),
    ).toEqual([added.id]);
    expect(
      (await answer<{ references: unknown[] }>(send(managerA, 'GET', urlOf(harbour)))).references,
    ).toEqual([]);
  });

  /** A made-up ORCID iD with a correct check digit, new on every run. */
  function orcid(): string {
    const digits = Array.from({ length: 15 }, () => String(Math.floor(Math.random() * 10))).join(
      '',
    );
    let total = 0;
    for (const digit of digits) total = (total + Number(digit)) * 2;
    const result = (12 - (total % 11)) % 11;
    return `${digits}${result === 10 ? 'X' : String(result)}`.replace(/(.{4})(?=.)/g, '$1-');
  }

  it('keeps a person’s ORCID iD with its orcid.org address and finds them by it', async () => {
    const ada = await person(tenantA, { given_name: 'Ada', family_name: `Orcid ${randomUUID()}` });
    const id = orcid();
    const added = await answer<{ externalId: string; url: string }>(
      send(managerA, 'POST', urlOf(ada), {
        system: 'orcid',
        externalId: `https://orcid.org/${id}`,
      }),
      201,
    );
    expect(added).toMatchObject({ externalId: id, url: `https://orcid.org/${id}` });

    const found = await answer<{ results: { id: string }[] }>(
      send(managerA, 'POST', '/console/crm/search', { term: id }),
    );
    expect(found.results.map((hit) => hit.id)).toEqual([ada]);
    const elsewhere = await answer<{ results: unknown[] }>(
      send(managerB, 'POST', '/console/crm/search', { term: id }),
    );
    expect(elsewhere.results).toEqual([]);

    const harbour = await org(tenantA, 'Orcid Harbour');
    const onOrganisation = await send(managerA, 'POST', urlOf(harbour), {
      system: 'orcid',
      externalId: orcid(),
    });
    expect(onOrganisation.statusCode).toBe(400);
  });

  it('refuses a second reference to the same system and id, and an address that is not https', async () => {
    const harbour = await org(tenantA, 'Twice Harbour');
    const externalId = `twice-${randomUUID()}`;
    await answer(send(managerA, 'POST', urlOf(harbour), reference(externalId)), 201);

    expect((await send(managerA, 'POST', urlOf(harbour), reference(externalId))).statusCode).toBe(
      409,
    );
    expect(
      (
        await send(managerA, 'POST', urlOf(harbour), {
          ...reference(`plain-${randomUUID()}`),
          url: 'http://crm.example.test/record',
        })
      ).statusCode,
    ).toBe(400);
  });

  it('refuses a member without the permission', async () => {
    const harbour = await org(tenantA, 'Closed Harbour');

    expect((await send(reviewerA, 'GET', urlOf(harbour))).statusCode).toBe(403);
    expect(
      (await send(reviewerA, 'POST', urlOf(harbour), reference(`no-${randomUUID()}`))).statusCode,
    ).toBe(403);
  });

  it('keeps references inside the tenant', async () => {
    const [mine, theirs] = [
      await org(tenantA, 'Mine Harbour'),
      await org(tenantB, 'Their Harbour'),
    ];
    const own = await answer<{ id: string }>(
      send(managerA, 'POST', urlOf(mine), reference(`mine-${randomUUID()}`)),
      201,
    );

    expect((await send(managerA, 'GET', urlOf(theirs))).statusCode).toBe(404);
    expect(
      (await send(managerA, 'POST', urlOf(theirs), reference(`x-${randomUUID()}`))).statusCode,
    ).toBe(404);
    expect((await send(managerB, 'GET', urlOf(mine))).statusCode).toBe(404);
    expect((await send(managerB, 'DELETE', `${urlOf(theirs)}/${own.id}`)).statusCode).toBe(404);
    expect((await send(managerB, 'DELETE', `${urlOf(mine)}/${own.id}`)).statusCode).toBe(404);
    expect(await count(tenantB, 'crm.external_reference')).toBe(0);
    expect(await count(tenantA, 'crm.external_reference')).toBeGreaterThanOrEqual(1);
  });
});

describe('relationships', () => {
  type Link = {
    id: string;
    kind: string;
    side: 'from' | 'to';
    other: { id: string; name: string | null };
    endsOn: string | null;
    current: boolean;
  };
  const linksOf = (party: string) => `/console/crm/parties/${party}/relationships`;
  const list = async (member: Member, party: string) =>
    (await answer<{ relationships: Link[] }>(send(member, 'GET', linksOf(party)))).relationships;

  it('records a trustee on both records, keeps one open link, and ends it with dates', async () => {
    const [trust, ada] = [await org(tenantA, 'Linked Trust'), await person(tenantA)];
    const made = await answer<Link>(
      send(managerA, 'POST', linksOf(ada), {
        kind: 'trustee',
        organisationId: trust,
        startsOn: '2022-04-01',
      }),
      201,
    );
    expect(made).toMatchObject({ kind: 'trustee', side: 'from', current: true });
    const trustees = await answer<{ id: string }>(
      send(managerA, 'POST', '/console/crm/segments', {
        name: `Trustees ${randomUUID()}`,
        filters: { [randomUUID()]: { field: 'relationship', operator: 'has', value: 'trustee' } },
      }),
      201,
    );
    const found = await answer<{ members: { partyId: string }[] }>(
      send(managerA, 'GET', `/console/crm/segments/${trustees.id}/members`),
    );
    expect(found.members.map(({ partyId }) => partyId)).toEqual(
      expect.arrayContaining([ada, trust]),
    );
    expect(made.other).toMatchObject({ id: trust, name: 'Linked Trust' });
    expect((await list(managerA, trust)).map((link) => [link.id, link.side])).toEqual([
      [made.id, 'to'],
    ]);
    expect(
      (await send(managerA, 'POST', linksOf(ada), { kind: 'trustee', organisationId: trust }))
        .statusCode,
    ).toBe(409);
    // A trustee is a person, never an organisation.
    expect(
      (
        await send(managerA, 'POST', linksOf(trust), {
          kind: 'trustee',
          organisationId: await org(tenantA, 'Other Trust'),
        })
      ).statusCode,
    ).toBe(400);

    const ended = await answer<Link>(
      send(managerA, 'PUT', `${linksOf(ada)}/${made.id}/dates`, {
        startsOn: '2022-04-01',
        endsOn: '2024-03-31',
      }),
    );
    expect(ended).toMatchObject({ endsOn: '2024-03-31', current: false });
    expect(
      (
        await send(managerA, 'PUT', `${linksOf(ada)}/${made.id}/dates`, {
          startsOn: '2024-04-01',
          endsOn: '2024-03-31',
        })
      ).statusCode,
    ).toBe(400);
    expect(await events(tenantA, 'crm.relationship.added')).toContainEqual(
      expect.objectContaining({ entity_id: made.id }),
    );
    expect(await events(tenantA, 'crm.relationship.dates_changed')).toContainEqual(
      expect.objectContaining({ entity_id: made.id }),
    );
  });

  it("adds a funder's own kind, refuses its name twice, and keeps links inside the tenant", async () => {
    const label = `Founding member ${randomUUID().slice(0, 8)}`;
    const kind = await answer<{ id: string; shipped: boolean }>(
      send(managerA, 'POST', '/console/crm/relationship-kinds', { label, from: 'any' }),
      201,
    );
    expect(kind.shipped).toBe(false);
    expect(
      (
        await send(managerA, 'POST', '/console/crm/relationship-kinds', {
          label: label.toUpperCase(),
          from: 'any',
        })
      ).statusCode,
    ).toBe(409);
    const kinds = await answer<{ kinds: { id: string }[] }>(
      send(managerA, 'GET', '/console/crm/relationship-kinds'),
    );
    expect(kinds.kinds.map((row) => row.id)).toEqual(expect.arrayContaining(['trustee', kind.id]));
    expect(
      (
        await answer<{ kinds: { id: string }[] }>(
          send(managerB, 'GET', '/console/crm/relationship-kinds'),
        )
      ).kinds.map((row) => row.id),
    ).not.toContain(kind.id);

    const [network, member, theirs] = [
      await org(tenantA, 'Linked Network'),
      await org(tenantA, 'Linked Member'),
      await org(tenantB, 'Their Network'),
    ];
    await answer(
      send(managerA, 'POST', linksOf(member), { kind: kind.id, organisationId: network }),
      201,
    );
    expect(
      (await send(managerA, 'POST', linksOf(member), { kind: 'partner', organisationId: theirs }))
        .statusCode,
    ).toBe(404);
    expect((await send(managerB, 'GET', linksOf(member))).statusCode).toBe(404);
    expect(
      (await send(managerB, 'POST', linksOf(theirs), { kind: kind.id, organisationId: theirs }))
        .statusCode,
    ).not.toBe(201);
    expect(await count(tenantB, 'crm.relationship')).toBe(0);
    expect(
      (await send(reviewerA, 'POST', linksOf(member), { kind: 'partner', organisationId: network }))
        .statusCode,
    ).toBe(403);
  });
});
