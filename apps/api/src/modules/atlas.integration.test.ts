// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Funding Map from a made-up published file to every page, against the test
// database: the daily job as app_worker with a stand-in for the internet,
// then the whole API as app_api. Open data has one copy for every workspace,
// so this file loads it for real and withdraws it at the end; nothing else
// in the database tests commits any. Every name is invented.

import { createHash, randomUUID } from 'node:crypto';

import {
  atlasMessages,
  defaultSettings,
  atlasRoutes,
  type Facts,
  type Gap,
  type GapGrid,
  type GapList,
  type GrantList,
  type FunderList,
  type FactsFile,
  type Funder,
  type OpenGrant,
  type OrganisationFunding,
  type OrganisationGrants,
  type Overview,
  type SavedView,
  type SourceList,
  type Stage,
  type Theme,
  type Unplaced,
  type UnplacedList,
} from '@pixel-scientists/atlas/contracts';
import {
  keepOpenGrants,
  openGrantsRefresh,
  readSources,
  type GrantsSource,
  type RefreshOutcome,
} from '@pixel-scientists/atlas/server';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { sheetOf, workbook } from '../../../../modules/atlas/src/server/fixtures/workbook.test.ts';
import { createDatabase } from '../../../../packages/db/src/database.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addReleased } from '../../../../packages/db/test/grants/decision-fixtures.ts';
import { addOrganisation } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { createFileService, loadFileSettings } from '../platform/files/index.ts';

vi.setConfig({ testTimeout: 60_000 });

const settings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};
const auth = testAuth();
const AT = '/console/funding-map';

// The financial year today falls in, as a test tenant's starts in April.
const now = new Date();
const thisYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
const inYear = (back: number, monthAndDay = '06-01') => `${String(thisYear - back)}-${monthAndDay}`;

const harbourlight = [{ id: 'GB-CHC-0000001', name: 'Harbourlight Foundation' }];
const larkspur = [{ id: 'GB-CHC-0000002', name: 'Larkspur Trust' }];
const tideway = { id: 'GB-CHC-0000009', name: 'Tideway Youth Project' };

const youth = {
  id: '360G-made-up-1',
  title: 'Youth club on the quay',
  description: 'Two evenings a week for young people.',
  currency: 'GBP',
  amountAwarded: 8000,
  awardDate: inYear(0),
  fundingOrganization: harbourlight,
  recipientOrganization: [tideway],
  beneficiaryLocation: [{ name: 'Newcastle upon Tyne', geoCode: 'E08000021' }],
};
const grants: object[] = [
  youth,
  {
    ...youth,
    id: '360G-made-up-2',
    title: 'Food bank shelving',
    description: 'Shelving and a second freezer.',
    amountAwarded: 25_000,
    awardDate: inYear(1),
    recipientOrganization: [{ ...tideway, postalCode: 'M1 1AA' }],
    beneficiaryLocation: undefined,
  },
  {
    ...youth,
    id: '360G-made-up-3',
    title: 'A new theatre',
    description: 'Seats, lights and a stage.',
    amountAwarded: 120_000,
    fundingOrganization: larkspur,
    recipientOrganization: [{ name: 'Fernside Café Players' }],
    beneficiaryLocation: [{ name: 'Scotland', geoCode: 'S92000003' }],
  },
  {
    ...youth,
    id: '360G-made-up-4',
    title: 'A bicycle for Perpetua Winterbourne',
    description: 'Perpetua Winterbourne travels to college.',
    amountAwarded: 500,
    fundingOrganization: larkspur,
    recipientOrganization: undefined,
    recipientIndividual: [{ id: 'p1', name: 'Perpetua Winterbourne' }],
    beneficiaryLocation: [{ name: 'Nowhereshire' }],
  },
  {
    ...youth,
    id: '360G-made-up-5',
    title: 'Exchange visit',
    description: 'A visit abroad.',
    amountAwarded: 4000,
    currency: 'EUR',
    fundingOrganization: larkspur,
    beneficiaryLocation: [{ name: 'Wales', geoCode: 'W92000004' }],
  },
  { ...youth, id: '360G-made-up-6', awardDate: undefined },
  { ...youth, id: '360G-made-up-7', amountAwarded: undefined },
];
const json = (list: readonly object[]) => JSON.stringify({ version: '1.4', grants: list });

// The same first grant again under another title, and one of its own.
const csv = [
  'Identifier,Title,Description,Currency,Amount Awarded,Award Date,Recipient Org:Identifier,Recipient Org:Name,Funding Org:Identifier,Funding Org:Name,Beneficiary Location:Name',
  `360G-made-up-1,A second copy,,GBP,8000,${inYear(0)},GB-CHC-0000009,Tideway Youth Project,GB-CHC-0000001,Harbourlight Foundation,North East`,
  `360G-made-up-8,"Swimming, twice a week",Lane hire,GBP,3000,${inYear(0)},GB-CHC-0000010,Brackenfold Swimmers,GB-CHC-0000003,Brackenfold Fund,London`,
  '',
].join('\r\n');

const sources = readSources({
  TPS_OPEN_GRANTS_SOURCES: JSON.stringify([
    {
      key: 'made-up-first',
      title: 'Made-up grants, first',
      url: 'https://first.example.org/grants.json',
      format: 'json',
      licence: 'Made-up open licence',
      licenceUrl: 'https://example.org/licence',
      credit: 'Contains made-up data from the first source.',
    },
    {
      key: 'made-up-second',
      title: 'Made-up grants, second',
      url: 'https://second.example.org/grants.csv',
      format: 'csv',
      licence: 'Made-up attribution licence',
      licenceUrl: 'https://example.org/attribution',
      credit: 'Contains made-up data from the second source.',
    },
  ]),
});

type Answer = (url: URL, headers: Headers) => Response;
const firstFile: Answer = (_, headers) =>
  headers.get('if-none-match') === '"v1"'
    ? new Response(null, { status: 304 })
    : new Response(json(grants), {
        headers: { 'content-type': 'application/json; charset=utf-8', etag: '"v1"' },
      });
const secondFile: Answer = () =>
  new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8' } });

