// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures that come back from a funder's warehouse (ADR 0130), through the
// whole API and the worker's read against the test database. A scratch schema
// of the test database, as the migrator, stands in for the funder's own
// warehouse, with tables its analysts might leave there. Figures reach the
// organisation, the application, the grants register and a CRM segment;
// nothing staff typed changes; what cannot be used is counted; an empty or
// foreign table leaves the figures as they were; and archiving takes them
// away.

import { randomUUID } from 'node:crypto';

import { asWarehouseReader, withTenant } from '@pixel-scientists/db';
import { connectOutside } from '@pixel-scientists/db/outside';
import type { CustomFieldValues } from '@pixel-scientists/domain/platform';
import type {
  SourceRead,
  WarehouseFeed,
  WarehouseSource,
} from '@pixel-scientists/domain/warehouse';
import { applicationsForFigures, grantsWarehouse } from '@pixel-scientists/grants/server';
import { organisationsForFigures, partyWarehouse } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../../../packages/db/src/tenant-context.ts';
import { connectionSettings } from '../../../../../../packages/db/test/connect.ts';
import { complete } from '../../../../test/applications-api.ts';
import { accepted, startDecisionsApi, type DecisionsApi } from '../../../../test/decisions-api.ts';
import { switchModule } from '../../../../test/modules-on.ts';
import { answer, type Problem } from '../../../../test/programme-api.ts';
import { events } from '../../../../test/settings-api.ts';
import type { AuditEvent } from '../../../audit/writer.ts';
import { loadModuleSettings } from '../../../config.ts';
import { feedKeys } from '../feeds/seal.ts';
import { readSource, scheduleReads, type SourceReadDependencies } from './read.ts';

vi.setConfig({ testTimeout: 60_000 });

const SECRET = 'feed-secret-for-tests-only-0123456789';
const settings = loadModuleSettings({
  TPS_WAREHOUSE_SECRET: SECRET,
  TPS_WAREHOUSE_PRIVATE_NETWORK: '1',
  TPS_CRM_PREVIEW_SECRET: 'a-test-secret-that-is-at-least-32-bytes',
});
const migrator = connectionSettings('migrator');
const schema = `figures_${randomUUID().slice(0, 8)}`;

let t: DecisionsApi;
let feed: WarehouseFeed;
/** An awarded application and its organisation, and a second of each, not decided. */
let grant: string;
let grantee: string;
let applied: string;
let applicant: string;

