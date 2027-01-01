// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Volunteers' routes through the whole API against the test database, as
// app_api: the module switch, the policy, row-level security, the approval
// service with the shipped claim workflow, and the audit log, for two
// organisations. The clock is fixed, so days and lapse dates hold. Reminders
// run as app_worker with a recorder for a mail server, and every name and
// address is invented.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import type { AuditEventPage } from '@pixel-scientists/domain/platform/audit-log';
import {
  suggestedSettings,
  volunteersRefusals,
  type ApplicationPage,
  type ApplyState,
  type Claim,
  type ClaimPage,
  type EvidencePage,
  type Figures,
  type HoursEntry,
  type HoursPage,
  type Keeping,
  type MyClaims,
  type MyHours,
  type MyShiftList,
  type MyVolunteering,
  type Overview,
  type Role,
  type RoleList,
  type Settings,
  type Shift,
  type ShiftPage,
  type Volunteer,
  type VolunteerImportChecked,
  type VolunteerPage,
  type VolunteerQuery,
  type VolunteersImported,
} from '@pixel-scientists/volunteers/contracts';
import {
  scanVolunteerReminders,
  sendVolunteerNotice,
  sendVolunteerReminder,
  volunteersErasure,
  volunteersRepoint,
  volunteersSubjectData,
  volunteersWarehouse,
} from '@pixel-scientists/volunteers/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addErasureRequest, erase } from '../../../packages/db/test/erasure/fixtures.ts';
import { formRow, publishVersion, responseRow } from '../../../packages/db/test/forms/fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import type { Email } from '../src/email/sender.ts';
import {
  createFileService,
  createScannerStorage,
  createStorage,
  loadFileSettings,
} from '../src/platform/files/index.ts';
import { sweepTenant } from '../src/platform/retention/sweep.ts';
import { collectModuleData } from '../src/platform/subject-access/registry.ts';
import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, expectRecordChanged, savingFrom } from './opened-at.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

const BASE = '/console/volunteering';
const MINE = '/portal/volunteering';
/** What the settings routes answer with and do not take back. */
function without<T extends object, K extends keyof T>(item: T, field: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(item).filter(([key]) => key !== field)) as Omit<T, K>;
}

/** A date far from a clock change, in an organisation on London time. */
const TODAY = '2026-11-18';
const PDF = Buffer.from('%PDF-1.7\nA synthetic receipt.\n%%EOF\n');
const NOW = new Date(`${TODAY}T10:00:00.000Z`);

type Signed = Member & { readonly token: Buffer };

let t: ProgrammeApi;
let coordinator: Signed;
let second: Signed;
let settings: Settings;

const apiSettings = databaseSettings('app_api', 2);
const asApi = createDatabase<unknown>({
  host: apiSettings.host,
  port: apiSettings.port,
  database: apiSettings.database,
  password: apiSettings.password,
  role: 'app_api',
  applicationName: 'tps-api-tests',
  maxConnections: 2,
});
const workerSettings = databaseSettings('app_worker', 2);
const worker = createDatabase<unknown>({
  host: workerSettings.host,
  port: workerSettings.port,
  database: workerSettings.database,
  password: workerSettings.password,
  role: 'app_worker',
  applicationName: 'tps-api-tests',
  maxConnections: 2,
});

const signedMember = async (tenant: TestTenant, role: string): Promise<Signed> => {
  const actor = await addActor(tenant, [role]);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const send = (
  method: Method,
  path: string,
  body?: unknown,
  member: Member = coordinator,
  recent: Date | null = new Date(),
) =>
  t.send(
    member,
    method,
    `${member.app === 'portal' ? MINE : BASE}${path}`,
    body,
    member.app,
    recent,
  );

const get = <T>(path: string, member?: Member) => answer<T>(send('GET', path, undefined, member));

const search = (body: VolunteerQuery, member?: Member) =>
  answer<VolunteerPage>(send('POST', '/volunteers/search', body, member));

const refused = async (
  response: ReturnType<typeof send>,
  code: keyof typeof volunteersRefusals,
  /** 400 for a field that can be put right on the form it came from. */
  status: 400 | 409 = 409,
): Promise<void> => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(volunteersRefusals[code]);
};

const stage = (name: string) => {
  const found = settings.stages.find((item) => item.name === name);
  if (found === undefined) throw new Error(`No stage called ${name}.`);
  return found.id;
};
const requirement = (name: string) => {
  const found = settings.requirements.find((item) => item.name === name);
  if (found === undefined) throw new Error(`No requirement called ${name}.`);
  return found.id;
};
const item = (name: string) => {
  const found = settings.lists.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`No list item called ${name}.`);
  return found.id;
};

const roleBody = (change: object = {}) => ({
  title: `Garden helper ${randomUUID().slice(0, 8)}`,
  summary: 'Help keep the community garden growing.',
  description: 'Weeding, watering and tea.',
  place: 'The walled garden',
  commitment: 'Two hours a week',
  places: 5,
  closesOn: null,
  applicationFormId: null,
  leadId: null,
  requirementIds: [],
  ...change,
});

/** A role that is open, unless `open` says not. */
const aRole = async (change: object = {}, open = true): Promise<Role> => {
  const role = await answer<Role>(send('POST', '/roles', roleBody(change)), 201);
  return open ? answer<Role>(send('POST', `/roles/${role.id}/status`, { status: 'open' })) : role;
};

const aPerson = (tenant: TestTenant, given = 'Synthetic', family = 'Volunteer') =>
  asMigratorIn(tenant.id, (client) =>
    addPerson(client, tenant, { given_name: given, family_name: family }),
  );

/** Someone in a role, added by staff. */
const aVolunteer = async (role: Role, at = 'Active', sinceOn = '2026-01-05') => {
  const personId = await aPerson(t.tenantA);
  return answer<Volunteer>(
    send('POST', '/volunteers', { personId, sinceOn, roleId: role.id, stageId: stage(at) }),
    201,
  );
};

/** A portal account in tenant A with its own address. */
const anAccount = async (): Promise<Member> => ({
  ...(await addMember(t.tenantA, 'portal', 'applicant')),
  email: `synthetic-${randomUUID()}@example.org`,
});

const shiftBody = (role: Role, change: object = {}) => ({
  roleId: role.id,
  startsAt: '2026-11-25T10:00:00.000Z',
  endsAt: '2026-11-25T12:00:00.000Z',
  place: 'The walled garden',
  note: '',
  places: 2,
  selfBooking: true,
  weeks: 1,
  ...change,
});

const aShift = async (role: Role, change: object = {}): Promise<Shift> => {
  const made = await answer<{ id: string }>(send('POST', '/shifts', shiftBody(role, change)), 201);
  return get<Shift>(`/shifts/${made.id}`);
};

beforeAll(async () => {
  // Only the date: the database and its timers keep the real clock.
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  // The object store refuses a request signed for another day, so it is asked at the real time.
  const files = loadFileSettings(process.env);
  const storeClock = () => new Date(vi.getRealSystemTime());
  t = await startProgrammeApi(
    '41490',
    undefined,
    createFileService(
      files,
      createStorage(files.storage, undefined, storeClock),
      createScannerStorage(files.storage, undefined, storeClock),
    ),
    (database) => ({ database }),
  );
  await Promise.all([t.tenantA, t.tenantB].map((tenant) => switchModule(tenant, 'volunteers')));
  coordinator = await signedMember(t.tenantA, 'volunteer_coordinator');
  second = await signedMember(t.tenantA, 'volunteer_coordinator');
  settings = await answer<Settings>(send('POST', '/settings'));
}, 60_000);

afterAll(async () => {
  await rowsOf(t.tenantA, "DELETE FROM pgboss.job WHERE name LIKE 'volunteers.%'");
  await asApi.destroy();
  await worker.destroy();
  await t.close();
  vi.useRealTimers();
});

describe('setting volunteering up', () => {
  it('shows what Fairfold suggests before it is set up, and needs it set up before a role is made', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'volunteer_coordinator');
    await switchModule(tenant, 'volunteers');
    const before = await get<Settings>('/settings', own);
    expect(before.setUp).toBe(false);
    expect(before.stages.map(({ name }) => name)).toEqual(
      suggestedSettings.stages.map(({ name }) => name),
    );
    await refused(send('POST', '/roles', roleBody(), own), 'notSetUp');
    expect((await get<Overview>('/overview', own)).setUp).toBe(false);

    const after = await answer<Settings>(send('POST', '/settings', undefined, own));
    expect(after.setUp).toBe(true);
    await refused(send('POST', '/settings', undefined, own), 'alreadySetUp');
  });

  it('says what a rate was and is now when it changes (#1091)', async () => {
    const save = async (rateMinor: number) => {
      settings = await answer<Settings>(
        send('PUT', '/settings', {
          rules: settings.rules,
          stages: settings.stages.map((entry) => without(entry, 'people')),
          requirements: settings.requirements.map((entry) => without(entry, 'roles')),
          lists: settings.lists.map((entry) =>
            entry.name === 'Mileage' ? { ...entry, rateMinor } : entry,
          ),
        }),
      );
      return (await events(t.tenantA, 'volunteers.setting.changed')).at(-1)?.changes;
    };
    const rate = 'volunteers.list_item.rate_minor';
    expect(await save(4500)).toMatchObject({
      [rate]: { before: ['Mileage: £0.45 a mile'], after: ['Mileage: £45 a mile'] },
    });
    expect(await save(45)).toMatchObject({ [rate]: { after: ['Mileage: £0.45 a mile'] } });
    expect(await save(45)).not.toHaveProperty([rate]);
  });

  it('renames a stage and keeps its history, and refuses to take out one people are at', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'volunteer_coordinator');
    await switchModule(tenant, 'volunteers');
    const start = await answer<Settings>(send('POST', '/settings', undefined, own));
    const input = (stages: Settings['stages']) => ({
      rules: { ...start.rules, remindDays: 14 },
      stages: stages.map((stage) => without(stage, 'people')),
      requirements: start.requirements.map((item) => without(item, 'roles')),
      lists: start.lists,
    });
    const renamed = start.stages.map((row, index) =>
      index === 0 ? { ...row, name: 'Said hello' } : row,
    );
    const saved = await answer<Settings>(send('PUT', '/settings', input(renamed), own));
    expect(saved.stages[0]).toMatchObject({ id: start.stages[0]?.id, name: 'Said hello' });
    expect(saved.rules.remindDays).toBe(14);
    const [event] = await events(tenant, 'volunteers.setting.changed');
    expect(event?.changes).toMatchObject({
      'volunteers.stage.name': { before: [start.stages[0]?.name], after: ['Said hello'] },
    });
    expect(event?.changes).not.toHaveProperty(['volunteers.stage.gate']);

    const role = await answer<Role>(send('POST', '/roles', roleBody(), own), 201);
    const personId = await aPerson(tenant);
    await answer(
      send(
        'POST',
        '/volunteers',
        { personId, sinceOn: TODAY, roleId: role.id, stageId: saved.stages[0]?.id },
        own,
      ),
      201,
    );
    await refused(send('PUT', '/settings', input(saved.stages.slice(1)), own), 'stageInUse');
    const noEnd = saved.stages.filter(({ kind }) => kind !== 'ended');
    expect((await send('PUT', '/settings', input(noEnd), own)).statusCode).toBe(400);
    const versions = await rowsOf(
      tenant,
      "SELECT 1 FROM app.config_version WHERE entity_type LIKE 'volunteers.%'",
    );
    expect(versions.length).toBeGreaterThanOrEqual(2);
  });
});

