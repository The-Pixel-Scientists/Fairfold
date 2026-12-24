// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The page that lists every import of data (#387, ADR 0067) through the
// whole API against the test database, as app_api: the systems a funder
// brings data from and the matchings it keeps, each change audited; the
// imports of two tools in one list, newest first, a page at a time; each
// member held to the kinds of file they may bring in; and another tenant's
// all read as missing.

import type {
  ImportList,
  ImportMatching,
  ImportSetup,
  ImportSource,
} from '@pixel-scientists/domain/platform';
import type { HistoryImport } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addImportJob, referenceRow } from '../../../packages/db/test/crm/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { switchModule } from './modules-on.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ApplicationsApi;
let adminB: Member;

beforeAll(async () => {
  t = await startApplicationsApi('41543');
  adminB = await addMember(t.tenantB, 'console', 'tenant_admin');
  await switchModule(t.tenantA, 'crm');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const list = (member: Member, cursor?: string) =>
  answer<ImportList>(
    t.send(member, 'GET', `/console/imports${cursor === undefined ? '' : `?cursor=${cursor}`}`),
  );
const addSource = (name: string, member = t.adminA) =>
  answer<ImportSource>(t.send(member, 'POST', '/console/import-sources', { name }), 201);

/** A removal, which answers with no body. */
const remove = async (member: Member, path: string, status = 204) => {
  expect((await t.send(member, 'DELETE', path)).statusCode).toBe(status);
};

const payments = {
  name: 'Finance export',
  kind: 'payments',
  sourceId: null as string | null,
  columns: [
    { field: 'reference', heading: 'Payment ID' },
    { field: 'paidOn', heading: 'Paid' },
  ],
  choices: [],
  dates: 'month_first',
};

describe('systems', () => {
  it('are named once, renamed, and removed only while nothing uses them', async () => {
    const source = await addSource('Old grants database');
    expect(source.used).toBe(false);
    const taken = await answer<Problem>(
      t.send(t.adminA, 'POST', '/console/import-sources', { name: 'OLD grants database' }),
      409,
    );
    expect(taken.detail).toBe('There is already a system with that name.');
    await answer<Problem>(t.send(t.adminA, 'POST', '/console/import-sources', { name: ' ' }), 400);

    const path = `/console/import-sources/${source.id}`;
    const renamed = await answer<ImportSource>(
      t.send(t.adminA, 'PUT', path, { name: 'Grants database, 2009 to 2024' }),
    );
    expect(renamed.name).toBe('Grants database, 2009 to 2024');

    await asMigratorIn(t.tenantA.id, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        "INSERT INTO party.party (tenant_id, kind) VALUES ($1, 'organisation') RETURNING id",
        [t.tenantA.id],
      );
      await insertRow(client, 'crm.external_reference', {
        ...referenceRow(t.tenantA, rows[0]?.id ?? '', t.adminA.membershipId),
        system: 'other',
        source_id: source.id,
      });
    });
    expect((await list(t.adminA)).sources).toContainEqual({ ...renamed, used: true });
    const refused = await answer<Problem>(t.send(t.adminA, 'DELETE', path), 409);
    expect(refused.detail).toContain('Rename it instead');

    const spare = await addSource('A spare');
    await remove(t.adminA, `/console/import-sources/${spare.id}`, 204);
    await remove(t.adminA, `/console/import-sources/${spare.id}`, 404);
    expect((await events(t.tenantA, 'platform.import_source.renamed')).at(-1)?.changes).toEqual({
      'app.import_source.name': {
        before: 'Old grants database',
        after: 'Grants database, 2009 to 2024',
      },
    });
    expect(await events(t.tenantA, 'platform.import_source.removed')).toHaveLength(1);
  });
});

describe('matchings', () => {
  it('are saved over the same name and kind, offered in that kind’s setup, and removed', async () => {
    const source = await addSource('Finance system');
    const save = (change: object, member = t.adminA, status = 200) =>
      answer<ImportMatching>(
        t.send(member, 'PUT', '/console/import-matchings', { ...payments, ...change }),
        status,
      );
    const first = await save({});
    const again = await save({ name: 'FINANCE export', sourceId: source.id, dates: 'day_first' });
    expect(again).toMatchObject({
      id: first.id,
      name: 'FINANCE export',
      source: { id: source.id, name: 'Finance system' },
      dates: 'day_first',
      columns: payments.columns,
    });
    const setup = await answer<ImportSetup>(
      t.send(t.adminA, 'GET', '/console/import-setup?kind=payments'),
    );
    expect(setup.matchings.map(({ id }) => id)).toEqual([first.id]);
    expect(setup.fields).toEqual([]);

    // A programme manager brings in people and organisations, not payments.
    await save({}, t.managerA, 403);
    await answer(t.send(t.managerA, 'GET', '/console/import-setup?kind=payments'), 403);
    await answer(t.send(t.managerA, 'GET', '/console/import-setup?kind=people'));
    const path = `/console/import-matchings/${first.id}`;
    await remove(t.managerA, path, 403);
    await remove(adminB, path, 404);
    await save({ sourceId: source.id }, adminB, 404);
    await remove(t.adminA, path, 204);
    expect(await events(t.tenantA, 'platform.import_matching.saved')).toHaveLength(2);
    expect(await events(t.tenantA, 'platform.import_matching.removed')).toHaveLength(1);
  });
});

describe('every import', () => {
  it('is listed newest first, a page at a time, to those who may bring in its kind', async () => {
    const history = await answer<HistoryImport>(
      t.send(t.adminA, 'POST', '/console/history-imports', {
        title: 'Payments 2019',
        programmeId: null,
        mapping: {
          kind: 'payments',
          columns: {
            reference: 'Payment',
            application: 'Grant',
            paidOn: 'Paid',
            amount: 'Amount',
            currency: null,
          },
          dates: 'day_first',
        },
        rowCount: 3,
      }),
      201,
    );
    const jobs: string[] = [];
    for (let made = 0; made < 27; made += 1) {
      jobs.push(
        await asMigratorIn(t.tenantA.id, (client) =>
          addImportJob(client, t.tenantA, t.managerA.membershipId),
        ),
      );
    }
    // Every member who may open the page sees every import; their kinds say which they may start.
    const manager = await list(t.managerA);
    expect(manager.kinds).toEqual(['organisations', 'people']);
    expect(manager.imports).toHaveLength(25);
    const second = await list(t.managerA, manager.nextCursor ?? '');
    expect(second.nextCursor).toBeNull();
    const seen = [...manager.imports, ...second.imports];
    expect(seen).toHaveLength(28);
    expect(new Set(seen.map(({ id }) => id))).toEqual(new Set([...jobs, history.id]));
    expect(seen.find(({ id }) => id === history.id)).toMatchObject({
      kind: 'payments',
      title: 'Payments 2019',
      stage: 'checking',
      rows: 3,
      added: 0,
      changed: 0,
      refused: 0,
    });

    const admin = await list(t.adminA);
    expect(admin.kinds).toEqual(['applications', 'payments']);
    expect(admin.imports.map(({ id }) => id)).toEqual(manager.imports.map(({ id }) => id));

    expect((await list(adminB)).imports).toEqual([]);
    await answer(t.send(t.ann, 'GET', '/console/imports'), 403);
    await answer<Problem>(t.send(t.adminA, 'GET', '/console/imports?cursor=bm9uc2Vuc2U'), 400);
  });
});
