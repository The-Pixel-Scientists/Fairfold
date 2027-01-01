// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Requests people send from the portal, legal holds and what an erasure
// keeps (#398, ADR 0070), through the whole API against the test database
// for two tenants: who may send and read what, the step-up, the identity
// check, the emails queued, and a hold that stops an erasure at the request
// and again in the job.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { partyErasureTarget } from '@pixel-scientists/party/server';
import { kindChangedMessage } from '@pixel-scientists/privacy/contracts';
import type {
  ErasurePreview,
  LegalHold,
  PortalRequest,
  PortalRequestList,
  PortalSetting,
  RequestFile,
  RequestOverview,
  RightsRequest,
  SavedPortalSetting,
  StaffRequestMessages,
} from '@pixel-scientists/privacy/contracts';
import { privacyHold } from '@pixel-scientists/privacy/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { expectChecksItsCopy, savingFrom } from '../../test/opened-at.ts';
import {
  rowsOf,
  startProgrammeApi,
  type Problem,
  type ProgrammeApi,
} from '../../test/programme-api.ts';
import { addMember, type Member } from '../../test/settings-api.ts';
import { erasureContributions } from '../modules.ts';
import { erasureJob, heldBy } from '../platform/erasure/index.ts';
import { createFileService, loadFileSettings } from '../platform/files/index.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ProgrammeApi;
let adminB: Member;
let applicantB: Member;
let worker: ReturnType<typeof createDatabase<unknown>>;

