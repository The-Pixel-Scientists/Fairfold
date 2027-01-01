// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sharing a profile between two workspaces through the whole API, against
// the test database as app_api, the job as app_worker, and the development
// SeaweedFS and clamd: a funder asks and gives a code, the organisation
// opens it, chooses and approves, the funder reads a copy that later
// changes never reach, the organisation can stop, and nobody else sees any
// of it. Every name is invented.

import { randomUUID } from 'node:crypto';

import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type {
  ApplicantCode,
  ApplicantShare,
  FunderConnection,
  OrganisationProfile,
  ProfileDocument,
  ProfileRequest,
  ReceivedProfile,
  RequestCode,
  RequestList,
  Share,
  ShareList,
} from '@pixel-scientists/passport/contracts';
import { passportRoutes } from '@pixel-scientists/passport/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { defineHandler, runJob } from '../../../../packages/db/src/jobs/handler.ts';
import {
  startJobSender,
  stopJobSender,
  type JobSender,
} from '../../../../packages/db/src/jobs/send.ts';
import { databaseSettings, withClient } from '../../../../packages/db/test/connect.ts';
import {
  addParts,
  applicationRow,
} from '../../../../packages/db/test/grants/application-fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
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
import { composeModules, moduleDependencies } from '../modules.ts';
import {
  createFileService,
  createJobCopies,
  createJobFiles,
  loadFileSettings,
} from '../platform/files/index.ts';
import { passportComposition } from './passport.ts';

vi.setConfig({ testTimeout: 60_000 });

const settings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};
const auth = testAuth();
const files = loadFileSettings(process.env);
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
const AT = '/console/organisation-profile';
const COPY = 'passport.document_copy';

let api: FastifyInstance;
let database: ApiDatabase;
let sender: JobSender;
/** The funder, and somebody there. */
let funder: TestTenant;
let asker: Member;
let organisation: string;
/** The charity, and who runs its profile. */
let charity: TestTenant;
let keeper: Member;
let kinds: { id: string; code: string | null }[];
let chair: string;
let policy: ProfileDocument;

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

const headersOf = (member: Member) =>
  auth.as({
    app: member.app,
    session: testSession({
      app: member.app,
      userId: member.userId,
      tenant: member.tenant.id,
      recentAuthAt: new Date(),
    }),
  });

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

const send = (member: Member, method: Method, path: string, body?: object, openedAt?: string) =>
  api.inject({
    method,
    url: `/api${path}`,
    headers: {
      ...headersOf(member),
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
    },
    ...(body === undefined ? {} : { payload: body }),
  });

async function ok<T>(member: Member, method: Method, path: string, body?: object): Promise<T> {
  const response = await send(member, method, path, body);
  expect([200, 201, 204], `${method} ${path}: ${response.body}`).toContain(response.statusCode);
  return (response.body === '' ? undefined : response.json()) as T;
}

async function refused(member: Member, method: Method, path: string, body?: object) {
  const response = await send(member, method, path, body);
  expect(response.statusCode, response.body).toBe(409);
  return response.json<{ detail: string }>().detail;
}

/** A save from a copy that is out of date is refused; the time the record carries now lets it through. */
async function savesFrom<T>(member: Member, path: string, body: object, was: string, now: string) {
  const late = await send(member, 'PUT', path, body, was);
  expect(late.statusCode, `${path}: ${late.body}`).toBe(409);
  expect(late.json<{ type: string }>().type).toBe('/problems/record-changed');
  const saved = await send(member, 'PUT', path, body, now);
  expect(saved.statusCode, `${path}: ${saved.body}`).toBe(200);
  return saved.json<T>();
}

const uploadAs = (member: Member, name: string) =>
  api.inject({
    method: 'POST',
    url: `/api${AT}/files`,
    headers: {
      ...headersOf(member),
      'content-type': 'application/octet-stream',
      'file-name': encodeFileNameHeader(name),
      'idempotency-key': randomUUID(),
    },
    payload: PDF,
  });