const { host, port, database: name, password } = databaseSettings('app_worker', 2);
const worker = createDatabase<unknown>({
  host,
  port,
  database: name,
  password,
  role: 'app_worker',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

/** The daily job, with these answers from the two hosts. Returns each source's outcome. */
async function refresh(
  change: Partial<Record<'first' | 'second', Answer>> = {},
  options: {
    list?: readonly GrantsSource[];
    bytes?: number;
    /** Fails the job's step of this number, from 1, as the database would. */
    fails?: { step: number; code: string };
  } = {},
): Promise<RefreshOutcome['outcome'][]> {
  const answers = { first: firstFile, second: secondFile, ...change };
  const run = openGrantsRefresh({
    sources: options.list ?? sources,
    hash: () => createHash('sha256'),
    ...(options.bytes === undefined ? {} : { limits: { bytes: options.bytes, ms: 10_000 } }),
    fetcherFor: (pinned) => (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      expect(url.host, 'a request stays on the host its client is pinned to').toBe(pinned.host);
      const answer = url.host.startsWith('first') ? answers.first : answers.second;
      return Promise.resolve(answer(url, new Headers(init?.headers)));
    },
  });
  let step = 0;
  const outcomes = await run((work) => {
    step += 1;
    const { fails } = options;
    return step === fails?.step
      ? Promise.reject(Object.assign(new Error('The database failed.'), { code: fails.code }))
      : worker.transaction().execute(work);
  });
  return outcomes.map(({ outcome }) => outcome);
}

let api: FastifyInstance;
let database: ApiDatabase;
let tenant: TestTenant;
let admin: Member;
let manager: Member;

beforeAll(async () => {
  const { database: databaseConfig } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41137',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(databaseConfig, logger);
  const jobs = await database.startJobs(() => undefined);
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(loadFileSettings(process.env)),
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants, jobs, settings }),
  });
  tenant = await createTestTenant();
  admin = await addMember(tenant, 'console', 'tenant_admin');
  manager = await addMember(tenant, 'console', 'programme_manager');
  await switchModule(tenant, 'atlas');
}, 60_000);