async function warehouse(sql: string): Promise<void> {
  const client = await connectOutside({
    address: migrator.host,
    serverName: undefined,
    port: migrator.port,
    database: migrator.database,
    user: migrator.user,
    password: migrator.password,
    tls: false,
    timeoutMillis: 30_000,
  });
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

const deps: SourceReadDependencies = {
  holders: { organisations: organisationsForFigures, applications: applicationsForFigures },
  keys: settings.warehouse?.secret === undefined ? undefined : feedKeys(settings.warehouse.secret),
  hostingIdentity: false,
  privateNetwork: true,
  fetch: () => Promise.reject(new Error('No HTTP here.')),
  metadataFetch: () => Promise.reject(new Error('No HTTP here.')),
};

const send = (
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  recent: Date | null = new Date(),
) => t.send(t.adminA, method, path, body, 'console', recent);

const audited: AuditEvent[] = [];
/** Runs the source's waiting read as the worker's job does, and answers how it went. */
async function work(source: WarehouseSource): Promise<SourceRead> {
  const waiting = await lastRead(source);
  expect(waiting.status).toBe('waiting');
  await withTenant(t.worker, trustedTenantId(t.tenantA.id), (trx) =>
    readSource(trx, deps, waiting.id, (event) => {
      audited.push(event);
      return Promise.resolve();
    }),
  );
  return lastRead(source);
}

async function lastRead(source: WarehouseSource): Promise<SourceRead> {
  const { reads } = await answer<{ reads: SourceRead[] }>(
    send('GET', `/console/warehouse/sources/${source.id}/reads`),
  );
  const [read] = reads;
  if (read === undefined) throw new Error('The source has no reads.');
  return read;
}

async function readAgain(source: WarehouseSource): Promise<SourceRead> {
  await answer(send('POST', `/console/warehouse/sources/${source.id}/reads`), 202);
  return work(source);
}

const scan = (now: Date) =>
  withTenant(t.worker, trustedTenantId(t.tenantA.id), (trx) => scheduleReads(trx, now));

const fieldsOf = (path: string) => answer<CustomFieldValues>(t.send(t.managerA, 'GET', path));
const shown = async (path: string) =>
  (await fieldsOf(path)).figures.map(({ about, source, asOf, figures }) => ({
    about,
    source,
    asOf,
    figures: Object.fromEntries(
      figures.map(({ field, value, tone }) => [field.key, tone === null ? value : [value, tone]]),
    ),
  }));

const risk = (table: string, over: object = {}) => ({
  name: 'Risk model',
  feedId: feed.id,
  record: 'organisation',
  table,
  idColumn: 'organisation_id',
  dateColumn: 'as_of',
  schedule: 'daily',
  figures: [
    {
      column: 'band',
      label: 'Risk band',
      help: 'From our 2026 model',
      type: 'select',
      options: [
        { label: 'High', tone: 'red' },
        { label: 'Low', tone: 'green' },
      ],
    },
    { column: 'decile', label: 'Deprivation decile', help: '', type: 'number', options: [] },
    { column: 'forecast', label: 'Forecast spend', help: '', type: 'money', options: [] },
  ],
  ...over,
});

/** The body of a change: a source keeps its feed and what its rows are about. */
const changeOf = (table: string, over: object) =>
  Object.fromEntries(
    Object.entries(risk(table, over)).filter(([key]) => key !== 'feedId' && key !== 'record'),
  );

beforeAll(async () => {
  t = await startDecisionsApi('41493', () => ({ settings }));
  await switchModule(t.tenantA, 'crm');
  const round = await t.reviewRound();
  grant = await t.submission(round);
  await t.recorded(grant, accepted());
  applied = await t.submission(round, t.ben);
  const rows = await t.rows<{ id: string; organisation_id: string }>(
    'SELECT id, organisation_id FROM grants.application WHERE id = ANY($1)',
    [[grant, applied]],
  );
  grantee = rows.find(({ id }) => id === grant)?.organisation_id ?? '';
  applicant = rows.find(({ id }) => id === applied)?.organisation_id ?? '';
  await warehouse(`
    CREATE SCHEMA "${schema}";
    CREATE TABLE "${schema}".organisation_risk (
      organisation_id text, as_of date, band text, decile float8, forecast numeric);
  `);
  feed = await answer<WarehouseFeed>(
    send('POST', '/console/warehouse/feeds', {
      name: 'Finance warehouse',
      kind: 'postgres',
      target: {
        host: migrator.host,
        port: migrator.port,
        database: migrator.database,
        schema,
        user: 'migrator',
        tls: false,
      },
      credential: { kind: 'password', password: migrator.password },
      schedule: 'paused',
    }),
    201,
  );
}, 120_000);

afterAll(async () => {
  await warehouse(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  // No worker runs here, so the jobs the API queued are taken away again.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'platform.warehouse_read'");
  await t.close();
});

describe('figures from the warehouse', () => {
  let source: WarehouseSource;

  it('are set up by an administrator who has just signed in, and by nobody else', async () => {
    const body = risk('organisation_risk');
    expect((await send('POST', '/console/warehouse/sources', body, null)).statusCode).toBe(403);
    expect((await t.send(t.managerA, 'GET', '/console/warehouse/sources')).statusCode).toBe(403);
    source = await answer<WarehouseSource>(send('POST', '/console/warehouse/sources', body), 201);
    expect(source.figures.map(({ key, options }) => [key, options.map((o) => o.key)])).toEqual([
      ['wh_band', ['c_high', 'c_low']],
      ['wh_decile', []],
      ['wh_forecast', []],
    ]);
    expect(source.lastRead).toMatchObject({ status: 'waiting', reason: 'changed' });
    expect(await events(t.tenantA, 'platform.warehouse_source.created')).toHaveLength(1);
    const [job] = await t.rows<{ data: { read: string } }>(
      `SELECT data FROM pgboss.job
        WHERE name = 'platform.warehouse_read' AND data->>'tenantId' = $1`,
      [t.tenantA.id],
    );
    expect(job?.data.read).toBe(source.lastRead?.id);
  });

  it('keep nothing from a table that is empty, or is about nobody here', async () => {
    expect(await work(source)).toMatchObject({ status: 'failed', problem: 'empty' });
    await warehouse(
      `INSERT INTO "${schema}".organisation_risk VALUES ('${randomUUID()}', NULL, 'High', 1, 2)`,
    );
    expect(await readAgain(source)).toMatchObject({ status: 'failed', problem: 'no_match' });
  });

  it('show on the organisation and its grant, and count what could not be used', async () => {
    await warehouse(`
      INSERT INTO "${schema}".organisation_risk VALUES
        ('${grantee.toUpperCase()}', '2026-12-28', 'HIGH', 2, 1200.505),
        ('${applicant}', NULL, 'Medium', 0.1::float8 + 0.2::float8, NULL),
        ('not an id', NULL, NULL, NULL, NULL)`);
    const read = await readAgain(source);
    expect(read).toMatchObject({
      status: 'succeeded',
      found: {
        rows: 4,
        records: 2,
        changed: 2,
        leftOut: { unknown: 2, person: 0, repeated: 0, dates: 0, values: { wh_band: 1 } },
      },
    });
    expect(audited.at(-1)).toMatchObject({
      action: 'platform.warehouse_source.figures_changed',
      entityId: source.id,
    });
    const expected = {
      about: 'organisation',
      source: 'Risk model',
      asOf: '2026-12-28',
      figures: { wh_band: ['c_high', 'red'], wh_decile: 2, wh_forecast: 120_051 },
    };
    expect(await shown(`/console/organisations/${grantee}/fields`)).toEqual([expected]);
    expect(await shown(`/console/submissions/${grant}/fields`)).toEqual([expected]);
    expect(await shown(`/console/organisations/${applicant}/fields`)).toEqual([
      { ...expected, asOf: null, figures: { wh_decile: 0.3 } },
    ]);
    // Another funder's staff see none of it, by any address.
    expect(
      (await t.send(t.managerB, 'GET', `/console/organisations/${grantee}/fields`)).statusCode,
    ).toBe(404);
  });

  it('filter the grants register, beside the funder’s own fields', async () => {
    type Register = {
      fields: unknown[];
      figures: { key: string }[];
      grants: { id: string; custom: Record<string, unknown> }[];
    };
    const register = (query: string) =>
      answer<Register>(t.send(t.managerA, 'GET', `/console/grants?${query}`));
    const high = await register('field=wh_band&value=c_high');
    expect(high.fields).toEqual([]);
    expect(high.figures.map(({ key }) => key)).toEqual(['wh_band', 'wh_decile', 'wh_forecast']);
    expect(high.grants).toMatchObject([
      { id: grant, custom: { wh_band: 'c_high', wh_decile: 2, wh_forecast: 120_051 } },
    ]);
    expect((await register('field=wh_band&value=c_low')).grants).toEqual([]);
  });

  it('go out again in the funder’s own reports and warehouse, as what Fairfold was showing', async () => {
    const calendar = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };
    const [organisationFields, grantFields] = await withTenant(
      t.worker,
      trustedTenantId(t.tenantA.id),
      (trx) =>
        asWarehouseReader(trx, async (reader) => [
          await partyWarehouse.tables.organisation_field(reader, calendar),
          await grantsWarehouse.tables.grants_application_field(reader, calendar),
        ]),
    );
    expect(organisationFields.filter((row) => Object.values(row).includes(grantee))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'wh_band' }),
        expect.objectContaining({ field: 'wh_decile' }),
        expect.objectContaining({ field: 'wh_forecast' }),
      ]),
    );
    // These are about organisations, so no application has any of its own.
    expect(JSON.stringify(grantFields)).not.toContain('wh_');
  });

  it('make a CRM segment', async () => {
    const offered = await answer<{ fields: { key: string }[] }>(
      t.send(t.managerA, 'GET', '/console/crm/own-field-filters'),
    );
    expect(offered.fields.map(({ key }) => key)).toEqual(['wh_band']);
    const members = async (operator: string) => {
      const segment = await answer<{ id: string }>(
        t.send(t.managerA, 'POST', '/console/crm/segments', {
          name: `Risk ${operator}`,
          filters: { [randomUUID()]: { field: 'own_field', operator, value: 'wh_band=c_high' } },
        }),
        201,
      );
      const page = await answer<{ members: { partyId: string }[] }>(
        t.send(t.managerA, 'GET', `/console/crm/segments/${segment.id}/members`),
      );
      return page.members.map(({ partyId }) => partyId);
    };
    expect(await members('eq')).toEqual([grantee]);
    const others = await members('ne');
    expect(others).toContain(applicant);
    expect(others).not.toContain(grantee);
  });

  it('changes nothing, and says so, when the table says the same again', async () => {
    const before = audited.length;
    expect(await readAgain(source)).toMatchObject({ found: { records: 2, changed: 0 } });
    expect(audited).toHaveLength(before);
  });

  it('never touches what staff typed, whose keys stay apart', async () => {
    const own = {
      key: 'region',
      label: 'Region',
      help: '',
      type: 'text',
      records: ['organisation'],
      classification: 'internal',
      options: [],
    };
    const clash = await send('PUT', '/console/settings/custom-fields', {
      fields: [{ ...own, key: 'wh_band' }],
    });
    expect(clash.statusCode).toBe(409);
    expect(clash.json<Problem>().detail).toMatch(/Give Region another key/);
    await answer(send('PUT', '/console/settings/custom-fields', { fields: [own] }));
    const path = `/console/organisations/${grantee}/fields`;
    await answer(t.send(t.managerA, 'PUT', path, { values: { region: 'Coast' } }));
    await readAgain(source);
    const fields = await fieldsOf(path);
    expect(fields.values).toEqual({ region: 'Coast' });
    expect(fields.fields.map(({ key }) => key)).toEqual(['region']);
    // A figure cannot be typed over through the record's own fields.
    const typed = await t.send(t.managerA, 'PUT', path, { values: { wh_decile: 9 } });
    expect(typed.statusCode).toBe(400);
  });

  it('leave a record two rows are about, and one whose row has gone, without figures', async () => {
    await warehouse(`
      DELETE FROM "${schema}".organisation_risk WHERE organisation_id = '${applicant}';
      INSERT INTO "${schema}".organisation_risk VALUES ('${grantee}', NULL, 'Low', 9, 1)`);
    expect(await readAgain(source)).toMatchObject({
      status: 'succeeded',
      found: { records: 0, changed: 2, leftOut: { repeated: 1 } },
    });
    expect(await shown(`/console/organisations/${grantee}/fields`)).toEqual([]);
    expect(await shown(`/console/organisations/${applicant}/fields`)).toEqual([]);
    await warehouse(`DELETE FROM "${schema}".organisation_risk WHERE band = 'Low'`);
    await readAgain(source);
  });

  it('keep their keys when a figure is renamed, and read again at once', async () => {
    const [band, ...others] = risk('organisation_risk').figures;
    const change = changeOf('organisation_risk', {
      name: 'Risk model, 2027',
      figures: [
        {
          ...band,
          label: 'Risk',
          options: [
            { label: 'Medium', tone: 'amber' },
            { label: 'high', tone: 'red' },
          ],
        },
        ...others.slice(1),
      ],
    });
    source = await answer<WarehouseSource>(
      send('PUT', `/console/warehouse/sources/${source.id}`, change),
    );
    expect(source.figures.map(({ key, label }) => [key, label])).toEqual([
      ['wh_band', 'Risk'],
      ['wh_forecast', 'Forecast spend'],
    ]);
    expect(source.figures[0]?.options.map(({ key }) => key)).toEqual(['c_medium', 'c_high']);
    expect(await work(source)).toMatchObject({ status: 'succeeded', found: { changed: 1 } });
    expect((await shown(`/console/organisations/${grantee}/fields`))[0]?.figures).toEqual({
      wh_band: ['c_high', 'red'],
      wh_forecast: 120_051,
    });
    // A second source with the same column gets a key of its own.
    const second = await answer<WarehouseSource>(
      send('POST', '/console/warehouse/sources', risk('missing_table', { name: 'Second' })),
      201,
    );
    expect(second.figures[0]?.key).toBe('wh_band_2');
    expect(await work(second)).toMatchObject({ status: 'failed', problem: 'no_table' });
    await answer(
      send('PUT', `/console/warehouse/sources/${second.id}`, {
        ...change,
        name: 'Second',
        dateColumn: 'no_such_column',
      }),
    );
    expect(await work(second)).toMatchObject({ status: 'failed', problem: 'no_column' });
    await answer(send('POST', `/console/warehouse/sources/${second.id}/archive`));
  });

  it('come back for an application, but never one a person made for themselves', async () => {
    const { round } = await t.openRound();
    await answer(
      t.send(t.managerA, 'PUT', `/console/rounds/${round.id}/entry`, {
        access: 'open',
        interestRoundId: null,
        reapplyAfterMonths: null,
        applicants: 'individuals',
        host: 'none',
      }),
    );
    const draft = await answer<{ id: string }>(
      t.send(t.ann, 'POST', t.startPath(round.id), {}),
      201,
    );
    await answer(t.submit(t.ann, await t.saved(t.ann, draft as never, complete)));
    await warehouse(`
      CREATE VIEW "${schema}".application_forecast AS
        SELECT unnest(ARRAY['${grant}', '${draft.id}']::uuid[]) AS application_id, true AS at_risk`);
    const forecast = await answer<WarehouseSource>(
      send('POST', '/console/warehouse/sources', {
        name: 'Forecast',
        feedId: feed.id,
        record: 'grant',
        table: 'application_forecast',
        idColumn: 'application_id',
        dateColumn: null,
        schedule: 'paused',
        figures: [{ column: 'at_risk', label: 'At risk', help: '', type: 'yes_no', options: [] }],
      }),
      201,
    );
    expect(await work(forecast)).toMatchObject({
      status: 'succeeded',
      found: { rows: 2, records: 1, leftOut: { person: 1 } },
    });
    const groups = await shown(`/console/submissions/${grant}/fields`);
    expect(groups.map(({ about }) => about)).toEqual(['grant', 'organisation']);
    expect(groups[0]?.figures).toEqual({ wh_at_risk: true });
    expect(await shown(`/console/submissions/${draft.id}/fields`)).toEqual([]);
    const yes = await answer<{ grants: { id: string }[] }>(
      t.send(t.managerA, 'GET', '/console/grants?field=wh_at_risk&value=yes'),
    );
    expect(yes.grants.map(({ id }) => id)).toEqual([grant]);
  });

  it('are read on schedule, once, an hour after a read that failed, and never when paused', async () => {
    const hours = (n: number) => new Date(Date.now() + n * 3_600_000);
    // The database stamps a read with its own clock, so moving the scan's moves this too.
    const askedAt = (read: string | undefined, at: Date) =>
      t.rows('UPDATE app.warehouse_read SET requested_at = $2 WHERE id = $1', [read, at]);
    expect(await scan(hours(2))).toEqual([]);
    const due = await scan(hours(25));
    expect(due).toHaveLength(1);
    await askedAt(due[0], hours(25));
    expect(await scan(hours(25.5))).toEqual([]);
    await t.rows(
      `UPDATE app.warehouse_read SET status = 'failed', finished_at = now(), problem = 'empty'
        WHERE id = $1`,
      [due[0]],
    );
    expect(await scan(hours(25.5))).toEqual([]);
    const again = await scan(hours(26.5));
    expect(again).toHaveLength(1);
    // Nothing works that read, so after a while the scan gives up on it.
    await askedAt(again[0], hours(26.5));
    expect(await scan(hours(50))).toHaveLength(1);
    const [lost] = await t.rows('SELECT status, problem FROM app.warehouse_read WHERE id = $1', [
      again[0],
    ]);
    expect(lost).toEqual({ status: 'failed', problem: 'internal' });
  });

  it('go from every record when their feed is archived', async () => {
    await answer(send('POST', `/console/warehouse/feeds/${feed.id}/archive`));
    const { sources } = await answer<{ sources: WarehouseSource[] }>(
      send('GET', '/console/warehouse/sources'),
    );
    expect(sources.every(({ archived }) => archived)).toBe(true);
    expect(await shown(`/console/submissions/${grant}/fields`)).toEqual([]);
    const refused = await send('POST', `/console/warehouse/sources/${source.id}/reads`);
    expect(refused.statusCode).toBe(409);
    expect(await events(t.tenantA, 'platform.warehouse_source.archived')).toHaveLength(3);
  });
});