describe('who may use it', () => {
  it('lets only the roles that hold each permission in, and no one while the tool is off', async () => {
    const reviewer = await signedMember(t.tenantA, 'reviewer');
    const applicant = await anAccount();
    for (const path of ['/overview', '/figures', '/roles', '/applications', '/hours', '/claims']) {
      expect((await send('GET', path, undefined, reviewer)).statusCode, path).toBe(403);
      const inPortal = await t.send(applicant, 'GET', `${BASE}${path}`, undefined, 'portal');
      expect(inPortal.statusCode, path).toBe(403);
      expect((await t.send(undefined, 'GET', `${BASE}${path}`)).statusCode, path).toBe(401);
    }
    expect((await send('POST', '/roles', roleBody(), reviewer)).statusCode).toBe(403);
    expect((await send('POST', '/volunteers/search', {}, reviewer)).statusCode).toBe(403);

    const off = await createTestTenant();
    const outside = await signedMember(off, 'volunteer_coordinator');
    expect((await send('GET', '/roles', undefined, outside)).statusCode).toBe(404);
  });

  it('answers another organisation as if nothing were there', async () => {
    const outside = await signedMember(t.tenantB, 'volunteer_coordinator');
    const theirs = await answer<Settings>(send('POST', '/settings', undefined, outside));
    const role = await aRole();
    const volunteer = await aVolunteer(role);
    const shift = await aShift(role);
    for (const [method, path, id, body] of [
      ['GET', '/roles/:id', role.id, undefined],
      ['PUT', '/roles/:id', role.id, roleBody()],
      ['GET', '/volunteers/:id', volunteer.id, undefined],
      ['GET', '/volunteers/:id/history', volunteer.id, undefined],
      [
        'POST',
        '/involvements/:id/move',
        volunteer.involvements[0]?.id ?? '',
        { stageId: theirs.stages[0]?.id, note: '', goAhead: true },
      ],
      ['GET', '/shifts/:id', shift.id, undefined],
      ['POST', '/shifts/:id/cancel', shift.id, { series: false }],
    ] as const) {
      expectLooksMissing(
        await send(method, path.replace(':id', id), body, outside),
        await send(method, path.replace(':id', randomUUID()), body, outside),
      );
    }
    expect((await get<RoleList>('/roles', outside)).roles).toEqual([]);
    expect((await search({}, outside)).items).toEqual([]);
  });
});

describe('roles', () => {
  it('opens with a summary, shows on the public page, and closes again', async () => {
    const draft = await aRole({ summary: '' }, false);
    await refused(send('POST', `/roles/${draft.id}/status`, { status: 'open' }), 'roleNotReady');
    await answer(send('PUT', `/roles/${draft.id}`, roleBody({ title: draft.title })));

    const [tenant] = await rowsOf<{ slug: string }>(
      t.tenantA,
      'SELECT slug FROM app.tenant WHERE id = $1',
      [t.tenantA.id],
    );
    const slug = tenant?.slug ?? '';
    const publicTitles = async () =>
      (
        await answer<{ roles: { id: string }[] }>(
          t.send(undefined, 'GET', `/public/tenants/${slug}/volunteering`),
        )
      ).roles.map(({ id }) => id);
    expect(await publicTitles()).not.toContain(draft.id);
    await answer(send('POST', `/roles/${draft.id}/status`, { status: 'open' }));
    expect(await publicTitles()).toContain(draft.id);
    const one = await answer<object>(
      t.send(undefined, 'GET', `/public/tenants/${slug}/volunteering/${draft.id}`),
    );
    expect(one).toMatchObject({ title: draft.title, commitment: 'Two hours a week' });
    expect(one).not.toHaveProperty('leadId');

    await answer(send('POST', `/roles/${draft.id}/status`, { status: 'closed' }));
    expectLooksMissing(
      await t.send(undefined, 'GET', `/public/tenants/${slug}/volunteering/${draft.id}`),
      await t.send(undefined, 'GET', `/public/tenants/${slug}/volunteering/${randomUUID()}`),
    );
    expect((await events(t.tenantA, 'volunteers.role.opened')).map((e) => e.entity_id)).toContain(
      draft.id,
    );
  });

  it('is removed while nobody has been in it, and kept once someone has', async () => {
    const empty = await aRole({}, false);
    expect(empty.removable).toBe(true);
    expect((await send('DELETE', `/roles/${empty.id}`)).statusCode).toBe(204);
    expect((await send('GET', `/roles/${empty.id}`)).statusCode).toBe(404);
    const used = await aRole();
    await aVolunteer(used);
    await refused(send('DELETE', `/roles/${used.id}`), 'roleUsed');
  });

  it('refuses a form nobody can answer and a lead who is not a member', async () => {
    await refused(
      send('POST', '/roles', roleBody({ applicationFormId: randomUUID() })),
      'noForm',
      400,
    );
    await refused(send('POST', '/roles', roleBody({ leadId: randomUUID() })), 'noLead', 400);
  });
});

describe('applying on the portal', () => {
  it('takes a message for a role with no form, once, and shows where they stand in the organisation’s words', async () => {
    const role = await aRole();
    const applicant = await anAccount();
    expect(await get<MyVolunteering>('', applicant)).toMatchObject({ roles: [], shifts: [] });
    const applied = await answer<MyVolunteering>(
      send('POST', `/roles/${role.id}/application`, { message: 'I like gardens.' }, applicant),
    );
    expect(applied.roles).toEqual([
      expect.objectContaining({
        kind: 'applying',
        standing: 'We have your application and will be in touch.',
        startedOn: null,
      }),
    ]);
    await refused(
      send('POST', `/roles/${role.id}/application`, { message: '' }, applicant),
      'alreadyApplied',
    );
    const list = await get<ApplicationPage>(`/applications?role=${role.id}`);
    expect(list.items).toEqual([
      expect.objectContaining({
        source: 'portal',
        stage: expect.objectContaining({ name: 'Applied' }) as unknown,
      }),
    ]);
    expect(list.stages.find(({ name }) => name === 'Applied')?.people).toBe(1);

    // Withdrawing ends it, and they may ask again.
    const own = applied.roles[0]?.id ?? '';
    const gone = await answer<MyVolunteering>(
      send('POST', `/involvements/${own}/withdraw`, undefined, applicant),
    );
    expect(gone.roles[0]).toMatchObject({ kind: 'ended', endedOn: TODAY });
    await answer(send('POST', `/roles/${role.id}/application`, { message: '' }, applicant));

    const other = await anAccount();
    expectLooksMissing(
      await send('POST', `/involvements/${own}/withdraw`, undefined, other),
      await send('POST', `/involvements/${randomUUID()}/withdraw`, undefined, other),
    );
  });

  it('asks for the form’s answers first, and uses each set of answers once', async () => {
    await switchModule(t.tenantA, 'forms');
    const applicant = await anAccount();
    const parts = await asMigratorIn(t.tenantA.id, async (client) => {
      const form = await insertRow(
        client,
        'forms.form',
        formRow(t.tenantA, coordinator.membershipId, { respondents: 'signed_in' }),
      );
      const version = await publishVersion(client, t.tenantA, form, coordinator.membershipId);
      return { member: applicant.membershipId, form, version };
    });
    const role = await aRole({ applicationFormId: parts.form });
    expect(role.applicationForm).toBe('Synthetic event feedback');
    const path = `/roles/${role.id}/application`;
    expect(await get<ApplyState>(path, applicant)).toEqual({
      id: role.id,
      title: role.title,
      formId: parts.form,
      answered: false,
      already: false,
    });
    await refused(send('POST', path, { message: 'Hello' }, applicant), 'answerFirst');

    const response = await asMigratorIn(t.tenantA.id, async (client) => {
      const person = await addPerson(client, t.tenantA, {
        user_id: applicant.userId,
        email: applicant.email,
      });
      return insertRow(client, 'forms.response', responseRow(t.tenantA, { ...parts, person }));
    });
    expect((await get<ApplyState>(path, applicant)).answered).toBe(true);
    const mine = await answer<MyVolunteering>(send('POST', path, { message: 'Hello' }, applicant));
    const { items } = await get<ApplicationPage>(`/applications?role=${role.id}`);
    const volunteer = await get<Volunteer>(`/volunteers/${items[0]?.volunteerId ?? ''}`);
    expect(volunteer.involvements[0]).toMatchObject({
      responseId: response,
      formId: parts.form,
      message: '',
    });
    await answer(
      send('POST', `/involvements/${mine.roles[0]?.id ?? ''}/withdraw`, undefined, applicant),
    );
    await refused(send('POST', path, { message: '' }, applicant), 'answerFirst');
  });

  it('reads a role that is not open as a missing one', async () => {
    const applicant = await anAccount();
    for (const role of [await aRole({}, false), await aRole({ closesOn: '2026-11-17' })]) {
      expectLooksMissing(
        await send('GET', `/roles/${role.id}/application`, undefined, applicant),
        await send('GET', `/roles/${randomUUID()}/application`, undefined, applicant),
      );
    }
  });
});

describe('from first contact to active', () => {
  it('warns about what is missing, keeps how much was, and records checks as seen and no more', async () => {
    const role = await aRole({
      requirementIds: [requirement('Criminal record check'), requirement('Reference')],
    });
    const volunteer = await aVolunteer(role, 'Applied', TODAY);
    const [part] = volunteer.involvements;
    const move = (to: string, goAhead = false, note = '') =>
      send('POST', `/involvements/${part?.id ?? ''}/move`, { stageId: stage(to), note, goAhead });
    expect(part?.readiness.map(({ met, needed }) => [met, needed])).toEqual(
      expect.arrayContaining([
        [false, 1],
        [false, 2],
      ]),
    );
    await answer(move('References and checks'));
    await refused(move('References and checks'), 'sameStage', 400);
    await refused(move('Active'), 'missing');

    const check = (change: object = {}) => ({
      requirementId: requirement('Criminal record check'),
      status: 'seen',
      level: 'Enhanced',
      detail: '',
      seenOn: '2026-11-10',
      expiresOn: null,
      ...change,
    });
    const evidence = `/volunteers/${volunteer.id}/evidence`;
    await refused(send('POST', evidence, check({ level: 'Made up' })), 'levelGone', 400);
    await refused(send('POST', evidence, check({ seenOn: '2026-11-19' })), 'futureDay', 400);
    const seen = await answer<Volunteer>(send('POST', evidence, check()));
    // Three years on, as the check says it stays good for.
    expect(seen.evidence).toEqual([
      expect.objectContaining({ state: 'good', level: 'Enhanced', expiresOn: '2029-11-10' }),
    ]);

    const active = await answer<Volunteer>(move('Active', true, 'References to follow this week.'));
    expect(active.involvements[0]).toMatchObject({ startedOn: TODAY });
    expect(active.involvements[0]?.moves[0]).toMatchObject({
      from: 'References and checks',
      to: 'Active',
      missing: 1,
      note: 'References to follow this week.',
    });
    const log = JSON.stringify(await events(t.tenantA, 'volunteers.involvement.moved'));
    expect(log).not.toContain('References to follow');
  });

  it('says what a check, a thank-you and a role’s list were once they are taken off (#1097)', async () => {
    const [first, other] = settings.requirements;
    const role = await aRole({ requirementIds: [first?.id, other?.id] });
    const volunteer = await aVolunteer(role);
    const path = `/volunteers/${volunteer.id}`;
    const seen = await answer<Volunteer>(
      send('POST', `${path}/evidence`, {
        requirementId: first?.id,
        status: 'seen',
        level: '',
        detail: '',
        seenOn: '2026-11-02',
        expiresOn: '2029-11-02',
      }),
    );
    const check = seen.evidence[0]?.id ?? '';
    await answer(send('DELETE', `${path}/evidence/${check}`));
    const removed = await events(t.tenantA, 'volunteers.evidence.removed');
    expect(removed.find(({ entity_id }) => entity_id === check)?.changes).toMatchObject({
      'volunteers.requirement.name': { before: first?.name },
      'volunteers.evidence.status': { before: 'seen' },
      'volunteers.evidence.seen_on': { before: '2026-11-02' },
      'volunteers.evidence.seen_by': { before: coordinator.membershipId },
      'volunteers.evidence.expires_on': { before: '2029-11-02' },
    });

    const thanked = await answer<Volunteer>(
      send('POST', `${path}/thanks`, {
        kindId: item('Message'),
        givenOn: TODAY,
        message: '',
        shown: true,
      }),
    );
    const thanks = thanked.thanks[0]?.id ?? '';
    await answer(send('DELETE', `${path}/thanks/${thanks}`));
    const untold = await events(t.tenantA, 'volunteers.thanks.removed');
    expect(untold.find(({ entity_id }) => entity_id === thanks)?.changes).toEqual({
      'volunteers.list_item.name': { before: 'Message' },
      'volunteers.thanks.given_on': { before: TODAY },
      'volunteers.thanks.shown': { before: true },
    });

    await answer(
      send(
        'PUT',
        `/roles/${role.id}`,
        roleBody({ title: role.title, requirementIds: [other?.id] }),
      ),
    );
    const changed = await events(t.tenantA, 'volunteers.role.changed');
    expect(changed.find(({ entity_id }) => entity_id === role.id)?.changes).toEqual({
      'volunteers.role_requirement.requirement_id': {
        before: [first?.name, other?.name],
        after: [other?.name],
      },
    });
  });

  it('stops a move when the settings say so', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'volunteer_coordinator');
    await switchModule(tenant, 'volunteers');
    const start = await answer<Settings>(send('POST', '/settings', undefined, own));
    const strict = await answer<Settings>(
      send(
        'PUT',
        '/settings',
        {
          rules: start.rules,
          stages: start.stages.map((stage) => ({
            ...without(stage, 'people'),
            ...(stage.kind === 'active' ? { gate: 'block' } : {}),
          })),
          requirements: start.requirements.map((item) => without(item, 'roles')),
          lists: start.lists,
        },
        own,
      ),
    );
    const [first] = strict.stages;
    const activeStage = strict.stages.find(({ kind }) => kind === 'active');
    const role = await answer<Role>(
      send('POST', '/roles', roleBody({ requirementIds: [strict.requirements[1]?.id] }), own),
      201,
    );
    const volunteer = await answer<Volunteer>(
      send(
        'POST',
        '/volunteers',
        {
          personId: await aPerson(tenant),
          sinceOn: TODAY,
          roleId: role.id,
          stageId: first?.id,
        },
        own,
      ),
      201,
    );
    await refused(
      send(
        'POST',
        `/involvements/${volunteer.involvements[0]?.id ?? ''}/move`,
        { stageId: activeStage?.id, note: '', goAhead: true },
        own,
      ),
      'blocked',
    );
  });

  it('records thanks, leaving with a reason, and coming back', async () => {
    const role = await aRole();
    const volunteer = await aVolunteer(role);
    const path = `/volunteers/${volunteer.id}`;
    const thanked = await answer<Volunteer>(
      send('POST', `${path}/thanks`, {
        kindId: item('Message'),
        givenOn: TODAY,
        message: 'Thank you for the roses.',
        shown: true,
      }),
    );
    expect(thanked.thanks).toHaveLength(1);
    const shift = await aShift(role);
    await answer(
      send('POST', `/shifts/${shift.id}/bookings`, { volunteerId: volunteer.id, goAhead: false }),
    );

    const left = await answer<Volunteer>(
      send('POST', `${path}/leave`, {
        leftOn: TODAY,
        reasonId: item('Moved away'),
        stageId: stage('Finished'),
      }),
    );
    expect(left).toMatchObject({ leftOn: TODAY, leavingReason: 'Moved away' });
    expect(left.involvements[0]?.endedOn).toBe(TODAY);
    expect((await get<Shift>(`/shifts/${shift.id}`)).taken).toBe(0);
    await refused(
      send('POST', `${path}/roles`, { roleId: role.id, stageId: stage('Active') }),
      'left',
    );
    const back = await answer<Volunteer>(send('POST', `${path}/return`));
    expect(back.leftOn).toBeNull();
    // Their record is kept from the day they came back.
    expect(
      await rowsOf(t.tenantA, 'SELECT back_on::text FROM volunteers.volunteer WHERE id = $1', [
        volunteer.id,
      ]),
    ).toEqual([{ back_on: TODAY }]);
    await refused(send('POST', `${path}/return`), 'notLeft');

    const history = await get<{ events: unknown[] }>(`${path}/history`);
    expect(history.events.length).toBeGreaterThan(3);
  });

  it('pages and searches the list, and finds a person’s volunteering from their record', async () => {
    const role = await aRole();
    const personId = await aPerson(t.tenantA, 'Wilhelmina', 'Thistlewood');
    await answer(
      send('POST', '/volunteers', {
        personId,
        sinceOn: TODAY,
        roleId: role.id,
        stageId: stage('Active'),
      }),
      201,
    );
    const found = await search({ search: 'thistlew', state: 'active' });
    expect(found.items.map(({ person }) => person.name)).toEqual(['Wilhelmina Thistlewood']);
    expect((await search({ search: 'thistlew', state: 'left' })).items).toEqual([]);
    expect(await get(`/person?person=${personId}`)).toMatchObject({
      volunteer: { person: { name: 'Wilhelmina Thistlewood' } },
    });
    expect(await get(`/person?person=${await aPerson(t.tenantA)}`)).toEqual({ volunteer: null });
  });
});

