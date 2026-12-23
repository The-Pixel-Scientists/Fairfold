// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Files for a monitoring visit's evidence and a checklist's file questions,
// through the whole API against the test database as app_api and the
// development SeaweedFS and clamd (see platform/files/files.integration.test.ts).
// An upload is scanned and stored unlinked; saving the visit or the answers
// links it; it downloads only through the visit or checklist that holds it,
// and each download is audited. Every name is invented.

import { randomUUID } from 'node:crypto';

import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  addApplication,
  submit,
} from '../../../../packages/db/test/grants/application-fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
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

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
const CSV = Buffer.from('name\r\nQuillfeather\r\n', 'utf8');

let api: FastifyInstance;
let database: ApiDatabase;
let tenant: TestTenant;
let officer: Member;
let reviewer: Member;
let applied: { application: string; organisation: string };
let attendee: string;

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41135',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(databaseSettings, logger);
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
  officer = await addMember(tenant, 'console', 'due_diligence_officer');
  reviewer = await addMember(tenant, 'console', 'reviewer');
  applied = await asMigratorIn(tenant.id, async (client) => {
    const { id, parts } = await addApplication(client, tenant);
    await submit(client, id, parts.stages[0]);
    return { application: id, organisation: parts.organisation };
  });
  attendee = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
  await switchModule(tenant, 'grants');
  await switchModule(tenant, 'assure');
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

const headersOf = (member: Member) =>
  auth.as({
    app: 'console',
    session: testSession({
      app: 'console',
      userId: member.userId,
      tenant: member.tenant.id,
      recentAuthAt: new Date(),
    }),
  });

const upload = (
  member: Member,
  path: string,
  name: string,
  bytes: Buffer,
  key: string = randomUUID(),
) =>
  api.inject({
    method: 'POST',
    url: `/api${path}`,
    headers: {
      ...headersOf(member),
      'content-type': 'application/octet-stream',
      'file-name': encodeFileNameHeader(name),
      'idempotency-key': key,
    },
    payload: bytes,
  });

const send = (member: Member, method: 'GET' | 'POST' | 'PUT', path: string, body?: object) =>
  api.inject({
    method,
    url: `/api${path}`,
    headers: {
      ...headersOf(member),
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
    },
    ...(body === undefined ? {} : { payload: body }),
  });

type Stored = { id: string; name: string; type: string; bytes: number };

async function stored(path: string, name = 'Hall photo.pdf'): Promise<Stored> {
  const response = await upload(officer, path, name, PDF);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<Stored>();
}

describe.each(['/console/visit-files', '/console/checklist-files'])('POST %s', (path) => {
  it('stores a scanned file, unlinked, and answers a retry with the same key with the same file', async () => {
    const key = randomUUID();
    const first = await upload(officer, path, 'Signed note.pdf', PDF, key);
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json()).toMatchObject({
      name: 'Signed note.pdf',
      type: 'application/pdf',
      bytes: PDF.length,
    });
    const again = await upload(officer, path, 'Signed note.pdf', PDF, key);
    expect(again.json()).toEqual(first.json());
    const uploaded = await events(tenant, 'platform.file.uploaded');
    expect(uploaded.map((event) => event.entity_id)).toContain(first.json<Stored>().id);
  });

  it('refuses a file of a type a visit or checklist does not take', async () => {
    expect((await upload(officer, path, 'names.csv', CSV)).statusCode).toBe(400);
  });

  it('refuses a member without the permission', async () => {
    expect((await upload(reviewer, path, 'Hall photo.pdf', PDF)).statusCode).toBe(403);
  });
});

describe("a visit's evidence", () => {
  it('links on save, reads back with its name, and downloads only through its visit, audited', async () => {
    const file = await stored('/console/visit-files');
    const loose = await stored('/console/visit-files', 'Not on the visit.pdf');
    const recorded = await send(officer, 'POST', '/console/visits', {
      organisationId: applied.organisation,
      applicationId: applied.application,
      visitedOn: '2026-11-02',
      type: 'in_person',
      attendeePersonIds: [attendee],
      findings: 'The trustees showed us the hall.',
      followUps: [],
      evidence: [{ fileId: file.id, caption: 'The hall' }],
    });
    expect(recorded.statusCode, recorded.body).toBe(201);
    const visit = recorded.json<{ id: string; evidence: unknown[] }>();
    expect(visit.evidence).toEqual([
      { fileId: file.id, caption: 'The hall', itemId: null, name: file.name },
    ]);

    const download = await send(officer, 'GET', `/console/visits/${visit.id}/evidence/${file.id}`);
    expect(download.statusCode, download.body).toBe(200);
    expect(download.rawPayload.equals(PDF)).toBe(true);
    const reads = await events(tenant, 'platform.file.downloaded');
    expect(reads.map((event) => event.entity_id)).toContain(file.id);

    const missing = await send(officer, 'GET', `/console/visits/${visit.id}/evidence/${loose.id}`);
    expect(missing.statusCode).toBe(404);
    const elsewhere = await send(
      officer,
      'GET',
      `/console/visits/${randomUUID()}/evidence/${file.id}`,
    );
    expect(elsewhere.statusCode).toBe(404);
    const refused = await send(reviewer, 'GET', `/console/visits/${visit.id}/evidence/${file.id}`);
    expect(refused.statusCode).toBe(403);
  });
});

describe("a checklist's files", () => {
  it('links on save, lists each file by name, and downloads only through its answers', async () => {
    const created = await send(officer, 'POST', '/console/checklists', {
      name: 'Files checklist',
      items: [{ id: randomUUID(), label: 'Safeguarding policy', kind: 'file', required: true }],
    });
    expect(created.statusCode, created.body).toBe(201);
    const checklist = created.json<{
      id: string;
      version: { id: string; items: { id: string }[] };
    }>();
    const fileItem = checklist.version.items[0]?.id ?? '';
    const file = await stored('/console/checklist-files', 'Safeguarding policy.pdf');
    const loose = await stored('/console/checklist-files', 'Not an answer.pdf');
    const url = `/console/applications/${applied.application}/checklists/${checklist.id}`;

    const saved = await send(officer, 'PUT', url, {
      versionId: checklist.version.id,
      answers: { [fileItem]: { kind: 'file', fileIds: [file.id] } },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({
      answers: { [fileItem]: { kind: 'file', fileIds: [file.id] } },
      files: [{ id: file.id, name: 'Safeguarding policy.pdf', type: 'application/pdf' }],
      complete: true,
    });

    const download = await send(officer, 'GET', `${url}/files/${file.id}`);
    expect(download.statusCode, download.body).toBe(200);
    expect(download.rawPayload.equals(PDF)).toBe(true);
    expect((await send(officer, 'GET', `${url}/files/${loose.id}`)).statusCode).toBe(404);
    expect((await send(reviewer, 'GET', `${url}/files/${file.id}`)).statusCode).toBe(403);
  });
});