async function upload(name: string): Promise<string> {
  const response = await uploadAs(keeper, name);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

/** Runs every copy job waiting for the charity, as the worker does. */
async function copyFiles(): Promise<void> {
  const job = passportComposition(
    moduleDependencies({
      jobs: sender,
      jobFiles: createJobFiles(files),
      jobCopies: createJobCopies(files),
    }),
  ).jobs?.find(({ queue }) => queue.name === COPY);
  if (job === undefined) throw new Error('No copy job.');
  const { rows } = await withClient('migrator', (client) =>
    client.query<{ data: Record<string, unknown> }>(
      `DELETE FROM pgboss.job WHERE name = $1 AND data ->> 'tenantId' = $2 RETURNING data`,
      [COPY, charity.id],
    ),
  );
  for (const { data } of rows) {
    const result = await runJob(
      { db: worker, sender, logger: { error: () => undefined } },
      defineHandler<unknown, z.ZodObject, 'tenant'>(job.queue, job.handler),
      { id: randomUUID(), data },
    );
    expect(result.status).toBe('completed');
  }
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const asked = {
  sections: ['details', 'people', 'bank'],
  documents: [
    { code: 'safeguarding_policy', name: 'Safeguarding policy', needed: true },
    { code: null, name: 'Travel plan', needed: true },
  ],
};

const newRequest = (change: object = {}) => ({
  organisationId: organisation,
  applicationId: null,
  purpose: `Hall repairs ${randomUUID()}`,
  ...asked,
  closesOn: null,
  ...change,
});

/** A request with a code, opened by the charity. */
async function openedShare(
  change: object = {},
): Promise<{ request: ProfileRequest; share: Share }> {
  const request = await ok<ProfileRequest>(
    asker,
    'POST',
    '/console/profile-requests',
    newRequest(change),
  );
  const { code } = await ok<RequestCode>(
    asker,
    'POST',
    `/console/profile-requests/${request.id}/code`,
  );
  const share = await ok<Share>(keeper, 'POST', '/console/profile-shares/open', { code });
  return { request, share };
}

/** Answers the document the charity does not hold, and approves. */
async function approve(share: Share): Promise<Share> {
  await ok(keeper, 'PUT', `/console/profile-shares/${share.id}`, {
    sections: share.sections,
    documents: share.documents.map(({ position, documentId }) => ({
      position,
      documentId,
      notHeld: documentId === null,
    })),
  });
  return ok<Share>(
    keeper,
    'POST',
    `/console/profile-shares/${share.id}/approve`,
    await asShown(share),
  );
}

/** What approving the share as it stands sends with it. */
const asShown = async ({ id }: Share) => ({
  reading: (await ok<Share>(keeper, 'GET', `/console/profile-shares/${id}`)).reading,
});

const readRequest = (id: string) =>
  ok<ProfileRequest>(asker, 'GET', `/console/profile-requests/${id}`);

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41137',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(databaseSettings, logger);
  const jobs = await database.startJobs(() => undefined);
  sender = await startJobSender(worker, () => undefined);
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(files),
    auth: auth.module,
    ...composeModules({
      database,
      publicTenants: database.publicTenants,
      jobs,
      settings,
    }),
  });
  [funder, charity] = await Promise.all([createTestTenant(), createTestTenant()]);
  asker = await addMember(funder, 'console', 'programme_manager');
  keeper = await addMember(charity, 'console', 'tenant_admin');
  await switchModule(funder, 'passport');
  await switchModule(charity, 'passport');
  organisation = await asMigratorIn(funder.id, (client) => addOrganisation(client, funder));

  await ok(keeper, 'POST', AT, { name: 'Quillfeather Community Trust' });
  chair = await asMigratorIn(charity.id, (client) =>
    addPerson(client, charity, { given_name: 'Wilf', family_name: 'Tansley' }),
  );
  await ok(keeper, 'POST', `${AT}/people`, {
    personId: chair,
    newPerson: null,
    role: 'Chair',
    isTrustee: true,
    isMainContact: true,
    isSignatory: true,
    startedOn: '2020-01-01',
    endedOn: null,
  });
  await ok(keeper, 'POST', `${AT}/bank-evidence`, {
    accountName: 'Quillfeather Community Trust',
    bankName: 'Example Bank',
    lastFour: '0042',
    documentId: null,
  });
  ({ kinds } = await ok<{ kinds: typeof kinds }>(keeper, 'GET', `${AT}/document-kinds`));
  policy = await ok<ProfileDocument>(keeper, 'POST', `${AT}/documents`, {
    kindId: kinds.find(({ code }) => code === 'safeguarding_policy')?.id,
    title: 'Keeping people safe',
    fileId: await upload('Safeguarding.pdf'),
    approvedOn: null,
    expiresOn: day(200),
    neverExpires: false,
    note: 'Not for the funder.',
  });
}, 120_000);

afterAll(async () => {
  await withClient('migrator', (client) =>
    client.query(`DELETE FROM pgboss.job WHERE name = $1 AND data ->> 'tenantId' = $2`, [
      COPY,
      charity.id,
    ]),
  );
  await stopJobSender(sender);
  await worker.destroy();
  await api.close();
  await database.close();
});

