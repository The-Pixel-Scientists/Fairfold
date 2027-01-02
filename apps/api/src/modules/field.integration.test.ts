// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App through the whole API against the test database as app_api
// (ADR 0080), with a monitoring visit as the record that goes out: who may
// take one out, what comes back, and what happens when two people changed
// the same answer. Photos go through the development SeaweedFS and clamd.
// Every name is invented.

import { randomUUID } from 'node:crypto';

import { fieldRefusals, type Packet, type Submission } from '@pixel-scientists/field/contracts';
import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addOrganisation } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { addMember, events, png, type Member } from '../../test/settings-api.ts';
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

let api: FastifyInstance;
let database: ApiDatabase;
let tenant: TestTenant;
let other: TestTenant;
/** Goes on every visit. */
let officer: Member;
/** Another officer, who may record visits and oversees every send. */
let colleague: Member;
let admin: Member;
let reviewer: Member;
let stranger: Member;
let organisation: string;
let checklist: { id: string; version: { id: string; items: { id: string }[] } };
let membershipId: string;

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41498',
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
    ...composeModules({ publicTenants: database.publicTenants, database, jobs, settings }),
  });
  tenant = await createTestTenant();
  other = await createTestTenant();
  officer = await addMember(tenant, 'console', 'due_diligence_officer');
  colleague = await addMember(tenant, 'console', 'due_diligence_officer');
  admin = await addMember(tenant, 'console', 'tenant_admin');
  reviewer = await addMember(tenant, 'console', 'reviewer');
  stranger = await addMember(other, 'console', 'due_diligence_officer');
  organisation = await asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant));
  for (const each of [tenant, other]) {
    await switchModule(each, 'assure');
    await switchModule(each, 'field');
  }
  checklist = await ok(
    send(officer, 'POST', '/console/checklists', {
      name: 'Site visit',
      items: [
        { id: randomUUID(), label: 'Is the hall in use?', kind: 'yes_no', required: true },
        { id: randomUUID(), label: 'A photo of the hall', kind: 'file', required: false },
      ],
    }),
  );
  const choices = await ok<{ members: { membershipId: string }[] }>(
    send(officer, 'GET', '/console/visit-choices'),
  );
  membershipId = await asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM app.membership WHERE user_id = $1',
      [officer.userId],
    );
    return rows[0]?.id ?? '';
  });
  expect(choices.members.map((member) => member.membershipId)).toContain(membershipId);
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

function send(
  member: Member,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: object,
  key: string = randomUUID(),
) {
  return api.inject({
    method,
    url: `/api${path}`,
    headers: { ...headersOf(member), ...(method === 'POST' ? { 'idempotency-key': key } : {}) },
    ...(body === undefined ? {} : { payload: body }),
  });
}

async function ok<T>(response: ReturnType<typeof send>): Promise<T> {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBeLessThan(300);
  return answered.body === '' ? (undefined as T) : answered.json<T>();
}

async function refused(response: ReturnType<typeof send>, status: number, detail?: string) {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  if (detail !== undefined) expect(answered.json<{ detail: string }>().detail).toBe(detail);
}

interface VisitView {
  id: string;
  findings: string;
  planned: boolean;
  visitedOn: string;
  followUps: { action: string }[];
  evidence: { fileId: string; caption: string; itemId: string | null }[];
  checklistAnswers: Record<string, { kind: string; value: string }>;
}

const base = {
  visitedOn: '2026-12-01',
  planned: true,
  type: 'in_person',
  attendeePersonIds: [],
  findings: '',
  followUps: [],
  evidence: [],
};

const plan = (change: object = {}) =>
  ok<VisitView>(
    send(officer, 'POST', '/console/visits', {
      ...base,
      organisationId: organisation,
      applicationId: null,
      goingIds: [membershipId],
      checklistId: checklist.id,
      ...change,
    }),
  );

const change = (visit: VisitView, values: object) =>
  ok(send(colleague, 'PUT', `/console/visits/${visit.id}`, { ...base, ...values }));

const phone = async (member: Member = officer) =>
  (
    await ok<{ deviceId: string }>(
      send(member, 'POST', '/console/my-phones', { name: 'Work phone' }),
    )
  ).deviceId;

