// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files of more than 10 MiB (ADR 0065) through the whole API as app_api, the
// worker's scan and sweep as app_worker, and the development SeaweedFS and
// clamd (see attachments.integration.test.ts): nothing that has not been
// scanned is ever attached or served, nobody reaches another person's upload,
// and what is refused, cancelled or forgotten leaves nothing behind.
//
// The EICAR test string is built at run time from parts, so no file holds it.

import { createHash, randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';

import type { Kysely } from '@pixel-scientists/db';
import { createDatabase, withTenant } from '@pixel-scientists/db';
import { startJobSender, stopJobSender, type JobSender } from '@pixel-scientists/db/jobs';
import {
  MAX_FILE_BYTES,
  MAX_LARGE_FILE_BYTES,
  UPLOAD_PART_BYTES,
  type UploadPlan,
  type UploadStatus,
} from '@pixel-scientists/domain/files';
import type { Application, AttachmentView } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { connectionSettings } from '../../../packages/db/test/connect.ts';
import { asMigratorIn, asRoleIn } from '../../../packages/db/test/tenants.ts';
import {
  createFilesJob,
  createFileService,
  createUploadStorage,
  loadFileSettings,
  scanUpload,
  sweepTenant,
} from '../src/platform/files/index.ts';
import { startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { question } from './forms-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { events, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

const plans = question('f_plans', 'file', 'Building plans', {
  maxFiles: 5,
  maxBytes: MAX_LARGE_FILE_BYTES,
});
const small = question('f_small', 'file', 'A short note', { maxBytes: 2 * 1024 * 1024 });

const settings = loadFileSettings(process.env);
const stored = createUploadStorage(settings.storage);
/** The removal key is the worker's own, so the store looks empty to the sweep here. */
const job = {
  ...createFilesJob({
    ...settings,
    storage: { ...settings.storage, removal: settings.storage.write },
  }),
  removal: {
    versioned: () => Promise.resolve(false),
    // eslint-disable-next-line @typescript-eslint/require-await -- an empty listing
    list: async function* (): AsyncGenerator<string> {
      yield* [];
    },
    head: () => Promise.resolve(null),
    delete: () => Promise.resolve(),
  },
};

let t: ApplicationsApi;
let api: Kysely<unknown>;
let worker: Kysely<unknown>;
let sender: JobSender;
let roundId: string;

beforeAll(async () => {
  const apiSettings = connectionSettings('app_api');
  const workerSettings = connectionSettings('app_worker');
  api = createDatabase<unknown>({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    role: 'app_api',
    password: apiSettings.password,
    maxConnections: 2,
    applicationName: 'large-uploads-test',
  });
  worker = createDatabase<unknown>({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    role: 'app_worker',
    password: workerSettings.password,
    maxConnections: 4,
    applicationName: 'large-uploads-test',
  });
  sender = await startJobSender(api, () => undefined);
  t = await startApplicationsApi(
    '41098',
    undefined,
    createFileService(settings, undefined, undefined, { jobs: sender }),
  );
  roundId = (await t.openRound(t.managerA, [plans, small])).round.id;
}, 60_000);

afterAll(async () => {
  await t.close();
  await stopJobSender(sender);
  await Promise.all([api.destroy(), worker.destroy()]);
});

const SIZE = MAX_FILE_BYTES + 200_000;

/** A file of `size` bytes that starts like a PDF. Each is different, so no two share a hash. */
function pdf(size = SIZE, extra = ''): Buffer {
  const start = Buffer.from(`%PDF-1.4\n% ${randomUUID()} ${extra}\n`);
  return Buffer.concat([start, Buffer.alloc(size - start.length, 'plans of the hall ')]);
}

const eicar = (): string =>
  ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!', '$H+H*'].join('');

/** A Word document of over 10 MiB, as a ZIP of stored entries, with whatever else is put in it. */
function docx(extra: Record<string, string> = {}): Buffer {
  const entries = Object.entries({
    '[Content_Types].xml': '<Types/>',
    '_rels/.rels': '<Relationships/>',
    'word/document.xml': '<document/>',
    ...extra,
    'word/media/plan.bin': 'plan '.repeat(SIZE / 5),
  });
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let at = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text);
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), shared, Buffer.from(name), data]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    directory.push(
      Buffer.concat([
        Buffer.from('PK\x01\x02'),
        Buffer.from([20, 0]),
        shared,
        tail,
        Buffer.from(name),
      ]),
    );
    files.push(local);
    at += local.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(list.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...files, list, Buffer.from('PK\x05\x06'), end]);
}