describe('bringing in the people who volunteer already', () => {
  const row = (role: Role, change: object) => ({
    personId: null,
    newPerson: null,
    roleId: role.id,
    sinceOn: '2021-03-01',
    ...change,
  });
  const check = (rows: object[], member?: Member) =>
    answer<VolunteerImportChecked>(send('POST', '/volunteer-imports/check', { rows }, member));
  const bring = (rows: object[], member?: Member, stageId = stage('Active')) =>
    send('POST', '/volunteer-imports', { stageId, rows }, member);

  it('finds each by email or by a name only they have, with the roles they are in', async () => {
    const mark = randomUUID().slice(0, 8);
    const email = `import-${mark}@example.org`;
    const byEmail = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { email, given_name: 'Ivy', family_name: mark }),
    );
    await aPerson(t.tenantA, 'Same', mark);
    await aPerson(t.tenantA, 'Same', mark);
    const elsewhere = `Else${mark}`;
    await aPerson(t.tenantB, 'Only', elsewhere);
    const role = await aRole();
    await answer(
      send('POST', '/volunteers', {
        personId: await aPerson(t.tenantA, 'Held', mark),
        sinceOn: TODAY,
        roleId: role.id,
        stageId: stage('Applied'),
      }),
      201,
    );
    const { rows, mayAddPeople } = await check([
      { name: 'Written differently', email: email.toUpperCase() },
      { name: `Same ${mark}`, email: '' },
      { name: ` held ${mark} `, email: '' },
      { name: `Only ${elsewhere}`, email: '' },
    ]);
    expect(mayAddPeople).toBe(false);
    expect(rows).toEqual([
      { person: { id: byEmail, name: `Ivy ${mark}` }, by: 'email', left: false, roles: [] },
      { person: null, by: 'several', left: false, roles: [] },
      expect.objectContaining({ by: 'name', roles: [{ id: role.id, kind: 'applying' }] }),
      { person: null, by: 'none', left: false, roles: [] },
    ]);
  });

  it('adds someone to each of their roles, since the earlier day, and adds nobody twice', async () => {
    const [garden, drivers] = [await aRole(), await aRole()];
    const mark = randomUUID().slice(0, 8);
    const both = await aPerson(t.tenantA, 'Both', mark);
    const one = await aPerson(t.tenantA, 'One', mark);
    const rows = [
      row(garden, { personId: both, sinceOn: '2022-05-01' }),
      row(drivers, { personId: both, sinceOn: '2019-02-01' }),
      row(garden, { personId: one }),
      row(garden, { personId: one }),
    ];
    expect(await answer<VolunteersImported>(bring(rows), 201)).toEqual({ people: 2, skipped: 1 });
    // The same file again, as after an answer that was lost.
    expect(await answer<VolunteersImported>(bring(rows), 201)).toEqual({ people: 0, skipped: 4 });

    const { items } = await search({ search: `Both ${mark}` });
    const volunteer = await get<Volunteer>(`/volunteers/${items[0]?.id ?? ''}`);
    expect(volunteer.sinceOn).toBe('2019-02-01');
    expect(
      volunteer.involvements
        .map(({ role, stage: at, startedOn }) => [role.id, at.name, startedOn])
        .sort(),
    ).toEqual(
      [
        [garden.id, 'Active', '2022-05-01'],
        [drivers.id, 'Active', '2019-02-01'],
      ].sort(),
    );
    const notices = await rowsOf(
      t.tenantA,
      'SELECT n.id FROM volunteers.notice n JOIN volunteers.volunteer v ON v.id = n.volunteer_id WHERE v.id = $1',
      [volunteer.id],
    );
    expect(notices).toEqual([]);
  });

  it('leaves someone who has left as they are', async () => {
    const role = await aRole();
    const gone = await aVolunteer(role);
    await answer(
      send('POST', `/volunteers/${gone.id}/leave`, {
        leftOn: TODAY,
        reasonId: item('Moved away'),
        stageId: stage('Finished'),
      }),
    );
    const rows = [row(role, { personId: gone.person.personId })];
    expect(await answer<VolunteersImported>(bring(rows), 201)).toEqual({ people: 0, skipped: 1 });
    expect((await get<Volunteer>(`/volunteers/${gone.id}`)).leftOn).toBe(TODAY);
  });

  it('adds people to the shared record once each, for someone who may', async () => {
    const [garden, drivers] = [await aRole(), await aRole()];
    const email = `new-${randomUUID()}@example.org`;
    const newPerson = { firstName: 'Asha', lastName: 'Imported', email };
    const rows = [
      row(garden, { newPerson }),
      row(drivers, { newPerson: { ...newPerson, email: email.toUpperCase() } }),
    ];
    await refused(bring(rows), 'newPeople');
    const adder = await addActor(t.tenantA, ['volunteer_coordinator', 'programme_manager']);
    const member: Member = { ...adder, membershipId: adder.id, app: 'console' };
    expect((await check([{ name: 'Nobody', email: '' }], member)).mayAddPeople).toBe(true);
    expect(await answer<VolunteersImported>(bring(rows, member), 201)).toEqual({
      people: 1,
      skipped: 0,
    });
    const people = await rowsOf(
      t.tenantA,
      'SELECT given_name FROM party.person WHERE lower(email) = $1',
      [email],
    );
    expect(people).toEqual([{ given_name: 'Asha' }]);

    // Somebody of another name with that address is not taken for her.
    const other = row(garden, { newPerson: { ...newPerson, firstName: 'Ben' } });
    const refusedOther = await bring([other], member);
    expect(refusedOther.statusCode, refusedOther.body).toBe(400);
    expect(refusedOther.json<Problem>().errors).toEqual([
      { field: 'body.rows.0.newPerson.email', message: volunteersRefusals.addressHeld },
    ]);
    // Nor are two new people taken for one because the file gives them one address.
    const couple = ['Jo', 'Kim'].map((firstName) =>
      row(garden, {
        newPerson: { ...newPerson, firstName, email: 'the.household@example.org' },
      }),
    );
    const refusedCouple = await bring(couple, member);
    expect(refusedCouple.statusCode, refusedCouple.body).toBe(400);
    expect(refusedCouple.json<Problem>().errors).toEqual([
      { field: 'body.rows.1.newPerson.email', message: volunteersRefusals.addressHeld },
    ]);
  });

  it('adds nobody when a row cannot be right, and says which', async () => {
    const role = await aRole();
    const closed = await aRole();
    await answer(send('POST', `/roles/${closed.id}/status`, { status: 'closed' }));
    const personId = await aPerson(t.tenantA);
    const good = row(role, { personId: await aPerson(t.tenantA) });
    const at = async (rows: object[], stageId?: string) => {
      const answered = await bring(rows, coordinator, stageId);
      expect(answered.statusCode, answered.body).toBe(400);
      return answered.json<Problem>().errors?.map((error) => error.field);
    };
    expect(await at([good, row(closed, { personId })])).toEqual(['body.rows.1.roleId']);
    expect(await at([good, row(role, { personId, sinceOn: '2026-11-19' })])).toEqual([
      'body.rows.1.sinceOn',
    ]);
    expect(await at([good, row(role, { personId: await aPerson(t.tenantB) })])).toEqual([
      'body.rows.1.personId',
    ]);
    expect(await at([good, row(role, {})])).toEqual(['body.rows.1.personId']);
    expect(await at([good], stage('Finished'))).toEqual(['body.stageId']);
    expect(await answer<VolunteersImported>(bring([good]), 201)).toEqual({ people: 1, skipped: 0 });
  });
});