const take = (deviceId: string, recordId: string, member: Member = officer) =>
  send(member, 'POST', '/console/field-packets', { deviceId, kind: 'assure.visit', recordId });

const read = (visit: { id: string }) =>
  ok<VisitView>(send(colleague, 'GET', `/console/visits/${visit.id}`));

const visitHistory = async (visit: { id: string }) =>
  (
    await ok<{ events: { action: string; changes: Record<string, unknown> }[] }>(
      send(colleague, 'GET', `/console/visits/${visit.id}/history`),
    )
  ).events;

/** What the visit's history says a phone sent and nobody used. */
const unused = async (visit: { id: string }) =>
  (await visitHistory(visit))
    .filter(({ action }) => action === 'assure.visit.phone_answers_not_used')
    .map(({ changes }) => changes);

const sendBack = (packetId: string, answers: object, more: object = {}, key?: string) =>
  send(
    officer,
    'POST',
    `/console/field-packets/${packetId}/submission`,
    {
      sendId: randomUUID(),
      capturedAt: '2026-12-01T10:00:00.000Z',
      answers,
      photos: [],
      ...more,
    },
    key,
  );

const upload = (packetId: string, bytes = png()) =>
  api.inject({
    method: 'POST',
    url: `/api/console/field-packets/${packetId}/files`,
    headers: {
      ...headersOf(officer),
      'content-type': 'application/octet-stream',
      'file-name': encodeFileNameHeader('Photo 1.png'),
      'idempotency-key': randomUUID(),
    },
    payload: bytes,
  });

const [hall, photoItem] = [0, 1].map(
  (index) => () => `item.${checklist.version.items[index]?.id ?? ''}`,
) as [() => string, () => string];

describe('taking a visit out', () => {
  it("lists the planned visits the member is going on, and no one else's", async () => {
    const visit = await plan();
    const mine = await ok<{ items: { recordId: string; kindLabel: string }[] }>(
      send(officer, 'GET', '/console/field-work'),
    );
    expect(mine.items.find(({ recordId }) => recordId === visit.id)).toMatchObject({
      kindLabel: 'Monitoring visit',
      title: 'Northfield Allotment Society',
      on: '2026-12-01',
      phones: [],
    });
    const theirs = await ok<{ items: unknown[] }>(send(colleague, 'GET', '/console/field-work'));
    expect(theirs.items).toEqual([]);
    await refused(take(await phone(colleague), visit.id, colleague), 409, fieldRefusals.cannotGo);
  });

  it('gives the phone the questions, the answers and what to know, and audits the read', async () => {
    const visit = await plan({ findings: 'Bring the map.' });
    const deviceId = await phone();
    const key = randomUUID();
    const body = { deviceId, kind: 'assure.visit', recordId: visit.id };
    const packet = await ok<Packet>(send(officer, 'POST', '/console/field-packets', body, key));
    expect(packet.answers).toMatchObject({
      made: 'no',
      madeOn: '',
      visitedOn: '2026-12-01',
      type: 'in_person',
      findings: 'Bring the map.',
      [hall()]: '',
    });
    expect(packet.fields.map(({ id }) => id)).toEqual([
      'made',
      'madeOn',
      'visitedOn',
      'type',
      hall(),
      photoItem(),
      'findings',
      'followUps',
    ]);
    expect(packet.photoRoom).toBe(20);
    expect(Date.parse(packet.expiresAt) - Date.parse(packet.takenOutAt)).toBeGreaterThan(
      6.9 * 86_400_000,
    );
    // The same request again answers with the same packet.
    expect((await ok<Packet>(send(officer, 'POST', '/console/field-packets', body, key))).id).toBe(
      packet.id,
    );
    expect((await events(tenant, 'field.packet.taken_out')).map((e) => e.entity_id)).toContain(
      packet.id,
    );
    expect((await events(tenant, 'assure.visit.viewed')).map((e) => e.entity_id)).toContain(
      visit.id,
    );
    // Taken out again, the first copy is closed.
    await ok(take(deviceId, visit.id));
    await refused(sendBack(packet.id, { findings: 'x' }), 409, fieldRefusals.closed);
  });

  it("refuses another member's phone, another tenant's visit and a member with no permission", async () => {
    const visit = await plan();
    const deviceId = await phone();
    await refused(take(deviceId, visit.id, colleague), 404);
    await refused(take(await phone(stranger), visit.id, stranger), 404);
    await refused(send(reviewer, 'GET', '/console/field-work'), 403);
  });

  it('offers nothing while the owning tool is off or the organisation switched the kind off', async () => {
    const visit = await plan();
    const deviceId = await phone();
    await switchModule(tenant, 'assure', false);
    expect((await ok<{ items: [] }>(send(officer, 'GET', '/console/field-work'))).items).toEqual(
      [],
    );
    await refused(take(deviceId, visit.id), 404);
    await switchModule(tenant, 'assure');
    const rules = { holdDays: 7, lockMinutes: 10, passcodeTries: 10, photos: true };
    await ok(
      send(admin, 'PUT', '/console/field-settings', { ...rules, kindsOff: ['assure.visit'] }),
    );
    await refused(take(deviceId, visit.id), 409, fieldRefusals.kindOff);
    await ok(send(admin, 'PUT', '/console/field-settings', { ...rules, kindsOff: [] }));
    await refused(send(officer, 'GET', '/console/field-settings'), 403);
  });
});