describe('a share, from asking to the copy', () => {
  let request: ProfileRequest;
  let share: Share;
  let received: ReceivedProfile;

  it('starts with a request and a code that is shown once and works once', async () => {
    const input = newRequest({ purpose: 'Hall repairs' });
    request = await ok<ProfileRequest>(asker, 'POST', '/console/profile-requests', input);
    expect(request).toMatchObject({
      status: 'open',
      opened: false,
      receivedId: null,
      otherOrganisation: null,
    });
    expect(await refused(asker, 'POST', '/console/profile-requests', input)).toBe(
      'There is already an open request to this organisation for this purpose.',
    );
    const at = `/console/profile-requests/${request.id}/code`;
    const first = await ok<RequestCode>(asker, 'POST', at);
    const { code } = await ok<RequestCode>(asker, 'POST', at);
    expect(code).toMatch(/^([0-9A-Z]{5}-){3}[0-9A-Z]{5}$/);

    // The new code takes the first one's place, and its own maker cannot use it.
    expect(
      await refused(keeper, 'POST', '/console/profile-shares/open', { code: first.code }),
    ).toContain('We could not find an open request with this code.');
    const admin = await addMember(funder, 'console', 'tenant_admin');
    expect(await refused(admin, 'POST', '/console/profile-shares/open', { code })).toContain(
      'This code was made by your own organisation.',
    );
    share = await ok<Share>(keeper, 'POST', '/console/profile-shares/open', {
      code: code.toLowerCase().replaceAll('-', ' '),
    });
    expect(share).toMatchObject({
      status: 'waiting',
      purpose: 'Hall repairs',
      asked: asked.sections,
      sections: asked.sections,
      people: [{ name: 'Wilf Tansley', role: 'Chair' }],
      content: {
        name: 'Quillfeather Community Trust',
        bank: [{ lastFour: '0042' }],
        figures: null,
      },
    });
    // The organisation's own document is offered for the kind asked for.
    expect(share.documents).toMatchObject([
      { documentId: policy.id, title: 'Keeping people safe', number: 1, notHeld: false },
      { documentId: null, notHeld: false },
    ]);
    await refused(keeper, 'POST', '/console/profile-shares/open', { code });
    expect((await readRequest(request.id)).opened).toBe(true);
    await refused(asker, 'POST', at);
    const logged = JSON.stringify([
      await events(funder, 'passport.profile_request.code_made'),
      await events(charity, 'passport.share.opened'),
    ]);
    expect(logged).not.toContain(code);
  });

  it('waits in the to-do list, and goes only when every needed document is answered', async () => {
    const { todo } = await ok<OrganisationProfile>(keeper, 'GET', AT);
    expect(JSON.stringify(todo)).toContain(share.id);
    const at = `/console/profile-shares/${share.id}`;
    expect(await refused(keeper, 'POST', `${at}/approve`, await asShown(share))).toContain(
      'each one the funder needs',
    );
    const extra = await send(keeper, 'PUT', at, { sections: ['figures'], documents: [] });
    expect(extra.statusCode).toBe(400);
    const elsewhere = await send(keeper, 'PUT', at, {
      sections: [],
      documents: [{ position: 0, documentId: randomUUID(), notHeld: false }],
    });
    expect(elsewhere.statusCode).toBe(400);
    const chosen = await ok<Share>(keeper, 'PUT', at, {
      sections: ['details', 'people'],
      documents: [{ position: 1, documentId: null, notHeld: true }],
    });
    // Nothing chosen for the first one yet, so it is still the suggestion.
    expect(chosen.documents.map(({ documentId }) => documentId)).toEqual([policy.id, null]);
    expect(chosen.content?.bank).toBeNull();

    // A colleague who opened it before then is told, and what each document's answer was is kept.
    expect(chosen.updatedAt).not.toBe(share.updatedAt);
    const again = await savesFrom<Share>(
      keeper,
      at,
      {
        sections: ['details'],
        documents: [{ position: 1, documentId: policy.id, notHeld: false }],
      },
      share.updatedAt,
      chosen.updatedAt,
    );
    expect(again.documents[1]?.documentId).toBe(policy.id);
    const field = 'passport.share_document.title';
    const name = asked.documents[1]?.name ?? '';
    const changes = (await events(charity, 'passport.share.changed')).map(
      (event) => (event.changes as Record<string, unknown>)[field],
    );
    expect(changes).toContainEqual({
      before: `${name}: We do not have this`,
      after: `${name}: Keeping people safe`,
    });
    await ok(keeper, 'PUT', at, {
      sections: ['details', 'people'],
      documents: [{ position: 1, documentId: null, notHeld: true }],
    });
  });

  it('gives the funder a copy of exactly what was approved, and then its files', async () => {
    const approving = `/console/profile-shares/${share.id}/approve`;
    const seen = await asShown(share);
    // Another window lets the people go too, or takes them back: not what is on the page.
    const choose = (sections: string[]) =>
      ok(keeper, 'PUT', `/console/profile-shares/${share.id}`, {
        sections,
        documents: [{ position: 1, documentId: null, notHeld: true }],
      });
    await choose(['details']);
    const without = await asShown(share);
    await choose(['details', 'people']);
    expect(await refused(keeper, 'POST', approving, without)).toContain(
      'What goes has changed since you opened this page.',
    );
    share = await ok<Share>(keeper, 'POST', approving, seen);
    expect(share).toMatchObject({ status: 'approved', sections: ['details', 'people'] });
    expect(share.documents[0]?.delivered).toBe(false);
    await refused(
      keeper,
      'POST',
      `/console/profile-shares/${share.id}/approve`,
      await asShown(share),
    );

    const answered = await readRequest(request.id);
    expect(answered.status).toBe('received');
    // The funder asked one organisation and the code was answered by another.
    const otherOrganisation = {
      asked: { name: 'Northfield Allotment Society', numbers: [] },
      sent: { name: 'Quillfeather Community Trust', numbers: [] },
    };
    expect(answered.otherOrganisation).toEqual(otherOrganisation);
    const listed = await ok<RequestList>(asker, 'GET', '/console/profile-requests');
    expect(listed.requests.find(({ id }) => id === request.id)?.mayBeOther).toBe(true);
    const at = `/console/received-profiles/${answered.receivedId ?? ''}`;
    received = await ok<ReceivedProfile>(asker, 'GET', at);
    expect(received).toMatchObject({
      organisationId: organisation,
      sections: ['details', 'people'],
      content: { name: 'Quillfeather Community Trust', bank: null, contact: null },
      people: [{ name: 'Wilf Tansley', role: 'Chair', personId: null }],
      documents: [
        { title: 'Keeping people safe', expiresOn: day(200), file: null },
        { title: null, notHeld: true, file: null },
      ],
      newerId: null,
      earlier: null,
      otherOrganisation,
    });
    expect(JSON.stringify(received)).not.toContain('Not for the funder');

    await copyFiles();
    received = await ok<ReceivedProfile>(asker, 'GET', at);
    expect(received.documents[0]?.file?.name).toBe('Safeguarding.pdf');
    const download = await send(asker, 'GET', `${at}/documents/${received.documents[0]?.id ?? ''}`);
    expect(download.rawPayload.equals(PDF)).toBe(true);
    const mine = await ok<Share>(keeper, 'GET', `/console/profile-shares/${share.id}`);
    expect(mine.documents[0]?.delivered).toBe(true);
    const document = await ok<ProfileDocument>(keeper, 'GET', `${AT}/documents/${policy.id}`);
    expect(document.sharedWith).toMatchObject([{ shareId: share.id, number: 1 }]);
    expect(await events(funder, 'passport.received_profile.viewed')).toHaveLength(2);
  });

  it('keeps the copy as it was when the profile changes', async () => {
    await ok(keeper, 'POST', `${AT}/documents/${policy.id}/versions`, {
      fileId: await upload('Safeguarding 2.pdf'),
      approvedOn: null,
      expiresOn: day(400),
      neverExpires: false,
      note: '',
    });
    await ok(keeper, 'PUT', `${AT}/documents/${policy.id}`, {
      kindId: policy.kindId,
      title: 'Safeguarding, renamed',
      archived: false,
    });
    expect(
      await ok<ReceivedProfile>(asker, 'GET', `/console/received-profiles/${received.id}`),
    ).toEqual(received);
    const mine = await ok<Share>(keeper, 'GET', `/console/profile-shares/${share.id}`);
    expect(mine.documents[0]).toMatchObject({ title: 'Keeping people safe', number: 1 });
  });

  it('lets the funder match a name to a person on its records', async () => {
    const person = await asMigratorIn(funder.id, (client) => addPerson(client, funder));
    const entry = received.people[0]?.id ?? '';
    const at = `/console/received-profiles/${received.id}/people/${entry}`;
    const opened = received.people[0]?.updatedAt ?? '';
    const matched = await ok<ReceivedProfile['people'][number]>(asker, 'PUT', at, {
      personId: person,
    });
    expect(matched).toMatchObject({ personId: person });
    await savesFrom(asker, at, { personId: null }, opened, matched.updatedAt);
    await ok(asker, 'PUT', at, { personId: person });
    expect((await send(asker, 'PUT', at, { personId: chair })).statusCode).toBe(400);
    const [linked] = await events(funder, 'passport.received_person.linked');
    expect(linked?.entity_id).toBe(entry);
    received = await ok<ReceivedProfile>(asker, 'GET', `/console/received-profiles/${received.id}`);
  });

  it('can be asked for again without a code, until the organisation stops the funder', async () => {
    const at = `/console/received-profiles/${received.id}/ask-again`;
    const again = await ok<ProfileRequest>(asker, 'POST', at, {
      purpose: 'Second year',
      closesOn: null,
    });
    expect(again).toMatchObject({ askedAgain: true, opened: true, status: 'open' });
    const { shares } = await ok<ShareList>(keeper, 'GET', '/console/profile-shares?status=waiting');
    const waiting = shares.find(({ purpose }) => purpose === 'Second year');
    const opened = await ok<Share>(keeper, 'GET', `/console/profile-shares/${waiting?.id ?? ''}`);
    const answered = await approve(opened);
    expect(answered.documents[0]).toMatchObject({ number: 2, title: 'Safeguarding, renamed' });
    const older = await ok<ReceivedProfile>(
      asker,
      'GET',
      `/console/received-profiles/${received.id}`,
    );
    const newerId = (await readRequest(again.id)).receivedId ?? '';
    expect(older.newerId).toBe(newerId);

    // The second copy brings the first beside it, to say what changed (#1093).
    await copyFiles();
    const newest = await ok<ReceivedProfile>(asker, 'GET', `/console/received-profiles/${newerId}`);
    expect(newest.earlier).toMatchObject({
      id: received.id,
      receivedAt: received.receivedAt,
      sections: received.sections,
      content: received.content,
      people: [{ name: 'Wilf Tansley', role: 'Chair', isTrustee: true }],
      documents: [
        // Both uploads in this test hold the same bytes, and only the date moved.
        {
          id: newest.documents[0]?.id,
          title: 'Keeping people safe',
          expiresOn: day(200),
          sameFile: true,
        },
        { title: null, notHeld: true, sameFile: false },
      ],
    });

    const pending = await ok<ProfileRequest>(asker, 'POST', at, {
      purpose: 'Third year',
      closesOn: null,
    });
    const { connections } = await ok<{ connections: FunderConnection[] }>(
      keeper,
      'GET',
      '/console/profile-connections',
    );
    expect(connections).toMatchObject([{ allowed: true, shares: 2 }]);
    const connection = `/console/profile-connections/${connections[0]?.id ?? ''}`;
    expect(await ok(keeper, 'POST', `${connection}/stop`)).toMatchObject({ allowed: false });
    // What waited is refused, and the funder is told so and no more.
    expect((await readRequest(pending.id)).status).toBe('refused');
    expect(await refused(asker, 'POST', at, { purpose: 'Fourth year', closesOn: null })).toContain(
      'not taking new requests from you',
    );
    const { requests } = await ok<RequestList>(asker, 'GET', '/console/profile-requests');
    expect(requests.map(({ purpose }) => purpose)).not.toContain('Fourth year');

    // A code from a stopped funder is not spent by trying it.
    const fresh = await ok<ProfileRequest>(
      asker,
      'POST',
      '/console/profile-requests',
      newRequest(),
    );
    const { code } = await ok<RequestCode>(
      asker,
      'POST',
      `/console/profile-requests/${fresh.id}/code`,
    );
    expect(await refused(keeper, 'POST', '/console/profile-shares/open', { code })).toContain(
      'You have stopped sharing with this funder.',
    );
    await ok(keeper, 'POST', `${connection}/allow`);
    await ok(keeper, 'POST', '/console/profile-shares/open', { code });
    // Stopping never takes back what was given.
    await ok(asker, 'GET', `/console/received-profiles/${received.id}`);
  });
});