describe('evidence across everyone', () => {
  it('lists what is missing, asked for, lapsing and lapsed, and emails members once for each', async () => {
    const training = requirement('Safeguarding training');
    const role = await aRole({ requirementIds: [training] });
    const seen = (volunteer: Volunteer, seenOn: string, expiresOn: string | null) =>
      answer<Volunteer>(
        send('POST', `/volunteers/${volunteer.id}/evidence`, {
          requirementId: training,
          status: 'seen',
          level: '',
          detail: '',
          seenOn,
          expiresOn,
        }),
      );
    const [lapsed, soon, missing] = [
      await aVolunteer(role),
      await aVolunteer(role),
      await aVolunteer(role),
    ];
    await seen(lapsed, '2024-01-01', null);
    await seen(soon, '2025-01-01', '2026-12-01');

    const page = await get<EvidencePage>(`/evidence?requirement=${training}`);
    expect(page.counts).toMatchObject({ lapsed: 1, soon: 1, missing: 1 });
    const ids = async (state: string) =>
      (await get<EvidencePage>(`/evidence?requirement=${training}&state=${state}`)).items.map(
        ({ volunteerId }) => volunteerId,
      );
    expect(await ids('lapsed')).toEqual([lapsed.id]);
    expect(await ids('soon')).toEqual([soon.id]);
    expect(await ids('missing')).toEqual([missing.id]);

    const queued: string[] = [];
    const scan = () =>
      withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
        scanVolunteerReminders(
          tx,
          { now: NOW, recipients: [coordinator.membershipId] },
          (_tx, id) => {
            queued.push(id);
            return Promise.resolve();
          },
        ),
      );
    expect(await scan()).toBe(1);
    expect(await scan()).toBe(0);
    const emails: Email[] = [];
    const deliver = sendVolunteerReminder({
      recipient: () => Promise.resolve({ email: 'member@example.org', givenName: 'Ada' }),
      listLink: (_tx, state) => Promise.resolve(`https://console.example.org/${state}`),
      send: (email) => {
        emails.push(email);
        return Promise.resolve({ sent: true });
      },
      transient: () => false,
    });
    const run = () =>
      withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
        deliver(tx, { reminderId: queued[0] ?? '', requestId: randomUUID() }),
      );
    await run();
    await run();
    expect(emails).toHaveLength(1);
    expect(emails[0]?.text).toContain('https://console.example.org/lapsed');
    expect(emails[0]?.text).not.toContain('Synthetic');
  });
});

describe('a role of their own', () => {
  it('is for somebody else to give them, until an administrator says otherwise', async () => {
    const own = await signedMember(t.tenantA, 'volunteer_coordinator');
    const personId = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { user_id: own.userId, given_name: 'Synthetic' }),
    );
    const role = await aRole();
    const another = await aRole();
    const add = (stageName: string, member: Member) =>
      send(
        'POST',
        '/volunteers',
        { personId, sinceOn: TODAY, roleId: role.id, stageId: stage(stageName) },
        member,
      );
    await refused(add('Active', own), 'ownMove');
    const { id, involvements } = await answer<Volunteer>(add('Applied', coordinator), 201);
    const place = involvements[0]?.id ?? '';
    const moveTo = (stageName: string, member: Member) =>
      send(
        'POST',
        `/involvements/${place}/move`,
        { stageId: stage(stageName), note: '', goAhead: true },
        member,
      );
    const join = (member: Member) =>
      send(
        'POST',
        `/volunteers/${id}/roles`,
        { roleId: another.id, stageId: stage('Active') },
        member,
      );
    await refused(moveTo('Active', own), 'ownMove');
    await refused(join(own), 'ownMove');
    const row = {
      personId,
      newPerson: null,
      roleId: another.id,
      sinceOn: TODAY,
    };
    const bringIn = (member: Member) =>
      send('POST', '/volunteer-imports', { rows: [row], stageId: stage('Active') }, member);
    expect((await bringIn(own)).statusCode).toBe(400);

    const allow = (ownMoves: boolean, member: Member) =>
      send(
        'PUT',
        '/settings',
        {
          rules: { ...settings.rules, ownMoves },
          stages: settings.stages.map((entry) => without(entry, 'people')),
          requirements: settings.requirements.map((entry) => without(entry, 'roles')),
          lists: settings.lists,
        },
        member,
      );
    await refused(allow(true, own), 'ownMovesAdmin');
    const administrator = await signedMember(t.tenantA, 'tenant_admin');
    settings = await answer<Settings>(allow(true, administrator));
    await answer(moveTo('Active', own));
    await answer(join(own));
    // Saving the other settings leaves it as the administrator had it.
    settings = await answer<Settings>(allow(true, own));
    settings = await answer<Settings>(allow(false, administrator));
    await answer(moveTo(settings.stages.find(({ kind }) => kind === 'ended')?.name ?? '', own));
  });
});

describe('evidence of their own', () => {
  it('is for somebody else to record, change and remove', async () => {
    const own = await signedMember(t.tenantA, 'volunteer_coordinator');
    const personId = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { user_id: own.userId, given_name: 'Synthetic' }),
    );
    const training = requirement('Safeguarding training');
    const role = await aRole({ requirementIds: [training] });
    const { id } = await answer<Volunteer>(
      send('POST', '/volunteers', {
        personId,
        sinceOn: TODAY,
        roleId: role.id,
        stageId: stage('Active'),
      }),
      201,
    );
    const path = `/volunteers/${id}/evidence`;
    const seen = {
      requirementId: training,
      status: 'seen',
      level: '',
      detail: '',
      seenOn: '2026-11-10',
      expiresOn: null,
    };
    await refused(send('POST', path, seen, own), 'evidenceOwn');
    const recorded = await answer<Volunteer>(send('POST', path, seen));
    const entry = `${path}/${recorded.evidence[0]?.id ?? ''}`;
    await refused(send('PUT', entry, { ...seen, seenOn: '2026-11-11' }, own), 'evidenceOwn');
    await refused(send('DELETE', entry, undefined, own), 'evidenceOwn');
    await answer(send('DELETE', entry));
  });
});

describe('shifts', () => {
  it('repeats at the same local time each week, across a clock change', async () => {
    const role = await aRole();
    const made = await answer<{ id: string; made: number }>(
      send(
        'POST',
        '/shifts',
        shiftBody(role, {
          startsAt: '2027-03-23T10:00:00.000Z',
          endsAt: '2027-03-23T12:00:00.000Z',
          weeks: 2,
        }),
      ),
      201,
    );
    expect(made.made).toBe(2);
    const { items } = await get<ShiftPage>(`/shifts?from=2027-03-01&to=2027-04-30&role=${role.id}`);
    expect(items.map(({ startsAt }) => startsAt)).toEqual([
      '2027-03-23T10:00:00.000Z',
      '2027-03-30T09:00:00.000Z',
    ]);
    const cancelled = await answer<Shift>(
      send('POST', `/shifts/${made.id}/cancel`, { series: true }),
    );
    expect(cancelled.status).toBe('cancelled');
    const after = await get<ShiftPage>(`/shifts?from=2027-03-01&to=2027-04-30&role=${role.id}`);
    expect(after.items.every(({ status }) => status === 'cancelled')).toBe(true);
  });

  it('warns about a clash, fills up, and records who came with their hours', async () => {
    const role = await aRole();
    const [ann, ben, cat] = [
      await aVolunteer(role),
      await aVolunteer(role),
      await aVolunteer(role),
    ];
    const past = {
      startsAt: '2026-11-17T10:00:00.000Z',
      endsAt: '2026-11-17T12:00:00.000Z',
    };
    const first = await aShift(role, past);
    const overlap = await aShift(role, {
      startsAt: '2026-11-17T11:00:00.000Z',
      endsAt: '2026-11-17T13:00:00.000Z',
    });
    const book = (shift: Shift, volunteer: Volunteer, goAhead = false) =>
      send('POST', `/shifts/${shift.id}/bookings`, { volunteerId: volunteer.id, goAhead });
    await answer(book(first, ann));
    await refused(book(overlap, ann), 'clash');
    const over = await answer<Shift>(book(overlap, ann, true));
    expect(over.bookings[0]?.clash).toBe(true);
    await answer(book(first, ben));
    await refused(book(first, cat), 'shiftFull');
    await refused(
      send('PUT', `/shifts/${first.id}`, {
        ...past,
        place: '',
        note: '',
        places: 1,
        selfBooking: true,
      }),
      'tooFewPlaces',
      400,
    );

    const shift = await get<Shift>(`/shifts/${first.id}`);
    const booking = (of: Volunteer) =>
      shift.bookings.find(({ volunteerId }) => volunteerId === of.id)?.id ?? '';
    const recorded = await answer<Shift>(
      send('POST', `/shifts/${first.id}/attendance`, {
        people: [
          { bookingId: booking(ann), status: 'attended', minutes: 120 },
          { bookingId: booking(ben), status: 'missed', minutes: null },
        ],
      }),
    );
    expect(recorded.bookings.find(({ volunteerId }) => volunteerId === ann.id)).toMatchObject({
      status: 'attended',
      minutes: 120,
    });
    const volunteer = await get<Volunteer>(`/volunteers/${ann.id}`);
    expect(volunteer.figures).toMatchObject({ minutes: 120, shiftsAttended: 1 });
    expect((await get<Volunteer>(`/volunteers/${ben.id}`)).figures.shiftsMissed).toBe(1);

    // Saved from a page opened before that, which shows nobody as having come (#1213).
    await expectRecordChanged(
      t.send(
        coordinator,
        'POST',
        `${BASE}/shifts/${first.id}/attendance`,
        { people: [{ bookingId: booking(ann), status: 'missed', minutes: null }] },
        coordinator.app,
        new Date(),
        randomUUID(),
        { 'opened-at': shift.attendanceUpdatedAt },
      ),
    );
    expect((await get<Shift>(`/shifts/${first.id}`)).attendanceUpdatedAt).toBe(
      recorded.attendanceUpdatedAt,
    );
    expect((await get<Volunteer>(`/volunteers/${ann.id}`)).figures.minutes).toBe(120);

    // Taking back that somebody came says how much time went with it (#1097).
    await answer(
      send('POST', `/shifts/${first.id}/attendance`, {
        people: [{ bookingId: booking(ann), status: 'missed', minutes: null }],
      }),
    );
    expect((await get<Volunteer>(`/volunteers/${ann.id}`)).figures.minutes).toBe(0);
    expect((await events(t.tenantA, 'volunteers.hours.removed')).at(-1)?.changes).toEqual({
      'volunteers.role.title': { before: role.title },
      'volunteers.hours.worked_on': { before: '2026-11-17' },
      'volunteers.hours.minutes': { before: 120 },
      'volunteers.hours.status': { before: 'confirmed' },
    });

    const later = await aShift(role);
    await answer(
      send('PUT', `/shifts/${later.id}`, {
        startsAt: later.startsAt,
        endsAt: later.endsAt,
        place: 'The orchard',
        note: '',
        places: 2,
        selfBooking: true,
      }),
    );
    expect((await events(t.tenantA, 'volunteers.shift.changed')).at(-1)?.changes).toMatchObject({
      'volunteers.shift.place': { before: later.place, after: 'The orchard' },
    });
    await answer(book(later, cat));
    const place = (await get<Shift>(`/shifts/${later.id}`)).bookings[0]?.id;
    await refused(
      send('POST', `/shifts/${later.id}/attendance`, {
        people: [{ bookingId: place, status: 'attended', minutes: 60 }],
      }),
      'shiftNotStarted',
    );
  });

  it('lets volunteers take and give up places themselves, within the rules', async () => {
    const role = await aRole();
    const account = await anAccount();
    const applied = await answer<MyVolunteering>(
      send('POST', `/roles/${role.id}/application`, { message: '' }, account),
    );
    const open = await aShift(role, { places: 1 });
    const staffOnly = await aShift(role, {
      selfBooking: false,
      startsAt: '2026-11-26T10:00:00.000Z',
      endsAt: '2026-11-26T12:00:00.000Z',
    });
    const near = await aShift(role, {
      startsAt: '2026-11-18T20:00:00.000Z',
      endsAt: '2026-11-18T21:00:00.000Z',
    });
    const take = (shift: Shift, method: 'POST' | 'DELETE' = 'POST') =>
      send(
        method,
        `/shifts/${shift.id}/place`,
        method === 'POST' ? { goAhead: false } : undefined,
        account,
      );
    await refused(take(open), 'notInRole');
    await answer(
      send('POST', `/involvements/${applied.roles[0]?.id ?? ''}/move`, {
        stageId: stage('Active'),
        note: '',
        goAhead: false,
      }),
    );
    const list = await get<MyShiftList>('/shifts', account);
    expect(list.shifts.map(({ id }) => id).sort()).toEqual([near.id, open.id].sort());
    const taken = await answer<MyShiftList>(take(open));
    expect(taken.shifts.find(({ id }) => id === open.id)).toMatchObject({
      mine: true,
      placesLeft: 0,
      canGiveUp: true,
    });
    await refused(take(staffOnly), 'notHere');
    await answer(take(near));
    await refused(take(near, 'DELETE'), 'noticeOver');
    const given = await answer<MyShiftList>(take(open, 'DELETE'));
    expect(given.shifts.find(({ id }) => id === open.id)?.mine).toBe(false);
  });
});