afterAll(async () => {
  await refresh({}, { list: [] });
  await worker.destroy();
  await api.close();
  await database.close();
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

const send = (
  member: Member,
  method: Method,
  path: string,
  body?: object,
  key: string = randomUUID(),
  openedAt?: string,
) =>
  api.inject({
    method,
    url: `/api${path}`,
    headers: {
      ...auth.as({
        app: member.app,
        session: testSession({ app: member.app, userId: member.userId, tenant: member.tenant.id }),
      }),
      ...(method === 'POST' ? { 'idempotency-key': key } : {}),
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
    },
    ...(body === undefined ? {} : { payload: body }),
  });

async function ok<T>(
  method: Method,
  path: string,
  body?: object,
  member: Member = admin,
): Promise<T> {
  const response = await send(member, method, path, body);
  expect([200, 201, 204], `${method} ${path}: ${response.body}`).toContain(response.statusCode);
  return (response.body === '' ? undefined : response.json()) as T;
}

/** When something nobody has saved yet last changed. */
const NEVER = new Date(0).toISOString();

/** Two saves from one copy: the second is refused and changes nothing, then goes through from the new one. */
async function refusesStale<T extends { updatedAt: string }>(
  path: string,
  opened: string,
  [first, second]: readonly [object, object],
  now: () => Promise<T>,
  member: Member = admin,
): Promise<void> {
  const save = (body: object, openedAt: string) =>
    send(member, 'PUT', `${AT}${path}`, body, undefined, openedAt);
  const saved = await save(first, opened);
  expect(saved.statusCode, `${path}: ${saved.body}`).toBe(200);
  const held = await now();
  const refused = await save(second, opened);
  expect(refused.statusCode, `${path}: ${refused.body}`).toBe(409);
  expect(refused.json<{ type: string }>().type).toBe('/problems/record-changed');
  expect(await now()).toEqual(held);
  const again = await save(second, held.updatedAt);
  expect(again.statusCode, `${path}: ${again.body}`).toBe(200);
  expect((await now()).updatedAt).not.toBe(held.updatedAt);
}

const read = <T>(path = '', member?: Member) => ok<T>('GET', `${AT}${path}`, undefined, member);
const facts = (by: string, more = '') => read<Facts>(`/facts?by=${by}${more}`);
const row = (found: Facts, label: string) => found.rows.find((each) => each.label === label);
const themeId = async (called: string) =>
  (await read<{ themes: Theme[] }>('/themes')).themes.find((theme) => theme.name === called)?.id ??
  '';
const funderId = async (called: string) =>
  (await read<FunderList>('/funders')).funders.find((funder) => funder.name === called)?.id ?? '';

const POUNDS = 100;

describe('loading open grants data', () => {
  it('loads each source, counts a grant two sources hold once, and says what it left out', async () => {
    expect(await refresh()).toEqual(['loaded', 'loaded']);
    const { sources: found } = await read<SourceList>('/sources');
    expect(found.map(({ title }) => title)).toEqual([
      'Made-up grants, first',
      'Made-up grants, second',
    ]);
    expect(found[0]).toMatchObject({
      licence: 'Made-up open licence',
      credit: 'Contains made-up data from the first source.',
      lastFailure: null,
      grants: 5,
      leftOut: expect.arrayContaining([
        { reason: 'no_date', grants: 1 },
        { reason: 'no_amount', grants: 1 },
      ]) as unknown,
    });
    const { grants: listed } = await read<GrantList>('/grants');
    expect(listed).toHaveLength(6);
    // The operator's first source wins.
    expect(listed.map(({ title }) => title)).not.toContain('A second copy');
  });

  it('asks only whether a file has changed, and follows a redirect on its own host', async () => {
    const moved: Answer = (url, headers) =>
      url.pathname === '/grants.csv'
        ? new Response(null, { status: 302, headers: { location: '/latest.csv' } })
        : secondFile(url, headers);
    expect(await refresh({ second: moved })).toEqual(['unchanged', 'loaded']);
  });

  const fails: [string, Answer, string][] = [
    ['a server that is down', () => new Response('no', { status: 503 }), 'unavailable'],
    [
      'a server nobody can reach',
      () => {
        throw new TypeError('fetch failed');
      },
      'unavailable',
    ],
    [
      'a web page in place of the file',
      () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
      'refused',
    ],
    [
      'a redirect to another host',
      () => new Response(null, { status: 302, headers: { location: 'https://other.example.org' } }),
      'refused',
    ],
    [
      'a file cut short',
      () => new Response(json(grants).slice(0, -30), { headers: { 'content-type': 'text/plain' } }),
      'unreadable',
    ],
    [
      'a file with far fewer grants than before',
      () =>
        new Response(json(grants.slice(0, 2)), { headers: { 'content-type': 'application/json' } }),
      'too_few',
    ],
  ];
  it.each(fails)('keeps the last good copy after %s', async (_, answer, outcome) => {
    expect(await refresh({ first: answer })).toEqual([outcome, 'loaded']);
    const { sources: found } = await read<SourceList>('/sources');
    expect(found.map(({ lastFailure }) => lastFailure)).toEqual([outcome, null]);
    expect((await facts('year')).total.grants).toBe(6);
    expect((await read<Overview>()).todo.failing).toMatchObject([{ reason: outcome }]);
  });

  it('marks a source whose grants the database refuses, and fails the job when the database does', async () => {
    const whole: Answer = () =>
      new Response(json(grants), { headers: { 'content-type': 'application/json' } });
    // The list of sources, the last ETag, a new load, and then its first grants.
    const adding = { step: 4, code: '23514' };
    expect(await refresh({ first: whole }, { fails: adding })).toEqual(['unreadable', 'loaded']);
    await expect(
      refresh({ first: whole }, { fails: { ...adding, code: '57P01' } }),
    ).rejects.toMatchObject({ code: '57P01' });
    expect((await facts('year')).total.grants).toBe(6);
  });

  it('loads an Excel workbook as it does the same rows in a CSV file', async () => {
    const list = sources.map((source) =>
      source.format === 'csv' ? { ...source, format: 'xlsx' as const } : source,
    );
    const rows = [
      ['Identifier', 'Title', 'Currency', 'Amount Awarded', 'Award Date'],
      ['360G-made-up-1', 'A second copy', 'GBP', '8000', inYear(0)],
      ['360G-made-up-8', 'Swimming and diving', 'GBP', '3000', inYear(0)],
    ].map((row, index) => [
      ...row,
      ...(index === 0
        ? ['Recipient Org:Name', 'Funding Org:Identifier', 'Funding Org:Name']
        : ['Brackenfold Swimmers', 'GB-CHC-0000003', 'Brackenfold Fund']),
    ]);
    const spreadsheet =
      (type: string): Answer =>
      (_, headers) => {
        expect(headers.get('accept')).toContain('spreadsheetml');
        return new Response(new Uint8Array(workbook([sheetOf(rows)], [])), {
          headers: { 'content-type': type },
        });
      };
    const excel = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    expect(await refresh({ second: spreadsheet(excel) }, { list })).toEqual([
      'unchanged',
      'loaded',
    ]);
    const { grants: listed } = await read<GrantList>('/grants');
    expect(listed.map(({ title }) => title)).toContain('Swimming and diving');
    expect(listed).toHaveLength(6);
    expect(await refresh({ second: spreadsheet('text/html') }, { list })).toEqual([
      'unchanged',
      'refused',
    ]);
    expect(await refresh()).toEqual(['unchanged', 'loaded']);
  });

  it('stops reading a file at the size limit', async () => {
    const larger: Answer = () =>
      new Response(json([...grants, { filler: 'x'.repeat(5000) }]), {
        headers: { 'content-type': 'application/json' },
      });
    expect(await refresh({ first: larger }, { bytes: 4000 })).toEqual(['too_large', 'loaded']);
    expect(await refresh()).toEqual(['unchanged', 'loaded']);
    expect((await read<Overview>()).todo.failing).toEqual([]);
  });
});

describe('the map and its table', () => {
  it('starts with the usual themes and stages, once', async () => {
    expect(await read<Overview>()).toMatchObject({
      isSetUp: false,
      hasSources: true,
      hasOwn: false,
      grants: 6,
      funders: 3,
    });
    // Settings saved first are kept, and do not stand in for the themes and stages.
    const early = { years: 3, fewGrants: 2, sizeEdges: [100_000], ownFunderId: null };
    await ok('PUT', `${AT}/settings`, early);
    expect((await read<Overview>()).isSetUp).toBe(false);
    const started = await ok<Overview>('POST', `${AT}/set-up`);
    expect(started.isSetUp).toBe(true);
    expect(await read('/settings')).toMatchObject({ years: 3, fewGrants: 2 });
    await ok('PUT', `${AT}/settings`, { ...defaultSettings, ownFunderId: null });
    await ok('POST', `${AT}/set-up`);
    expect((await read<{ themes: Theme[] }>('/themes')).themes).toHaveLength(12);
  });

  it('holds the same grants however they are broken down', async () => {
    const byPlace = await facts('place');
    // A grant in euros is counted, and in no amount.
    expect(byPlace.total).toMatchObject({ grants: 6, amountMinor: 156_500 * POUNDS });
    expect(byPlace.otherCurrency).toBe(1);
    expect(row(byPlace, 'North East')).toMatchObject({ grants: 1, amountMinor: 8000 * POUNDS });
    expect(row(byPlace, 'North West')).toMatchObject({ grants: 1 });
    expect(row(byPlace, 'Scotland')).toMatchObject({ amountMinor: 120_000 * POUNDS });
    expect(row(byPlace, 'Wales')).toMatchObject({ grants: 1, amountMinor: 0 });
    expect(row(byPlace, 'London')).toMatchObject({ grants: 1 });
    expect(row(byPlace, 'Place not known')).toMatchObject({ grants: 1 });
    for (const by of ['place', 'funder', 'year']) {
      const found = await facts(by);
      expect(found.total, by).toEqual(byPlace.total);
      expect(
        found.rows.reduce((sum, { grants: each }) => sum + each, 0),
        by,
      ).toBe(6);
    }
    const bySize = await facts('size');
    expect(row(bySize, 'Under £1,000')).toMatchObject({ grants: 1 });
    expect(row(bySize, '£1,000 to £10,000')).toMatchObject({ grants: 2 });
    expect(row(bySize, '£100,000 to £500,000')).toMatchObject({ grants: 1 });
    const byTheme = await facts('theme');
    expect(row(byTheme, 'Children and young people')).toMatchObject({ grants: 1 });
    expect(row(byTheme, 'Sport and physical activity')).toMatchObject({ grants: 1 });
    expect(byPlace.credits.map(({ credit }) => credit)).toEqual([
      'Contains made-up data from the first source.',
      'Contains made-up data from the second source.',
    ]);
  });

  it('narrows every page by the same choices', async () => {
    const theme = await themeId('Poverty and cost of living');
    const larkspurId = await funderId('Larkspur Trust');
    for (const [query, count] of [
      [`&place=E12000002`, 1],
      [`&place=unknown`, 1],
      [`&theme=${theme}`, 1],
      [`&funder=${larkspurId}`, 3],
      [`&size=1`, 2],
      [`&from=${String(thisYear)}&to=${String(thisYear)}`, 5],
      [`&funder=${larkspurId}&place=S92000003`, 1],
    ] as const) {
      expect((await facts('year', query)).total.grants, query).toBe(count);
      const list = await read<GrantList>(`/grants?${query.slice(1)}`);
      expect(list.grants, query).toHaveLength(count);
    }
    expect((await send(admin, 'GET', `${AT}/facts?by=place&place=E1`)).statusCode).toBe(400);
    expect(
      (await send(admin, 'GET', `${AT}/facts?by=place&theme=${randomUUID()}`)).statusCode,
    ).toBe(404);
    const { grants: searched } = await read<GrantList>('/grants?search=freezer');
    expect(searched).toMatchObject([{ title: 'Food bank shelving' }]);
  });

  it('finds a name or a title whatever its accents, case and spacing', async () => {
    for (const [words, titles] of [
      ['fernside cafe', ['A new theatre']],
      ['CAFÉ PLAYERS', ['A new theatre']],
      ['Fernsíde', ['A new theatre']],
      ['new théat', ['A new theatre']],
      ['shelv', ['Food bank shelving']],
      ['caf_', []],
      ['cafe%players', []],
    ] as const) {
      const { grants } = await read<GrantList>(`/grants?search=${encodeURIComponent(words)}`);
      expect(
        grants.map(({ title }) => title),
        words,
      ).toEqual(titles);
    }
    const { funders } = await read<FunderList>('/funders?search=l%C3%A1rkspur');
    expect(funders.map(({ name }) => name)).toEqual(['Larkspur Trust']);
  });

  it('downloads the same table with its credits and licences', async () => {
    const { name: file, csv: text } = await read<{ name: string; csv: string }>(
      '/facts-file?by=place',
    );
    expect(file).toMatch(/\.csv$/);
    expect(text).toContain('North East');
    expect(text).toContain('8000');
    expect(text).toContain('Contains made-up data from the first source.');
    expect(text).toContain('https://example.org/attribution');
  });

  it('shows a funder and a grant, and never who a person is', async () => {
    const funder = await read<Funder>(`/funders/${await funderId('Harbourlight Foundation')}`);
    expect(funder).toMatchObject({
      grants: 2,
      amountMinor: 33_000 * POUNDS,
      typicalMinor: expect.any(Number) as unknown,
      isOwn: false,
    });
    const { grants: list } = await read<GrantList>('/grants');
    const club = list.find(({ title }) => title === 'Youth club on the quay');
    const grant = await read<OpenGrant>(`/grants/${club?.id ?? ''}`);
    expect(grant).toMatchObject({
      reference: '360G-made-up-1',
      placedBy: 'delivery',
      themes: [{ name: 'Children and young people' }],
      source: { licence: 'Made-up open licence' },
      others: expect.arrayContaining([
        expect.objectContaining({ title: 'Food bank shelving' }),
      ]) as unknown,
    });
    const person = list.find(({ toIndividual }) => toIndividual);
    const whole = await send(admin, 'GET', `${AT}/grants/${person?.id ?? ''}`);
    expect(whole.json()).toMatchObject({ title: null, recipient: null, toIndividual: true });
    expect(JSON.stringify(list) + whole.body).not.toMatch(/Perpetua|Winterbourne/);
  });

  it('puts a place on the map once staff say where it belongs, for that workspace alone', async () => {
    const before = await read<UnplacedList>('/unplaced');
    expect(before.places).toEqual([
      { key: 'nowhereshire', name: 'Nowhereshire', grants: 1, place: null, updatedAt: NEVER },
    ]);
    const choice = { key: 'nowhereshire', place: 'E12000009' };
    await ok('PUT', `${AT}/unplaced`, choice);
    expect(row(await facts('place'), 'South West')).toMatchObject({ grants: 1 });
    const { todo } = await read<Overview>();
    expect(todo.unplaced).toBe(0);
    expect(await read('/todo')).toEqual(todo);
    const [made] = await events(tenant, 'atlas.place_choice.made');
    expect(made).toBeDefined();
    await ok('PUT', `${AT}/unplaced`, { ...choice, place: null });
    expect(row(await facts('place'), 'South West')?.grants ?? 0).toBe(0);
    expect((await send(admin, 'PUT', `${AT}/unplaced`, { ...choice, key: 'x' })).statusCode).toBe(
      404,
    );

    // Two people can find it off the map at once. The second is told what the first said.
    const held = async () => {
      const [place] = (await read<UnplacedList>('/unplaced')).places;
      if (place === undefined) throw new Error('There is no such place.');
      return place;
    };
    await refusesStale('/unplaced', NEVER, [choice, { ...choice, place: 'E12000007' }], held);
    const { updatedAt } = await held();
    await ok('PUT', `${AT}/unplaced`, { ...choice, place: null });
    const late = await send(admin, 'PUT', `${AT}/unplaced`, choice, undefined, updatedAt);
    expect(late.statusCode).toBe(409);
    expect(await held()).toEqual(before.places[0]);
    const taken = JSON.stringify(await events(tenant, 'atlas.place_choice.removed'));
    expect(taken).toContain('E12000007');
  });

  it("places the workspace's own grants by postcode, and by what staff say of one it cannot", async () => {
    expect((await read<UnplacedList>('/unplaced')).own).toBeNull();
    await switchModule(tenant, 'grants');
    await asMigratorIn(tenant.id, async (client) => {
      await addReleased(client, tenant);
      await client.query("UPDATE party.organisation SET address_postcode = 'NF1 0AA'");
    });
    const nf1 = {
      key: 'postcode nf1',
      name: 'Postcodes in NF1',
      grants: 1,
      place: null,
      updatedAt: NEVER,
    };
    expect((await read<UnplacedList>('/unplaced')).own).toEqual({ places: [nf1], silent: 0 });
    expect(row(await facts('place'), 'Place not known')).toMatchObject({ ownGrants: 1 });
    const said = await ok<Unplaced>('PUT', `${AT}/unplaced`, { key: nf1.key, place: 'E12000001' });
    expect((await read<UnplacedList>('/unplaced')).own?.places).toEqual([said]);
    expect(said.updatedAt).not.toBe(NEVER);
    expect(row(await facts('place'), 'North East')).toMatchObject({ grants: 1, ownGrants: 1 });
    await ok('PUT', `${AT}/unplaced`, { key: nf1.key, place: null });
    expect(row(await facts('place'), 'North East')).toMatchObject({ grants: 1, ownGrants: 0 });
  });

  it("sets the workspace's own grants beside everyone else's, never added in", async () => {
    const found = await facts('year');
    expect(found.hasOwn).toBe(true);
    expect(found.total).toMatchObject({
      grants: 6,
      amountMinor: 156_500 * POUNDS,
      ownGrants: 1,
      ownAmountMinor: 1_500_000,
    });
    // Once the workspace says which funder it is, its published grants are its own.
    const settingsNow = {
      years: 3,
      fewGrants: 1,
      sizeEdges: [5000 * POUNDS, 50_000 * POUNDS],
      ownFunderId: await funderId('Harbourlight Foundation'),
    };
    await ok('PUT', `${AT}/settings`, settingsNow);
    expect((await facts('year')).total).toMatchObject({ grants: 4, ownGrants: 1 });
    expect((await facts('size')).rows.map(({ label }) => label)).toEqual([
      'Under £5,000',
      '£5,000 to £50,000',
      '£50,000 or more',
    ]);
    // The sizes are named in the workspace's own way of writing amounts.
    const writesAs = (formats: string) =>
      asMigratorIn(tenant.id, async (client) => {
        await client.query('UPDATE app.tenant SET formats = $1', [formats]);
      });
    await writesAs('de-DE');
    expect((await facts('size')).rows.map(({ label }) => label.replaceAll('\u00a0', ' '))).toEqual([
      'Under 5.000 £',
      '5.000 £ to 50.000 £',
      '50.000 £ or more',
    ]);
    await writesAs('en-GB');
    const backwards = { ...settingsNow, sizeEdges: [2, 1] };
    expect((await send(admin, 'PUT', `${AT}/settings`, backwards)).statusCode).toBe(400);
    const nobody = { ...settingsNow, ownFunderId: randomUUID() };
    expect((await send(admin, 'PUT', `${AT}/settings`, nobody)).statusCode).toBe(400);
    await ok('PUT', `${AT}/settings`, { ...settingsNow, ownFunderId: null });
  });
});

const gapFor = (themeOf: string | null, change: object = {}) => ({
  title: 'Nobody funds youth work here',
  why: 'Tansley ward asked twice.',
  place: 'E12000008',
  themeId: themeOf,
  from: thisYear - 1,
  to: thisYear,
  ownerId: manager.membershipId,
  reviewOn: inYear(1),
  ...change,
});

describe('gaps', () => {
  it('are seen on the grid, noted with the figures of the day, and followed to an end', async () => {
    const theme = await themeId('Children and young people');
    const grid = await read<GapGrid>('/gap-grid');
    expect(grid.cells).toHaveLength(12 * 12);
    const cell = (place: string) =>
      grid.cells.find((each) => each.place === place && each.themeId === theme);
    expect(cell('E12000001')).toMatchObject({ grants: 1 });
    expect(cell('E12000008')).toMatchObject({ grants: 0, gapId: null });

    const key = randomUUID();
    const first = await send(manager, 'POST', `${AT}/gaps`, gapFor(theme), key);
    expect(first.statusCode, first.body).toBe(201);
    const again = await send(manager, 'POST', `${AT}/gaps`, gapFor(theme), key);
    expect(again.json()).toEqual(first.json());
    const gap = first.json<Gap>();
    expect(gap).toMatchObject({
      stage: { name: 'Noted', closes: false },
      then: { grants: 0, amountMinor: 0 },
      now: { grants: 0 },
      since: null,
      reviewDue: true,
    });
    expect((await read<GapGrid>('/gap-grid')).cells.find(({ gapId }) => gapId === gap.id)).toEqual(
      expect.objectContaining({ place: 'E12000008', themeId: theme }),
    );
    expect((await read<Overview>('', manager)).todo).toMatchObject({ gapsDue: 1, myGapsDue: 1 });

    const path = `/gaps/${gap.id}`;
    // A new start to the financial year leaves the years it was noted in alone.
    const yearsStartIn = (month: number) =>
      asMigratorIn(tenant.id, async (client) => {
        await client.query('UPDATE app.tenant SET fiscal_year_start_month = $1', [month]);
      });
    const { from, to, then, now } = gap;
    await yearsStartIn(1);
    expect(await read(path)).toMatchObject({ from, to, then, now, since: null });
    await yearsStartIn(4);

    await ok('POST', `${AT}${path}/notes`, { body: 'Rang the council.' }, manager);
    const { stages } = await read<{ stages: { id: string; closes: boolean }[] }>('/stages');
    const done = stages.find(({ closes }) => closes)?.id ?? '';
    const closed = await ok<Gap>(
      'PUT',
      `${AT}${path}`,
      { title: gap.title, why: '', stageId: done, ownerId: null, reviewOn: null },
      manager,
    );
    expect(closed.closedAt).not.toBeNull();
    expect(closed.notes).toMatchObject([{ body: 'Rang the council.' }]);
    expect((await read<GapList>('/gaps?state=open')).gaps).toEqual([]);
    expect((await read<GapList>('/gaps?state=closed')).gaps).toMatchObject([{ id: gap.id }]);
    const history = await read<{ events: unknown[] }>(`${path}/history`);
    expect(history.events.length).toBeGreaterThanOrEqual(3);
    const recorded = JSON.stringify([
      ...(await events(tenant, 'atlas.gap.noted')),
      ...(await events(tenant, 'atlas.gap.changed')),
      ...(await events(tenant, 'atlas.gap.note_added')),
    ]);
    expect(recorded).toContain('atlas.gap.stage_id');
    expect(recorded).not.toMatch(/Tansley|council|Nobody funds/);
  });

  it('are about a place, a theme or both, in years that run forwards', async () => {
    for (const wrong of [
      gapFor(null, { place: null }),
      gapFor(null, { from: thisYear, to: thisYear - 1 }),
      gapFor(randomUUID()),
      gapFor(null, { ownerId: randomUUID() }),
    ]) {
      expect((await send(manager, 'POST', `${AT}/gaps`, wrong)).statusCode).toBe(400);
    }
    const placeOnly = await ok<Gap>('POST', `${AT}/gaps`, gapFor(null), manager);
    expect(placeOnly.theme).toBeNull();
  });
});

describe('themes, stages and views', () => {
  it('are named by the workspace, and keep one stage of each kind', async () => {
    const theme = { name: 'Boats', description: '', words: ['quay', 'rowing'] };
    const added = await ok<Theme>('POST', `${AT}/themes`, theme);
    expect(added.grants).toBe(1);
    expect(
      (await send(admin, 'POST', `${AT}/themes`, { ...theme, name: 'BOATS' })).statusCode,
    ).toBe(409);
    const nothing = { ...theme, name: 'Empty', words: ['&'] };
    expect((await send(admin, 'POST', `${AT}/themes`, nothing)).statusCode).toBe(400);
    await ok('PUT', `${AT}/themes/${added.id}`, { ...theme, archived: true });
    expect(row(await facts('theme'), 'Boats')).toBeUndefined();

    const { stages } = await read<{ stages: { id: string; name: string; closes: boolean }[] }>(
      '/stages',
    );
    const [last, ...rest] = stages.filter(({ closes }) => closes);
    for (const { id, name: called, closes } of rest)
      await ok('PUT', `${AT}/stages/${id}`, { name: called, closes, archived: true });
    const refused = await send(admin, 'PUT', `${AT}/stages/${last?.id ?? ''}`, {
      name: last?.name,
      closes: true,
      archived: true,
    });
    expect(refused.statusCode).toBe(409);

    // A stage with a gap at it keeps saying whether that gap is finished.
    const used = (await read<{ stages: Stage[] }>('/stages')).stages.find(({ gaps }) => gaps > 0);
    if (used === undefined) throw new Error('No stage has a gap.');
    const turned = { name: used.name, closes: !used.closes, archived: false };
    const kept = await send(admin, 'PUT', `${AT}/stages/${used.id}`, turned);
    expect([kept.statusCode, kept.json<{ detail: string }>().detail]).toEqual([
      409,
      atlasMessages.stageInUse,
    ]);
    await ok('PUT', `${AT}/stages/${used.id}`, { ...turned, closes: used.closes });
  });

  it('are not changed from a copy that is out of date, and keep what they said before', async () => {
    const words = { name: 'Allotments', description: 'Growing food.', words: ['allotment'] };
    const theme = await ok<Theme>('POST', `${AT}/themes`, words);
    const themeNow = async () => {
      const { themes } = await read<{ themes: Theme[] }>('/themes');
      return themes.find(({ id }) => id === theme.id) ?? theme;
    };
    await refusesStale(
      `/themes/${theme.id}`,
      theme.updatedAt,
      [
        { ...words, words: ['allotment', 'growing'], archived: false },
        { ...words, name: 'Gardens', archived: true },
      ],
      themeNow,
    );
    const stage = await ok<Stage>('POST', `${AT}/stages`, { name: 'Waiting', closes: false });
    const stageNow = async () => {
      const { stages } = await read<{ stages: Stage[] }>('/stages');
      return stages.find(({ id }) => id === stage.id) ?? stage;
    };
    const named = (name: string) => ({ name, closes: false, archived: false });
    await refusesStale(
      `/stages/${stage.id}`,
      stage.updatedAt,
      [named('On hold'), named('Parked')],
      stageNow,
    );
    const recorded = JSON.stringify([
      ...(await events(tenant, 'atlas.theme.changed')),
      ...(await events(tenant, 'atlas.gap_stage.changed')),
    ]);
    for (const said of ['Allotments', 'allotment\\ngrowing', 'Waiting', 'On hold']) {
      expect(recorded).toContain(said);
    }
  });

  it("are each member's own unless shared, and theirs to remove", async () => {
    const input = { name: 'Small grants', filters: { size: 0 }, shared: false };
    const mine = await ok<SavedView>('POST', `${AT}/views`, input);
    const shared = await ok<SavedView>('POST', `${AT}/views`, {
      ...input,
      name: 'Ours',
      shared: true,
    });
    const seen = await read<{ views: SavedView[] }>('/views', manager);
    expect(seen.views).toMatchObject([{ id: shared.id, isMine: false, filters: { size: 0 } }]);
    expect((await send(manager, 'DELETE', `${AT}/views/${shared.id}`)).statusCode).toBe(404);
    expect((await send(admin, 'POST', `${AT}/views`, input)).statusCode).toBe(409);
    await ok('DELETE', `${AT}/views/${mine.id}`);
    // A shared one outlives whoever saved it, so whoever keeps the settings may clear it away.
    const left = await ok<SavedView>('POST', `${AT}/views`, { ...input, shared: true }, manager);
    const own = await ok<SavedView>('POST', `${AT}/views`, { ...input, name: 'Mine' }, manager);
    expect((await read<{ views: SavedView[] }>('/views')).views).toMatchObject([
      { id: shared.id, isMine: true, canRemove: true },
      { id: left.id, isMine: false, canRemove: true },
    ]);
    await ok('DELETE', `${AT}/views/${left.id}`);
    expect((await send(admin, 'DELETE', `${AT}/views/${own.id}`)).statusCode).toBe(404);
  });
});

describe('who else funds an organisation', () => {
  const PAGE = '/organisations';
  /** An organisation on the workspace's records, with its registered numbers. */
  const onRecord = (
    called: string,
    numbers: Readonly<Record<string, string>> = {},
    workspace: TestTenant = tenant,
  ) =>
    asMigratorIn(workspace.id, async (client) => {
      const id = await addOrganisation(client, workspace, { name: called });
      for (const [scheme, identifier] of Object.entries(numbers)) {
        await insertRow(client, 'party.organisation_identifier', {
          tenant_id: workspace.id,
          organisation_id: id,
          scheme,
          identifier,
        });
      }
      return id;
    });
  /** As staff who see organisations: an administrator who is nothing else does not. */
  const fundingOf = (id: string, member: Member = manager) =>
    read<OrganisationFunding>(`${PAGE}/${id}`, member);

  const to = (id: string, change: object) => ({ ...youth, id: `360G-made-up-${id}`, ...change });
  const [quayside] = [{ name: 'The Quayside Collective Ltd' }];
  const published: object[] = [
    ...grants,
    // One charity, written five ways by three funders.
    to('q1', {
      recipientOrganization: [{ ...quayside, id: 'GB-CHC-1000001' }],
      awardDate: inYear(0),
    }),
    to('q2', {
      recipientOrganization: [{ ...quayside, id: '360G-Maker-ORG:Q', charityNumber: ' 1000001 ' }],
      awardDate: inYear(1),
      amountAwarded: 2000,
      fundingOrganization: larkspur,
    }),
    to('q3', {
      recipientOrganization: [{ name: 'Quayside Arts', id: 'GB-COH-1000001' }],
      awardDate: inYear(3),
      amountAwarded: 1000,
    }),
    to('q4', {
      recipientOrganization: [{ ...quayside, id: 'q', companyNumber: '1000001' }],
      awardDate: inYear(3),
      amountAwarded: 500,
      currency: 'EUR',
    }),
    // A charity that belongs to it, which is not it.
    to('q5', { recipientOrganization: [{ name: 'Quayside Choir', id: 'GB-CHC-1000001-2' }] }),
    // The same name, with another number, with a publisher's own id, and with nothing at all.
    to('q6', { recipientOrganization: [{ ...quayside, id: 'GB-CHC-1000002' }] }),
    to('q7', { recipientOrganization: [{ name: 'Quayside Collective', id: '7' }] }),
    to('q8', {
      recipientOrganization: [{ name: 'QUAYSIDE COLLECTIVE' }],
      amountAwarded: 700,
      fundingOrganization: larkspur,
    }),
    // A person with that charity's number against their name is still a person.
    to('q9', {
      recipientOrganization: undefined,
      recipientIndividual: [
        { id: 'GB-CHC-1000001', name: 'The Quayside Collective Ltd', charityNumber: '1000001' },
      ],
    }),
  ];
  let id: string;

  beforeAll(async () => {
    expect(
      await refresh({
        first: () =>
          new Response(json(published), { headers: { 'content-type': 'application/json' } }),
      }),
    ).toEqual(['loaded', 'loaded']);
    id = await onRecord('Quayside Collective', { 'GB-CHC': '1000001', 'GB-COH': '01000001' });
  });

  it('adds up what others gave by either number, however each funder wrote it', async () => {
    const found = await fundingOf(id);
    expect(found).toMatchObject({
      hasData: true,
      grants: 4,
      amountMinor: 11_000 * POUNDS,
      otherCurrency: 1,
      funderCount: 2,
      firstAwardedOn: inYear(3),
      lastAwardedOn: inYear(0),
      alsoKnownAs: [{ name: 'Quayside Arts', grants: 1 }],
      answers: [],
    });
    expect(found.funders.map(({ name: called, grants: count }) => [called, count])).toEqual([
      ['Harbourlight Foundation', 3],
      ['Larkspur Trust', 1],
    ]);
    // Every year from the first to the last, with the one that has none.
    expect(found.years.map(({ grants: count }) => count)).toEqual([2, 0, 1, 1]);
    expect(found.recent.map(({ title }) => title)).not.toContain('Quayside Choir');
    expect(found.credits).toHaveLength(2);
    const { grants: listed } = await read<OrganisationGrants>(`${PAGE}/${id}/grants`, manager);
    expect(listed).toEqual(found.recent);
  });

  it('only suggests a name, and counts it once somebody says it is them', async () => {
    const { suggestions } = await fundingOf(id);
    expect(suggestions.map(({ reference, number }) => [reference, number]).sort()).toEqual([
      [null, null],
      ['7', null],
      ['GB-CHC-1000002', 'GB-CHC-1000002'],
    ]);
    const nameless = suggestions.find(({ reference }) => reference === null)?.grantId ?? '';
    const other = suggestions.find(({ number }) => number !== null)?.grantId ?? '';
    const answer = (grantId: string, same: boolean) =>
      ok<OrganisationFunding>('PUT', `${AT}${PAGE}/${id}/matches`, { grantId, same }, manager);
    expect(await answer(nameless, true)).toMatchObject({
      grants: 5,
      amountMinor: 11_700 * POUNDS,
      answers: [{ name: 'QUAYSIDE COLLECTIVE', same: true }],
    });
    const settled = await answer(other, false);
    expect(settled).toMatchObject({ grants: 5 });
    expect(settled.suggestions.map(({ reference }) => reference)).toEqual(['7']);
    // Said again the other way, it is the same answer changed.
    expect((await answer(nameless, false)).answers).toHaveLength(2);
    const back = await answer(nameless, true);
    expect(back.answers).toHaveLength(2);

    // The answers outlive the next load, as they name who was published and not the grant.
    await refresh({
      first: () =>
        new Response(json([...published].reverse()), {
          headers: { 'content-type': 'application/json' },
        }),
    });
    expect((await fundingOf(id)).grants).toBe(5);

    for (const { id: match } of back.answers) {
      await ok('DELETE', `${AT}${PAGE}/${id}/matches/${match}`, undefined, manager);
    }
    // Two people can find it unanswered at once. The second is told what the first said.
    const held = async () => ({ updatedAt: (await fundingOf(id)).answers[0]?.at ?? NEVER });
    await refusesStale(
      `${PAGE}/${id}/matches`,
      suggestions[0]?.updatedAt ?? '',
      [
        { grantId: nameless, same: true },
        { grantId: nameless, same: false },
      ],
      held,
      manager,
    );
    for (const { id: match } of (await fundingOf(id)).answers) {
      await ok('DELETE', `${AT}${PAGE}/${id}/matches/${match}`, undefined, manager);
    }
    const undone = await fundingOf(id);
    expect(undone).toMatchObject({ grants: 4, answers: [] });
    expect(undone.suggestions).toHaveLength(3);
    const recorded = JSON.stringify([
      ...(await events(tenant, 'atlas.recipient_match.made')),
      ...(await events(tenant, 'atlas.recipient_match.removed')),
    ]);
    expect(recorded).toContain('atlas.recipient_match.same');
    expect(recorded).toContain(id);
    expect(recorded).not.toMatch(/quayside/i);
  });

  it('keeps recipients of one name apart by the number beside it, where there is no id', async () => {
    const lantern = (key: string, numbers: object) =>
      to(key, { recipientOrganization: [{ name: 'Lantern Workshop', ...numbers }] });
    await refresh({
      first: () =>
        new Response(
          json([
            ...published,
            lantern('l1', { charityNumber: '1000003' }),
            lantern('l2', { charityNumber: '1000004' }),
            lantern('l3', { id: 'GB-CHC-1000004' }),
            lantern('l4', {}),
          ]),
          { headers: { 'content-type': 'application/json' } },
        ),
    });
    const lanternId = await onRecord('Lantern Workshop', {});
    const { suggestions } = await fundingOf(lanternId);
    const by = (reference: string | null) =>
      suggestions.find((suggestion) => suggestion.reference === reference);
    expect(suggestions).toHaveLength(3);
    expect(by('GB-CHC-1000004')).toMatchObject({ number: 'GB-CHC-1000004', grants: 2 });
    const yes = (grantId = '') =>
      ok<OrganisationFunding>(
        'PUT',
        `${AT}${PAGE}/${lanternId}/matches`,
        { grantId, same: true },
        manager,
      );
    expect((await yes(by(null)?.grantId)).grants).toBe(1);
    expect((await yes(by('GB-CHC-1000004')?.grantId)).grants).toBe(3);
    expect((await fundingOf(lanternId)).suggestions.map(({ reference }) => reference)).toEqual([
      'GB-CHC-1000003',
    ]);
  });

  it('never says who a person is, or takes a grant to one for an answer', async () => {
    const { grants: all } = await read<GrantList>('/grants');
    const person = all.find(({ recipient }) => recipient === null)?.id ?? '';
    const said = await send(manager, 'PUT', `${AT}${PAGE}/${id}/matches`, {
      grantId: person,
      same: true,
    });
    expect(said.statusCode).toBe(404);
  });

  it('leaves the workspace’s own published grants out, and says so', async () => {
    const own = await funderId('Harbourlight Foundation');
    const chosen = await read<{ years: number; fewGrants: number; sizeEdges: number[] }>(
      '/settings',
    );
    const { years, fewGrants, sizeEdges } = chosen;
    await ok('PUT', `${AT}/settings`, { years, fewGrants, sizeEdges, ownFunderId: own });
    expect(await fundingOf(id)).toMatchObject({
      grants: 1,
      amountMinor: 2000 * POUNDS,
      funderCount: 1,
      own: { grants: 3, amountMinor: 9000 * POUNDS },
    });
    await ok('PUT', `${AT}/settings`, { years, fewGrants, sizeEdges, ownFunderId: null });
  });

  it('puts every grant in a file with its licence', async () => {
    const { csv: file } = await read<FactsFile>(`${PAGE}/${id}/grants-file`, manager);
    expect(file.split('\r\n').filter((each) => each.includes('Made-up open licence'))).toHaveLength(
      5,
    );
    expect(file).toContain('360G-made-up-q4');
  });

  it('has nothing for an organisation with no number and a name nobody published', async () => {
    const quiet = await onRecord('Nobody Has Published This');
    expect(await fundingOf(quiet)).toMatchObject({
      hasData: true,
      numbers: [],
      grants: 0,
      years: [],
      suggestions: [],
    });
  });

  it('is for members who may see the organisation, in this workspace', async () => {
    const outside = await createTestTenant();
    const stranger = await addMember(outside, 'console', 'programme_manager');
    await switchModule(outside, 'atlas');
    expect((await send(stranger, 'GET', `${AT}${PAGE}/${id}`)).statusCode).toBe(404);
    // Theirs is another workspace's record of the same charity, with its own answers.
    const theirs = await onRecord('Quayside Collective', { 'GB-CHC': '1000001' }, outside);
    expect((await fundingOf(theirs, stranger)).grants).toBe(2);
    expect((await send(manager, 'GET', `${AT}${PAGE}/${theirs}`)).statusCode).toBe(404);
    // Managing the workspace gives nobody its organisations.
    expect((await send(admin, 'GET', `${AT}${PAGE}/${id}`)).statusCode).toBe(404);
  });
});

describe('who may do what', () => {
  beforeAll(async () => {
    // The two files as they were, whatever was loaded in their place.
    await refresh({}, { list: [] });
    await refresh();
  });

  it('turns away a member without the right, a workspace without the tool and another’s records', async () => {
    const reviewer = await addMember(tenant, 'console', 'reviewer');
    const outside = await createTestTenant();
    const stranger = await addMember(outside, 'console', 'tenant_admin');
    expect((await send(stranger, 'GET', AT)).statusCode).toBe(404);
    await switchModule(outside, 'atlas');
    await ok('POST', `${AT}/set-up`, undefined, stranger);

    const theme = await themeId('Older people');
    const gap = await ok<Gap>('POST', `${AT}/gaps`, gapFor(theme), manager);
    const view = await ok<SavedView>('POST', `${AT}/views`, {
      name: 'Walk',
      filters: {},
      shared: true,
    });
    const { stages } = await read<{ stages: { id: string }[] }>('/stages');
    const stage = stages[0]?.id ?? '';
    const { grants: list } = await read<GrantList>('/grants');
    const ids: Readonly<Record<string, string>> = {
      gapId: gap.id,
      organisationId: await asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant)),
      matchId: randomUUID(),
      viewId: view.id,
      themeId: theme,
      stageId: stage,
      grantId: list[0]?.id ?? '',
      funderId: list[0]?.funderId ?? '',
    };
    const themeBody = { name: 'Taken', description: '', words: ['taken'] };
    const bodies: Readonly<Record<string, object>> = {
      choosePlace: { key: 'nowhereshire', place: 'E12000009' },
      noteGap: gapFor(null),
      updateGap: { title: 'Taken', why: '', stageId: stage, ownerId: null, reviewOn: null },
      addGapNote: { body: 'Taken' },
      saveView: { name: 'Taken', filters: {}, shared: false },
      addTheme: themeBody,
      updateTheme: { ...themeBody, archived: false },
      addStage: { name: 'Taken', closes: false },
      updateStage: { name: 'Taken', closes: false, archived: false },
      answerRecipient: { grantId: list[0]?.id ?? '', same: true },
      updateSettings: { years: 1, fewGrants: 0, sizeEdges: [1], ownFunderId: null },
    };
    const state = () =>
      asMigratorIn(
        tenant.id,
        async (client) =>
          (
            await client.query<Record<string, string>>(
              `SELECT (SELECT string_agg(g::text, '' ORDER BY g.id) FROM atlas.gap g) AS gaps,
                      (SELECT string_agg(t::text, '' ORDER BY t.id) FROM atlas.theme t) AS themes,
                      (SELECT count(*) FROM atlas.gap_note) AS notes,
                      (SELECT count(*) FROM atlas.saved_view) AS views`,
            )
          ).rows,
      );
    const before = await state();
    let named = 0;
    for (const [called, route] of Object.entries(atlasRoutes)) {
      const about = `${route.method} ${route.path}`;
      const path = route.path.replace(/:(\w+)/g, (_, param: string) => ids[param] ?? '');
      const query = called.startsWith('getFacts') ? '?by=place' : '';
      const body = bodies[called];
      if ('body' in route) expect(body, `a body for ${called}`).toBeDefined();
      const signedOut = await api.inject({
        method: route.method,
        url: `/api${path}${query}`,
        headers: { host: 'console.example.org' },
        ...(body === undefined ? {} : { payload: body }),
      });
      expect(signedOut.statusCode, `${about}, signed out`).toBe(401);
      const asReviewer = await send(reviewer, route.method, `${path}${query}`, body);
      expect(asReviewer.statusCode, `${about}, as a reviewer`).toBe(403);
      // Open grants and funders are the same for every workspace.
      if (path === route.path || /grantId|funderId/.test(route.path)) continue;
      named += 1;
      const missing = route.path.replace(/:\w+/g, () => randomUUID());
      const theirs = await send(stranger, route.method, path, body);
      const none = await send(stranger, route.method, missing, body);
      expect(theirs.statusCode, `${about}: ${theirs.body}`).toBe(404);
      const plain = (text: string) => ({ ...(JSON.parse(text) as object), requestId: '' });
      expect(plain(theirs.body), about).toEqual(plain(none.body));
    }
    expect(named).toBe(12);
    expect(await state()).toEqual(before);

    // Staff who note gaps do not set the map up.
    expect((await send(manager, 'POST', `${AT}/themes`, themeBody)).statusCode).toBe(403);
    // The stranger sees the open data, and nothing this workspace made of it.
    expect((await read<Overview>('', stranger)).grants).toBe(6);
    expect((await read<GapList>('/gaps', stranger)).gaps).toEqual([]);
    expect((await read<{ views: SavedView[] }>('/views', stranger)).views).toEqual([]);
  });

  it('can be marked as checked without fetching anything, as a demo is', async () => {
    const checks = async () =>
      (await read<SourceList>('/sources')).sources.map(({ lastCheckedAt }) => lastCheckedAt ?? '');
    const before = await checks();
    await worker.transaction().execute(keepOpenGrants);
    const after = await checks();
    expect(after).toHaveLength(2);
    after.forEach((checked, at) => {
      expect(checked > (before[at] ?? '')).toBe(true);
    });
    expect(await read<Overview>()).toMatchObject({ hasSources: true, grants: 6 });
  });

  it('shows nothing once the operator withdraws the sources', async () => {
    await refresh({}, { list: [] });
    expect(await read<Overview>()).toMatchObject({ hasSources: false, grants: 0, thinnest: [] });
    expect((await read<GrantList>('/grants')).grants).toEqual([]);
  });
});