const uploadsPath = (application: Application, tail = '', field = 'f_plans') =>
  t.path(application.id, `/fields/${field}/uploads${tail}`);

const begin = (
  application: Application,
  bytes: number,
  { name = 'Plans.pdf', field = 'f_plans', member = t.ann } = {},
) => t.send(member, 'POST', uploadsPath(application, '', field), { name, bytes });

const sendPart = (
  application: Application,
  plan: UploadPlan,
  index: number,
  bytes: Buffer,
  member: Member = t.ann,
) =>
  t.upload(
    member,
    uploadsPath(application, `/${plan.id}/parts/${plan.parts[index] ?? ''}/files`),
    'Plans.pdf',
    bytes.subarray(index * plan.partBytes, (index + 1) * plan.partBytes),
  );

const step = (
  application: Application,
  plan: UploadPlan,
  what: 'finish' | 'attach',
  member: Member = t.ann,
) => t.send(member, 'POST', uploadsPath(application, `/${plan.id}/${what}`));

const statusOf = (application: Application, plan: UploadPlan) =>
  answer<UploadStatus>(t.send(t.ann, 'GET', uploadsPath(application, `/${plan.id}`)));

/** Begun and every part sent. */
async function sent(application: Application, bytes: Buffer, name = 'Plans.pdf') {
  const plan = await answer<UploadPlan>(begin(application, bytes.length, { name }), 201);
  for (const index of plan.parts.keys()) await answer(sendPart(application, plan, index, bytes));
  return plan;
}

/** The scan job, as the worker runs it. */
const scanned = (fileId: string, deps = job) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
    scanUpload(trx, deps, t.tenantA.id, fileId, {
      kind: 'job',
      jobId: randomUUID(),
      originMembershipId: null,
    }),
  );

/** Sent, finished and scanned. */
async function ready(application: Application, bytes: Buffer, name?: string) {
  const plan = await sent(application, bytes, name);
  await answer(step(application, plan, 'finish'));
  await scanned(plan.id);
  return plan;
}

const quarantined = (plan: UploadPlan) => stored.get(`quarantine/${t.tenantA.id}/${plan.id}`);

const fileRow = async (id: string) =>
  (
    await t.rows<{ scan_state: string; storage_key: string | null; sha256: Buffer | null }>(
      'SELECT scan_state, storage_key, sha256 FROM app.file WHERE id = $1',
      [id],
    )
  )[0];