describe('sending a visit back', () => {
  it('takes the time it arrived for a visit whose phone was set to a year still to come', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    const claimed = '2099-01-01T10:00:00.000Z';
    const sent = await ok<{ id: string; capturedAt: string; receivedAt: string }>(
      sendBack(packet.id, { findings: 'Busy.' }, { capturedAt: claimed }),
    );
    expect(sent.capturedAt).toBe(sent.receivedAt);
    // What the phone said is kept in the audit log.
    const received = (await events(tenant, 'field.submission.received')).find(
      ({ entity_id }) => entity_id === sent.id,
    );
    expect(received?.changes).toMatchObject({
      'field.submission.captured_at': { before: claimed, after: sent.receivedAt },
    });
  });

  it('takes the time a visit was taken out for a phone whose clock is behind (#1204)', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    const claimed = '1999-01-01T10:00:00.000Z';
    const sent = await ok<{ id: string; capturedAt: string }>(
      sendBack(packet.id, { findings: 'Busy.' }, { capturedAt: claimed }),
    );
    expect(sent.capturedAt).toBe(packet.takenOutAt);
    const received = (await events(tenant, 'field.submission.received')).find(
      ({ entity_id }) => entity_id === sent.id,
    );
    expect(received?.changes).toMatchObject({
      'field.submission.captured_at': { before: claimed, after: packet.takenOutAt },
    });
  });

  it('records the day a visit was made, and refuses one after today (#1204)', async () => {
    const day = (from: number) =>
      new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
    const notYet =
      "A visit that has taken place can't have a day after today. Change the date to the day it took place, then try again.";
    const visit = await plan({ visitedOn: day(8) });
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await refused(sendBack(packet.id, { made: 'yes', madeOn: day(2) }), 409, notYet);
    // As a phone sends it that took the visit out before it asked for the day.
    await refused(sendBack(packet.id, { made: 'yes' }), 409, notYet);
    // Refused before anything waits, though a colleague changed the findings too.
    await change(visit, { visitedOn: day(8), findings: 'Theirs' });
    await refused(sendBack(packet.id, { made: 'yes', findings: 'Mine' }), 409, notYet);
    expect(await read(visit)).toMatchObject({ planned: true, visitedOn: day(8) });

    await ok(sendBack(packet.id, { made: 'yes', madeOn: day(-1) }));
    expect(await read(visit)).toMatchObject({ planned: false, visitedOn: day(-1) });

    // A visit still to come may move to another day ahead.
    const moved = await plan({ visitedOn: day(8) });
    const second = await ok<Packet>(take(await phone(), moved.id));
    await ok(sendBack(second.id, { visitedOn: day(20) }));
    expect(await read(moved)).toMatchObject({ planned: true, visitedOn: day(20) });
  });

  it('applies answers nobody else touched, adds actions and links a photo to its question', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    // Someone else changes another answer meanwhile, and the phone's leave it alone.
    await change(visit, { visitedOn: '2026-12-02' });
    const uploaded = await upload(packet.id);
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const fileId = uploaded.json<{ id: string }>().id;
    const sendId = randomUUID();
    const answers = {
      made: 'yes',
      [hall()]: 'yes',
      findings: 'Busy and warm.',
      followUps: ['Send the safeguarding policy'],
    };
    const photos = [{ fileId, fieldId: photoItem(), caption: 'The main hall' }];
    const sent = await ok<Submission>(sendBack(packet.id, answers, { sendId, photos }));
    expect(sent).toMatchObject({
      status: 'applied',
      clashCount: 0,
      photoCount: 1,
      canSettle: false,
    });
    expect(sent.changed.every(({ outcome }) => outcome === 'applied')).toBe(true);

    const now = await read(visit);
    expect(now).toMatchObject({
      planned: false,
      visitedOn: '2026-12-02',
      findings: 'Busy and warm.',
      followUps: [{ action: 'Send the safeguarding policy' }],
      evidence: [{ fileId, caption: 'The main hall', itemId: checklist.version.items[1]?.id }],
    });
    expect(Object.values(now.checklistAnswers)).toEqual([{ kind: 'yes_no', value: 'yes' }]);

    // The phone tries again after a lost reply: the same send, and then a different one.
    expect((await ok<Submission>(sendBack(packet.id, answers, { sendId, photos }))).id).toBe(
      sent.id,
    );
    await refused(sendBack(packet.id, { findings: 'More' }), 409, fieldRefusals.sentBefore);
  });

  it('keeps every action a phone adds, and refuses a send the visit has no room for (#1202)', async () => {
    const actions = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, nth) => `Action ${String(from + nth)}`);
    const held = actions(1, 48).map((action) => ({ action, dueOn: null, done: false }));
    const visit = await plan({ followUps: held });
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await ok(sendBack(packet.id, { followUps: actions(49, 53) }));
    const now = await read(visit);
    expect(now.followUps.map(({ action }) => action)).toEqual(actions(1, 53));
    // The console's own form still saves it.
    await change(visit, { followUps: now.followUps });

    const full = await plan({
      followUps: actions(1, 199).map((action) => ({ action, dueOn: null, done: false })),
    });
    const second = await ok<Packet>(take(await phone(), full.id));
    await refused(
      sendBack(second.id, { followUps: ['One more', 'And another'] }),
      409,
      'This visit would have more than 200 follow-up actions, the most it can hold. Remove some in the console, then send again.',
    );
    // Nothing was taken in, so the phone can send it again.
    expect((await read(full)).followUps).toHaveLength(199);
    await ok(sendBack(second.id, { followUps: ['One more'] }));
  });

  it('holds every changed answer when one clashes, and settles them by a choice for each', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await change(visit, { findings: 'Closed when I rang.' });
    const sent = await ok<Submission>(
      sendBack(packet.id, { made: 'yes', findings: 'Open and busy.', followUps: ['Ring them'] }),
    );
    expect(sent.status).toBe('waiting');
    expect(sent.clashes).toMatchObject([
      { field: { id: 'findings' }, record: 'Closed when I rang.', phone: 'Open and busy.' },
    ]);
    expect(sent.waiting.map(({ field }) => field.id)).toEqual(['made']);
    const held = await read(visit);
    expect(held).toMatchObject({
      planned: true,
      findings: 'Closed when I rang.',
      followUps: [{ action: 'Ring them' }],
    });

    const url = `/console/field-sends/${sent.id}`;
    const settle = (seen: string, keep: string) =>
      send(colleague, 'POST', `${url}/settle`, { choices: { findings: { seen, keep } } });
    await refused(
      send(colleague, 'POST', `${url}/settle`, { choices: {} }),
      409,
      fieldRefusals.movedOn,
    );
    await change(visit, {
      findings: 'Closed on Mondays.',
      followUps: held.followUps.map(({ action }) => ({ action, dueOn: null, done: false })),
    });
    await refused(settle('Closed when I rang.', 'Open and busy.'), 409, fieldRefusals.movedOn);
    const settled = await ok<Submission>(
      settle('Closed on Mondays.', 'Open and busy. Closed on Mondays.'),
    );
    expect(settled).toMatchObject({
      status: 'applied',
      clashes: [],
      waiting: [],
      canSettle: false,
    });
    expect(settled.changed.find(({ fieldId }) => fieldId === 'findings')?.outcome).toBe(
      'rewritten',
    );
    expect(await read(visit)).toMatchObject({
      planned: false,
      findings: 'Open and busy. Closed on Mondays.',
    });
    await refused(settle('a', 'b'), 409, fieldRefusals.settled);
    // What the phone said is in the visit's history, as the answer it clashed with is (ADR 0141).
    expect(await unused(visit)).toEqual([
      { 'assure.monitoring_visit.findings': { before: 'Open and busy.' } },
    ]);
    // Nothing the phone sent stays behind in the Field App once it is settled.
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<{ answers: object; base: object }>(
        `SELECT s.answers, p.base FROM field.submission s JOIN field.packet p ON p.id = s.packet_id
          WHERE s.id = $1`,
        [sent.id],
      ),
    );
    expect(rows).toEqual([{ answers: {}, base: {} }]);
  });

  it('leaves the record alone when the waiting answers are not wanted', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await change(visit, { findings: 'Theirs' });
    const sent = await ok<Submission>(sendBack(packet.id, { findings: 'Mine' }));
    const dropped = await ok<Submission>(
      send(officer, 'POST', `/console/field-sends/${sent.id}/discard`),
    );
    expect(dropped).toMatchObject({ status: 'discarded', canSettle: false });
    expect((await read(visit)).findings).toBe('Theirs');
    expect(await unused(visit)).toEqual([
      { 'assure.monitoring_visit.findings': { before: 'Mine' } },
    ]);
  });

  it('keeps every answer not used in words, and none that was used', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await change(visit, { findings: 'Theirs', type: 'phone_call' });
    const sent = await ok<Submission>(
      sendBack(packet.id, { made: 'yes', type: 'video_call', findings: 'Mine' }),
    );
    expect(sent.clashes.map(({ field }) => field.id).sort()).toEqual(['findings', 'type']);
    await ok(
      send(officer, 'POST', `/console/field-sends/${sent.id}/settle`, {
        choices: {
          findings: { seen: 'Theirs', keep: 'Mine' },
          type: { seen: 'phone_call', keep: 'phone_call' },
        },
      }),
    );
    expect(await unused(visit)).toEqual([
      { 'assure.monitoring_visit.visit_type': { before: 'Video call' } },
    ]);
    const held = (await visitHistory(visit)).flatMap(({ changes }) => Object.entries(changes));
    expect(held).toContainEqual(['assure.monitoring_visit.findings', { before: 'Theirs' }]);
  });

  it('refuses an answer to a question that is not on the record, and too long a wait for a scan', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await refused(sendBack(packet.id, { elsewhere: 'x' }), 409, fieldRefusals.unknownAnswer);
    await refused(sendBack(packet.id, { type: 'by_boat' }), 409, fieldRefusals.unknownAnswer);
    await refused(
      sendBack(
        packet.id,
        {},
        { photos: [{ fileId: randomUUID(), fieldId: null, caption: 'Not there' }] },
      ),
      409,
      fieldRefusals.notReady,
    );
    expect((await upload(packet.id, Buffer.from('%PDF-1.7\n%%EOF\n'))).statusCode).toBe(400);
  });
});

