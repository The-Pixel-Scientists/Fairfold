// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The wording routes through the whole API against the test database, as
// app_api: who may use them, what is stored, the configuration versions and
// the audit log, for two tenants.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import {
  addMember,
  events,
  ok,
  startSettingsApi,
  versions,
  type Member,
  type SettingsApi,
} from '../../../test/settings-api.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

let app: SettingsApi;
let tenantA: TestTenant;
let tenantB: TestTenant;
let adminA: Member;
let managerA: Member;
let adminB: Member;

beforeAll(async () => {
  app = await startSettingsApi('41008');
  [tenantA, tenantB] = await Promise.all([createTestTenant(), createTestTenant()]);
  adminA = await addMember(tenantA, 'console', 'tenant_admin');
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  adminB = await addMember(tenantB, 'console', 'tenant_admin');
}, 60_000);

afterAll(async () => {
  await app.close();
});

const call = (...args: Parameters<SettingsApi['call']>) => app.call(...args);

const own = {
  words: [
    { key: 'status.awarded', text: 'Funded' },
    { key: 'role.programme_manager', text: '  Grants officer ' },
  ],
  defaultStages: ['Sift', 'Panel', 'Board'],
};

describe('the wording routes', () => {
  it('refuse anyone who cannot change settings', async () => {
    expect((await call(managerA, 'GET', '/wording')).statusCode).toBe(403);
    expect((await call(managerA, 'PUT', '/wording', own)).statusCode).toBe(403);
    expect((await call(undefined, 'GET', '/wording')).statusCode).toBe(401);
  });

  it('start with no words and no stages of the tenant’s own', async () => {
    expect(await ok(call(adminA, 'GET', '/wording'))).toMatchObject({
      words: [],
      defaultStages: [],
    });
  });

  it('save the tenant’s words and stages, with a version and an audit event', async () => {
    const saved = {
      words: [
        { key: 'role.programme_manager', text: 'Grants officer' },
        { key: 'status.awarded', text: 'Funded' },
      ],
      defaultStages: ['Sift', 'Panel', 'Board'],
    };
    expect(await ok(call(adminA, 'PUT', '/wording', own))).toMatchObject(saved);
    expect(await ok(call(adminA, 'GET', '/wording'))).toMatchObject(saved);
    // The other tenant keeps the shipped words.
    expect(await ok(call(adminB, 'GET', '/wording'))).toMatchObject({
      words: [],
      defaultStages: [],
    });

    const [version] = await versions(tenantA, 'platform.tenant');
    expect(version).toMatchObject({
      version: 1,
      author_id: adminA.membershipId,
      entity_id: tenantA.id,
      diff: {
        changes: [
          { field: 'wording', key: 'role.programme_manager', from: null, to: 'Grants officer' },
          { field: 'wording', key: 'status.awarded', from: null, to: 'Funded' },
          { field: 'defaultStages', from: [], to: ['Sift', 'Panel', 'Board'] },
        ],
      },
    });
    const [event] = await events(tenantA, 'platform.tenant.updated');
    expect(event).toMatchObject({
      actor_id: adminA.membershipId,
      entity_id: tenantA.id,
      changes: {
        'app.tenant.wording': {
          before: [],
          after: ['role.programme_manager: Grants officer', 'status.awarded: Funded'],
        },
        'app.tenant.default_stages': { before: [], after: ['Sift', 'Panel', 'Board'] },
      },
    });
  });

  it('write nothing for a save that changes nothing, and put a word left out back to its default', async () => {
    await ok(call(adminA, 'PUT', '/wording', own));
    expect(await versions(tenantA, 'platform.tenant')).toHaveLength(1);

    const fewer = { words: [{ key: 'status.awarded', text: 'Funded' }], defaultStages: [] };
    expect(await ok(call(adminA, 'PUT', '/wording', fewer))).toMatchObject(fewer);
    const all = await versions(tenantA, 'platform.tenant');
    expect(all[1]?.diff.changes).toEqual([
      { field: 'wording', key: 'role.programme_manager', from: 'Grants officer', to: null },
      { field: 'defaultStages', from: ['Sift', 'Panel', 'Board'], to: [] },
    ]);
  });

  it('keep a stored word for a key the catalogue no longer has, without showing it', async () => {
    await asMigratorIn(tenantB.id, (client) =>
      client.query(`UPDATE app.tenant SET wording = '{"role.retired_key": "Gone"}'`),
    );
    expect(await ok(call(adminB, 'GET', '/wording'))).toMatchObject({
      words: [],
      defaultStages: [],
    });
    await ok(
      call(adminB, 'PUT', '/wording', {
        words: [{ key: 'role.reviewer', text: 'Assessor' }],
        defaultStages: [],
      }),
    );
    const { rows } = await asMigratorIn(tenantB.id, (client) =>
      client.query<{ wording: unknown }>('SELECT wording FROM app.tenant'),
    );
    expect(rows[0]?.wording).toEqual({ 'role.retired_key': 'Gone', 'role.reviewer': 'Assessor' });
  });

  it('refuse a key the catalogue does not have, a word of no letters and a stage named twice', async () => {
    for (const body of [
      { words: [{ key: 'role.wizard', text: 'Wizard' }], defaultStages: [] },
      { words: [{ key: 'role.reviewer', text: ' - ' }], defaultStages: [] },
      { words: [], defaultStages: ['Sift', 'sift'] },
    ]) {
      expect((await call(adminA, 'PUT', '/wording', body)).statusCode).toBe(400);
    }
  });
});