describe('a file sent in parts', () => {
  it('is attached and downloads byte for byte, once the worker has scanned it', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const bytes = pdf();
    const plan = await ready(draft, bytes);
    expect(plan).toMatchObject({ partBytes: UPLOAD_PART_BYTES });
    expect(plan.parts).toHaveLength(2);
    expect(await statusOf(draft, plan)).toEqual({ id: plan.id, state: 'ready', refusal: null });

    const file = await answer<AttachmentView>(step(draft, plan, 'attach'), 201);
    expect(file).toMatchObject({
      id: plan.id,
      name: 'Plans.pdf',
      type: 'application/pdf',
      bytes: bytes.length,
      fieldId: 'f_plans',
    });
    const download = await t.send(t.ann, 'GET', t.path(draft.id, `/files/${plan.id}`));
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(bytes)).toBe(true);

    expect(await fileRow(plan.id)).toEqual({
      scan_state: 'clean',
      storage_key: `clean/${t.tenantA.id}/${plan.id}`,
      sha256: createHash('sha256').update(bytes).digest(),
    });
    expect(await quarantined(plan)).toBeNull();
    const uploaded = (await events(t.tenantA, 'platform.file.uploaded')).filter(
      (event) => event.entity_id === plan.id,
    );
    expect(uploaded).toHaveLength(1);
    expect(JSON.stringify(uploaded)).not.toContain('Plans');
    // Attached once: the upload has nothing more to give.
    expect((await step(draft, plan, 'attach')).statusCode).toBe(404);
  });

  it('queues one scan when it is finished, however often that is said', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await sent(draft, pdf());
    await answer(step(draft, plan, 'finish'));
    expect(await answer<UploadStatus>(step(draft, plan, 'finish'))).toMatchObject({
      state: 'checking',
    });
    const jobs = await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `SELECT 1 FROM pgboss.job WHERE name = 'platform.upload_scan' AND data->>'fileId' = $1`,
        [plan.id],
      ),
    );
    expect(jobs.rowCount).toBe(1);
  });

  it('answers a repeated begin with the same upload', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const key = randomUUID();
    const ask = () =>
      t.send(
        t.ann,
        'POST',
        uploadsPath(draft),
        { name: 'Plans.pdf', bytes: SIZE },
        'portal',
        null,
        key,
      );
    const first = await answer<UploadPlan>(ask(), 201);
    expect(await answer<UploadPlan>(ask(), 201)).toEqual(first);
  });
});

describe('a file nobody has scanned', () => {
  it('cannot be attached or downloaded while it is arriving or being checked', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await sent(draft, pdf());
    const refusedNow = async () => {
      expect((await step(draft, plan, 'attach')).statusCode).toBe(409);
      expect((await t.send(t.ann, 'GET', t.path(draft.id, `/files/${plan.id}`))).statusCode).toBe(
        404,
      );
    };
    await refusedNow();
    await answer(step(draft, plan, 'finish'));
    await refusedNow();
    expect(await fileRow(plan.id)).toMatchObject({ scan_state: 'pending', storage_key: null });
  });

  it('cannot be marked clean, or linked, by the API whatever its code does', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await sent(draft, pdf());
    await answer(step(draft, plan, 'finish'));
    const asApi = (sql: string, values: unknown[]) =>
      asRoleIn('app_api', t.tenantA.id, (client) => client.query(sql, values));
    await expect(
      asApi(
        `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1`,
        [plan.id, Buffer.alloc(32), `clean/${t.tenantA.id}/${plan.id}`],
      ),
    ).rejects.toThrow('cannot change from pending to clean here');
    await expect(
      asApi(
        `INSERT INTO grants.application_file (tenant_id, application_id, file_id, field_id, created_by)
         VALUES ($1, $2, $3, 'f_plans', $4)`,
        [t.tenantA.id, draft.id, plan.id, t.ann.membershipId],
      ),
    ).rejects.toThrow();
  });

  it('needs every part, each the length it should be', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const bytes = pdf();
    const plan = await answer<UploadPlan>(begin(draft, bytes.length), 201);
    await answer(sendPart(draft, plan, 0, bytes));
    expect((await step(draft, plan, 'finish')).statusCode).toBe(409);
    expect((await sendPart(draft, plan, 1, bytes.subarray(0, -1))).statusCode).toBe(400);
    // Sent again after a dropped answer: the last one counts.
    await answer(sendPart(draft, plan, 1, bytes));
    await answer(sendPart(draft, plan, 1, bytes));
    await answer(step(draft, plan, 'finish'));
    expect((await sendPart(draft, plan, 1, bytes)).statusCode).toBe(409);
  });
});

