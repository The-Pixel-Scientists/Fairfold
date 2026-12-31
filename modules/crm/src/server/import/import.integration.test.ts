// SPDX-License-Identifier: AGPL-3.0-or-later
//
// crm's CSV import against the test database: the routes as app_api, each
// call in its own tenant transaction like a request, and the parse job as
// app_worker, with a second tenant to prove isolation. Names, emails and
// cells are invented and recognisable, so a test can look for them in audit
// events, job rows and refusals. The platform's own checks (permission,
// step-up, module switch) run before a handler and are tested with the API.

import { createHash, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { classification } from '../../../../../packages/db/classification.ts';
import { createDatabase } from '../../../../../packages/db/src/database.ts';
import { attempt } from '../../../../../packages/db/src/savepoint.ts';
import { trustedTenantId, withTenant } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import { importJobRow } from '../../../../../packages/db/test/crm/fixtures.ts';
import { addFile } from '../../../../../packages/db/test/grants/application-fixtures.ts';
import { addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import type { DuplicateRowChoice, ImportColumnField } from '../../contracts/index.ts';
import type { CrmContext, CrmDependencies, Tx } from '../context.ts';
import { testImportFiles, testImportParties } from '../test-support/imports.ts';
import type { ImportDependencies } from './context.ts';
import { importHandlers, importParser } from './index.ts';

// Each request opens its own transactions and a busy machine is slow.
vi.setConfig({ testTimeout: 60_000 });

type Db = ReturnType<typeof createDatabase<unknown>>;

interface Event {
  readonly read: boolean;
  readonly action: string;
  readonly entityId: string;
  readonly subjectPartyId?: string;
  readonly changes?: Record<string, unknown>;
}

let api: Db;
let worker: Db;
let a: TestTenant;
let b: TestTenant;
let c: TestTenant;
let memberA: string;
let memberB: string;

const contents = new Map<string, Uint8Array>();
const queued: { importId: string; membershipId: string }[] = [];

const crmDeps = {
  notFound: () => new Error('Not found'),
  refuse: (status: number, detail: string) => Object.assign(new Error(detail), { status }),
  attempt: (tx: Tx, work: () => Promise<void>) => attempt(tx, work),
} as unknown as CrmDependencies;

const parties = testImportParties((tenant, sql, values) =>
  asMigratorIn(tenant, async (client) =>
    (await client.query<{ id: string }>(sql, values)).rows.map(({ id }) => id),
  ),
);
const imports: ImportDependencies = {
  files: testImportFiles(contents),
  parties,
  digest: (text) => createHash('sha256').update(text).digest('hex'),
  queueParse: (_tx, importId, { membershipId }) => {
    queued.push({ importId, membershipId });
    return Promise.resolve();
  },
};
const handlers = importHandlers(crmDeps, imports);
const parse = importParser(imports);

const PEOPLE_HEADER = 'Given name,Family name,Email,Phone\r\n';
type Mapping = { column: number; field: ImportColumnField }[];
const PEOPLE: Mapping = [
  { column: 1, field: 'given_name' },
  { column: 2, field: 'family_name' },
  { column: 3, field: 'email' },
  { column: 4, field: 'phone' },
];
const startBody = (fileId: string, change = {}) => ({
  fileId,
  target: 'person' as const,
  headerRow: true,
  mapping: PEOPLE,
  sourceId: null as string | null,
  choices: [],
  dates: 'day_first' as const,
  ...change,
});

const inTenant = <T>(database: Db, tenant: TestTenant, work: (tx: Tx) => Promise<T>) =>
  withTenant(database, trustedTenantId(tenant.id), work);

function request(tenant: TestTenant, member: string) {
  const events: Event[] = [];
  const context: CrmContext = {
    audit: {
      record: (event) => Promise.resolve(void events.push({ read: false, ...event })),
      read: (event) => Promise.resolve(void events.push({ read: true, ...event })),
    },
    config: { record: () => Promise.resolve() },
    session: {
      userId: randomUUID(),
      tenant: tenant.id,
      email: () => Promise.resolve('x@example.test'),
    },
    membership: { id: member },
    requestId: randomUUID(),
  };
  return { events, context };
}

/** Runs `work` as one request of `member` in `tenant`. */
const asStaff = <T>(
  tenant: TestTenant,
  member: string,
  work: (r: ReturnType<typeof request> & { tx: Tx }) => Promise<T>,
  database: Db = api,
) => inTenant(database, tenant, (tx) => work({ tx, ...request(tenant, member) }));
const asA = <T>(work: Parameters<typeof asStaff<T>>[2]) => asStaff(a, memberA, work);
const asB = <T>(work: Parameters<typeof asStaff<T>>[2]) => asStaff(b, memberB, work);

const query = <T extends object>(tenant: TestTenant, sql: string, values: unknown[] = []) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<T>(sql, values)).rows);

const rejection = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return error as Error & { status?: number };
  }
  throw new Error('Expected the call to fail.');
};