describe('who sees what was sent', () => {
  it("shows a member their own, everyone's to those who oversee them, and nothing across tenants", async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    const sent = await ok<Submission>(sendBack(packet.id, { findings: 'Seen.' }));
    const list = (member: Member, query = '') =>
      ok<{ submissions: Submission[] }>(send(member, 'GET', `/console/field-sends${query}`));
    const ids = async (member: Member, query?: string) =>
      (await list(member, query)).submissions.map(({ id }) => id);
    expect(await ids(officer)).toContain(sent.id);
    expect(await ids(colleague)).not.toContain(sent.id);
    expect(await ids(colleague, '?whose=everyone')).toContain(sent.id);
    expect(await ids(officer, '?status=waiting')).not.toContain(sent.id);
    expect(await ids(officer, '?from=2099-01-01')).toEqual([]);
    expect(await ids(stranger, '?whose=everyone')).toEqual([]);
    await refused(send(stranger, 'GET', `/console/field-sends/${sent.id}`), 404);
    expect((await list(officer)).submissions[0]).toMatchObject({
      title: 'Northfield Allotment Society',
      path: `/assure/visits/${visit.id}`,
    });

    const overview = await ok<{ whose: string; months: { sent: number }[]; phoneCount: number }>(
      send(officer, 'GET', '/console/field-overview'),
    );
    expect(overview.whose).toBe('everyone');
    expect(overview.months).toHaveLength(12);
    expect(overview.months.at(-1)?.sent).toBeGreaterThan(0);
    expect(overview.phoneCount).toBeGreaterThan(0);
  });

  it('reads the list a page at a time', async () => {
    const visit = await plan();
    const deviceId = await phone();
    await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        `WITH out AS (
           INSERT INTO field.packet (tenant_id, device_id, membership_id, record_kind, record_id,
                                     base, expires_at)
           SELECT $1, $2, $3, 'assure.visit', $4, '{}', now() + interval '1 day'
             FROM generate_series(1, 60)
           RETURNING id
         )
         INSERT INTO field.submission (tenant_id, packet_id, device_id, membership_id, send_id,
                                       record_kind, record_id, status, captured_at)
         SELECT $1, id, $2, $3, gen_random_uuid(), 'assure.visit', $4, 'applied', now() FROM out`,
        [tenant.id, deviceId, membershipId, visit.id],
      );
    });
    type Page = { submissions: { id: string }[]; nextCursor: string | null };
    const seen = new Set<string>();
    let next: string | null = '';
    while (next !== null) {
      const page: Page = await ok(
        send(officer, 'GET', `/console/field-sends${next === '' ? '' : `?cursor=${next}`}`),
      );
      for (const { id } of page.submissions) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
      }
      next = page.nextCursor;
    }
    expect(seen.size).toBeGreaterThan(60);
  });
});