describe('what a scan refuses', () => {
  it('a virus, and keeps none of it', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const harmless = await ready(draft, docx(), 'Plans.docx');
    expect(await statusOf(draft, harmless)).toMatchObject({ state: 'ready' });
    const plan = await ready(draft, docx({ 'word/notes.txt': eicar() }), 'Plans.docx');

    expect(await statusOf(draft, plan)).toMatchObject({ state: 'refused', refusal: 'infected' });
    const attach = await step(draft, plan, 'attach');
    expect(attach.statusCode).toBe(400);
    expect(attach.json<Problem>().errors).toMatchObject([{ field: 'f_plans' }]);
    expect(await fileRow(plan.id)).toMatchObject({ storage_key: null, sha256: null });
    expect(await quarantined(plan)).toBeNull();
    expect(
      (await events(t.tenantA, 'platform.file.refused')).filter((e) => e.entity_id === plan.id),
    ).toHaveLength(1);
  });

  it('a macro, which nothing in the name gives away', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await ready(draft, docx({ 'word/vbaProject.bin': 'macro' }), 'Plans.docx');
    expect(await statusOf(draft, plan)).toMatchObject({
      state: 'refused',
      refusal: 'type_not_allowed',
    });
  });

  it('a file that is not what its name says', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await ready(draft, pdf(), 'Plans.png');
    expect(await statusOf(draft, plan)).toMatchObject({
      state: 'refused',
      refusal: 'wrong_extension',
    });
    expect((await step(draft, plan, 'attach')).statusCode).toBe(400);
  });
});

describe('what is refused before a byte is sent', () => {
  it('a file over the question’s own limit, and a type nobody takes', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    for (const response of [
      await begin(draft, SIZE, { field: 'f_small' }),
      await begin(draft, SIZE, { name: 'Film.mp4' }),
    ]) {
      expect(response.statusCode, response.body).toBe(400);
    }
    expect((await begin(draft, MAX_LARGE_FILE_BYTES + 1)).statusCode).toBe(400);
  });
});

describe('another person', () => {
  it('cannot see, add to, finish, cancel or attach an upload', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const other = await t.aDraft(t.ben, roundId);
    const bytes = pdf();
    const plan = await sent(draft, bytes);
    // Ben at Ann's address, Ben with Ann's upload at his own, and Cat, of another funder.
    for (const [member, at] of [
      [t.ben, draft],
      [t.ben, other],
      [t.cat, draft],
    ] as const) {
      const tail = `/${plan.id}`;
      const answers = [
        await t.send(member, 'GET', uploadsPath(at, tail)),
        await t.send(member, 'DELETE', uploadsPath(at, tail)),
        await sendPart(at, plan, 0, bytes, member),
        await step(at, plan, 'finish', member),
        await step(at, plan, 'attach', member),
      ];
      expect(answers.map(({ statusCode }) => statusCode)).toEqual([404, 404, 404, 404, 404]);
    }
    expect(await statusOf(draft, plan)).toMatchObject({ state: 'receiving' });
  });

  it('cannot use an upload at a question it was not begun for', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await ready(draft, pdf());
    const at = uploadsPath(draft, `/${plan.id}/attach`, 'f_small');
    expect((await t.send(t.ann, 'POST', at)).statusCode).toBe(404);
  });

  it('reads no other funder’s uploads from the database', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    await answer(begin(draft, SIZE), 201);
    for (const table of ['app.file_upload', 'app.file_upload_part']) {
      const seen = async (tenant: string) =>
        asRoleIn('app_api', tenant, async (client) => {
          const { rows } = await client.query<{ n: string }>(
            `SELECT count(*) AS n FROM ${table} WHERE tenant_id = $1`,
            [t.tenantA.id],
          );
          return Number(rows[0]?.n);
        });
      expect(await seen(t.tenantA.id)).toBeGreaterThan(0);
      expect(await seen(t.tenantB.id)).toBe(0);
    }
  });
});