/** A CSV file holding `text`, clean unless `state` says otherwise, as the upload would leave it. */
async function upload(
  tenant: TestTenant,
  member: string,
  content: string | Uint8Array,
  state: 'pending' | 'clean' | 'infected' | 'error' = 'clean',
) {
  const id = await asMigratorIn(tenant.id, (client) =>
    addFile(client, tenant, member, state, true),
  );
  contents.set(id, typeof content === 'string' ? new TextEncoder().encode(content) : content);
  return id;
}

/** Starts an import in tenant A and returns its job id. */
async function start(text: string, change = {}) {
  const fileId = await upload(a, memberA, text);
  const { job } = await asA(async ({ tx, context }) => ({
    job: await handlers.startImport({ tx, context, input: { body: startBody(fileId, change) } }),
  }));
  return job.id;
}

const parseAsWorker = (tenant: TestTenant, importId: string) =>
  inTenant(worker, tenant, (tx) => parse(tx, importId));

const confirm = (
  importId: string,
  duplicates: DuplicateRowChoice,
  rows: { row: number; choice: DuplicateRowChoice }[] = [],
) =>
  asA(({ tx, context }) =>
    handlers.confirmImport({
      tx,
      context,
      input: { params: { importId }, body: { duplicates, rows } },
    }),
  );

const fileOf = async (job: string) =>
  (
    await query<{ file_id: string }>(a, 'SELECT file_id FROM crm.import_job WHERE id = $1', [job])
  )[0]?.file_id ?? '';

/** A result in which every row came to nothing. */
const nothing = {
  created: 0,
  changed: 0,
  linked: 0,
  same: 0,
  movedOn: 0,
  leftOut: 0,
  skippedDuplicates: 0,
  skippedErrors: 0,
};

const countOf = async (tenant: TestTenant, table: string) =>
  Number((await query<{ n: string }>(tenant, `SELECT count(*) AS n FROM ${table}`))[0]?.n);

/** Six rows: two valid, one formula, one repeat, one like an existing person and one missing a field. */
const peopleFile = (tag = randomUUID().slice(0, 8)) =>
  [
    PEOPLE_HEADER,
    `Ada,Quillfeather,ada.${tag}@example.test,+44 7700 900982\r\n`,
    '=cmd|calc,Marsh,bob.marsh@example.test,\r\n',
    `Cleo,Thornwick,cleo.${tag}@example.test,\r\n`,
    `Cleo,Thornwick,CLEO.${tag}@example.test,\r\n`,
    'Dan,Existing,dan.existing@example.test,\r\n',
    ',Marsh,eve.marsh@example.test,\r\n',
  ].join('');