beforeAll(async () => {
  const settings = loadFileSettings(process.env);
  t = await startProgrammeApi('41139', undefined, createFileService(settings));
  adminB = await addMember(t.tenantB, 'console', 'tenant_admin');
  applicantB = await addMember(t.tenantB, 'portal', 'applicant');
  await switchModule(t.tenantA, 'privacy');
  await switchModule(t.tenantB, 'privacy');
  const asWorker = databaseSettings('app_worker', 2);
  worker = createDatabase<unknown>({
    host: asWorker.host,
    port: asWorker.port,
    database: asWorker.database,
    password: asWorker.password,
    role: 'app_worker',
    maxConnections: 2,
    applicationName: 'tps-api-tests',
  });
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

const OWN = '/portal/rights-requests';
const STAFF = '/console/rights-requests';
const HOLDS = '/console/legal-holds';
const ASK = { kind: 'access', summary: 'Synthetic request for what you hold about me' };

const newApplicant = () => addMember(t.tenantA, 'portal', 'applicant');

type Send = Parameters<ProgrammeApi['send']>;

async function answer<T>(status: number, ...args: Send): Promise<T> {
  const response = await t.send(...args);
  expect(response.statusCode, response.body).toBe(status);
  return response.json<T>();
}

const sendAsk = (member: Member, body: object = ASK, at: Date | null = new Date()) =>
  t.send(member, 'POST', OWN, body, undefined, at);

const emailsAbout = (requestId: string) =>
  rowsOf<{ kind: string; recipient_membership_id: string }>(
    t.tenantA,
    `SELECT kind, recipient_membership_id FROM privacy.request_reminder
      WHERE request_id = $1 ORDER BY kind, recipient_membership_id`,
    [requestId],
  );

describe('sending a request from the portal', () => {
  it('needs a sign-in just confirmed, then logs it about the person signed in, checked and on the clock', async () => {
    const person = await newApplicant();
    const refused = await sendAsk(person, ASK, null);
    expect(refused.statusCode).toBe(403);

    const made = await answer<PortalRequest>(201, person, 'POST', OWN, ASK, undefined, new Date());
    expect(made).toMatchObject({
      kind: 'access',
      summary: ASK.summary,
      identityCheck: 'verified',
      clock: { state: 'running' },
      clockEvents: [],
      messages: [],
    });
    expect(made.clock.dueOn).not.toBeNull();

    const staff = await answer<RightsRequest>(200, t.adminA, 'GET', `${STAFF}/${made.id}`);
    expect(staff).toMatchObject({ channel: 'portal', identityCheck: 'verified' });
    const [own] = await rowsOf<{ user_id: string }>(
      t.tenantA,
      'SELECT user_id FROM party.person WHERE id = $1',
      [staff.personId],
    );
    expect(own?.user_id).toBe(person.userId);

    // Everyone who may manage requests hears of it, once each.
    const emails = await emailsAbout(made.id);
    expect(new Set(emails.map(({ kind }) => kind))).toEqual(new Set(['received']));
    expect(emails.map((row) => row.recipient_membership_id)).toContain(t.adminA.membershipId);

    const events = await rowsOf<{ subject_party_id: string; changes: object }>(
      t.tenantA,
      "SELECT subject_party_id, changes FROM app.audit_event WHERE entity_id = $1 AND action = 'privacy.rights_request.sent'",
      [made.id],
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.subject_party_id).toBe(staff.personId);
    expect(JSON.stringify(events)).not.toContain(ASK.summary);
  });

  it('takes one open request of a kind, and another once that is closed', async () => {
    const person = await newApplicant();
    const first = (await sendAsk(person)).json<PortalRequest>();
    const again = await sendAsk(person);
    expect(again.statusCode).toBe(409);
    expect(again.json<Problem>().detail).toContain('already sent a request like this');
    expect((await sendAsk(person, { ...ASK, kind: 'objection' })).statusCode).toBe(201);

    const gone = await answer<PortalRequest>(
      200,
      person,
      'POST',
      `${OWN}/${first.id}/withdrawal`,
      undefined,
    );
    expect(gone.clock.state).toBe('closed');
    expect(gone.clockEvents).toMatchObject([{ kind: 'closed', reason: 'withdrawn' }]);
    expect((await sendAsk(person)).statusCode).toBe(201);
    const { requests } = await answer<PortalRequestList>(200, person, 'GET', OWN);
    expect(requests).toHaveLength(3);
  });

  it('refuses an empty summary, an unknown kind and any other person named in the body', async () => {
    const person = await newApplicant();
    for (const body of [
      { ...ASK, summary: '  ' },
      { ...ASK, kind: 'everything' },
      { ...ASK, personId: randomUUID() },
    ]) {
      expect((await sendAsk(person, body)).statusCode).toBe(400);
    }
  });

  it('follows the setting: staff check as well, or none are taken here', async () => {
    const setting = (change: Partial<PortalSetting>) =>
      answer<PortalSetting>(200, t.adminA, 'PUT', '/console/rights-request-settings', {
        takesRequests: true,
        staffCheck: false,
        introduction: '',
        ...change,
      });
    await setting({ staffCheck: true, introduction: 'Ask our data lead.' });
    const person = await newApplicant();
    expect((await sendAsk(person)).json<PortalRequest>().identityCheck).toBe('not_started');
    expect((await answer<PortalRequestList>(200, person, 'GET', OWN)).setting).toEqual({
      takesRequests: true,
      staffCheck: true,
      introduction: 'Ask our data lead.',
    });

    await setting({ takesRequests: false });
    const off = await sendAsk(await newApplicant());
    expect(off.statusCode).toBe(409);
    await setting({});
    const versions = await rowsOf<{ diff: { changes: { field: string }[] } }>(
      t.tenantA,
      "SELECT diff FROM app.config_version WHERE entity_type = 'privacy.portal_setting' ORDER BY version",
    );
    expect(versions.map(({ diff }) => diff.changes.map(({ field }) => field))).toEqual([
      ['staffCheck', 'introduction'],
      ['takesRequests', 'staffCheck', 'introduction'],
      ['takesRequests'],
    ]);
    // A save from a copy that has been saved over since is refused.
    const settingPath = '/console/rights-request-settings';
    await expectChecksItsCopy<SavedPortalSetting>({
      read: () => answer<SavedPortalSetting>(200, t.adminA, 'GET', settingPath),
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          t.adminA,
          settingPath,
        )(
          { takesRequests: true, staffCheck: false, introduction: `Ask ${String(turn)}` },
          openedAt,
        ),
    });
    await setting({});
    // Another tenant's setting is its own.
    expect(
      (await answer<PortalSetting>(200, adminB, 'GET', '/console/rights-request-settings'))
        .takesRequests,
    ).toBe(true);
  });
});

describe('a request from the portal', () => {
  it('carries messages both ways, and emails each side at most once a day', async () => {
    const person = await newApplicant();
    const { id } = (await sendAsk(person)).json<PortalRequest>();
    const waiting = async () =>
      (await answer<RequestOverview>(200, t.adminA, 'GET', '/console/privacy-overview/requests'))
        .awaitingReply;
    const before = await waiting();

    for (const body of ['Which records do you mean?', 'Take your time.']) {
      await answer(201, t.adminA, 'POST', `${STAFF}/${id}/messages`, { body });
    }
    expect(await waiting()).toBe(before - 1);
    const read = await answer<PortalRequest>(201, person, 'POST', `${OWN}/${id}/messages`, {
      body: 'My application last year.',
    });
    expect(await waiting()).toBe(before);
    expect(read.messages.map(({ side, body }) => [side, body])).toEqual([
      ['staff', 'Which records do you mean?'],
      ['staff', 'Take your time.'],
      ['person', 'My application last year.'],
    ]);
    // The person is never told which member of staff wrote.
    expect(JSON.stringify(read)).not.toContain(t.adminA.membershipId);

    const staff = await answer<StaffRequestMessages>(
      200,
      t.adminA,
      'GET',
      `${STAFF}/${id}/messages`,
    );
    expect(staff.portal).toBe(true);
    expect(staff.messages.map(({ membershipId }) => membershipId)).toEqual([
      t.adminA.membershipId,
      t.adminA.membershipId,
      null,
    ]);
    const emails = await emailsAbout(id);
    expect(
      emails.filter(
        (row) => row.kind === 'message' && row.recipient_membership_id === person.membershipId,
      ),
    ).toHaveLength(1);
  });

  it('is read, written to and withdrawn by the person who sent it alone', async () => {
    const person = await newApplicant();
    const other = await newApplicant();
    const { id } = (await sendAsk(person)).json<PortalRequest>();
    for (const member of [other, applicantB]) {
      expect((await t.send(member, 'GET', `${OWN}/${id}`)).statusCode).toBe(404);
      expect(
        (await t.send(member, 'POST', `${OWN}/${id}/messages`, { body: 'Hello' })).statusCode,
      ).toBe(404);
      expect((await t.send(member, 'POST', `${OWN}/${id}/withdrawal`)).statusCode).toBe(404);
    }
    expect((await answer<PortalRequestList>(200, other, 'GET', OWN)).requests).toEqual([]);
    expect((await t.send(adminB, 'GET', `${STAFF}/${id}/messages`)).statusCode).toBe(404);
    expect((await t.send(t.reviewerA, 'GET', `${STAFF}/${id}/messages`)).statusCode).toBe(403);
    expect((await t.send(person, 'GET', `${STAFF}/${id}/messages`)).statusCode).toBe(403);
  });

  it('keeps what the person wrote, and tells them when staff change its kind', async () => {
    const person = await newApplicant();
    const summary = 'Please erase everything you hold about me.';
    const { id } = (await sendAsk(person, { kind: 'erasure', summary })).json<PortalRequest>();
    const change = { kind: 'rectification', channel: 'portal', identityCheck: 'verified' };
    const refused = await t.send(t.adminA, 'PUT', `${STAFF}/${id}`, {
      ...change,
      summary: 'Please correct my phone number.',
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ errors: [{ field: 'body.summary' }] });

    await answer(200, t.adminA, 'PUT', `${STAFF}/${id}`, { ...change, summary });
    const read = await answer<PortalRequest>(200, person, 'GET', `${OWN}/${id}`);
    expect(read).toMatchObject({ kind: 'rectification', summary });
    expect(read.messages.map(({ side, body }) => [side, body])).toEqual([
      ['staff', kindChangedMessage('erasure', 'rectification')],
    ]);
    expect((await emailsAbout(id)).filter(({ kind }) => kind === 'message')).toEqual([
      { kind: 'message', recipient_membership_id: person.membershipId },
    ]);
    // A change of anything else says nothing to them.
    await answer(200, t.adminA, 'PUT', `${STAFF}/${id}`, {
      ...change,
      identityCheck: 'not_needed',
      summary,
    });
    expect((await answer<PortalRequest>(200, person, 'GET', `${OWN}/${id}`)).messages).toHaveLength(
      1,
    );
  });

  it('takes nothing more from the person once closed, and keeps its channel', async () => {
    const person = await newApplicant();
    const { id } = (await sendAsk(person)).json<PortalRequest>();
    const change = { kind: 'access', summary: 'Edited', identityCheck: 'verified' };
    expect(
      (await t.send(t.adminA, 'PUT', `${STAFF}/${id}`, { ...change, channel: 'email' })).statusCode,
    ).toBe(400);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format();
    await answer(200, t.adminA, 'POST', `${STAFF}/${id}/closure`, {
      on: today,
      reason: 'completed',
    });
    expect((await t.send(person, 'POST', `${OWN}/${id}/messages`, { body: 'Hi' })).statusCode).toBe(
      409,
    );
    expect((await t.send(person, 'POST', `${OWN}/${id}/withdrawal`)).statusCode).toBe(409);
    // Staff may still say how it ended.
    await answer(201, t.adminA, 'POST', `${STAFF}/${id}/messages`, { body: 'It is in the post.' });
  });

  it('cannot be logged by hand, nor written to when it was', async () => {
    const personId = await asMigratorIn(t.tenantA.id, (client) => addPerson(client, t.tenantA));
    const body = {
      personId,
      receivedAt: new Date().toISOString(),
      kind: 'access',
      summary: 'Synthetic request by post',
      identityCheck: 'verified',
    };
    expect((await t.send(t.adminA, 'POST', STAFF, { ...body, channel: 'portal' })).statusCode).toBe(
      400,
    );
    const { id } = await answer<RightsRequest>(201, t.adminA, 'POST', STAFF, {
      ...body,
      channel: 'post',
    });
    expect(
      (await t.send(t.adminA, 'POST', `${STAFF}/${id}/messages`, { body: 'Hello' })).statusCode,
    ).toBe(409);
  });
});

describe('a file handed to the person', () => {
  const PDF = Buffer.from('%PDF-1.7\nWhat we hold about you.\n%%EOF\n');
  const files = (id: string) => `${STAFF}/${id}/files`;
  const hand = async (id: string, name = 'your-data.pdf') => {
    const response = await t.upload(t.adminA, files(id), name, PDF, randomUUID());
    expect(response.statusCode, response.body).toBe(201);
    return response.json<RequestFile>();
  };
  const asked = async (person: Member) => (await sendAsk(person)).json<PortalRequest>().id;
  const now = () => new Date();

  it('waits for the person, who confirms it is them before it is theirs', async () => {
    const person = await newApplicant();
    const id = await asked(person);
    const file = await hand(id);
    expect(file).toMatchObject({ name: 'your-data.pdf', openedAt: null });
    const { files: waiting } = await answer<PortalRequest>(200, person, 'GET', `${OWN}/${id}`);
    expect(waiting).toEqual([file]);
    // Emailed once, however many are added that day.
    await hand(id, 'notes.pdf');
    expect((await emailsAbout(id)).filter(({ kind }) => kind === 'file')).toEqual([
      { kind: 'file', recipient_membership_id: person.membershipId },
    ]);

    const own = `${OWN}/${id}/files/${file.id}`;
    expect((await t.send(person, 'GET', own)).statusCode).toBe(403);
    expect((await t.send(person, 'POST', `${own}/opening`)).statusCode).toBe(403);
    expect(
      (await t.send(person, 'POST', `${own}/opening`, undefined, undefined, now())).statusCode,
    ).toBe(204);
    const got = await t.send(person, 'GET', own, undefined, undefined, now());
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(PDF)).toBe(true);
    expect(got.headers['content-disposition']).toContain('attachment');

    const list = await answer<{ files: RequestFile[] }>(200, t.adminA, 'GET', files(id));
    expect(list.files.map(({ name, openedAt }) => [name, openedAt === null])).toEqual([
      ['your-data.pdf', false],
      ['notes.pdf', true],
    ]);
    const events = await rowsOf<{ action: string; mine: boolean }>(
      t.tenantA,
      `SELECT e.action, e.subject_party_id = r.subject_person_id AS mine
         FROM app.audit_event e
         JOIN privacy.request_file f ON f.id = e.entity_id
         JOIN privacy.rights_request r ON r.id = f.request_id
        WHERE f.file_id = $1 ORDER BY e.occurred_at, e.action`,
      [file.id],
    );
    expect(events).toEqual([
      { action: 'privacy.request_file.added', mine: true },
      { action: 'privacy.request_file.opened', mine: true },
    ]);
  });

  it('is emailed about again that day where the first email never went', async () => {
    const person = await newApplicant();
    const id = await asked(person);
    const wrong = await hand(id);
    expect((await t.send(t.adminA, 'DELETE', `${files(id)}/${wrong.id}`)).statusCode).toBe(204);
    const email = () =>
      rowsOf<{ id: string; status: string; outcome_code: string | null }>(
        t.tenantA,
        `SELECT id, status, outcome_code FROM privacy.request_reminder
          WHERE request_id = $1 AND kind = 'file'`,
        [id],
      );
    // As the worker leaves it when it finds no file to tell of.
    const settle = (status: string, code: string | null) =>
      asMigratorIn(t.tenantA.id, (client) =>
        client.query(
          `UPDATE privacy.request_reminder SET status = $2, outcome_code = $3
            WHERE request_id = $1 AND kind = 'file'`,
          [id, status, code],
        ),
      );
    const [first] = await email();
    await settle('skipped', 'file_gone');
    await hand(id);
    expect(await email()).toEqual([{ id: first?.id, status: 'pending', outcome_code: null }]);

    await settle('sent', null);
    await hand(id, 'notes.pdf');
    expect(await email()).toMatchObject([{ status: 'sent' }]);
  });

  it('is nobody else’s to see, open, add to or take back', async () => {
    const person = await newApplicant();
    const id = await asked(person);
    const { id: fileId } = await hand(id);
    for (const other of [await newApplicant(), applicantB]) {
      const response = await t.send(
        other,
        'GET',
        `${OWN}/${id}/files/${fileId}`,
        undefined,
        undefined,
        now(),
      );
      expect(response.statusCode).toBe(404);
    }
    expect((await t.send(adminB, 'GET', files(id))).statusCode).toBe(404);
    expect((await t.send(adminB, 'DELETE', `${files(id)}/${fileId}`)).statusCode).toBe(404);
    expect((await t.upload(adminB, files(id), 'a.pdf', PDF, randomUUID())).statusCode).toBe(404);
    expect((await t.upload(t.reviewerA, files(id), 'a.pdf', PDF, randomUUID())).statusCode).toBe(
      403,
    );
  });

  it('is gone once staff take it back, and out of reach while they check who the person is', async () => {
    const person = await newApplicant();
    const id = await asked(person);
    const first = await hand(id);
    const second = await hand(id);
    expect((await t.send(t.adminA, 'DELETE', `${files(id)}/${first.id}`)).statusCode).toBe(204);
    const get = (fileId: string) =>
      t.send(person, 'GET', `${OWN}/${id}/files/${fileId}`, undefined, undefined, now());
    expect((await get(first.id)).statusCode).toBe(404);

    await answer(200, t.adminA, 'PUT', `${STAFF}/${id}`, {
      ...ASK,
      channel: 'portal',
      identityCheck: 'requested',
    });
    expect((await answer<PortalRequest>(200, person, 'GET', `${OWN}/${id}`)).files).toEqual([]);
    expect((await get(second.id)).statusCode).toBe(404);
    const refused = await t.upload(t.adminA, files(id), 'a.pdf', PDF, randomUUID());
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toContain('identity');
  });

  it('stays after the request is closed, which then takes no more', async () => {
    const person = await newApplicant();
    const id = await asked(person);
    const file = await hand(id);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format();
    await answer(200, t.adminA, 'POST', `${STAFF}/${id}/closure`, {
      on: today,
      reason: 'completed',
    });
    expect((await answer<PortalRequest>(200, person, 'GET', `${OWN}/${id}`)).files).toEqual([file]);
    expect((await t.upload(t.adminA, files(id), 'a.pdf', PDF, randomUUID())).statusCode).toBe(409);
  });

  it('cannot go with a request that staff logged', async () => {
    const personId = await asMigratorIn(t.tenantA.id, (client) => addPerson(client, t.tenantA));
    const { id } = await answer<RightsRequest>(201, t.adminA, 'POST', STAFF, {
      personId,
      receivedAt: new Date().toISOString(),
      kind: 'access',
      channel: 'post',
      summary: 'Synthetic request by post',
      identityCheck: 'verified',
    });
    expect((await t.upload(t.adminA, files(id), 'a.pdf', PDF, randomUUID())).statusCode).toBe(409);
  });
});