describe('when the scanner or the store drops out', () => {
  /** What finish asks of the store, whose answer then never reached the database. */
  async function putTogether(plan: UploadPlan) {
    const [upload] = await t.rows<{ storage_upload_id: string }>(
      'SELECT storage_upload_id FROM app.file_upload WHERE id = $1',
      [plan.id],
    );
    const parts = await t.rows<{ etag: string }>(
      'SELECT etag FROM app.file_upload_part WHERE file_id = $1 ORDER BY part',
      [plan.id],
    );
    await stored.complete(
      `quarantine/${t.tenantA.id}/${plan.id}`,
      upload?.storage_upload_id ?? '',
      parts.map(({ etag }) => etag),
    );
    expect(await quarantined(plan)).not.toBeNull();
  }

  it('finishes an upload the store had already put together', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await sent(draft, pdf());
    await putTogether(plan);
    expect(await answer(step(draft, plan, 'finish'))).toMatchObject({ state: 'checking' });
    await scanned(plan.id);
    expect(await statusOf(draft, plan)).toMatchObject({ state: 'ready' });
  });

  it('leaves nothing behind when such an upload is cancelled instead', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await sent(draft, pdf());
    await putTogether(plan);
    const cancelled = await t.send(t.ann, 'DELETE', uploadsPath(draft, `/${plan.id}`));
    expect(cancelled.statusCode).toBe(204);
    expect(await quarantined(plan)).toBeNull();
  });

  it('scans the file another time, rather than refuse it, when the scanner goes away', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const plan = await sent(draft, pdf());
    await answer(step(draft, plan, 'finish'));
    // The version it gave a moment ago is still remembered.
    const gone = {
      ...job,
      scanStream: () => Promise.resolve('error' as const),
      versionNow: () => Promise.resolve(null),
    };
    await expect(scanned(plan.id, gone)).rejects.toThrow('did not answer');
    expect(await statusOf(draft, plan)).toMatchObject({ state: 'checking' });
    await scanned(plan.id);
    expect(await statusOf(draft, plan)).toMatchObject({ state: 'ready' });
  });
});

describe('an upload that is not wanted', () => {
  const sweep = () =>
    withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      sweepTenant(trx, job, t.tenantA.id, () => Date.now() + 25 * 60 * 60 * 1000),
    );

  it('goes at once when the person cancels it, finished or not', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    for (const finish of [false, true]) {
      const plan = await sent(draft, pdf());
      if (finish) await answer(step(draft, plan, 'finish'));
      const cancelled = await t.send(t.ann, 'DELETE', uploadsPath(draft, `/${plan.id}`));
      expect(cancelled.statusCode).toBe(204);
      expect(await statusOf(draft, plan)).toMatchObject({ state: 'refused', refusal: 'cancelled' });
      expect(await quarantined(plan)).toBeNull();
      // The scan it had queued finds nothing to do.
      await scanned(plan.id);
      expect(await fileRow(plan.id)).toMatchObject({ scan_state: 'error', storage_key: null });
    }
  });

  it('is swept a day later when nobody finished it, and a clean one when nobody attached it', async () => {
    const draft = await t.aDraft(t.ann, roundId);
    const unfinished = await sent(draft, pdf());
    const unattached = await ready(draft, pdf());
    const attached = await ready(draft, pdf());
    await answer(step(draft, attached, 'attach'), 201);
    // The database judges a clean upload's age for itself.
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query('ALTER TABLE app.file_upload DISABLE TRIGGER check_file_upload');
      await client.query(
        `UPDATE app.file_upload SET created_at = now() - interval '25 hours' WHERE id = ANY($1)`,
        [[unattached.id, attached.id]],
      );
      await client.query('ALTER TABLE app.file_upload ENABLE TRIGGER check_file_upload');
    });
    await sweep();
    expect(await statusOf(draft, unfinished)).toMatchObject({
      state: 'refused',
      refusal: 'abandoned',
    });
    expect(await fileRow(unattached.id)).toBeUndefined();
    const kept = await t.send(t.ann, 'GET', t.path(draft.id, `/files/${attached.id}`));
    expect(kept.statusCode).toBe(200);
  });
});