beforeAll(async () => {
  const apiSettings = databaseSettings('app_api', 4);
  api = createDatabase({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    password: apiSettings.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  const workerSettings = databaseSettings('app_worker', 4);
  worker = createDatabase({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b, c] = await Promise.all([createTestTenant(), createTestTenant(), createTestTenant()]);
  memberA = await asMigratorIn(a.id, (client) => addMember(client, a, ['programme_manager']));
  memberB = await asMigratorIn(b.id, (client) => addMember(client, b));
  for (const tenant of [a, b]) {
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
         VALUES ($1, 'crm', true, 'operator')`,
        [tenant.id],
      ),
    );
  }
  await asMigratorIn(a.id, (client) =>
    addPerson(client, a, { email: 'dan.existing@example.test', given_name: 'Daniel' }),
  );
}, 60_000);

afterAll(async () => {
  await Promise.all([api.destroy(), worker.destroy()]);
});

describe('start', () => {
  it('links the file, queues the parse job and audits ids only', async () => {
    const fileId = await upload(a, memberA, PEOPLE_HEADER);
    const { job, events } = await asA(async ({ tx, context, events }) => ({
      events,
      job: await handlers.startImport({ tx, context, input: { body: startBody(fileId) } }),
    }));
    expect(job).toMatchObject({
      target: 'person',
      state: 'queued',
      failure: null,
      source: null,
      own: [],
      rows: { total: 0, adds: 0, changes: 0, same: 0, withErrors: 0, duplicates: 0 },
      result: null,
      completedAt: null,
    });
    expect(queued.at(-1)).toEqual({ importId: job.id, membershipId: memberA });
    expect(events).toEqual([
      {
        read: false,
        action: 'crm.import.started',
        entityId: job.id,
        changes: {
          'crm.import_job.target_kind': { after: 'person' },
          'crm.import_job.file_id': { after: fileId },
        },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain('Given name');
    const [stored] = await query<{ requested_by: string; column_mapping: unknown }>(
      a,
      'SELECT requested_by, column_mapping FROM crm.import_job WHERE id = $1',
      [job.id],
    );
    expect(stored).toEqual({
      requested_by: memberA,
      column_mapping: { 1: 'given_name', 2: 'family_name', 3: 'email', 4: 'phone' },
    });
  });

  it('refuses a file that is not clean, is another tenant’s, or is already in use, and writes nothing', async () => {
    const before = await countOf(a, 'crm.import_job');
    const used = await start(PEOPLE_HEADER);
    const files = [
      await upload(a, memberA, PEOPLE_HEADER, 'pending'),
      await upload(a, memberA, PEOPLE_HEADER, 'infected'),
      await upload(a, memberA, PEOPLE_HEADER, 'error'),
      await upload(b, memberB, PEOPLE_HEADER),
      await fileOf(used),
      randomUUID(),
    ];
    const queuedBefore = queued.length;
    for (const fileId of files) {
      let audited: Event[] = [{ read: false, action: 'untouched', entityId: '' }];
      const refusal = await rejection(
        asA(({ tx, context, events }) => {
          audited = events;
          return handlers.startImport({ tx, context, input: { body: startBody(fileId) } });
        }),
      );
      expect(audited).toEqual([]);
      expect(refusal.status).toBe(409);
      expect(refusal.message).not.toContain(fileId);
    }
    expect(await countOf(a, 'crm.import_job')).toBe(before + 1);
    expect(queued).toHaveLength(queuedBefore);
  });
});

describe('parse job', () => {
  it('checks every row, stores problems as codes, and sets the duplicate', async () => {
    const id = await start(peopleFile());
    expect(await parseAsWorker(a, id)).toBe('parsed');

    const rows = await query<{
      row_number: number;
      cells: Record<string, string>;
      errors: { field: string; code: string }[];
      duplicate_party_id: string | null;
    }>(a, 'SELECT * FROM crm.import_row WHERE job_id = $1 ORDER BY row_number', [id]);
    expect(rows.map((row) => [row.row_number, row.errors])).toEqual([
      [2, []],
      [3, [{ field: 'given_name', code: 'formula' }]],
      [4, []],
      [5, [{ field: 'email', code: 'repeated_in_file' }]],
      [6, []],
      [7, [{ field: 'given_name', code: 'required' }]],
    ]);
    expect(rows[1]?.cells).not.toHaveProperty('given_name');
    expect(JSON.stringify(rows)).not.toContain('calc');
    expect(rows.map((row) => row.duplicate_party_id !== null)).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
    ]);

    const job = await asA(({ tx, context }) =>
      handlers.getImport({ tx, context, input: { params: { importId: id } } }),
    );
    expect(job).toMatchObject({
      state: 'ready',
      rows: { total: 6, adds: 2, changes: 0, same: 0, withErrors: 3, duplicates: 1 },
      completedAt: null,
    });
  });

  it('leaves out the empty rows a spreadsheet saves as commas, and keeps the numbers of the rest', async () => {
    const mark = randomUUID().slice(0, 8);
    const id = await start(
      `${PEOPLE_HEADER},,,\r\nAda,Blank${mark},ada.${mark}@example.test,\r\n\r\n , ,,\r\nBo,Blank${mark},bo.${mark}@example.test,\r\n${',,,\r\n'.repeat(500)}`,
    );
    expect(await parseAsWorker(a, id)).toBe('parsed');
    const rows = await query<{ row_number: number }>(
      a,
      'SELECT row_number FROM crm.import_row WHERE job_id = $1 ORDER BY row_number',
      [id],
    );
    expect(rows.map(({ row_number }) => row_number)).toEqual([3, 6]);
  });

  // #863: empty rows are not counted, but they move the records under them
  // down the file, and a record is kept under its row in the file.
  it.each([
    ['past the 5,001st row', 5_100, [5_102, 5_103]],
    ['as far down as a file may run', 20_001, [20_003, 20_004]],
  ])('keeps records that empty rows have moved %s', async (_name, empty, numbers) => {
    const mark = randomUUID().slice(0, 8);
    const id = await start(
      `${PEOPLE_HEADER}${'\r\n'.repeat(empty)}Ada,Far${mark},ada.${mark}@example.test,\r\nBo,Far${mark},bo.${mark}@example.test,\r\n`,
    );
    expect(await parseAsWorker(a, id)).toBe('parsed');
    const rows = await query<{ row_number: number }>(
      a,
      'SELECT row_number FROM crm.import_row WHERE job_id = $1 ORDER BY row_number',
      [id],
    );
    expect(rows.map(({ row_number }) => row_number)).toEqual(numbers);
  });

  it('refuses a file with more rows, empty ones included, than it can keep a number for', async () => {
    const id = await start(`${PEOPLE_HEADER}${'\r\n'.repeat(20_004)}Ada,Far,ada@example.test,\r\n`);
    expect(await parseAsWorker(a, id)).toBe('refused');
    const [job] = await query<{ state: string; error_code: string | null }>(
      a,
      'SELECT state, error_code FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(job).toEqual({ state: 'failed', error_code: 'too_many_rows' });
  });

  it('does nothing when it runs again, and survives rows that are already there', async () => {
    const id = await start(peopleFile());
    expect(await parseAsWorker(a, id)).toBe('parsed');
    expect(await parseAsWorker(a, id)).toBe('skipped');
    expect(await countOf(a, `crm.import_row WHERE job_id = '${id}'`)).toBe(6);

    const early = await start(peopleFile());
    await asMigratorIn(a.id, (client) =>
      insertRow(client, 'crm.import_row', {
        tenant_id: a.id,
        job_id: early,
        row_number: 2,
        cells: JSON.stringify({ given_name: 'Ada' }),
        errors: '[]',
      }),
    );
    expect(await parseAsWorker(a, early)).toBe('parsed');
    const [counts] = await query<{ row_count: number; valid_count: number }>(
      a,
      'SELECT row_count, valid_count FROM crm.import_job WHERE id = $1',
      [early],
    );
    expect(counts).toEqual({ row_count: 6, valid_count: 3 });
  });

  it.each([
    [
      'a file that is not UTF-8',
      Uint8Array.of(0x47, 0x69, 0x76, 0x65, 0x6e, 0x0a, 0xe9, 0x0a),
      'not_csv',
    ],
    ['a malformed file', '"Given\r\nAda,Quillfeather\r\n', 'not_csv'],
    ['a file with only a header', PEOPLE_HEADER, 'no_rows'],
    ['a file with 5,001 rows', `h\r\n${'x\r\n'.repeat(5001)}`, 'too_many_rows'],
    ['a file with 51 columns', `${'x,'.repeat(50)}x\r\n1\r\n`, 'too_many_columns'],
    ['a file over the byte cap', new Uint8Array(5 * 1024 * 1024 + 1).fill(0x61), 'too_large'],
  ])('fails the job with a fixed code for %s', async (_name, content, code) => {
    const id = await start(PEOPLE_HEADER);
    contents.set(
      await fileOf(id),
      typeof content === 'string' ? new TextEncoder().encode(content) : content,
    );
    expect(await parseAsWorker(a, id)).toBe('refused');
    const [job] = await query<{ state: string; error_code: string; row_count: number }>(
      a,
      'SELECT state, error_code, row_count FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(job).toEqual({ state: 'failed', error_code: code, row_count: 0 });
    expect(await countOf(a, `crm.import_row WHERE job_id = '${id}'`)).toBe(0);
  });

  it('fails a file the storage no longer has as unreadable', async () => {
    const id = await start(PEOPLE_HEADER);
    contents.delete(await fileOf(id));
    expect(await parseAsWorker(a, id)).toBe('refused');
    const [job] = await query<{ error_code: string }>(
      a,
      'SELECT error_code FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(job?.error_code).toBe('file_unreadable');
  });

  it('writes nothing while crm is off for the tenant, and for a job that is not there', async () => {
    const job = await asMigratorIn(c.id, async (client) => {
      const member = await addMember(client, c);
      const file = await addFile(client, c, member);
      return insertRow(client, 'crm.import_job', importJobRow(c, file, member));
    });
    expect(await parseAsWorker(c, job)).toBe('skipped');
    const [row] = await query<{ state: string }>(
      c,
      'SELECT state FROM crm.import_job WHERE id = $1',
      [job],
    );
    expect(row?.state).toBe('queued');
    expect(await parseAsWorker(a, randomUUID())).toBe('missing');
  });

  it("cannot read another tenant's job or file", async () => {
    const id = await start(peopleFile());
    expect(await parseAsWorker(b, id)).toBe('missing');
    const [row] = await query<{ state: string }>(
      a,
      'SELECT state FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(row?.state).toBe('queued');
    expect(await countOf(b, 'crm.import_row')).toBe(0);
  });
});

describe('preview', () => {
  it('pages rows with errors and duplicate signals, audits the read and creates nothing', async () => {
    const id = await start(peopleFile());
    await parseAsWorker(a, id);
    const people = await countOf(a, 'party.person');

    const { page, events } = await asA(async ({ tx, context, events }) => ({
      events,
      page: await handlers.listImportRows({
        tx,
        context,
        input: { params: { importId: id }, query: {} },
      }),
    }));
    expect(page.nextCursor).toBeNull();
    expect(page.rows.map(({ row, status }) => [row, status])).toEqual([
      [2, 'add'],
      [3, 'error'],
      [4, 'add'],
      [5, 'error'],
      [6, 'duplicate'],
      [7, 'error'],
    ]);
    expect(page.rows[0]?.values).toMatchObject({ given_name: 'Ada', family_name: 'Quillfeather' });
    expect(page.rows[4]?.duplicates).toEqual([
      { partyId: expect.any(String) as string, signals: ['email'] },
    ]);
    expect(events).toEqual([{ read: true, action: 'crm.import.previewed', entityId: id }]);
    expect(await countOf(a, 'party.person')).toBe(people);
  });

  it('pages a long file by cursor without repeating a row', async () => {
    const lines = Array.from(
      { length: 60 },
      (_, n) => `Pat,Page${n},pat.page${n}@example.test,\r\n`,
    );
    const id = await start(PEOPLE_HEADER + lines.join(''));
    await parseAsWorker(a, id);
    const read = (cursor?: string) =>
      asA(({ tx, context }) =>
        handlers.listImportRows({
          tx,
          context,
          input: { params: { importId: id }, query: { cursor } },
        }),
      );
    const first = await read();
    expect(first.rows).toHaveLength(50);
    expect(first.nextCursor).not.toBeNull();
    const second = await read(first.nextCursor ?? undefined);
    expect(second.rows.map(({ row }) => row)).toEqual(Array.from({ length: 10 }, (_, n) => n + 52));
    expect(second.nextCursor).toBeNull();
  });

  it("reads another tenant's job as missing", async () => {
    const id = await start(peopleFile());
    await parseAsWorker(a, id);
    const refusal = await rejection(
      asB(({ tx, context }) =>
        handlers.listImportRows({ tx, context, input: { params: { importId: id }, query: {} } }),
      ),
    );
    expect(refusal.message).toBe('Not found');
    const status = await rejection(
      asB(({ tx, context }) =>
        handlers.getImport({ tx, context, input: { params: { importId: id } } }),
      ),
    );
    expect(status.message).toBe('Not found');
  });
});

describe('confirm', () => {
  it('creates a record for each row without errors, skipping duplicates, and audits each', async () => {
    const tag = randomUUID().slice(0, 8);
    const id = await start(peopleFile(tag));
    await parseAsWorker(a, id);
    const { result, events } = await asA(async ({ tx, context, events }) => ({
      events,
      result: await handlers.confirmImport({
        tx,
        context,
        input: { params: { importId: id }, body: { duplicates: 'skip', rows: [] } },
      }),
    }));
    expect(result).toEqual({ ...nothing, created: 2, skippedErrors: 3, skippedDuplicates: 1 });

    const rows = await query<{ row_number: number; created_party_id: string | null }>(
      a,
      'SELECT row_number, created_party_id FROM crm.import_row WHERE job_id = $1 ORDER BY row_number',
      [id],
    );
    expect(rows.map((row) => row.created_party_id !== null)).toEqual([
      true,
      false,
      true,
      false,
      false,
      false,
    ]);
    const [job] = await query<{ state: string; confirmed_by: string; created_count: number }>(
      a,
      'SELECT state, confirmed_by, created_count FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(job).toEqual({ state: 'completed', confirmed_by: memberA, created_count: 2 });

    const made = rows.flatMap((row) =>
      row.created_party_id === null ? [] : [row.created_party_id],
    );
    expect(
      events.map(({ action, entityId, subjectPartyId }) => [action, entityId, subjectPartyId]),
    ).toEqual([
      ['party.person.created', made[0], made[0]],
      ['party.person.created', made[1], made[1]],
      ['crm.import.confirmed', id, undefined],
    ]);
    expect(events.at(-1)?.changes).toEqual({
      'crm.import_job.row_count': { after: 6 },
      'crm.import_job.created_count': { after: 2 },
      'crm.import_job.changed_count': { after: 0 },
      'crm.import_job.linked_count': { after: 0 },
    });
    for (const event of events) {
      for (const field of Object.keys(event.changes ?? {})) {
        const [, table = '', column = ''] = /^(.+)\.([a-z_0-9]+)$/.exec(field)?.slice(0) ?? [];
        expect(classification[table]?.[column], field).toBeDefined();
      }
    }
    const text = JSON.stringify(events);
    for (const secret of ['Quillfeather', 'Thornwick', 'example.test', 'calc']) {
      expect(text).not.toContain(secret);
    }

    const people = await query<{ email: string; user_id: string | null }>(
      a,
      'SELECT email, user_id FROM party.person WHERE id = ANY($1)',
      [made],
    );
    expect(people.map((person) => person.email).sort()).toEqual([
      `ada.${tag}@example.test`,
      `cleo.${tag}@example.test`,
    ]);
    expect(people.every((person) => person.user_id === null)).toBe(true);
    expect(await countOf(a, `party.consent WHERE person_id = ANY('{${made.join(',')}}')`)).toBe(0);
  });

  it('adds rows like an existing record when staff choose, and never confirms twice', async () => {
    const id = await start(peopleFile());
    await parseAsWorker(a, id);
    expect(await confirm(id, 'create')).toEqual({ ...nothing, created: 3, skippedErrors: 3 });
    const again = await rejection(confirm(id, 'create'));
    expect(again.status).toBe(409);
    expect(
      await countOf(a, `crm.import_row WHERE job_id = '${id}' AND created_party_id IS NOT NULL`),
    ).toBe(3);
  });

  it('refuses a job that is not ready, whatever its state, and creates nothing', async () => {
    const queuedJob = await start(peopleFile());
    const failed = await start(PEOPLE_HEADER);
    await parseAsWorker(a, failed);
    const people = await countOf(a, 'party.person');
    for (const id of [queuedJob, failed]) {
      const refusal = await rejection(confirm(id, 'skip'));
      expect(refusal.status).toBe(409);
    }
    expect(await countOf(a, 'party.person')).toBe(people);
  });

  it('is all or nothing: a failure undoes every record and row update', async () => {
    const id = await start(peopleFile());
    await parseAsWorker(a, id);
    const people = await countOf(a, 'party.person');
    let calls = 0;
    const failing = importHandlers(crmDeps, {
      ...imports,
      parties: {
        ...parties,
        create: (tx, party, by) => {
          if (++calls === 2) return Promise.reject(new Error('The second record failed.'));
          return parties.create(tx, party, by);
        },
      },
    });
    const failure = await rejection(
      asA(({ tx, context }) =>
        failing.confirmImport({
          tx,
          context,
          input: { params: { importId: id }, body: { duplicates: 'skip', rows: [] } },
        }),
      ),
    );
    expect(failure.message).toBe('The second record failed.');
    expect(await countOf(a, 'party.person')).toBe(people);
    const [job] = await query<{ state: string; confirmed_by: string | null }>(
      a,
      'SELECT state, confirmed_by FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(job).toEqual({ state: 'ready', confirmed_by: null });
    expect(
      await countOf(a, `crm.import_row WHERE job_id = '${id}' AND created_party_id IS NOT NULL`),
    ).toBe(0);
    expect(await confirm(id, 'skip')).toMatchObject({ created: 2 });
  });

  it('never makes a second record for a row that already has one', async () => {
    const id = await start(peopleFile());
    await parseAsWorker(a, id);
    const existing = await asMigratorIn(a.id, (client) => addPerson(client, a));
    await query(
      a,
      "UPDATE crm.import_row SET created_party_id = $2, outcome = 'added' WHERE job_id = $1 AND row_number = 2",
      [id, existing],
    );
    const people = await countOf(a, 'party.person');
    expect(await confirm(id, 'skip')).toEqual({
      ...nothing,
      created: 1,
      skippedErrors: 3,
      skippedDuplicates: 1,
    });
    expect(await countOf(a, 'party.person')).toBe(people + 1);
  });

  it("reads another tenant's job as missing and creates nothing in either tenant", async () => {
    const id = await start(peopleFile());
    await parseAsWorker(a, id);
    const [peopleA, peopleB] = [await countOf(a, 'party.person'), await countOf(b, 'party.person')];
    const refusal = await rejection(
      asB(({ tx, context }) =>
        handlers.confirmImport({
          tx,
          context,
          input: { params: { importId: id }, body: { duplicates: 'create', rows: [] } },
        }),
      ),
    );
    expect(refusal.message).toBe('Not found');
    expect([await countOf(a, 'party.person'), await countOf(b, 'party.person')]).toEqual([
      peopleA,
      peopleB,
    ]);
    const [job] = await query<{ state: string }>(
      a,
      'SELECT state FROM crm.import_job WHERE id = $1',
      [id],
    );
    expect(job?.state).toBe('ready');
  });
});

describe('a file from a named system, brought in again', () => {
  const HEADER = 'Ref,Given name,Family name,Email,Phone,Region\r\n';
  const mapping: Mapping = [
    { column: 1, field: 'reference' },
    ...PEOPLE.map(({ column, field }) => ({ column: column + 1, field })),
    { column: 6, field: 'own.region' },
  ];
  let sourceId: string;
  const tag = randomUUID().slice(0, 8);
  const line = (n: number, phone: string, region = 'N', given = 'Ivo') =>
    `P-${tag}-${n},${given},Row${n},ivo${n}.${tag}@example.test,${phone},${region}\r\n`;

  const bring = async (text: string, change = {}) => {
    const id = await start(HEADER + text, {
      mapping,
      sourceId,
      choices: [{ field: 'own.region', value: 'n', means: 'north' }],
      ...change,
    });
    expect(await parseAsWorker(a, id)).toBe('parsed');
    return id;
  };
  const rowsOf = async (importId: string, status?: 'change' | 'same' | 'duplicate') =>
    asA(async ({ tx, context }) => {
      const query = status === undefined ? {} : { status };
      const input = { params: { importId }, query };
      return (await handlers.listImportRows({ tx, context, input })).rows;
    });
  const personOf = async (n: number) =>
    (
      await query<{ id: string; phone: string | null; custom: unknown; email: string }>(
        a,
        `SELECT p.id, p.phone, p.custom, p.email FROM party.person p
           JOIN crm.external_reference r ON r.party_id = p.id
          WHERE r.source_id = $1 AND r.external_id = $2`,
        [sourceId, `P-${tag}-${n}`],
      )
    )[0];

  beforeAll(async () => {
    sourceId = await asMigratorIn(a.id, async (client) => {
      const fields = [
        {
          key: 'region',
          label: 'Region',
          type: 'choice',
          records: ['person'],
          classification: 'personal',
          options: [
            { key: 'north', label: 'North' },
            { key: 'south', label: 'South' },
          ],
        },
      ];
      await client.query('UPDATE app.tenant SET custom_fields = $1', [JSON.stringify({ fields })]);
      return insertRow(client, 'app.import_source', {
        tenant_id: a.id,
        name: `Old database ${tag}`,
        created_by: memberA,
        updated_by: memberA,
      });
    });
  });

  it('adds each record once, then changes only what differs', async () => {
    const first = await bring(line(1, '020 7946 0001') + line(2, '020 7946 0002'));
    expect(await confirm(first, 'skip')).toEqual({ ...nothing, created: 2 });
    expect(await personOf(1)).toMatchObject({
      phone: '020 7946 0001',
      custom: { region: 'north' },
    });

    const second = await bring(
      line(1, '020 7946 0099', 'South') + line(2, '') + line(3, '020 7946 0003'),
    );
    const job = await asA(({ tx, context }) =>
      handlers.getImport({ tx, context, input: { params: { importId: second } } }),
    );
    expect(job).toMatchObject({
      source: `Old database ${tag}`,
      own: [{ field: 'own.region', label: 'Region' }],
      rows: { total: 3, adds: 1, changes: 1, same: 1, duplicates: 0, withErrors: 0 },
    });
    const [change] = await rowsOf(second, 'change');
    expect(change).toMatchObject({
      row: 2,
      status: 'change',
      partyId: (await personOf(1))?.id,
      changes: [
        { field: 'phone', before: '020 7946 0001', after: '020 7946 0099' },
        { field: 'own.region', before: 'North', after: 'South' },
      ],
      changedFields: ['phone', 'own.region'],
      outcome: null,
    });
    // A blank cell leaves the value alone.
    expect((await rowsOf(second, 'same')).map(({ row }) => row)).toEqual([3]);

    const people = await countOf(a, 'party.person');
    const { result, events } = await asA(async ({ tx, context, events }) => ({
      events,
      result: await handlers.confirmImport({
        tx,
        context,
        input: { params: { importId: second }, body: { duplicates: 'skip', rows: [] } },
      }),
    }));
    expect(result).toEqual({ ...nothing, created: 1, changed: 1, same: 1 });
    expect(await countOf(a, 'party.person')).toBe(people + 1);
    expect(await personOf(1)).toMatchObject({
      phone: '020 7946 0099',
      custom: { region: 'south' },
    });
    expect(await personOf(2)).toMatchObject({ phone: '020 7946 0002' });
    expect(events.map(({ action }) => action)).toEqual([
      'party.person.updated',
      'party.person.created',
      'crm.external_reference.added',
      'crm.import.confirmed',
    ]);
    expect(events[0]?.changes).toEqual({ 'party.person.phone': {}, 'party.person.custom': {} });
    // No phone number, address or old reference is in the audit trail. Ids are taken out
    // first: they are random, and now and then one holds the phone numbers' digits.
    const audited = JSON.stringify(events).replace(
      /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g,
      '',
    );
    expect(audited).not.toMatch(/7946|example\.test|P-/);
    const [history] = await query<{ old_value: string; new_value: string }>(
      a,
      "SELECT old_value, new_value FROM party.value_history WHERE party_id = $1 AND field_id = 'person.phone'",
      [(await personOf(1))?.id],
    );
    expect(history).toEqual({ old_value: '020 7946 0001', new_value: '020 7946 0099' });
    expect((await rowsOf(second)).map(({ outcome, changes }) => [outcome, changes])).toEqual([
      ['changed', []],
      ['left', []],
      ['added', []],
    ]);
  });

  it('marks what was changed by hand since the last import, and leaves a row out when asked (#1184)', async () => {
    await confirm(
      await bring(line(7, '020 7946 0007', 'N', 'Ada') + line(8, '020 7946 0008', 'N', 'Bea')),
      'skip',
    );
    const again = line(7, '020 7946 0077', 'South', 'Ada') + line(8, '020 7946 0088', 'N', 'Bea');
    await confirm(await bring(again), 'skip');
    const id = (await personOf(7))?.id ?? '';
    // A colleague puts the phone number right.
    await query(a, "UPDATE party.person SET phone = '020 7946 0700' WHERE id = $1", [id]);
    await query(
      a,
      `INSERT INTO party.value_history
         (tenant_id, party_id, party_kind, field_id, old_value, new_value, changed_by)
       VALUES ($1, $2, 'person', 'person.phone', '020 7946 0077', '020 7946 0700', $3)`,
      [a.id, id, memberA],
    );

    const third = await bring(
      line(7, '020 7946 0077', 'N', 'Ada') + line(8, '020 7946 0888', 'N', 'Bea'),
    );
    const [first, second] = await rowsOf(third, 'change');
    expect(first?.changes).toEqual([
      {
        field: 'phone',
        before: '020 7946 0700',
        after: '020 7946 0077',
        changedHereAt: expect.any(String) as string,
      },
      // The last import wrote this one.
      { field: 'own.region', before: 'South', after: 'North' },
    ]);
    expect(second?.changes[0]).not.toHaveProperty('changedHereAt');

    expect(await confirm(third, 'skip', [{ row: 2, choice: 'skip' }])).toEqual({
      ...nothing,
      changed: 1,
      leftOut: 1,
    });
    expect(await personOf(7)).toMatchObject({
      phone: '020 7946 0700',
      custom: { region: 'south' },
    });
    expect(
      await query(
        a,
        `SELECT field_id, by_import FROM party.value_history
          WHERE party_id = $1 AND field_id = 'person.phone' ORDER BY changed_at`,
        [id],
      ),
    ).toEqual([
      { field_id: 'person.phone', by_import: true },
      { field_id: 'person.phone', by_import: false },
    ]);
  });

  it('leaves alone a record someone changed after the check', async () => {
    const before = await bring(line(1, '020 7946 0100', ''));
    await query(a, "UPDATE party.person SET phone = '020 7946 0555' WHERE id = $1", [
      (await personOf(1))?.id,
    ]);
    expect((await rowsOf(before))[0]?.notes).toEqual(['record_changed']);
    expect(await confirm(before, 'skip')).toEqual({ ...nothing, movedOn: 1 });
    expect((await personOf(1))?.phone).toBe('020 7946 0555');
  });

  it('waits for a change someone is part way through, and leaves it alone', async () => {
    const id = await bring(line(1, '020 7946 0100', ''));
    const personId = (await personOf(1))?.id;
    const confirming = await asMigratorIn(a.id, async (client) => {
      await client.query("UPDATE party.person SET phone = '020 7946 0666' WHERE id = $1", [
        personId,
      ]);
      const result = confirm(id, 'skip');
      await vi.waitFor(
        async () => {
          const { rows } = await client.query<{ waiting: boolean }>(
            `SELECT EXISTS (SELECT FROM pg_catalog.pg_locks
                             WHERE NOT granted AND pg_catalog.pg_backend_pid()
                                   = ANY (pg_catalog.pg_blocking_pids(pid))) AS waiting`,
          );
          expect(rows[0]?.waiting).toBe(true);
        },
        { timeout: 10_000 },
      );
      return { result };
    });
    expect(await confirming.result).toEqual({ ...nothing, movedOn: 1 });
    expect((await personOf(1))?.phone).toBe('020 7946 0666');
  });

  it('never changes an email address, and says so', async () => {
    const id = await bring(`P-${tag}-1,Ivo,Row1,someone.else@example.test,,\r\n`);
    const [row] = await rowsOf(id);
    expect(row).toMatchObject({ status: 'same', notes: ['email_kept'], changes: [] });
    await confirm(id, 'skip');
    expect((await personOf(1))?.email).toBe(`ivo1.${tag}@example.test`);
  });

  it('uses, adds or skips each likely duplicate as staff choose, row by row', async () => {
    const likely = await Promise.all(
      [11, 12, 13].map((n) =>
        asMigratorIn(a.id, (client) =>
          addPerson(client, a, {
            email: `ivo${n}.${tag}@example.test`,
            given_name: 'Ivo',
            family_name: `Row${n}`,
          }),
        ),
      ),
    );
    const id = await bring([11, 12, 13].map((n) => line(n, '020 7946 0011', '')).join(''));
    expect((await rowsOf(id, 'duplicate')).map(({ changes }) => changes.length)).toEqual([1, 1, 1]);
    const result = await confirm(id, 'skip', [
      { row: 2, choice: 'use' },
      { row: 3, choice: 'create' },
    ]);
    expect(result).toEqual({ ...nothing, created: 1, changed: 1, skippedDuplicates: 1 });
    expect((await personOf(11))?.id).toBe(likely[0]);
    expect((await personOf(12))?.id).not.toBe(likely[1]);
    expect(await personOf(13)).toBeUndefined();
    // Used once, the record is found by its reference from then on.
    const again = await bring(line(11, '020 7946 0011', ''));
    expect((await rowsOf(again)).map(({ status }) => status)).toEqual(['same']);
  });

  it('keeps two systems’ references apart, and refuses one from another tenant', async () => {
    const other = await asMigratorIn(a.id, (client) =>
      insertRow(client, 'app.import_source', {
        tenant_id: a.id,
        name: `Other database ${tag}`,
        created_by: memberA,
        updated_by: memberA,
      }),
    );
    const id = await bring(line(1, '', '', 'Una').replaceAll(`ivo1.${tag}`, `una.${tag}`), {
      sourceId: other,
    });
    expect((await rowsOf(id)).map(({ status }) => status)).toEqual(['add']);

    const theirs = await asMigratorIn(b.id, (client) =>
      insertRow(client, 'app.import_source', {
        tenant_id: b.id,
        name: 'Theirs',
        created_by: memberB,
        updated_by: memberB,
      }),
    );
    const refusal = await rejection(start(HEADER, { mapping, sourceId: theirs }));
    expect(refusal).toMatchObject({
      status: 400,
      message: 'Choose the system the file came from.',
    });
  });

  it('refuses a column for a field the funder does not have', async () => {
    const refusal = await rejection(
      start(HEADER, { mapping: [...PEOPLE, { column: 6, field: 'own.nothing' }] }),
    );
    expect(refusal.status).toBe(400);
  });
});
