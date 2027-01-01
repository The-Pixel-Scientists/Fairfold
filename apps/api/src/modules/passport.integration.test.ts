// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An organisation's profile through the whole API, against the test
// database as app_api and the development SeaweedFS and clamd (see
// platform/files/files.integration.test.ts): starting one, keeping every
// part of it, documents with versions that run out, the to-do list worked
// out from what is there, and who may do what. Every name is invented.

import { randomUUID } from 'node:crypto';

import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type { OrganisationProfile, ProfileDocument } from '@pixel-scientists/passport/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
const AT = '/console/organisation-profile';

let api: FastifyInstance;
let database: ApiDatabase;
let tenant: TestTenant;
let admin: Member;
let manager: Member;
let analyst: Member;

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41136',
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
  admin = await addMember(tenant, 'console', 'tenant_admin');
  manager = await addMember(tenant, 'console', 'programme_manager');
  analyst = await addMember(tenant, 'console', 'analyst');
  await switchModule(tenant, 'passport');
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
      ...headersOf(member),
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

async function upload(name = 'Policy.pdf'): Promise<string> {
  const response = await api.inject({
    method: 'POST',
    url: `/api${AT}/files`,
    headers: {
      ...headersOf(admin),
      'content-type': 'application/octet-stream',
      'file-name': encodeFileNameHeader(name),
      'idempotency-key': randomUUID(),
    },
    payload: PDF,
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<{ id: string }>().id;
}

const profile = () => ok<OrganisationProfile>('GET', AT);
const kinds = (found: OrganisationProfile) => found.todo.map(({ kind }) => kind);
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const details = {
  name: 'Quillfeather Community Trust',
  otherName: '',
  legalForm: 'Charitable incorporated organisation',
  charityNumber: '9999999',
  companyNumber: '',
  foundedOn: '2009-04-01',
  purpose: 'To keep a hall open for the village.',
  activities: 'A lunch club, a youth club and a repair cafe.',
  beneficiaries: '',
  worksIn: '',
  email: 'office@example.org',
  phone: '',
  website: 'https://example.org',
  addressLine1: '1 Example Street',
  addressLine2: '',
  town: 'Exampleton',
  postcode: 'ZZ1 1ZZ',
  country: 'GB',
};

const seat = {
  personId: null,
  newPerson: null,
  role: 'Chair',
  isTrustee: true,
  isMainContact: true,
  isSignatory: true,
  startedOn: '2020-01-01',
  endedOn: null,
};

const version = (fileId: string, change: object = {}) => ({
  fileId,
  approvedOn: null,
  expiresOn: null,
  neverExpires: false,
  note: '',
  ...change,
});

const kindId = async (code: string) => {
  const { kinds: found } = await ok<{ kinds: { id: string; code: string | null }[] }>(
    'GET',
    `${AT}/document-kinds`,
  );
  return found.find((kind) => kind.code === code)?.id ?? '';
};

describe("an organisation's profile", () => {
  it('is empty until somebody starts it, once, with the usual kinds of document', async () => {
    expect(await profile()).toMatchObject({ details: null, todo: [], ready: { done: 0, of: 0 } });
    expect((await send(admin, 'PUT', AT, details)).statusCode).toBe(404);
    await asMigratorIn(tenant.id, (client) =>
      client.query(`UPDATE app.tenant SET formats = 'en-IE' WHERE id = $1`, [tenant.id]),
    );
    const key = randomUUID();
    const first = await send(admin, 'POST', AT, { name: 'Quillfeather Trust' }, key);
    expect(first.statusCode, first.body).toBe(201);
    const again = await send(admin, 'POST', AT, { name: 'Quillfeather Trust' }, key);
    expect(again.json()).toEqual(first.json());
    expect((await send(admin, 'POST', AT, { name: 'Another' })).statusCode).toBe(409);
    const started = await profile();
    // The address starts in the country the organisation is in.
    expect(started.details).toMatchObject({ name: 'Quillfeather Trust', country: 'IE' });
    expect(kinds(started)).toEqual(
      expect.arrayContaining(['document_missing', 'details_missing', 'no_bank', 'not_confirmed']),
    );
    expect(started.ready).toEqual({ done: 0, of: 11 });
  });

  it('takes new details, naming the fields that changed in the audit log and never their words', async () => {
    const changed = await ok<OrganisationProfile['details']>('PUT', AT, details);
    expect(changed).toMatchObject({
      purpose: details.purpose,
      otherName: null,
      town: 'Exampleton',
    });
    const recorded = JSON.stringify(await events(tenant, 'passport.profile.changed'));
    expect(recorded).toContain('passport.profile.purpose');
    expect(recorded).not.toContain('village');
    // The same again changes nothing and records nothing.
    await ok('PUT', AT, details);
    expect(await events(tenant, 'passport.profile.changed')).toHaveLength(1);
    const future = await send(admin, 'PUT', AT, { ...details, foundedOn: day(2) });
    expect(future.statusCode).toBe(400);
  });

  it('keeps people, with one main contact, and adds somebody new to the shared record', async () => {
    const person = await asMigratorIn(tenant.id, (client) =>
      addPerson(client, tenant, { given_name: 'Wilf', family_name: 'Tansley' }),
    );
    const chair = await ok<{ id: string; name: string | null }>('POST', `${AT}/people`, {
      ...seat,
      personId: person,
    });
    expect(chair.name).toBe('Wilf Tansley');
    const again = await send(admin, 'POST', `${AT}/people`, {
      ...seat,
      personId: person,
      isMainContact: false,
    });
    expect(again.json<{ detail: string }>().detail).toBe('This person is already in the profile.');

    const newPerson = { givenName: 'Odile', familyName: 'Marrowby', email: 'odile@example.org' };
    const second = await send(admin, 'POST', `${AT}/people`, { ...seat, newPerson });
    expect(second.statusCode, second.body).toBe(409);
    const treasurer = await ok<{ id: string; name: string; personId: string }>(
      'POST',
      `${AT}/people`,
      {
        ...seat,
        newPerson,
        role: 'Treasurer',
        isMainContact: false,
      },
    );
    expect(treasurer.name).toBe('Odile Marrowby');
    // The refused attempt left no record behind.
    expect(await events(tenant, 'party.person.created')).toHaveLength(1);
    const twice = await send(admin, 'POST', `${AT}/people`, {
      ...seat,
      newPerson,
      isMainContact: false,
    });
    expect(twice.statusCode).toBe(409);
    const both = await send(admin, 'POST', `${AT}/people`, {
      ...seat,
      personId: person,
      newPerson,
    });
    expect(both.statusCode).toBe(400);

    const update = Object.fromEntries(
      Object.entries(seat).filter(([key]) => key !== 'newPerson' && key !== 'personId'),
    );
    await ok('PUT', `${AT}/people/${treasurer.id}`, {
      ...update,
      role: 'Treasurer',
      isMainContact: false,
      endedOn: '2026-01-01',
    });
    const { people } = await profile();
    expect(people.map(({ role }) => role)).toEqual(['Chair', 'Treasurer']);
    await ok('DELETE', `${AT}/people/${treasurer.id}`);
    expect((await profile()).people).toHaveLength(1);
    const [removed] = await events(tenant, 'passport.profile_person.removed');
    expect(removed?.entity_id).toBe(treasurer.id);
    expect(removed?.changes).toMatchObject({
      'passport.profile_person.person_id': { before: treasurer.personId },
      'passport.profile_person.role': { before: 'Treasurer' },
    });
  });

  it('keeps answers of its own, yearly figures and evidence of a bank account', async () => {
    const extra = { label: 'Social media', answer: 'None yet.' };
    const kept = await ok<{ id: string }>('POST', `${AT}/extra-details`, extra);
    const same = await send(admin, 'POST', `${AT}/extra-details`, {
      ...extra,
      label: 'SOCIAL media',
    });
    expect(same.statusCode).toBe(409);
    await ok('PUT', `${AT}/extra-details/${kept.id}`, { ...extra, answer: '' });
    expect((await profile()).extraDetails).toMatchObject([
      { id: kept.id, label: 'Social media', answer: null },
    ]);
    await ok('DELETE', `${AT}/extra-details/${kept.id}`);

    const year = {
      endedOn: '2026-03-31',
      incomeMinor: 4_210_000,
      spendingMinor: 4_000_000,
      reservesMinor: -5_000,
      employees: 2,
      volunteers: null,
      accountsChecked: 'examined',
      documentId: null,
    };
    const added = await ok<{ id: string }>('POST', `${AT}/years`, year);
    expect(added).toMatchObject({ ...year, currency: 'GBP' });
    expect((await send(admin, 'POST', `${AT}/years`, year)).statusCode).toBe(409);
    const later = await send(admin, 'POST', `${AT}/years`, { ...year, endedOn: day(5) });
    expect(later.statusCode).toBe(409);
    await ok('PUT', `${AT}/years/${added.id}`, { ...year, employees: 3 });
    const old = await ok<{ id: string }>('POST', `${AT}/years`, { ...year, endedOn: '2025-03-31' });
    await ok('DELETE', `${AT}/years/${old.id}`);
    const [gone] = await events(tenant, 'passport.profile_year.removed');
    expect(gone).toMatchObject({
      entity_id: old.id,
      changes: { 'passport.profile_year.ended_on': { before: '2025-03-31' } },
    });

    const bank = {
      accountName: 'Quillfeather Community Trust',
      bankName: 'Example Bank',
      lastFour: '0042',
      documentId: null,
    };
    const whole = await send(admin, 'POST', `${AT}/bank-evidence`, {
      ...bank,
      lastFour: '00000042',
    });
    expect(whole.statusCode).toBe(400);
    const account = await ok<{ id: string }>('POST', `${AT}/bank-evidence`, bank);
    const unknown = await send(admin, 'PUT', `${AT}/bank-evidence/${account.id}`, {
      ...bank,
      documentId: randomUUID(),
    });
    expect(unknown.statusCode).toBe(400);
    // The whole of what is recorded: no digits. Its ids are random, so they can hold '0042' by chance.
    const recorded = await events(tenant, 'passport.bank_evidence.added');
    expect(recorded).toMatchObject([{ entity_id: account.id }]);
    expect(recorded.map(({ changes }) => changes)).toEqual([{}]);
    await ok('POST', `${AT}/confirm`);
    const now = await profile();
    expect(kinds(now)).toEqual(Array.from({ length: 6 }, () => 'document_missing'));
    expect(now.ready).toEqual({ done: 5, of: 11 });
  });
});

describe("a profile's documents", () => {
  it('keep every version, work out the last day from the kind, and say when one has run out', async () => {
    const kind = await kindId('safeguarding_policy');
    const fileId = await upload();
    const added = await ok<ProfileDocument>('POST', `${AT}/documents`, {
      kindId: kind,
      title: 'Safeguarding policy',
      ...version(fileId, { approvedOn: '2025-01-31' }),
    });
    expect(added).toMatchObject({ number: 1, expiresOn: '2026-01-31', state: 'run_out' });
    const path = `${AT}/documents/${added.id}`;
    // The same file cannot be used twice.
    const reused = await send(admin, 'POST', `${path}/versions`, version(fileId));
    expect(reused.statusCode).toBe(409);
    const newer = await ok<ProfileDocument>(
      'POST',
      `${path}/versions`,
      version(await upload('Policy 2.pdf'), { expiresOn: day(10), note: 'Agreed in November.' }),
    );
    expect(newer).toMatchObject({ number: 2, state: 'running_out' });
    expect(newer.versions.map(({ number }) => number)).toEqual([2, 1]);
    const [second, first] = newer.versions;
    expect(second?.file?.name).toBe('Policy 2.pdf');
    const download = await send(admin, 'GET', `${path}/versions/${first?.id ?? ''}/file`);
    expect(download.rawPayload.equals(PDF)).toBe(true);
    expect(await events(tenant, 'platform.file.downloaded')).toHaveLength(1);

    const fixed = await ok<ProfileDocument>('PUT', `${path}/versions/${second?.id ?? ''}/expiry`, {
      expiresOn: day(200),
    });
    expect(fixed.state).toBe('current');
    await ok('PUT', path, { kindId: kind, title: 'Safeguarding policy', archived: true });
    const archived = await send(admin, 'POST', `${path}/versions`, version(await upload()));
    expect(archived.statusCode).toBe(409);
    expect(kinds(await profile()).filter((found) => found === 'document_missing')).toHaveLength(6);
    await ok('PUT', path, { kindId: kind, title: 'Safeguarding policy', archived: false });
    expect(kinds(await profile()).filter((found) => found === 'document_missing')).toHaveLength(5);
  });

  it('come in kinds the organisation names for itself', async () => {
    const kind = {
      name: 'Environmental policy',
      guidance: '',
      needed: true,
      lastsMonths: 24,
      remindDays: 60,
    };
    const added = await ok<{ id: string }>('POST', `${AT}/document-kinds`, kind);
    const taken = await send(admin, 'POST', `${AT}/document-kinds`, {
      ...kind,
      name: 'environmental POLICY',
    });
    expect(taken.statusCode).toBe(409);
    await ok('PUT', `${AT}/document-kinds/${added.id}`, { ...kind, archived: true });
    const refused = await send(admin, 'POST', `${AT}/documents`, {
      kindId: added.id,
      title: 'Environmental policy',
      ...version(await upload()),
    });
    expect(refused.json<{ detail: string }>().detail).toBe(
      'This kind of document is no longer in use. Choose another.',
    );
  });
});

describe('a save made from an old copy', () => {
  type Copy = { at: string; says: unknown };

  /** Two saves from one copy: the second is refused and changes nothing, then goes through from the new one. */
  const refusesStale = async (
    path: string,
    [first, second]: readonly [object, object],
    now: () => Promise<Copy>,
  ) => {
    const save = (body: object, openedAt: string) =>
      send(admin, 'PUT', `${AT}${path}`, body, undefined, openedAt);
    const opened = (await now()).at;
    const saved = await save(first, opened);
    expect(saved.statusCode, `${path}: ${saved.body}`).toBe(200);
    const held = await now();
    expect(held.at, path).not.toBe(opened);
    const late = await save(second, opened);
    expect(late.statusCode, `${path}: ${late.body}`).toBe(409);
    expect(late.json<{ type: string }>().type).toBe('/problems/record-changed');
    expect(await now()).toEqual(held);
    const again = await save(second, held.at);
    expect(again.statusCode, `${path}: ${again.body}`).toBe(200);
  };
  const copyOf = (record: { updatedAt: string } | null | undefined): Copy => ({
    at: record?.updatedAt ?? '',
    says: record,
  });
  const rowOf = (rows: readonly { id: string; updatedAt: string }[], id: string): Copy =>
    copyOf(rows.find((row) => row.id === id));

  it('is refused for the details and each part of the profile, whose history keeps what it said', async () => {
    await refusesStale(
      '',
      [
        { ...details, town: 'Millbrook', worksIn: 'The north' },
        { ...details, purpose: 'To keep two halls open.', worksIn: 'The south' },
      ],
      async () => copyOf((await profile()).details),
    );

    const extra = await ok<{ id: string }>('POST', `${AT}/extra-details`, {
      label: 'Newsletter',
      answer: 'Once a month.',
    });
    await refusesStale(
      `/extra-details/${extra.id}`,
      [
        { label: 'Our newsletter', answer: 'Once a week.' },
        { label: 'Our newsletter', answer: 'Every day.' },
      ],
      async () => rowOf((await profile()).extraDetails, extra.id),
    );

    const entry = (await profile()).people[0]?.id ?? '';
    const as = (role: string) => ({
      role,
      isTrustee: true,
      isMainContact: true,
      isSignatory: true,
      startedOn: '2020-01-01',
      endedOn: null,
    });
    await refusesStale(`/people/${entry}`, [as('Co-chair'), as('President')], async () =>
      rowOf((await profile()).people, entry),
    );

    const year = (await profile()).years[0]?.id ?? '';
    const figures = (volunteers: number) => ({
      endedOn: '2026-03-31',
      incomeMinor: 4_210_000,
      spendingMinor: 4_000_000,
      reservesMinor: null,
      employees: 2,
      volunteers,
      accountsChecked: 'examined',
      documentId: null,
    });
    await refusesStale(`/years/${year}`, [figures(11), figures(12)], async () =>
      rowOf((await profile()).years, year),
    );

    const account = (await profile()).bankAccounts[0]?.id ?? '';
    const bank = (bankName: string, lastFour: string) => ({
      accountName: 'Quillfeather Community Trust',
      bankName,
      lastFour,
      documentId: null,
    });
    await refusesStale(
      `/bank-evidence/${account}`,
      [bank('Example Mutual', '0043'), bank('Example Society', '0044')],
      async () => rowOf((await profile()).bankAccounts, account),
    );

    type Seen = { changes: Record<string, { before?: unknown }> };
    const at = `${AT}/${(await profile()).details?.id ?? ''}/history`;
    const { events: seen } = await ok<{ events: Seen[] }>('GET', at);
    const said = (field: string) => seen.flatMap(({ changes }) => changes[field]?.before ?? []);
    expect(said('passport.profile.purpose')).toEqual([details.purpose]);
    expect(said('passport.profile.works_in')).toEqual(['The north']);
    expect(said('passport.extra_detail.answer')).toEqual(['Once a week.', 'Once a month.']);
    // The treasurer taken out of the profile earlier is still in its history (#1211).
    expect(said('passport.profile_person.role')).toEqual(['Co-chair', 'Chair', 'Treasurer']);
    expect(said('passport.bank_evidence.bank_name')).toEqual(['Example Mutual', 'Example Bank']);
    expect(said('passport.bank_evidence.last_four')).toEqual(['0043', '0042']);
    // The audit log itself is not told the digits, nor what an answer said.
    const logged = JSON.stringify([
      ...(await events(tenant, 'passport.bank_evidence.changed')).map(({ changes }) => changes),
      ...(await events(tenant, 'passport.extra_detail.changed')).map(({ changes }) => changes),
    ]);
    expect(logged).not.toContain('"0043"');
    expect(logged).not.toContain('Once a week.');
    // An answer that is removed takes what it used to say with it.
    await ok('DELETE', `${AT}/extra-details/${extra.id}`);
    expect(JSON.stringify(await ok('GET', at))).not.toContain('Once a week.');
  });

  it('keeps what was removed in its history, with a name only while there is one (#1211)', async () => {
    type Seen = { action: string; entityId: string; changes: Record<string, object> };
    const at = `${AT}/${(await profile()).details?.id ?? ''}/history`;
    const about = async (id: string) =>
      (await ok<{ events: Seen[] }>('GET', at)).events
        .filter(({ entityId }) => entityId === id)
        .map(({ action, changes }) => ({ action: action.split('.').slice(1).join('.'), changes }));
    const extra = await ok<{ id: string }>('POST', `${AT}/extra-details`, {
      label: 'Opening hours',
      answer: 'Ten to four.',
    });
    await ok('PUT', `${AT}/extra-details/${extra.id}`, {
      label: 'Opening hours',
      answer: 'Ten to six.',
    });
    await ok('DELETE', `${AT}/extra-details/${extra.id}`);
    // What an answer said goes with it, and the history still says that it was changed.
    expect(await about(extra.id)).toEqual([
      {
        action: 'extra_detail.removed',
        changes: { 'passport.extra_detail.label': { before: 'Opening hours', after: null } },
      },
      { action: 'extra_detail.changed', changes: { 'passport.extra_detail.answer': {} } },
      { action: 'extra_detail.added', changes: {} },
    ]);

    const person = await asMigratorIn(tenant.id, (client) =>
      addPerson(client, tenant, { given_name: 'Perpetua', family_name: 'Lindqvist-Oake' }),
    );
    const trustee = await ok<{ id: string }>('POST', `${AT}/people`, {
      ...seat,
      personId: person,
      isMainContact: false,
    });
    await ok('DELETE', `${AT}/people/${trustee.id}`);
    const [gone] = await about(trustee.id);
    expect(gone).toMatchObject({
      action: 'profile_person.removed',
      changes: { 'passport.profile_person.person_id': { before: 'Perpetua Lindqvist-Oake' } },
    });
    await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        `UPDATE party.person SET given_name = NULL, family_name = NULL, phone = NULL,
                user_id = NULL, email = id::text || '@erased.invalid' WHERE id = $1`,
        [person],
      );
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [person]);
    });
    expect(JSON.stringify(await about(trustee.id))).not.toContain('Perpetua');
  });

  it('is refused for a document, the day it runs out, and its kind', async () => {
    const kind = {
      name: 'Travel policy',
      guidance: '',
      needed: false,
      lastsMonths: null,
      remindDays: 30,
    };
    type Kind = { id: string; updatedAt: string };
    const added = await ok<Kind>('POST', `${AT}/document-kinds`, kind);
    await refusesStale(
      `/document-kinds/${added.id}`,
      [
        { ...kind, remindDays: 14, archived: false },
        { ...kind, remindDays: 60, archived: false },
      ],
      async () =>
        rowOf((await ok<{ kinds: Kind[] }>('GET', `${AT}/document-kinds`)).kinds, added.id),
    );

    const document = await ok<ProfileDocument>('POST', `${AT}/documents`, {
      kindId: added.id,
      title: 'Travel policy',
      ...version(await upload()),
    });
    const at = `/documents/${document.id}`;
    const read = () => ok<ProfileDocument>('GET', `${AT}${at}`);
    const called = (title: string) => ({ kindId: added.id, title, archived: false });
    await refusesStale(at, [called('Travel'), called('Getting about')], async () =>
      copyOf(await read()),
    );
    await refusesStale(
      `${at}/versions/${document.versionId}/expiry`,
      [{ expiresOn: day(300) }, { expiresOn: day(400) }],
      async () => rowOf((await read()).versions, document.versionId),
    );
  });
});

describe('who may do what', () => {
  it('lets programme staff read the profile and nobody but its keepers change it', async () => {
    expect((await ok<OrganisationProfile>('GET', AT, undefined, manager)).details).not.toBeNull();
    expect((await send(manager, 'PUT', AT, details)).statusCode).toBe(403);
    expect((await send(analyst, 'GET', AT)).statusCode).toBe(403);
  });

  it('keeps one tenant out of another', async () => {
    const other = await createTestTenant();
    const outsider = await addMember(other, 'console', 'tenant_admin');
    // The tool is off there.
    expect((await send(outsider, 'GET', AT)).statusCode).toBe(404);
    await switchModule(other, 'passport');
    expect(await ok<OrganisationProfile>('GET', AT, undefined, outsider)).toMatchObject({
      details: null,
      documents: [],
    });
    const { documents, years } = await profile();
    const path = `${AT}/documents/${documents[0]?.id ?? ''}`;
    expect((await send(outsider, 'GET', path)).statusCode).toBe(404);
    expect((await send(outsider, 'DELETE', `${AT}/years/${years[0]?.id ?? ''}`)).statusCode).toBe(
      404,
    );
  });
});