describe('a share that does not go', () => {
  it('tells the funder that a document got no answer, and not that there is none (#1212)', async () => {
    const wanted = (name: string) => ({ code: null, name, needed: false });
    const opened = await openedShare({ documents: [wanted('Annual plan'), wanted('Travel plan')] });
    await ok(keeper, 'PUT', `/console/profile-shares/${opened.share.id}`, {
      sections: opened.share.sections,
      documents: [
        { position: 0, documentId: null, notHeld: false },
        { position: 1, documentId: null, notHeld: true },
      ],
    });
    await ok(
      keeper,
      'POST',
      `/console/profile-shares/${opened.share.id}/approve`,
      await asShown(opened.share),
    );
    const { receivedId } = await readRequest(opened.request.id);
    const got = await ok<ReceivedProfile>(
      asker,
      'GET',
      `/console/received-profiles/${receivedId ?? ''}`,
    );
    expect(got.documents).toMatchObject([
      { title: null, notHeld: false },
      { title: null, notHeld: true },
    ]);
  });

  it('is refused with a reason the funder never sees', async () => {
    const { request, share } = await openedShare();
    const reason = 'We are not applying after all.';
    expect(
      await ok(keeper, 'POST', `/console/profile-shares/${share.id}/refuse`, { reason }),
    ).toMatchObject({ status: 'refused', reason, content: null, people: [] });
    const answered = await send(asker, 'GET', `/console/profile-requests/${request.id}`);
    expect(answered.json()).toMatchObject({ status: 'refused', receivedId: null });
    expect(answered.body).not.toContain(reason);
  });

  it('cannot be approved once the funder has cancelled, and leaves nothing behind', async () => {
    const { request, share } = await openedShare({
      sections: ['details'],
      documents: [],
    });
    await ok(asker, 'POST', `/console/profile-requests/${request.id}/cancel`);
    expect(
      await refused(
        keeper,
        'POST',
        `/console/profile-shares/${share.id}/approve`,
        await asShown(share),
      ),
    ).toContain('The funder has closed this request');
    const still = await ok<Share>(keeper, 'GET', `/console/profile-shares/${share.id}`);
    expect(still.status).toBe('waiting');
    await refused(asker, 'POST', `/console/profile-requests/${request.id}/cancel`);
  });

  it('is closed after its last day', async () => {
    const { request, share } = await openedShare();
    await asMigratorIn(funder.id, (client) =>
      client.query('UPDATE passport.profile_request SET closes_on = $2 WHERE id = $1', [
        request.id,
        day(-2),
      ]),
    );
    await asMigratorIn(charity.id, (client) =>
      client.query('UPDATE passport.share SET closes_on = $2 WHERE id = $1', [share.id, day(-2)]),
    );
    expect((await readRequest(request.id)).status).toBe('closed');
    const { shares } = await ok<ShareList>(keeper, 'GET', '/console/profile-shares?status=closed');
    expect(shares.map(({ id }) => id)).toEqual([share.id]);
    await refused(
      keeper,
      'POST',
      `/console/profile-shares/${share.id}/approve`,
      await asShown(share),
    );
    const { counts } = await ok<RequestList>(asker, 'GET', '/console/profile-requests');
    expect(counts.find(({ status }) => status === 'closed')?.count).toBe(1);
  });
});