describe('emails to volunteers', () => {
  interface Notice {
    readonly id: string;
    readonly kind: string;
    readonly shift_id: string | null;
    readonly shifts: number;
  }
  const noticesOf = (volunteerId: string) =>
    rowsOf<Notice>(
      t.tenantA,
      `SELECT id, kind, shift_id, shifts FROM volunteers.notice
        WHERE volunteer_id = $1 ORDER BY created_at, id`,
      [volunteerId],
    );
  const book = (shift: Shift, volunteer: Volunteer) =>
    answer<Shift>(
      send('POST', `/shifts/${shift.id}/bookings`, { volunteerId: volunteer.id, goAhead: false }),
    );
  /** What the worker sends for a notice, or nothing once it is sent. */
  const sends = async (notice: Notice | undefined): Promise<Email[]> => {
    const emails: Email[] = [];
    const deliver = sendVolunteerNotice((_tx, { requestId, words }) => {
      emails.push({
        to: 'volunteer@example.org',
        requestId,
        ...words({
          organisation: 'Riverside',
          givenName: 'Noor',
          link: 'https://portal.example.org/riverside/volunteering',
        }),
      });
      return Promise.resolve({ status: 'sent', code: null });
    });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const outcome = await withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
        deliver(tx, { noticeId: notice?.id ?? '', requestId: randomUUID() }),
      );
      expect(outcome).toBe('done');
    }
    return emails;
  };

  it('say when a shift is and nothing about the role, once for each change', async () => {
    const role = await aRole({ place: 'Synthetic refuge' });
    const volunteer = await aVolunteer(role);
    const shift = await aShift(role);
    const booked = await book(shift, volunteer);
    const change = {
      startsAt: '2026-11-26T18:30:00.000Z',
      endsAt: '2026-11-26T20:00:00.000Z',
      place: shift.place,
      note: 'Bring gloves.',
      places: 3,
      selfBooking: true,
    };
    await answer(send('PUT', `/shifts/${shift.id}`, change));
    // More places, or a different note, is nothing to write about.
    await answer(send('PUT', `/shifts/${shift.id}`, { ...change, places: 4, note: '' }));
    const edits = (await events(t.tenantA, 'volunteers.shift.changed')).filter(
      (row) => row.entity_id === shift.id,
    );
    expect(edits.at(-1)?.changes).toMatchObject({
      'volunteers.shift.note': { before: 'Bring gloves.', after: '' },
    });
    await answer(
      send('POST', `/shifts/${shift.id}/attendance`, {
        people: [{ bookingId: booked.bookings[0]?.id, status: 'cancelled', minutes: null }],
      }),
    );
    const notices = await noticesOf(volunteer.id);
    expect(notices.map(({ kind }) => kind)).toEqual(['place_given', 'shift_moved', 'place_taken']);
    const emails = await sends(notices[1]);
    expect(emails).toHaveLength(1);
    expect(emails[0]?.subject).toBe('A shift of yours has changed: Riverside');
    expect(emails[0]?.text).toContain('Thursday 26 November 2026 at 6:30pm');
    expect(emails[0]?.text).not.toContain(role.title);
    expect(emails[0]?.text).not.toContain('garden');
  });

  it('are one for a whole series, and none for people who gave up their place', async () => {
    const role = await aRole();
    const volunteer = await aVolunteer(role);
    const gaveUp = await aVolunteer(role);
    const first = await aShift(role, {
      weeks: 3,
      startsAt: '2026-12-01T09:00:00.000Z',
      endsAt: '2026-12-01T10:00:00.000Z',
    });
    const all = await get<ShiftPage>(`/shifts?from=2026-12-01&to=2026-12-31&role=${role.id}`);
    expect(all.items).toHaveLength(3);
    for (const { id } of all.items) await book({ ...first, id }, volunteer);
    const booked = await book(first, gaveUp);
    await answer(
      send('POST', `/shifts/${first.id}/attendance`, {
        people: [
          {
            bookingId: booked.bookings.find(({ volunteerId }) => volunteerId === gaveUp.id)?.id,
            status: 'cancelled',
            minutes: null,
          },
        ],
      }),
    );
    await answer(send('POST', `/shifts/${first.id}/cancel`, { series: true }));
    const cancelled = (await noticesOf(volunteer.id)).filter(
      ({ kind }) => kind === 'shift_cancelled',
    );
    expect(cancelled).toMatchObject([{ shift_id: first.id, shifts: 3 }]);
    expect((await noticesOf(gaveUp.id)).map(({ kind }) => kind)).toEqual([
      'place_given',
      'place_taken',
    ]);
    const [email] = await sends(cancelled[0]);
    expect(email?.text).toContain(
      '3 shifts you had a place on are cancelled. The first was on Tuesday 1 December 2026 at 9am.',
    );
  });

  it('tell someone who applied on the portal that there is news, and stop when switched off', async () => {
    const role = await aRole();
    const account = await anAccount();
    const applied = await answer<MyVolunteering>(
      send('POST', `/roles/${role.id}/application`, { message: '' }, account),
    );
    const part = applied.roles[0]?.id ?? '';
    const moved = await answer<Volunteer>(
      send('POST', `/involvements/${part}/move`, {
        stageId: stage('Active'),
        note: 'Synthetic note.',
        goAhead: true,
      }),
    );
    const [notice] = await noticesOf(moved.id);
    expect(notice?.kind).toBe('application');
    const [email] = await sends(notice);
    expect(email?.text).toContain('Sign in to read it.');
    expect(email?.text).not.toContain(role.title);
    expect(email?.text).not.toContain('Synthetic note');

    const { rules } = settings;
    const save = (emailsVolunteers: boolean) => {
      const body = {
        rules: { ...rules, emailsVolunteers },
        stages: settings.stages.map((entry) => without(entry, 'people')),
        requirements: settings.requirements.map((entry) => without(entry, 'roles')),
        lists: settings.lists,
      };
      return answer<Settings>(send('PUT', '/settings', body));
    };
    expect((await save(false)).rules.emailsVolunteers).toBe(false);
    await book(await aShift(role), moved);
    expect(await noticesOf(moved.id)).toHaveLength(1);
    settings = await save(true);
  });
});

describe('hours', () => {
  it('are logged on the portal, confirmed or sent back by staff, and never confirmed by the person who gave them', async () => {
    const role = await aRole();
    const account = await anAccount();
    const applied = await answer<MyVolunteering>(
      send('POST', `/roles/${role.id}/application`, { message: '' }, account),
    );
    await answer(
      send('POST', `/involvements/${applied.roles[0]?.id ?? ''}/move`, {
        stageId: stage('Active'),
        note: '',
        goAhead: false,
      }),
    );
    const body = { roleId: role.id, workedOn: TODAY, minutes: 90, note: 'Raked leaves' };
    await refused(
      send('POST', '/hours', { ...body, workedOn: '2026-11-19' }, account),
      'futureDay',
      400,
    );
    const mine = await answer<MyHours>(send('POST', '/hours', body, account));
    expect(mine).toMatchObject({ minutes: 0, minutesWaiting: 90 });
    const entry = mine.entries[0]?.id ?? '';
    const settle = (outcome: string, note = '', member: Member = coordinator) =>
      send('POST', '/hours/settle', { ids: [entry], outcome, note }, member);
    expect((await settle('return')).statusCode).toBe(400);
    await answer(settle('return', 'Which day was this?'));
    const returned = await get<MyHours>('/hours', account);
    expect(returned.entries[0]).toMatchObject({
      status: 'returned',
      returnNote: 'Which day was this?',
    });
    await refused(
      send('PUT', `/hours/${entry}`, { ...body, workedOn: '2026-11-17' }, account),
      'beforeYourStart',
      400,
    );
    await answer(send('PUT', `/hours/${entry}`, body, account));
    expect(await answer(settle('confirm'))).toEqual({ settled: 1 });
    await refused(send('PUT', `/hours/${entry}`, body, account), 'hoursSettled');
    const page = await get<HoursPage>(`/hours?role=${role.id}&status=confirmed`);
    expect(page).toMatchObject({ minutes: 90 });

    // A member who also volunteers.
    const personId = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { user_id: second.userId, given_name: 'Synthetic' }),
    );
    const own = await answer<Volunteer>(
      send('POST', '/volunteers', {
        personId,
        sinceOn: TODAY,
        roleId: role.id,
        stageId: stage('Active'),
      }),
      201,
    );
    const logged = await answer<HoursEntry>(
      send('POST', '/hours', { volunteerId: own.id, ...body }, second),
      201,
    );
    expect(logged.status).toBe('logged');
    await refused(
      send('POST', '/hours/settle', { ids: [logged.id], outcome: 'confirm', note: '' }, second),
      'hoursOwn',
    );
    await answer(send('POST', '/hours/settle', { ids: [logged.id], outcome: 'confirm', note: '' }));
  });

  it('come to 24 a day at most, from the day they started, and point out a shift that day (#1096)', async () => {
    const [role, other] = [await aRole(), await aRole()];
    const volunteer = await aVolunteer(role, 'Active', '2026-11-10');
    await answer(
      send('POST', `/volunteers/${volunteer.id}/roles`, {
        roleId: other.id,
        stageId: stage('Active'),
      }),
    );
    const body = (change: object = {}) => ({
      volunteerId: volunteer.id,
      roleId: role.id,
      workedOn: '2026-11-17',
      minutes: 1000,
      note: '',
      ...change,
    });
    await refused(send('POST', '/hours', body({ workedOn: '2026-11-09' })), 'beforeStart', 400);
    await answer(send('POST', '/hours', body()), 201);
    await refused(send('POST', '/hours', body({ minutes: 441 })), 'dayFull', 400);
    const rest = await answer<HoursEntry>(send('POST', '/hours', body({ minutes: 440 })), 201);
    expect(rest).toMatchObject({ status: 'confirmed', shiftMinutes: null, beforeStart: false });

    // A shift that day would take the day past what it holds.
    const shift = await aShift(role, {
      startsAt: '2026-11-17T10:00:00.000Z',
      endsAt: '2026-11-17T12:00:00.000Z',
    });
    const book = async (shiftId: string) => {
      const booked = await answer<Shift>(
        send('POST', `/shifts/${shiftId}/bookings`, { volunteerId: volunteer.id, goAhead: true }),
      );
      return booked.bookings[0]?.id ?? '';
    };
    const came = (shiftId: string, bookingId: string) =>
      send('POST', `/shifts/${shiftId}/attendance`, {
        people: [{ bookingId, status: 'attended', minutes: 120 }],
      });
    await refused(came(shift.id, await book(shift.id)), 'dayFull');

    // On another day it counts, and hours logged over it say so before they are confirmed.
    const next = await aShift(role, {
      startsAt: '2026-11-16T10:00:00.000Z',
      endsAt: '2026-11-16T12:00:00.000Z',
    });
    await answer(came(next.id, await book(next.id)));
    // As entries were before a day was held to 24 hours, and before the start was looked at.
    const old = await rowsOf<{ id: string }>(
      t.tenantA,
      `INSERT INTO volunteers.hours
         (tenant_id, volunteer_id, role_id, worked_on, minutes, status, created_by, updated_by)
       SELECT $1, $2, $3, day::date, 1440, 'logged', $4, $4
         FROM unnest(ARRAY['2026-11-16', '2026-11-15', '2026-11-15', '2020-01-01']) AS day
       RETURNING id`,
      [t.tenantA.id, volunteer.id, role.id, coordinator.membershipId],
    );
    const ids = old.map(({ id }) => id);
    const page = await get<HoursPage>(`/hours?role=${role.id}&status=logged`);
    expect(
      page.items.map(({ workedOn, shiftMinutes, beforeStart }) => [
        workedOn,
        shiftMinutes,
        beforeStart,
      ]),
    ).toEqual([
      ['2026-11-16', 120, false],
      ['2026-11-15', null, false],
      ['2026-11-15', null, false],
      ['2020-01-01', null, true],
    ]);
    const settle = (chosen: readonly string[], outcome: string, note = '') =>
      send('POST', '/hours/settle', { ids: chosen, outcome, note });
    await refused(settle(ids, 'confirm'), 'dayTooLong');
    await refused(settle(ids.slice(0, 1), 'confirm'), 'dayTooLong');
    expect(await answer(settle(ids.slice(1, 2), 'confirm'))).toEqual({ settled: 1 });
    await refused(settle(ids.slice(2, 3), 'confirm'), 'dayTooLong');
    // What an older entry says already can stay while the rest is put right.
    const early = ids[3] ?? '';
    await answer(
      send('PUT', `/hours/${early}`, body({ workedOn: '2020-01-01', minutes: 60, note: 'Tea' })),
    );
    await answer(settle(ids.slice(2, 3), 'return', 'Which day was this?'));

    // Changing the role, or removing the entry, says what it was (#1097).
    const waiting = ids[0] ?? '';
    expect((await send('DELETE', `/hours/${waiting}`)).statusCode).toBe(204);
    expect((await events(t.tenantA, 'volunteers.hours.removed')).at(-1)?.changes).toMatchObject({
      'volunteers.role.title': { before: role.title },
      'volunteers.hours.minutes': { before: 1440 },
    });
    await answer(
      send(
        'PUT',
        `/hours/${ids[2] ?? ''}`,
        body({ workedOn: TODAY, minutes: 30, roleId: other.id }),
      ),
    );
    expect((await events(t.tenantA, 'volunteers.hours.changed')).at(-1)?.changes).toMatchObject({
      'volunteers.role.title': { before: role.title, after: other.title },
    });
  });

  it('wait for whoever looks after the role, where the organisation asks for that', async () => {
    const save = async (leadConfirmsHours: boolean) => {
      settings = await answer<Settings>(
        send('PUT', '/settings', {
          rules: { ...settings.rules, leadConfirmsHours },
          stages: settings.stages.map((entry) => without(entry, 'people')),
          requirements: settings.requirements.map((entry) => without(entry, 'roles')),
          lists: settings.lists,
        }),
      );
    };
    const lead = await signedMember(t.tenantA, 'volunteer_coordinator');
    const leadPerson = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { user_id: lead.userId, given_name: 'Synthetic lead' }),
    );
    const led = await aRole({ leadId: lead.membershipId });
    const nobodys = await aRole();
    const volunteer = await aVolunteer(led);
    await answer(
      send('POST', `/volunteers/${volunteer.id}/roles`, {
        roleId: nobodys.id,
        stageId: stage('Active'),
      }),
    );
    const log = (role: Role, member?: Member, volunteerId = volunteer.id) =>
      answer<HoursEntry>(
        send(
          'POST',
          '/hours',
          {
            volunteerId,
            roleId: role.id,
            workedOn: TODAY,
            minutes: 60,
            note: '',
          },
          member,
        ),
        201,
      );
    const settle = (id: string, member?: Member) =>
      send('POST', '/hours/settle', { ids: [id], outcome: 'confirm', note: '' }, member);
    const waiting = async (member?: Member) =>
      (await get<Overview>('/overview', member)).waiting.hours;
    const mine = async (member?: Member) =>
      (await get<HoursPage>(`/hours?role=${led.id}&mine=yes`, member)).items.map(({ id }) => id);

    await save(true);
    try {
      const before = { anybody: await waiting(), lead: await waiting(lead) };
      const entry = await log(led);
      expect(entry).toMatchObject({ status: 'logged', waitsFor: { id: lead.membershipId } });
      expect(await waiting()).toBe(before.anybody);
      expect(await waiting(lead)).toBe(before.lead + 1);
      expect(await mine()).toEqual([]);
      expect(await mine(lead)).toEqual([entry.id]);
      await refused(settle(entry.id), 'hoursLead');
      expect(await get<HoursPage>(`/hours?role=${led.id}`, lead)).toMatchObject({
        leadConfirms: true,
        items: [{ waitsFor: null }],
      });
      await answer(settle(entry.id, lead));

      // Written down by the lead, or in a role nobody looks after, they are confirmed at once.
      expect((await log(led, lead)).status).toBe('confirmed');
      expect((await log(nobodys)).status).toBe('confirmed');

      // The lead's own are for anybody else to confirm.
      const leads = await answer<Volunteer>(
        send('POST', '/volunteers', {
          personId: leadPerson,
          sinceOn: TODAY,
          roleId: led.id,
          stageId: stage('Active'),
        }),
        201,
      );
      const own = await log(led, lead, leads.id);
      expect(own.status).toBe('logged');
      expect(await mine(lead)).toEqual([]);
      expect(await mine()).toEqual([own.id]);
      await answer(settle(own.id));

      // A lead who has left holds nobody up.
      await asMigratorIn(t.tenantA.id, (client) =>
        client.query(`UPDATE app.membership SET status = 'suspended' WHERE id = $1`, [
          lead.membershipId,
        ]),
      );
      try {
        expect((await log(led)).status).toBe('confirmed');
      } finally {
        await asMigratorIn(t.tenantA.id, (client) =>
          client.query(`UPDATE app.membership SET status = 'active' WHERE id = $1`, [
            lead.membershipId,
          ]),
        );
      }
    } finally {
      await save(false);
    }
    expect((await log(led)).status).toBe('confirmed');
  });
});