describe('a legal hold', () => {
  const nextYear = () => `${String(new Date().getUTCFullYear() + 1)}-06-30`;
  const place = (personId: string, member = t.adminA) =>
    answer<LegalHold>(201, member, 'POST', HOLDS, {
      personId,
      reason: 'legal_claim',
      details: 'Synthetic claim about a decision',
      reviewOn: nextYear(),
    });
  const someone = (tenant = t.tenantA) =>
    asMigratorIn(tenant.id, (client) =>
      addPerson(client, tenant, { given_name: 'Synthetic', family_name: 'Claimant' }),
    );
  const erase = (partyId: string) =>
    t.send(
      t.adminA,
      'POST',
      '/console/erasure-requests',
      { partyId, reason: 'tenant_instruction', confirm: true },
      undefined,
      new Date(),
    );
  const runJob = (jobRequest: string) =>
    withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
      erasureJob({
        contributions: erasureContributions(),
        held: heldBy([privacyHold]),
        target: partyErasureTarget,
      }).handler(trx, {
        id: randomUUID(),
        data: { jobRequest },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: t.adminA.membershipId },
      }),
    );
  const statusOf = async (id: string) =>
    (await answer<{ status: string }>(200, t.adminA, 'GET', `/console/erasure-requests/${id}`))
      .status;

  it('is placed, changed and lifted by a member who may, with its events about the person', async () => {
    const personId = await someone();
    const hold = await place(personId);
    expect(hold).toMatchObject({ personName: 'Synthetic Claimant', state: 'open', liftedAt: null });
    const changed = await answer<LegalHold>(200, t.adminA, 'PUT', `${HOLDS}/${hold.id}`, {
      reason: 'investigation',
      details: '',
      reviewOn: hold.reviewOn,
    });
    expect(changed).toMatchObject({ reason: 'investigation', details: '' });
    const lifted = await answer<LegalHold>(200, t.adminA, 'POST', `${HOLDS}/${hold.id}/lifting`);
    expect(lifted).toMatchObject({ state: 'lifted', liftedBy: t.adminA.membershipId });
    expect((await t.send(t.adminA, 'POST', `${HOLDS}/${hold.id}/lifting`)).statusCode).toBe(409);
    const events = await rowsOf<{ action: string; subject_party_id: string }>(
      t.tenantA,
      'SELECT action, subject_party_id FROM app.audit_event WHERE entity_id = $1 ORDER BY occurred_at, id',
      [hold.id],
    );
    expect(events).toEqual(
      ['placed', 'updated', 'lifted'].map((what) => ({
        action: `privacy.legal_hold.${what}`,
        subject_party_id: personId,
      })),
    );
  });

  it('is seen by nobody without the permission, nor by another tenant, and needs a person and a later date', async () => {
    const hold = await place(await someone());
    expect((await t.send(t.managerA, 'GET', HOLDS)).statusCode).toBe(403);
    expect((await t.send(adminB, 'GET', `${HOLDS}/${hold.id}`)).statusCode).toBe(404);
    expect((await t.send(adminB, 'POST', `${HOLDS}/${hold.id}/lifting`)).statusCode).toBe(404);
    const body = { reason: 'other', details: '', reviewOn: nextYear() };
    for (const change of [
      { personId: await someone(t.tenantB) },
      { personId: randomUUID() },
      { personId: await someone(), reviewOn: '2026-01-01' },
    ]) {
      expect((await t.send(t.adminA, 'POST', HOLDS, { ...body, ...change })).statusCode).toBe(400);
    }
    const open = await answer<{ holds: LegalHold[] }>(200, t.adminA, 'GET', `${HOLDS}?state=open`);
    expect(open.holds.map(({ id }) => id)).toContain(hold.id);
    const { holds } = await answer<{ holds: LegalHold[] }>(200, adminB, 'GET', HOLDS);
    expect(holds).toEqual([]);
  });

  it('stops an erasure when it is asked for, and one already asked for when it runs', async () => {
    const personId = await someone();
    const asked = (await erase(personId)).json<{ requestId: string }>().requestId;
    const hold = await place(personId);
    const refused = await erase(personId);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toContain('legal hold');
    await runJob(asked);
    expect(await statusOf(asked)).toBe('failed');

    await answer(200, t.adminA, 'POST', `${HOLDS}/${hold.id}/lifting`);
    const again = (await erase(personId)).json<{ requestId: string }>().requestId;
    await runJob(again);
    expect(await statusOf(again)).toBe('done');
    // Nobody can be held once erased, and a lifted hold's words are gone.
    expect(
      (
        await t.send(t.adminA, 'POST', HOLDS, {
          personId,
          reason: 'other',
          details: '',
          reviewOn: nextYear(),
        })
      ).statusCode,
    ).toBe(400);
    expect((await answer<LegalHold>(200, t.adminA, 'GET', `${HOLDS}/${hold.id}`)).details).toBe('');
  });

  it('shows on the request before anyone erases, with what the law keeps', async () => {
    const personId = await someone();
    const { id } = await answer<RightsRequest>(201, t.adminA, 'POST', STAFF, {
      personId,
      receivedAt: new Date().toISOString(),
      kind: 'erasure',
      channel: 'post',
      summary: 'Synthetic request to be forgotten',
      identityCheck: 'verified',
    });
    const preview = () =>
      answer<ErasurePreview>(200, t.adminA, 'GET', `${STAFF}/${id}/erasure-preview`);
    expect(await preview()).toEqual({
      onHold: false,
      kept: [{ basis: 'request_records', table: 'privacy.rights_request', count: 1, until: null }],
    });
    await place(personId);
    expect((await preview()).onHold).toBe(true);
    expect((await t.send(t.managerA, 'GET', `${STAFF}/${id}/erasure-preview`)).statusCode).toBe(
      403,
    );
    expect((await t.send(adminB, 'GET', `${STAFF}/${id}/erasure-preview`)).statusCode).toBe(404);
  });
});