describe('who may do what', () => {
  it('leaves choosing to the keepers of a profile, and asking to the funder’s programme staff', async () => {
    const manager = await addMember(charity, 'console', 'programme_manager');
    const analyst = await addMember(funder, 'console', 'analyst');
    expect((await send(analyst, 'GET', '/console/profile-requests')).statusCode).toBe(403);
    const { share } = await openedShare();
    const at = `/console/profile-shares/${share.id}`;
    expect((await send(manager, 'POST', `${at}/approve`)).statusCode).toBe(403);
    expect((await send(manager, 'POST', `${at}/refuse`, { reason: '' })).statusCode).toBe(403);
  });

  it('keeps each side, and everybody else, out of the other’s records', async () => {
    const { request, share } = await openedShare();
    const approved = await approve(share);
    const { receivedId } = await readRequest(request.id);
    const third = await createTestTenant();
    await switchModule(third, 'passport');
    const stranger = await addMember(third, 'console', 'tenant_admin');
    const admin = await addMember(funder, 'console', 'tenant_admin');
    const missing = async (member: Member, path: string) => {
      expect((await send(member, 'GET', path)).statusCode, path).toBe(404);
    };
    await missing(admin, `/console/profile-shares/${approved.id}`);
    await missing(keeper, `/console/profile-requests/${request.id}`);
    await missing(keeper, `/console/received-profiles/${receivedId ?? ''}`);
    await missing(stranger, `/console/profile-shares/${approved.id}`);
    await missing(stranger, `/console/profile-requests/${request.id}`);
    await missing(stranger, `/console/received-profiles/${receivedId ?? ''}`);
    const document = approved.documents[0]?.documentId ?? '';
    await missing(admin, `${AT}/documents/${document}`);
  });

  it('refuses a request for an application that is not the organisation’s', async () => {
    expect(
      await refused(
        asker,
        'POST',
        '/console/profile-requests',
        newRequest({ applicationId: randomUUID() }),
      ),
    ).toBe('This application is not from the organisation you chose.');
  });

  it('slows down somebody trying codes', async () => {
    const guesser = await addMember(charity, 'console', 'tenant_admin');
    const statuses: number[] = [];
    for (let tries = 0; tries < 21; tries += 1) {
      const response = await send(guesser, 'POST', '/console/profile-shares/open', {
        code: '0'.repeat(20),
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.slice(0, 20).every((status) => status === 409)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe('sets of questions', () => {
  it('are kept, renamed and removed by the funder', async () => {
    const at = '/console/profile-request-templates';
    const added = await ok<{ id: string; updatedAt: string }>(asker, 'POST', at, {
      name: 'Small grants',
      ...asked,
      forApplicants: false,
    });
    await refused(asker, 'POST', at, {
      name: 'small GRANTS',
      ...asked,
      forApplicants: false,
    });
    const set = { name: 'Small grants 2027', ...asked, documents: [], forApplicants: false };
    const { updatedAt } = await ok<{ updatedAt: string }>(asker, 'PUT', `${at}/${added.id}`, set);
    const renamed = { ...set, name: 'Small grants 2028' };
    await savesFrom(asker, `${at}/${added.id}`, renamed, added.updatedAt, updatedAt);
    const [changed] = (await events(funder, 'passport.request_template.changed')).filter(
      ({ changes }) => 'passport.request_template.documents' in (changes as object),
    );
    expect(changed?.changes).toMatchObject({
      'passport.request_template.documents': {
        before: expect.stringContaining(asked.documents[0]?.name ?? '') as unknown,
      },
    });
    expect(await ok(asker, 'GET', at)).toMatchObject({
      templates: [
        {
          id: added.id,
          name: 'Small grants 2028',
          sections: asked.sections,
          documents: [],
          forApplicants: false,
        },
      ],
    });
    await ok(asker, 'DELETE', `${at}/${added.id}`);
    expect(await ok(asker, 'GET', at)).toEqual({ templates: [] });
  });
});

describe('an applicant asking for a code', () => {
  let applicant: Member;
  let own: string;
  let applicantOrganisation: string;
  const at = (id: string) => `/portal/applications/${id}/profile-request`;
  const templates = '/console/profile-request-templates';

  /** An application by a new applicant, from an organisation or in their own name. */
  async function apply(change: Record<string, unknown> = {}) {
    const member = await addMember(funder, 'portal', 'applicant');
    const made = await asMigratorIn(funder.id, async (client) => {
      const parts = {
        ...(await addParts(client, funder)),
        member: member.membershipId,
        person: await addPerson(client, funder, { user_id: member.userId }),
      };
      return {
        id: await insertRow(client, 'grants.application', applicationRow(funder, parts, change)),
        organisation: parts.organisation,
      };
    });
    return { member, ...made };
  }

  beforeAll(async () => {
    const made = await apply();
    ({ member: applicant, id: own, organisation: applicantOrganisation } = made);
  });

  it('is offered nothing until the funder offers a set of questions', async () => {
    expect(await ok<ApplicantShare>(applicant, 'GET', at(own))).toEqual({
      offered: false,
      sections: [],
      documents: [],
      state: 'none',
      opened: false,
      closesOn: null,
    });
    expect(await refused(applicant, 'POST', at(own))).toBe(
      'This funder does not take a Fairfold profile with this application.',
    );
  });

  it('takes the one set on offer, and the last one offered wins', async () => {
    const first = await ok<{ id: string }>(asker, 'POST', templates, {
      name: 'First offer',
      sections: ['details'],
      documents: [],
      forApplicants: true,
    });
    await ok(asker, 'POST', templates, { name: 'Second offer', ...asked, forApplicants: true });
    const listed = await ok<{ templates: { name: string; forApplicants: boolean }[] }>(
      asker,
      'GET',
      templates,
    );
    expect(listed.templates.filter(({ forApplicants }) => forApplicants)).toEqual([
      expect.objectContaining({ name: 'Second offer' }),
    ]);
    expect(
      (await events(funder, 'passport.request_template.changed')).map(({ entity_id }) => entity_id),
    ).toContain(first.id);
    expect(await ok<ApplicantShare>(applicant, 'GET', at(own))).toMatchObject({
      offered: true,
      ...asked,
      state: 'none',
    });
  });

  it('gives a code that opens in the organisation’s own workspace, and only the latest works', async () => {
    const first = await ok<ApplicantCode>(applicant, 'POST', at(own));
    const second = await ok<ApplicantCode>(applicant, 'POST', at(own));
    expect(second.code).not.toBe(first.code);
    const { requests } = await ok<RequestList>(
      asker,
      'GET',
      `/console/profile-requests?organisation=${applicantOrganisation}`,
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]?.purpose).toMatch(/^.+, .+$/);

    await refused(keeper, 'POST', '/console/profile-shares/open', { code: first.code });
    const share = await ok<Share>(keeper, 'POST', '/console/profile-shares/open', {
      code: second.code,
    });
    expect(await ok<ApplicantShare>(applicant, 'GET', at(own))).toMatchObject({
      state: 'open',
      opened: true,
    });
    expect(await refused(applicant, 'POST', at(own))).toBe(
      'Your organisation already has this request in its workspace. Answer it there.',
    );

    await approve(share);
    expect(await ok<ApplicantShare>(applicant, 'GET', at(own))).toMatchObject({
      offered: true,
      state: 'received',
      closesOn: null,
    });
    const newer = await ok<ApplicantCode>(applicant, 'POST', at(own));
    expect(newer.code).not.toBe(second.code);
  });

  it('is for the applicant’s own application and nobody else’s', async () => {
    const { member: other } = await apply();
    for (const method of ['GET', 'POST'] as const) {
      expect((await send(other, method, at(own))).statusCode).toBe(404);
      expect((await send(applicant, method, at(randomUUID()))).statusCode).toBe(404);
      expect((await send(asker, method, at(own))).statusCode).not.toBe(200);
    }
  });

  it('is not offered to somebody applying in their own name', async () => {
    const alone = await apply({ organisation_id: null, applicant_kind: 'individual' });
    expect(await ok<ApplicantShare>(alone.member, 'GET', at(alone.id))).toMatchObject({
      offered: false,
    });
    await refused(alone.member, 'POST', at(alone.id));
  });
});

const nobody = randomUUID();
const seat = {
  role: 'Trustee',
  isTrustee: true,
  isMainContact: false,
  isSignatory: false,
  startedOn: null,
  endedOn: null,
};
const year = {
  endedOn: '2025-03-31',
  incomeMinor: 100_00,
  spendingMinor: 90_00,
  reservesMinor: null,
  employees: null,
  volunteers: null,
  accountsChecked: 'not_checked',
  documentId: null,
};
const account = {
  accountName: 'Somebody Else',
  bankName: 'Example Bank',
  lastFour: '9999',
  documentId: null,
};
const version = {
  fileId: nobody,
  approvedOn: null,
  expiresOn: null,
  neverExpires: true,
  note: '',
};
const kind = { name: 'Taken over', guidance: '', needed: true, lastsMonths: 12, remindDays: 30 };
const template = { name: 'Taken over', ...asked, forApplicants: false };

/** A valid body for each route that takes one, by its name in `passportRoutes`. */
const bodies: Readonly<Record<string, object>> = {
  startProfile: { name: 'Taken over' },
  updateProfile: {
    name: 'Taken over',
    otherName: '',
    legalForm: '',
    charityNumber: '',
    companyNumber: '',
    foundedOn: null,
    purpose: '',
    activities: '',
    beneficiaries: '',
    worksIn: '',
    email: '',
    phone: '',
    website: '',
    addressLine1: '',
    addressLine2: '',
    town: '',
    postcode: '',
    country: 'GB',
  },
  addExtraDetail: { label: 'Taken over', answer: '' },
  updateExtraDetail: { label: 'Taken over', answer: '' },
  addProfilePerson: { personId: nobody, newPerson: null, ...seat },
  updateProfilePerson: seat,
  addProfileYear: year,
  updateProfileYear: year,
  addBankEvidence: account,
  updateBankEvidence: account,
  addDocument: { kindId: nobody, title: 'Taken over', ...version },
  updateDocument: { kindId: nobody, title: 'Taken over', archived: true },
  addDocumentVersion: version,
  setVersionExpiry: { expiresOn: day(5) },
  addDocumentKind: kind,
  updateDocumentKind: { ...kind, archived: true },
  openShare: { code: '0'.repeat(20) },
  chooseShare: { sections: [], documents: [] },
  approveShare: { reading: 'synthetic-reading' },
  refuseShare: { reason: 'No.' },
  makeRequest: {
    organisationId: nobody,
    applicationId: null,
    purpose: 'Taken over',
    ...asked,
    closesOn: null,
  },
  askAgain: { purpose: 'Taken over', closesOn: null },
  linkReceivedPerson: { personId: null },
  addRequestTemplate: template,
  updateRequestTemplate: template,
};

describe('every route that names a record', () => {
  it('finds nothing of another workspace’s, and turns away a reviewer and anyone signed out', async () => {
    // Something of every kind, on both sides.
    await ok(keeper, 'POST', `${AT}/extra-details`, { label: 'Step-free', answer: 'Yes' });
    await ok(keeper, 'POST', `${AT}/years`, year);
    const questions = await ok<{ id: string }>(
      asker,
      'POST',
      '/console/profile-request-templates',
      { ...template, name: `Walk ${randomUUID()}` },
    );
    const { request, share } = await openedShare();
    await approve(share);
    const { receivedId } = await readRequest(request.id);
    const received = await ok<ReceivedProfile>(
      asker,
      'GET',
      `/console/received-profiles/${receivedId ?? ''}`,
    );
    const profile = await ok<OrganisationProfile>(keeper, 'GET', AT);
    const application = randomUUID();
    const real: Readonly<Record<string, string | undefined>> = {
      profileId: profile.details?.id,
      detailId: profile.extraDetails[0]?.id,
      yearId: profile.years[0]?.id,
      accountId: profile.bankAccounts[0]?.id,
      kindId: kinds[0]?.id,
      versionId: policy.versions[0]?.id,
      shareId: share.id,
      connectionId: share.connectionId,
      requestId: request.id,
      receivedId: received.id,
      templateId: questions.id,
      applicationId: application,
    };
    const idFor = (path: string, name: string): string => {
      const theirs = path.startsWith('/console/received-profiles');
      const id =
        name === 'documentId'
          ? theirs
            ? received.documents[0]?.id
            : policy.id
          : name === 'entryId'
            ? theirs
              ? received.people[0]?.id
              : profile.people[0]?.id
            : real[name];
      if (id === undefined) throw new Error(`No ${name} for ${path}.`);
      return id;
    };

    const outside = await createTestTenant();
    const stranger = await addMember(outside, 'console', 'tenant_admin');
    await switchModule(outside, 'passport');
    const elsewhere = await addMember(outside, 'portal', 'applicant');
    const reviewer = await addMember(charity, 'console', 'reviewer');

    const statement = `SELECT
      (SELECT count(*) FROM app.audit_event WHERE action LIKE 'passport.%')::int AS events,
      (SELECT string_agg(d::text, '' ORDER BY d.id) FROM passport.profile d) AS profile`;
    const state = () =>
      Promise.all(
        [charity, funder].map((tenant) =>
          asMigratorIn(
            tenant.id,
            async (client) =>
              (await client.query<{ events: number; profile: string | null }>(statement)).rows,
          ),
        ),
      );
    const before = await state();

    let named = 0;
    for (const [name, route] of Object.entries(passportRoutes)) {
      const portal = route.audience === 'portal';
      const path = route.path.replace(/:(\w+)/g, (_, param: string) => idFor(route.path, param));
      const missing = route.path.replace(/:\w+/g, () => randomUUID());
      const body = 'body' in route && !('raw' in route.body) ? bodies[name] : undefined;
      const about = `${route.method} ${route.path}`;

      if ('body' in route && !('raw' in route.body))
        expect(body, `a body for ${name}`).toBeDefined();
      const signedOut = await api.inject({
        method: route.method,
        url: `/api${path}`,
        headers: { host: portal ? 'apply.example.org' : 'console.example.org' },
        ...(body === undefined ? {} : { payload: body }),
      });
      expect(signedOut.statusCode, `${about}, signed out`).toBe(401);
      if (!portal) {
        const refusedTo =
          name === 'uploadProfileFile'
            ? await uploadAs(reviewer, 'Taken over.pdf')
            : await send(reviewer, route.method, path, body);
        expect(refusedTo.statusCode, `${about}, as a reviewer`).toBe(403);
      }
      if (path === route.path) continue;
      named += 1;
      const caller = portal ? elsewhere : stranger;
      const theirs = await send(caller, route.method, path, body);
      const none = await send(caller, route.method, missing, body);
      expect(theirs.statusCode, `${about}: ${theirs.body}`).toBe(404);
      const plain = (text: string) => ({ ...(JSON.parse(text) as object), requestId: '' });
      expect(plain(theirs.body), about).toEqual(plain(none.body));
    }
    expect(named).toBeGreaterThan(30);
    expect(await state()).toEqual(before);
  });
});