describe('expenses', () => {
  const claimBody = (change: object = {}) => ({
    note: 'Trip to the garden centre',
    items: [
      {
        kindId: item('Mileage'),
        spentOn: '2026-11-16',
        detail: '',
        quantity: 12,
        amountMinor: null,
      },
      {
        kindId: item('Parking'),
        spentOn: '2026-11-16',
        detail: '',
        quantity: null,
        amountMinor: 350,
      },
    ],
    ...change,
  });

  it('works out a rate, needs a second person to approve, and records the payment', async () => {
    const role = await aRole();
    const volunteer = await aVolunteer(role);
    const claim = await answer<Claim>(
      send('POST', '/claims', { volunteerId: volunteer.id, ...claimBody() }),
      201,
    );
    expect(claim).toMatchObject({ status: 'claimed', totalMinor: 12 * 45 + 350, currency: 'GBP' });
    const path = `/claims/${claim.id}`;
    await refused(send('POST', `${path}/pay`, { paidOn: TODAY, reference: '' }), 'claimNotReady');
    const receiptsSeen = claim.lines.map(({ id }) => id);
    const asked = await answer<Claim>(send('POST', `${path}/check`, { receiptsSeen }));
    expect(asked).toMatchObject({
      status: 'asked',
      approval: { status: 'pending', requiredApprovals: 1, own: true, canDecide: false },
    });
    // Whoever checked it asked for the approval, so the engine never lets them give it.
    expect((await send('POST', `${path}/decide`, { outcome: 'approve' })).statusCode).toBe(403);
    // Approving needs a sign-in in the last few minutes.
    const stale = await send('POST', `${path}/decide`, { outcome: 'approve' }, second, null);
    expect(stale.statusCode).toBe(403);
    const approved = await answer<Claim>(
      send('POST', `${path}/decide`, { outcome: 'approve' }, second),
    );
    expect(approved.status).toBe('approved');
    const paid = await answer<Claim>(
      send('POST', `${path}/pay`, { paidOn: TODAY, reference: 'BACS 12' }),
    );
    expect(paid).toMatchObject({ status: 'paid', paidOn: TODAY, paidReference: 'BACS 12' });
    await refused(send('PUT', path, claimBody()), 'claimAsked');
    const list = await get<ClaimPage>(`/claims?volunteer=${volunteer.id}`);
    expect(list.items.map(({ status }) => status)).toEqual(['paid']);
    // The log says that it was paid, and leaves out how much and to whom.
    const logged = await events(t.tenantA, 'volunteers.expense_claim.paid');
    expect(logged.filter((event) => event.entity_id === claim.id)).toEqual([
      expect.objectContaining({
        changes: { 'volunteers.expense_claim.status': { before: 'approved', after: 'paid' } },
      }),
    ]);
  });

  it('is refused before a start, and points out what to look at twice (#1094)', async () => {
    const role = await aRole();
    const applying = await aVolunteer(role, settings.stages[0]?.name);
    await refused(
      send('POST', '/claims', { volunteerId: applying.id, ...claimBody() }),
      'claimNotStarted',
    );
    const volunteer = await aVolunteer(role, 'Active', '2026-11-10');
    const claim = async (items: readonly object[]) =>
      answer<Claim>(send('POST', '/claims', { volunteerId: volunteer.id, note: '', items }), 201);
    const [miles, parking] = claimBody().items;
    const plain = await claim([{ ...miles }, { ...parking }]);
    expect(plain.warnings.filter(({ line }) => line !== null)).toEqual([]);
    await answer(send('POST', `/claims/${plain.id}/check`, { receiptsSeen: [] }));
    await answer(send('POST', `/claims/${plain.id}/decide`, { outcome: 'approve' }, second));

    const odd = await claim([
      { ...parking },
      { ...miles, spentOn: '2019-05-05', quantity: 100_000 },
      { ...miles, spentOn: '2026-11-17', quantity: 1 },
      { ...miles, spentOn: '2026-11-17', quantity: 1 },
    ]);
    const expected = [
      { kind: 'repeated', line: 'Parking, 16 November 2026: £3.50' },
      { kind: 'early', line: 'Mileage, 100,000 miles, 5 May 2019: £45,000' },
      { kind: 'old', line: 'Mileage, 100,000 miles, 5 May 2019: £45,000' },
      { kind: 'repeated', line: 'Mileage, 1 mile, 17 November 2026: £0.45' },
      { kind: 'above_usual', line: null },
    ];
    expect(odd.warnings).toEqual(expected);
    await answer(send('POST', `/claims/${odd.id}/check`, { receiptsSeen: [] }));
    const approver = await get<Claim>(`/claims/${odd.id}`, second);
    expect(approver.approval?.canDecide).toBe(true);
    expect(approver.warnings).toEqual(expected);
  });

  it('keeps what it said, and why it was sent back, once it is changed (#1095)', async () => {
    const volunteer = await aVolunteer(await aRole());
    const [miles, parking] = claimBody().items;
    const made = await answer<Claim>(
      send('POST', '/claims', {
        volunteerId: volunteer.id,
        note: 'First note',
        items: [{ ...miles, quantity: 600, detail: 'To the coast' }],
      }),
      201,
    );
    expect(made.before).toBeNull();
    const path = `/claims/${made.id}`;
    await answer(send('POST', `${path}/return`, { note: 'That is a long way.' }));
    const again = await answer<Claim>(
      send('PUT', path, {
        note: 'Second note',
        items: [{ ...parking, amountMinor: 27_000 }],
      }),
    );
    expect(again).toMatchObject({
      status: 'claimed',
      returnNote: '',
      before: {
        lines: ['Mileage, 600 miles, 16 November 2026: £270'],
        returnNote: 'That is a long way.',
      },
    });
    const history = await get<{ events: { action: string; changes: object }[] }>(`${path}/history`);
    expect(history.events[0]).toMatchObject({
      action: 'volunteers.expense_claim.changed',
      changes: {
        'volunteers.expense_item.amount_minor': {
          before: ['Mileage, 600 miles, 16 November 2026: £270'],
          after: ['Parking, 16 November 2026: £270'],
        },
        'volunteers.expense_claim.return_note': { before: 'That is a long way.' },
        'volunteers.expense_claim.note': { before: 'First note' },
        'volunteers.expense_item.detail': { before: 'Mileage: To the coast' },
      },
    });
    expect(history.events[0]?.changes).not.toHaveProperty(['volunteers.expense_claim.total_minor']);
  });

  it('is taken back, sent back with what needs changing, claimed again and withdrawn on the portal', async () => {
    const role = await aRole();
    const account = await anAccount();
    const applied = await answer<MyVolunteering>(
      send('POST', `/roles/${role.id}/application`, { message: '' }, account),
    );
    await answer(
      send('POST', `/involvements/${applied.roles[0]?.id ?? ''}/move`, {
        stageId: stage('Active'),
        note: '',
        goAhead: false,
      }),
    );
    const mine = await answer<MyClaims>(send('POST', '/claims', claimBody(), account));
    const id = mine.claims[0]?.id ?? '';
    await answer(send('POST', `/claims/${id}/check`, { receiptsSeen: [] }));
    await refused(send('PUT', `/claims/${id}`, claimBody(), account), 'claimAsked');
    await answer(send('POST', `/claims/${id}/take-back`));
    await answer(send('POST', `/claims/${id}/return`, { note: 'Add the car park receipt.' }));
    const returned = await get<MyClaims>('/claims', account);
    expect(returned.claims[0]).toMatchObject({
      status: 'returned',
      returnNote: 'Add the car park receipt.',
    });
    const again = await answer<MyClaims>(
      send('PUT', `/claims/${id}`, claimBody({ items: [claimBody().items[0]] }), account),
    );
    expect(again.claims[0]).toMatchObject({ status: 'claimed', totalMinor: 540 });
    const gone = await answer<MyClaims>(send('POST', `/claims/${id}/withdraw`, undefined, account));
    expect(gone.claims[0]?.status).toBe('withdrawn');
    const other = await anAccount();
    expectLooksMissing(
      await send('POST', `/claims/${id}/withdraw`, undefined, other),
      await send('POST', `/claims/${randomUUID()}/withdraw`, undefined, other),
    );
  });
});