describe('phones', () => {
  it('stop for good, tell the phone to wipe itself, and take nothing more', async () => {
    const visit = await plan();
    const deviceId = await phone();
    const packet = await ok<Packet>(take(deviceId, visit.id));
    const checkIn = (member: Member) =>
      send(member, 'POST', `/console/my-phones/${deviceId}/check-in`);
    const asked = (slug: string, id = deviceId) =>
      api.inject({ method: 'GET', url: `/api/public/tenants/${slug}/field-phones/${id}` });
    expect(await ok(checkIn(officer))).toMatchObject({ stopped: false, rules: { holdDays: 7 } });
    expect((await asked(tenant.slug)).json()).toEqual({ stopped: false });
    await refused(checkIn(colleague), 404);
    await refused(send(colleague, 'POST', `/console/field-phones/${deviceId}/stop`), 403);
    await ok(send(admin, 'POST', `/console/field-phones/${deviceId}/stop`));
    expect(await ok(checkIn(officer))).toMatchObject({ stopped: true });
    // With no session, for a member who has been suspended since; and only at their own organisation.
    expect((await asked(tenant.slug)).json()).toEqual({ stopped: true });
    expect((await asked(other.slug)).statusCode).toBe(404);
    expect((await asked(tenant.slug, randomUUID())).statusCode).toBe(404);
    await refused(sendBack(packet.id, { findings: 'x' }), 409, fieldRefusals.phoneStopped);
    await refused(take(deviceId, visit.id), 409, fieldRefusals.phoneStopped);
    await refused(
      send(admin, 'POST', `/console/field-phones/${deviceId}/stop`),
      409,
      fieldRefusals.stoppedAlready,
    );
    const phones = await ok<{ devices: { id: string; stoppedAt: string | null }[] }>(
      send(admin, 'GET', '/console/field-phones?state=stopped'),
    );
    expect(phones.devices.map(({ id }) => id)).toContain(deviceId);
  });

  it('say when they no longer hold a record, once', async () => {
    const visit = await plan();
    const packet = await ok<Packet>(take(await phone(), visit.id));
    await ok(send(officer, 'POST', `/console/field-packets/${packet.id}/remove`));
    await ok(send(officer, 'POST', `/console/field-packets/${packet.id}/remove`));
    const removed = (await events(tenant, 'field.packet.removed')).filter(
      (event) => event.entity_id === packet.id,
    );
    expect(removed).toHaveLength(1);
  });
});