describe('a save from a copy that is out of date', () => {
  it('is refused for evidence, hours and claims, and the history keeps what they said', async () => {
    const role = await aRole();
    const volunteer = await aVolunteer(role);
    const saving = (path: string) => savingFrom(t, coordinator, `${BASE}${path}`);

    const need = requirement('Reference');
    const seen = (detail: string) => ({
      requirementId: need,
      status: 'seen',
      level: '',
      detail,
      seenOn: TODAY,
      expiresOn: null,
    });
    const at = `/volunteers/${volunteer.id}`;
    const withOne = await answer<Volunteer>(send('POST', `${at}/evidence`, seen('First')));
    await expectChecksItsCopy<Volunteer>({
      read: () => get(at),
      at: ({ evidence }) => evidence[0]?.updatedAt,
      save: (openedAt, turn) =>
        saving(`${at}/evidence/${withOne.evidence[0]?.id ?? ''}`)(
          seen(`Manager ${String(turn)}`),
          openedAt,
        ),
    });

    const hours = {
      volunteerId: volunteer.id,
      roleId: role.id,
      workedOn: TODAY,
      minutes: 30,
      note: 'Swept',
    };
    const entry = await answer<HoursEntry>(send('POST', '/hours', hours), 201);
    // Hours a member writes down for someone are confirmed by that, and then stay as they are.
    await rowsOf(
      t.tenantA,
      `UPDATE volunteers.hours SET status = 'logged', decided_at = NULL, decided_by = NULL
        WHERE id = $1`,
      [entry.id],
    );
    const listed = async () =>
      (await get<HoursPage>(`/hours?volunteer=${volunteer.id}`)).items[0] ?? entry;
    const { updatedAt } = await listed();
    const change = saving(`/hours/${entry.id}`);
    await answer(change({ ...hours, note: 'Swept twice' }, updatedAt));
    await expectRecordChanged(change(hours, updatedAt));
    expect((await listed()).note).toBe('Swept twice');

    const items = [
      {
        kindId: item('Parking'),
        spentOn: TODAY,
        detail: '',
        quantity: null,
        amountMinor: 350,
      },
    ];
    const claim = await answer<Claim>(
      send('POST', '/claims', { volunteerId: volunteer.id, note: '', items }),
      201,
    );
    await expectChecksItsCopy<Claim>({
      read: () => get(`/claims/${claim.id}`),
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) =>
        saving(`/claims/${claim.id}`)({ note: `Trip ${String(turn)}`, items }, openedAt),
    });

    const { events } = await get<AuditEventPage>(`${at}/history`);
    const said = events.flatMap(({ changes }) =>
      ['volunteers.evidence.detail', 'volunteers.hours.note'].flatMap(
        (field) => changes[field]?.before ?? [],
      ),
    );
    expect(said).toEqual(['Swept', 'Manager 1', 'First']);
  });

  it('is refused on the portal too, and says nothing of what is not theirs', async () => {
    const role = await aRole();
    const someone = async () => {
      const account = await anAccount();
      const applied = await answer<MyVolunteering>(
        send('POST', `/roles/${role.id}/application`, { message: '' }, account),
      );
      await answer(
        send('POST', `/involvements/${applied.roles[0]?.id ?? ''}/move`, {
          stageId: stage('Active'),
          note: '',
          goAhead: false,
        }),
      );
      return account;
    };
    const [account, stranger] = [await someone(), await someone()];
    const hours = { roleId: role.id, workedOn: TODAY, minutes: 90, note: 'Raked leaves' };
    const mine = await answer<MyHours>(send('POST', '/hours', hours, account));
    const hoursPath = `/hours/${mine.entries[0]?.id ?? ''}`;
    await expectChecksItsCopy<MyHours>({
      read: () => get('/hours', account),
      at: ({ entries }) => entries[0]?.updatedAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          account,
          `${MINE}${hoursPath}`,
        )({ ...hours, note: `Raked ${String(turn)}` }, openedAt),
    });
    const body = (note: string) => ({
      note,
      items: [
        {
          kindId: item('Parking'),
          spentOn: TODAY,
          detail: '',
          quantity: null,
          amountMinor: 350,
        },
      ],
    });
    const claims = await answer<MyClaims>(send('POST', '/claims', body(''), account));
    const claimPath = `/claims/${claims.claims[0]?.id ?? ''}`;
    await expectChecksItsCopy<MyClaims>({
      read: () => get('/claims', account),
      at: ({ claims: [claim] }) => claim?.updatedAt,
      save: (openedAt, turn) =>
        savingFrom(t, account, `${MINE}${claimPath}`)(body(`Trip ${String(turn)}`), openedAt),
    });
    const old = new Date(0).toISOString();
    await answer(savingFrom(t, stranger, `${MINE}${hoursPath}`)(hours, old), 404);
    await answer(savingFrom(t, stranger, `${MINE}${claimPath}`)(body(''), old), 404);
  });
});

describe('receipts', () => {
  const upload = (path: string, member: Member, name = 'car-park.pdf', key = randomUUID()) =>
    t.upload(member, `${member.app === 'portal' ? MINE : BASE}${path}`, name, PDF, key);
  type Receipt = Claim['receipts'][number];

  /** Someone active in a role, with a claim they made on the portal. */
  async function claimed() {
    const role = await aRole();
    const account = await anAccount();
    const applied = await answer<MyVolunteering>(
      send('POST', `/roles/${role.id}/application`, { message: '' }, account),
    );
    await answer(
      send('POST', `/involvements/${applied.roles[0]?.id ?? ''}/move`, {
        stageId: stage('Active'),
        note: '',
        goAhead: false,
      }),
    );
    const mine = await answer<MyClaims>(
      send(
        'POST',
        '/claims',
        {
          note: '',
          items: [
            {
              kindId: item('Parking'),
              spentOn: TODAY,
              detail: '',
              quantity: null,
              amountMinor: 200,
            },
          ],
        },
        account,
      ),
    );
    return { account, path: `/claims/${mine.claims[0]?.id ?? ''}` };
  }

  it('are added by the volunteer, seen by staff, and fixed once approval is asked for', async () => {
    const { account, path } = await claimed();
    const key = randomUUID();
    const first = await answer<Receipt>(
      upload(`${path}/receipts`, account, 'car-park.pdf', key),
      201,
    );
    expect(first).toMatchObject({ name: 'car-park.pdf', type: 'application/pdf' });
    // Sent again when the connection dropped before the answer: one receipt, and the same answer.
    expect(await answer(upload(`${path}/receipts`, account, 'car-park.pdf', key), 201)).toEqual(
      first,
    );
    const second = await answer<Receipt>(upload(`${path}/receipts`, account, 'bus.pdf'), 201);
    const gone = `${path}/receipts/${second.id}`;
    expect((await send('DELETE', gone, undefined, account)).statusCode).toBe(204);
    expect((await send('GET', gone, undefined, account)).statusCode).toBe(404);

    const file = `${path}/receipts/${first.id}`;
    expect((await get<Claim>(path)).receipts).toEqual([first]);
    expect((await send('GET', file)).statusCode).toBe(200);
    expect(
      (await events(t.tenantA, 'platform.file.downloaded')).map((row) => row.entity_id),
    ).toContain(first.id);

    await answer(send('POST', `${path}/check`, { receiptsSeen: [] }));
    await refused(upload(`${path}/receipts`, account), 'claimAsked');
    await refused(send('DELETE', file, undefined, account), 'claimAsked');
    await refused(send('DELETE', file), 'claimAsked');
    // They still open it, and see it on their claim.
    expect((await send('GET', file, undefined, account)).statusCode).toBe(200);
    expect((await get<MyClaims>('/claims', account)).claims[0]?.receipts).toEqual([first]);
  });

  it('are added by a member for somebody who handed over paper', async () => {
    const { path } = await claimed();
    const file = await answer<Receipt>(upload(`${path}/receipts`, coordinator), 201);
    expect((await get<Claim>(path)).receipts).toEqual([file]);
    expect((await send('DELETE', `${path}/receipts/${file.id}`)).statusCode).toBe(204);
    expect((await get<Claim>(path)).receipts).toEqual([]);
  });

  it('read as missing to another volunteer, and on another claim', async () => {
    const { account, path } = await claimed();
    const other = await claimed();
    const file = await answer<Receipt>(upload(`${path}/receipts`, account), 201);
    for (const [method, member, wrong] of [
      ['GET', other.account, `${path}/receipts/${file.id}`],
      ['DELETE', other.account, `${path}/receipts/${file.id}`],
      ['GET', other.account, `${other.path}/receipts/${file.id}`],
      ['GET', coordinator, `${other.path}/receipts/${file.id}`],
      ['DELETE', coordinator, `${other.path}/receipts/${file.id}`],
    ] as const) {
      expect((await send(method, wrong, undefined, member)).statusCode, wrong).toBe(404);
    }
    expect((await upload(`${path}/receipts`, other.account)).statusCode).toBe(404);
  });
});

describe('the landing page and the figures', () => {
  it('counts what is waiting and each month’s hours, places and people', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'volunteer_coordinator');
    await switchModule(tenant, 'volunteers');
    const start = await answer<Settings>(send('POST', '/settings', undefined, own));
    const at = (kind: string) => start.stages.find((row) => row.kind === kind)?.id;
    const role = await answer<Role>(send('POST', '/roles', roleBody(), own), 201);
    await answer(send('POST', `/roles/${role.id}/status`, { status: 'open' }, own));
    const add = async (kind: string, sinceOn: string) =>
      answer<Volunteer>(
        send(
          'POST',
          '/volunteers',
          { personId: await aPerson(tenant), sinceOn, roleId: role.id, stageId: at(kind) },
          own,
        ),
        201,
      );
    const stays = await add('active', '2025-06-01');
    const leaves = await add('active', '2025-06-01');
    await add('applying', TODAY);
    await answer(
      send(
        'POST',
        `/volunteers/${leaves.id}/leave`,
        { leftOn: '2026-10-01', reasonId: null, stageId: at('ended') },
        own,
      ),
    );
    const entry = await answer<HoursEntry>(
      send(
        'POST',
        '/hours',
        { volunteerId: stays.id, roleId: role.id, workedOn: '2026-10-10', minutes: 60, note: '' },
        own,
      ),
      201,
    );
    // A member's own entry counts at once: there is nobody left to confirm it for.
    expect(entry.status).toBe('confirmed');
    const landing = await get<Overview>('/overview', own);
    expect(landing).toMatchObject({
      setUp: true,
      now: { active: 1, applying: 1, openRoles: 1 },
      waiting: { applications: 1, hours: 0 },
    });
    expect(landing.applications).toHaveLength(1);
    const figures = await get<Figures>('/figures', own);
    expect(figures.months).toHaveLength(12);
    expect(figures.months.find(({ month }) => month === '2026-10')).toMatchObject({
      minutes: 60,
      gaveTime: 1,
      left: 1,
    });
    expect(figures.retention).toEqual({ then: 2, still: 1 });
    expect(figures.roles).toEqual([{ id: role.id, title: role.title, minutes: 60, active: 1 }]);
  });
});

describe('the person behind it', () => {
  const full = async () => {
    const role = await aRole({ requirementIds: [requirement('Reference')] });
    const volunteer = await aVolunteer(role);
    const path = `/volunteers/${volunteer.id}`;
    await answer(send('PUT', path, { sinceOn: volunteer.sinceOn, note: 'Synthetic private note' }));
    await answer(
      send('POST', `${path}/evidence`, {
        requirementId: requirement('Reference'),
        status: 'seen',
        level: '',
        detail: 'Synthetic former manager',
        seenOn: '2026-11-10',
        expiresOn: null,
      }),
    );
    await answer(
      send('POST', '/hours', {
        volunteerId: volunteer.id,
        roleId: role.id,
        workedOn: TODAY,
        minutes: 30,
        note: 'Synthetic hours note',
      }),
      201,
    );
    const shift = await aShift(role);
    await answer(
      send('POST', `/shifts/${shift.id}/bookings`, { volunteerId: volunteer.id, goAhead: false }),
    );
    await answer(
      send('POST', '/claims', {
        volunteerId: volunteer.id,
        note: 'Synthetic claim note',
        items: [
          {
            kindId: item('Parking'),
            spentOn: TODAY,
            detail: 'Synthetic car park',
            quantity: null,
            amountMinor: 200,
          },
        ],
      }),
      201,
    );
    return { role, volunteer, shift };
  };

  it('is erased: their words go, their parts end, and the hours still count', async () => {
    const { volunteer, shift } = await full();
    const claims = await get<ClaimPage>(`/claims?volunteer=${volunteer.id}`);
    const claim = `/claims/${claims.items[0]?.id ?? ''}`;
    await answer(t.upload(coordinator, `${BASE}${claim}/receipts`, 'Synthetic.pdf', PDF), 201);
    const party = volunteer.person.personId ?? '';
    const request = await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, coordinator.membershipId, party),
    );
    // The platform erases the shared record first, then asks each tool.
    expect(await erase(t.tenantA, party, request)).toHaveProperty('row');
    await withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
      volunteersErasure.erase(tx, [
        { partyId: party, givenName: null, familyName: null, email: null, accountId: null },
      ]),
    );
    const after = await get<Volunteer>(`/volunteers/${volunteer.id}`);
    expect(JSON.stringify(after)).not.toContain('Synthetic');
    expect(after.person).toMatchObject({ name: null, current: false });
    expect(after.leftOn).not.toBeNull();
    expect(after.involvements[0]?.endedOn).not.toBeNull();
    expect(after.figures.minutes).toBe(30);
    expect((await get<Shift>(`/shifts/${shift.id}`)).taken).toBe(0);
    expect((await get<Claim>(claim)).receipts).toEqual([]);
  });

  it('is cleared once the organisation’s years are up, and the hours still count', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'volunteer_coordinator');
    await switchModule(tenant, 'volunteers');
    const start = await answer<Settings>(send('POST', '/settings', undefined, own));
    expect(start.rules.keepYears).toBeNull();
    const role = await answer<Role>(send('POST', '/roles', roleBody(), own), 201);
    const active = start.stages.find(({ kind }) => kind === 'active')?.id;
    const ended = start.stages.find(({ kind }) => kind === 'ended')?.id;
    const someone = async (family: string, leftOn: string | null) => {
      const volunteer = await answer<Volunteer>(
        send(
          'POST',
          '/volunteers',
          {
            personId: await aPerson(tenant, 'Synthetic', family),
            sinceOn: '2015-01-05',
            roleId: role.id,
            stageId: active,
          },
          own,
        ),
        201,
      );
      await answer(
        send(
          'POST',
          '/hours',
          {
            volunteerId: volunteer.id,
            roleId: role.id,
            workedOn: '2015-06-01',
            minutes: 45,
            note: 'Synthetic hours note',
          },
          own,
        ),
        201,
      );
      if (leftOn !== null) {
        await answer(
          send(
            'POST',
            `/volunteers/${volunteer.id}/leave`,
            { leftOn, reasonId: null, stageId: ended },
            own,
          ),
        );
      }
      return volunteer;
    };
    const gone = await someone('Gone', '2016-03-01');
    // What a claim said before it was changed goes with the rest (#1095).
    const claimItem = {
      kindId: start.lists.find(({ name }) => name === 'Parking')?.id,
      spentOn: '2015-06-01',
      detail: '',
      quantity: null,
      amountMinor: 200,
    };
    const claim = await answer<Claim>(
      send('POST', '/claims', { volunteerId: gone.id, note: 'Synthetic', items: [claimItem] }, own),
      201,
    );
    await answer(send('POST', `/claims/${claim.id}/return`, { note: 'Synthetic reason' }, own));
    await answer(send('PUT', `/claims/${claim.id}`, { note: '', items: [claimItem] }, own));
    await rowsOf(tenant, `UPDATE volunteers.expense_claim SET status = 'withdrawn' WHERE id = $1`, [
      claim.id,
    ]);
    // So does what hours said.
    const [entry] = (await get<HoursPage>(`/hours?volunteer=${gone.id}`, own)).items;
    await rowsOf(
      tenant,
      `UPDATE volunteers.hours SET status = 'logged', decided_at = NULL, decided_by = NULL WHERE id = $1`,
      [entry?.id],
    );
    await answer(
      send(
        'PUT',
        `/hours/${entry?.id ?? ''}`,
        {
          volunteerId: gone.id,
          roleId: role.id,
          workedOn: '2015-06-01',
          minutes: 45,
          note: 'Another note',
        },
        own,
      ),
    );
    const earlier = () =>
      rowsOf(tenant, 'SELECT field_id FROM app.earlier_value WHERE entity_id = ANY ($1)', [
        [claim.id, entry?.id],
      ]);
    expect(await earlier()).toHaveLength(3);
    const recent = await someone('Recent', '2025-03-01');
    const still = await someone('Still', null);

    const count = (years: number) =>
      answer<Keeping>(send('GET', `/settings/keeping?years=${String(years)}`, undefined, own));
    expect(await count(6)).toEqual({ people: 1, unsettled: 0 });
    expect(await count(50)).toEqual({ people: 0, unsettled: 0 });
    await answer(
      send(
        'PUT',
        '/settings',
        {
          rules: { ...start.rules, keepYears: 6 },
          stages: start.stages.map((row) => without(row, 'people')),
          requirements: start.requirements.map((row) => without(row, 'roles')),
          lists: start.lists,
        },
        own,
      ),
    );
    const sweep = () =>
      withTenant(worker, trustedTenantId(tenant.id), (tx) => sweepTenant(tx as never, 40));
    const cleared = (await sweep()).applied.filter(({ anonymised }) => anonymised > 0);
    expect(cleared.map(({ table }) => table)).toContain('volunteers.volunteer');
    expect(await count(6)).toEqual({ people: 0, unsettled: 0 });
    expect(await earlier()).toEqual([]);

    const left = await search({ state: 'left' }, own);
    expect(left.items.map(({ id }) => id)).toEqual([recent.id]);
    expect((await search({}, own)).items.map(({ id }) => id).sort()).toEqual(
      [recent.id, still.id].sort(),
    );
    for (const path of [`/volunteers/${gone.id}`, `/volunteers/${gone.id}/history`]) {
      expect((await send('GET', path, undefined, own)).statusCode, path).toBe(404);
    }
    const hours = await get<HoursPage>(`/hours?role=${role.id}`, own);
    expect(hours).toMatchObject({ total: 3, minutes: 135 });
    expect(hours.items.find(({ volunteerId }) => volunteerId === gone.id)).toMatchObject({
      person: { personId: null, name: null, current: false },
      minutes: 45,
      note: '',
    });

    // Somebody who comes back starts again.
    const back = await answer<Volunteer>(
      send(
        'POST',
        '/volunteers',
        { personId: gone.person.personId, sinceOn: TODAY, roleId: role.id, stageId: active },
        own,
      ),
      201,
    );
    expect(back.id).not.toBe(gone.id);
    expect(back.figures.minutes).toBe(0);
  });

  it('is merged: one volunteer is left with both histories', async () => {
    const [kept, lost] = [await full(), await full()];
    const merge = (tenant: TestTenant) =>
      withTenant(asApi, trustedTenantId(tenant.id), (tx) =>
        volunteersRepoint.repoint(tx, {
          loserId: lost.volunteer.person.personId ?? '',
          survivorId: kept.volunteer.person.personId ?? '',
          kind: 'person',
        }),
      );
    expect(await merge(t.tenantB)).toEqual({ ok: true, rows: [] });
    const joined = await merge(t.tenantA);
    expect(joined).toMatchObject({ ok: true });
    const after = await get<Volunteer>(`/volunteers/${kept.volunteer.id}`);
    expect(after.involvements).toHaveLength(2);
    expect(after.figures.minutes).toBe(60);
    expect(await get(`/person?person=${lost.volunteer.person.personId}`)).toEqual({
      volunteer: null,
    });
    // Two histories made into one cannot be told apart again.
    const undo = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      volunteersRepoint.restore(tx, {
        loserId: lost.volunteer.person.personId ?? '',
        survivorId: kept.volunteer.person.personId ?? '',
        kind: 'person',
        rows: joined.ok ? joined.rows : [],
      }),
    );
    expect(undo).toEqual({ ok: false, conflict: 'module_refused' });
  });

  it('is given back when a merge with somebody who never volunteered is undone', async () => {
    const { volunteer } = await full();
    const parties = {
      loserId: volunteer.person.personId ?? '',
      survivorId: await aPerson(t.tenantA, 'Synthetic'),
      kind: 'person' as const,
    };
    type Tx = Parameters<typeof volunteersRepoint.restore>[0];
    const inA = <T>(work: (tx: Tx) => Promise<T>) =>
      withTenant(asApi, trustedTenantId(t.tenantA.id), work);
    const merged = await inA((tx) => volunteersRepoint.repoint(tx, parties));
    const rows = merged.ok ? merged.rows : [];
    expect(rows).toHaveLength(1);
    expect(await get(`/person?person=${parties.loserId}`)).toEqual({ volunteer: null });
    expect(await inA((tx) => volunteersRepoint.restore(tx, { ...parties, rows }))).toEqual({
      ok: true,
      rows,
    });
    expect(await get(`/person?person=${parties.loserId}`)).toMatchObject({
      volunteer: { id: volunteer.id },
    });
    // The rows no longer name the survivor, so undoing it twice is refused.
    expect(await inA((tx) => volunteersRepoint.restore(tx, { ...parties, rows }))).toEqual({
      ok: false,
      conflict: 'rows_changed',
    });
  });

  it('is handed over whole in a subject access request, and leaves the notes out of the warehouse', async () => {
    const { volunteer } = await full();
    const collected = await withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
      collectModuleData(tx, [volunteersSubjectData], [volunteer.person.personId ?? '']),
    );
    const tables = collected.volunteers ?? {};
    expect(
      Object.fromEntries(Object.entries(tables).map(([key, rows]) => [key, rows.length])),
    ).toEqual({
      'volunteers.volunteer': 1,
      'volunteers.involvement': 1,
      'volunteers.stage_move': 1,
      'volunteers.evidence': 1,
      'volunteers.thanks': 0,
      'volunteers.booking': 1,
      'volunteers.hours': 1,
      'volunteers.expense_claim': 1,
      'volunteers.expense_item': 1,
      'volunteers.receipt': 0,
      'volunteers.notice': 1,
    });

    const rows = await withTenant(worker, trustedTenantId(t.tenantA.id), async (tx) => {
      const read = Object.entries(volunteersWarehouse.tables);
      const found: Record<string, readonly unknown[]> = {};
      for (const [name, table] of read)
        found[name] = await table(tx, { timezone: 'Europe/London', fiscalYearStartMonth: 4 });
      return found;
    });
    expect(rows['volunteer']).toContainEqual(expect.objectContaining({ id: volunteer.id }));
    expect(JSON.stringify(rows)).not.toContain('Synthetic');
  });
});

describe('more roles than a list holds', () => {
  it('answers the first 1,000 by title and says the list is cut short', async () => {
    const other = await signedMember(t.tenantB, 'volunteer_coordinator');
    await rowsOf(
      t.tenantB,
      `INSERT INTO volunteers.role (tenant_id, title, created_by, updated_by)
       SELECT $1, 'Role ' || to_char(n, 'FM0000'), $2, $2 FROM generate_series(1, 1001) AS n`,
      [t.tenantB.id, other.membershipId],
    );
    const cut = await get<{ roles: { title: string }[]; truncated: boolean }>('/roles', other);
    expect(cut.roles).toHaveLength(1000);
    expect(cut.roles.at(-1)?.title).toBe('Role 1000');
    expect(cut.truncated).toBe(true);
    const whole = await get<{ truncated: boolean }>('/roles');
    expect(whole.truncated).toBe(false);
  });
});
