// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Membership's routes through the whole API against the test database, as
// app_api: the module switch, the policy, row-level security, the approval
// service with the shipped membership workflow, uploads and the audit log,
// for two organisations. The database keeps its own clock, so days are
// counted from today. The worker's jobs run as app_worker with a recorder
// for a mail server, and every name and address is invented.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { addDays, addMonths, formatDay, todayIn } from '@pixel-scientists/domain/platform';
import type { AuditEventPage } from '@pixel-scientists/domain/platform/audit-log';
import { sharedEvents } from '@pixel-scientists/engage/server';
import {
  membershipMessages,
  membershipRefusals,
  suggestedSettings,
  type Application,
  type ApplicationPage,
  type Charge,
  type ChargePage,
  type Keeping,
  type DevelopmentPage,
  type DevelopmentYear,
  type DirectoryPage,
  type Done,
  type Figures,
  type GradeInput,
  type GradeState,
  type JoinState,
  type Member as Belongs,
  type MemberEvent,
  type MemberImportChecked,
  type MemberPage,
  type MyDevelopment,
  type MyEvents,
  type MyMembership,
  type MyMemberships,
  type OrganisationContacts,
  type Overview,
  type PartyMembership,
  type PublicDirectory,
  type PublicMembership,
  type Review,
  type Rules,
  type Settings,
  type StatementChecked,
} from '@pixel-scientists/membership/contracts';
import {
  membershipErasure,
  membershipRepoint,
  membershipSubjectData,
  membershipWarehouse,
  scanMemberships,
  sendMemberNotice,
} from '@pixel-scientists/membership/server';
import { isCurrentContact } from '@pixel-scientists/party/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addErasureRequest, erase } from '../../../packages/db/test/erasure/fixtures.ts';
import { formRow, publishVersion, responseRow } from '../../../packages/db/test/forms/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { recordAudit } from '../src/audit/writer.ts';
import type { Email } from '../src/email/sender.ts';
import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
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

const BASE = '/console/membership';
const MINE = '/portal/membership';
const today = todayIn('Europe/London', new Date());
const day = (days: number): string => addDays(today, days);

const PDF = Buffer.from('%PDF-1.7\nA synthetic document.\n%%EOF\n');

type Signed = Member & { readonly token: Buffer };
type Applicant = Member & { readonly personId: string };

let t: ProgrammeApi;
let manager: Signed;
let second: Signed;
let settings: Settings;

const connection = (role: 'app_api' | 'app_worker') => {
  const { host, port, database, password } = databaseSettings(role, 2);
  return { host, port, database, password };
};
const api = connection('app_api');
const asApi = createDatabase<unknown>({
  host: api.host,
  port: api.port,
  database: api.database,
  password: api.password,
  role: 'app_api',
  applicationName: 'tps-api-tests',
  maxConnections: 2,
});
const job = connection('app_worker');
const worker = createDatabase<unknown>({
  host: job.host,
  port: job.port,
  database: job.database,
  password: job.password,
  role: 'app_worker',
  applicationName: 'tps-api-tests',
  maxConnections: 2,
});

const signedMember = async (
  tenant: TestTenant,
  roles: readonly string[],
  given?: string,
): Promise<Signed & { personId?: string }> => {
  const actor = await addActor(tenant, [...roles]);
  const personId =
    given === undefined
      ? undefined
      : await asMigratorIn(tenant.id, (client) =>
          addPerson(client, tenant, {
            user_id: actor.userId,
            given_name: given,
            family_name: 'Officer',
          }),
        );
  return {
    ...actor,
    membershipId: actor.id,
    app: 'console',
    ...(personId === undefined ? {} : { personId }),
  };
};

const send = (
  method: Method,
  path: string,
  body?: unknown,
  member: Member = manager,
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

const refused = async (
  response: ReturnType<typeof send>,
  code: keyof typeof membershipRefusals,
  /** 400 for a field that can be put right on the form it came from. */
  status: 400 | 409 = 409,
): Promise<void> => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(membershipRefusals[code]);
};

/** The field a refused request names, and why. */
const problemAt = async (response: ReturnType<typeof send>): Promise<unknown[]> => {
  const [error] = (await response).json<Problem>().errors ?? [];
  return [error?.field, error?.message];
};

const grade = (name: string) => {
  const found = settings.grades.find((item) => item.name === name);
  if (found === undefined) throw new Error(`No grade called ${name}.`);
  return found.id;
};
const item = (name: string) => {
  const found = settings.lists.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`No list item called ${name}.`);
  return found.id;
};

/** A grade as the settings send it back: without how many hold it. */
const gradeInput = (held: Settings['grades'][number]): GradeInput => {
  const { members, ...kept } = held;
  expect(members).toBeGreaterThanOrEqual(0);
  return kept;
};

/** Settings as they stand, with a change to the rules or the grades. */
const save = async (
  rules: Partial<Rules> = {},
  grades: (grade: GradeInput) => GradeInput = (kept) => kept,
): Promise<Settings> => {
  const now = await get<Settings>('/settings');
  settings = await answer<Settings>(
    send('PUT', '/settings', {
      rules: { ...now.rules, ...rules },
      grades: now.grades.map((held) => grades(gradeInput(held))),
      lists: now.lists,
    }),
  );
  return settings;
};

const aPerson = (tenant: TestTenant, given = 'Synthetic', family = 'Member') =>
  asMigratorIn(tenant.id, (client) =>
    addPerson(client, tenant, { given_name: given, family_name: family }),
  );

/** An organisation, with a person who is its contact in the shared record. */
const anOrganisation = (personId: string, name = `Synthetic Works ${randomUUID().slice(0, 6)}`) =>
  asMigratorIn(t.tenantA.id, async (client) => {
    const id = await addOrganisation(client, t.tenantA, { name });
    await insertRow(client, 'party.relationship', {
      tenant_id: t.tenantA.id,
      subject_id: personId,
      object_id: id,
      type: 'contact_for',
      subject_kind: 'person',
      object_kind: 'organisation',
    });
    return id;
  });

/** Someone who has belonged for a while, brought in by staff. */
const aMember = async (change: object = {}, given = 'Synthetic'): Promise<Belongs> =>
  answer<Belongs>(
    send('POST', '/members', {
      kind: 'person',
      partyId: 'partyId' in change ? '' : await aPerson(t.tenantA, given),
      gradeId: grade('Member'),
      contactIds: [],
      number: null,
      joinedOn: day(-400),
      startsOn: day(-100),
      endsOn: day(265),
      note: '',
      ...change,
    }),
    201,
  );

/** A portal account in tenant A with its own address and a person who has a name. */
const anAccount = async (given = 'Portal'): Promise<Applicant> => {
  const member = {
    ...(await addMember(t.tenantA, 'portal', 'applicant')),
    email: `synthetic-${randomUUID()}@example.org`,
  };
  const personId = await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, {
      user_id: member.userId,
      email: member.email,
      given_name: given,
      family_name: 'Applicant',
    }),
  );
  return { ...member, personId };
};

const applies = (member: Member, gradeName = 'Member', organisationId: string | null = null) =>
  send(
    'POST',
    '/applications',
    { gradeId: grade(gradeName), organisationId, message: 'I would like to belong.' },
    member,
  );

const applicationOf = async (memberId: string): Promise<string> => {
  const page = await answer<ApplicationPage>(
    send('POST', '/applications/search', { status: 'open' }),
  );
  const found = page.items.find((row) => row.member.id === memberId);
  if (found === undefined) throw new Error('No application is waiting.');
  return found.id;
};

const decide = (id: string, outcome = 'accept', member: Member = manager) =>
  send('POST', `/applications/${id}/decision`, { outcome, words: 'Welcome.' }, member);

/** Someone who applied on the portal and was accepted. */
const joined = async (given = 'Portal', gradeName = 'Member') => {
  const account = await anAccount(given);
  const mine = await answer<MyMemberships>(applies(account, gradeName));
  const memberId = mine.memberships[0]?.id ?? '';
  await answer(decide(await applicationOf(memberId)));
  return { account, memberId, member: await get<Belongs>(`/members/${memberId}`) };
};

const chargesOf = async (memberId: string) =>
  (await answer<ChargePage>(send('POST', '/charges/search', { member: memberId }))).items;

const pay = (chargeId: string, amountMinor: number, paidOn = today) =>
  send('POST', `/charges/${chargeId}/payments`, {
    amountMinor,
    paidOn,
    methodId: item('Bank transfer'),
    reference: 'STMT 12',
  });

/** How many amounts a member has still to pay, and what they come to. */
const owing = async (memberId: string): Promise<[number, number]> => {
  const open = (await chargesOf(memberId)).filter(({ owedMinor }) => owedMinor > 0);
  return [open.length, open.reduce((sum, { owedMinor }) => sum + owedMinor, 0)];
};

const mineNow = async (account: Member): Promise<MyMembership> => {
  const [first] = (await get<MyMemberships>('', account)).memberships;
  if (first === undefined) throw new Error('No membership of their own.');
  return first;
};

const asWorker = <T>(work: Parameters<typeof withTenant<unknown, T>>[2]) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), work);

const scan = async (): Promise<string[]> => {
  const queued: string[] = [];
  await asWorker((tx) =>
    scanMemberships(tx, {
      now: new Date(),
      isContact: isCurrentContact,
      queue: (_tx, id) => {
        queued.push(id);
        return Promise.resolve();
      },
      record: (own, event) =>
        recordAudit(own, { kind: 'job', jobId: randomUUID(), originMembershipId: null }, event),
    }),
  );
  return queued;
};

const eventInput = (change: object = {}) => ({
  title: `Winter lecture ${randomUUID().slice(0, 6)}`,
  kind: 'briefing',
  startsOn: day(20),
  endsOn: null,
  startsTime: '18:30',
  endsTime: '20:00',
  place: 'The hall',
  description: 'A lecture and a talk after it.',
  capacity: null,
  open: true,
  closesOn: null,
  priceMinor: 1500,
  prices: [{ gradeId: grade('Student member'), priceMinor: 0 }],
  joiningWords: 'Bring your number.',
  ...change,
});

const repoints = membershipRepoint({ events: sharedEvents });

/** The day an event started, moved back, as time passing would. */
const held = (eventId: string, daysAgo: number) =>
  rowsOf(
    t.tenantA,
    `UPDATE engage.event SET starts_on = $2, ends_on = NULL
      WHERE id = (SELECT event_id FROM membership.event WHERE id = $1)`,
    [eventId, day(-daysAgo)],
  );

beforeAll(async () => {
  t = await startProgrammeApi(
    '41492',
    undefined,
    createFileService(loadFileSettings(process.env)),
    (database) => ({ database }),
  );
  await Promise.all(
    [t.tenantA, t.tenantB].flatMap((tenant) => [
      switchModule(tenant, 'membership'),
      switchModule(tenant, 'forms'),
    ]),
  );
  manager = await signedMember(t.tenantA, ['membership_manager'], 'Mira');
  second = await signedMember(t.tenantA, ['membership_manager', 'tenant_admin'], 'Sam');
  settings = await answer<Settings>(send('POST', '/settings'));
  await save({}, (kept) => ({
    ...kept,
    open: kept.name !== 'Honorary member',
    priceMinor: { Member: 6000, 'Student member': 0, Organisation: 25_000 }[kept.name] ?? 0,
    joiningMinor: kept.name === 'Member' ? 1000 : 0,
    postNominals: kept.name === 'Member' ? 'MSyn' : '',
    developmentTarget: kept.name === 'Member' ? 10 : null,
  }));
}, 60_000);

afterAll(async () => {
  await rowsOf(t.tenantA, "DELETE FROM pgboss.job WHERE name LIKE 'membership.%'");
  await asApi.destroy();
  await worker.destroy();
  await t.close();
});

describe('setting membership up', () => {
  it('shows what Fairfold suggests first, and needs it set up before anyone is added', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, ['membership_manager']);
    await switchModule(tenant, 'membership');
    const before = await get<Settings>('/settings', own);
    expect(before.setUp).toBe(false);
    expect(before.grades.map(({ name }) => name)).toEqual(
      suggestedSettings.grades.map(({ name }) => name),
    );
    expect((await get<Overview>('/overview', own)).setUp).toBe(false);
    await refused(
      send(
        'POST',
        '/applications',
        {
          kind: 'person',
          partyId: await aPerson(tenant),
          gradeId: randomUUID(),
          contactIds: [],
          message: '',
        },
        own,
      ),
      'notSetUp',
    );
    expect((await answer<Settings>(send('POST', '/settings', undefined, own))).setUp).toBe(true);
    await refused(send('POST', '/settings', undefined, own), 'alreadySetUp');
    // Set up with nothing open, the public page says so and a tenant without the tool has none.
    const page = await answer<PublicMembership>(
      t.send(undefined, 'GET', `/public/tenants/${tenant.slug}/membership`),
    );
    expect(page).toMatchObject({ grades: [], directory: false });
    const versions = await rowsOf(
      tenant,
      "SELECT 1 FROM app.config_version WHERE entity_type LIKE 'membership.%'",
    );
    expect(versions.length).toBeGreaterThan(0);
  });

  it('refuses to take out a grade members hold', async () => {
    await aMember();
    const now = await get<Settings>('/settings');
    await refused(
      send('PUT', '/settings', {
        rules: now.rules,
        grades: now.grades.filter(({ name }) => name !== 'Member').map(gradeInput),
        lists: now.lists,
      }),
      'gradeInUse',
    );
  });
});

describe('a price that changes', () => {
  const recorded = async (entityId: string, action: string) =>
    (
      await rowsOf<{ changes: Record<string, { before: unknown; after: unknown }> }>(
        t.tenantA,
        'SELECT changes FROM app.audit_event WHERE entity_id = $1 AND action = $2 ORDER BY occurred_at DESC',
        [entityId, action],
      )
    )[0]?.changes ?? {};

  it('keeps what each grade cost before', async () => {
    const [own] = await rowsOf<{ id: string }>(t.tenantA, 'SELECT id FROM membership.setting');
    const was = settings.grades.find(({ name }) => name === 'Member');
    if (was === undefined) throw new Error('No grade called Member.');
    const pence = (amountMinor: number) => `Member: £${(amountMinor / 100).toFixed(0)}`;
    const priced = (priceMinor: number) =>
      save({}, (kept) => (kept.id === was.id ? { ...kept, priceMinor } : kept));
    await priced(12_300);
    const changes = await recorded(own?.id ?? '', 'membership.setting.changed');
    await priced(was.priceMinor);
    expect(changes['membership.grade.price_minor']).toEqual({
      before: [pence(was.priceMinor)],
      after: ['Member: £123'],
    });
    expect(changes).not.toHaveProperty('membership.grade.joining_minor');
  });

  it('keeps what an event cost, and when and where it was', async () => {
    const input = eventInput();
    const event = await answer<MemberEvent>(send('POST', '/events', input), 201);
    await answer(
      send('PUT', `/events/${event.id}`, {
        ...input,
        place: 'The library',
        priceMinor: 2500,
        prices: [{ gradeId: grade('Student member'), priceMinor: 500 }],
      }),
    );
    expect(await recorded(event.id, 'membership.event.changed')).toEqual({
      'engage.event.place': { before: 'The hall', after: 'The library' },
      'membership.event.price_minor': { before: 1500, after: 2500 },
      'membership.event_price.price_minor': {
        before: ['Student member: £0'],
        after: ['Student member: £5'],
      },
    });
  });
});

describe('who may use it', () => {
  it('lets only the roles that hold each permission in, and no one while the tool is off', async () => {
    const off = await createTestTenant();
    const own = await signedMember(off, ['membership_manager']);
    expect((await send('GET', '/overview', undefined, own)).statusCode).toBe(404);

    const reviewer = await signedMember(t.tenantA, ['reviewer']);
    for (const path of ['/overview', '/figures', '/settings', '/events', '/reviews', '/choices']) {
      expect((await send('GET', path, undefined, reviewer)).statusCode, path).toBe(403);
    }
    for (const path of ['/members', '/applications', '/charges', '/development']) {
      expect((await send('POST', `${path}/search`, {}, reviewer)).statusCode, path).toBe(403);
    }
    // Deciding who belongs needs a recent sign-in.
    const account = await anAccount();
    const mine = await answer<MyMemberships>(applies(account));
    const id = await applicationOf(mine.memberships[0]?.id ?? '');
    const decision = { outcome: 'accept', words: '' };
    expect(
      (await send('POST', `/applications/${id}/decision`, decision, manager, null)).statusCode,
    ).toBe(403);
  });

  it('clears what a former member wrote once the years are up, and keeps the register', async () => {
    const { memberId, member } = await joined('Odette');
    await answer(send('POST', `/members/${memberId}/leaving`, { reasonId: null, leftOn: today }));
    const wrote = async () =>
      (
        await rowsOf<{ message: string }>(
          t.tenantA,
          'SELECT message FROM membership.application WHERE member_id = $1',
          [memberId],
        )
      )[0]?.message;
    // Years pass.
    await rowsOf(
      t.tenantA,
      `UPDATE membership.member SET joined_on = '2015-01-05', ended_on = '2016-03-01' WHERE id = $1`,
      [memberId],
    );
    await rowsOf(
      t.tenantA,
      `UPDATE membership.application SET decided_at = '2015-01-05T12:00:00Z' WHERE member_id = $1`,
      [memberId],
    );
    const count = () => get<Keeping>('/settings/keeping?years=6');
    const owed = (await chargesOf(memberId)).filter(({ owedMinor }) => owedMinor > 0);
    expect(owed).not.toEqual([]);
    expect(await count()).toEqual({ members: 1, unsettled: 1 });
    await answer(
      send('POST', '/charges/write-offs', {
        chargeIds: owed.map(({ id }) => id),
        reasonId: item('Goodwill'),
        countsAsPaid: false,
      }),
    );
    expect(await count()).toEqual({ members: 1, unsettled: 0 });

    const sweep = async () =>
      (await asWorker((tx) => sweepTenant(tx as never, 40))).applied
        .filter(({ table, anonymised }) => table === 'membership.member' && anonymised > 0)
        .map(({ anonymised }) => anonymised);
    expect(await sweep()).toEqual([]);
    await save({ keepYears: 6 });
    expect(await sweep()).toEqual([1]);
    await save({ keepYears: null });

    expect(await count()).toEqual({ members: 0, unsettled: 0 });
    expect(await wrote()).toBe('');
    expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({
      party: { id: member.party.id, name: member.party.name, current: true },
      number: member.number,
      grade: member.grade,
      clearedOn: today,
      endedOn: '2016-03-01',
    });
  });

  it('makes a certificate for whoever holds a membership that is running, and nobody else', async () => {
    const { account, memberId } = await joined('Rosalind');
    const mine = `/${memberId}/certificate`;
    const theirs = `/members/${memberId}/certificate`;
    expect((await mineNow(account)).certificate).toBe(false);
    await refused(send('GET', mine, undefined, account), 'noCertificate');

    await save({ certificates: true, certificateSigner: 'Synthetic Chair' });
    expect((await mineNow(account)).certificate).toBe(true);
    expect((await get<Belongs>(`/members/${memberId}`)).certificate).toBe(true);
    for (const reply of [await send('GET', mine, undefined, account), await send('GET', theirs)]) {
      expect(reply.statusCode).toBe(200);
      expect(reply.headers['content-type']).toBe('application/pdf');
      expect(reply.headers['content-disposition']).toContain('membership-certificate.pdf');
      expect(reply.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    }
    expect((await send('GET', mine, undefined, await anAccount())).statusCode).toBe(404);

    // Its term runs out. There is still grace, but a certificate would give a day that has gone.
    await rowsOf(
      t.tenantA,
      'UPDATE membership.term SET starts_on = $2, ends_on = $3 WHERE member_id = $1',
      [memberId, day(-300), day(-1)],
    );
    expect(await mineNow(account)).toMatchObject({ standing: 'late', certificate: false });
    await refused(send('GET', theirs), 'noCertificate');
    await save({ certificates: false, certificateSigner: '' });
  });

  it('answers another organisation as if nothing were there', async () => {
    const other = await signedMember(t.tenantB, ['membership_manager']);
    await answer(send('POST', '/settings', undefined, other));
    const { memberId, account } = await joined('Imogen');
    const [charge] = await chargesOf(memberId);
    const chargeId = charge?.id ?? '';
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    for (const path of [
      `/members/${memberId}`,
      `/members/${memberId}/history`,
      `/members/${memberId}/development`,
      `/members/${memberId}/certificate`,
      `/charges/${chargeId}`,
      `/charges/${chargeId}/history`,
      `/events/${event.id}`,
    ]) {
      const absent = path
        .replace(memberId, randomUUID())
        .replace(chargeId, randomUUID())
        .replace(event.id, randomUUID());
      expectLooksMissing(
        await send('GET', path, undefined, other),
        await send('GET', absent, undefined, other),
      );
    }
    for (const path of ['/members', '/applications', '/charges', '/development']) {
      const page = await answer<{ total: number }>(send('POST', `${path}/search`, {}, other));
      expect(page.total, path).toBe(0);
    }
    expect(
      (
        await answer<PartyMembership>(
          send('POST', '/parties/search', { kind: 'person', partyId: account.personId }, other),
        )
      ).members,
    ).toEqual([]);
  });

  it('lets nobody on the portal reach a membership that is not theirs', async () => {
    const { memberId } = await joined('Viola');
    const stranger = await anAccount('Malvolio');
    const requests: [Method, string, unknown][] = [
      ['POST', 'renewal', undefined],
      ['POST', 'leaving', { reasonId: null }],
      [
        'PUT',
        'directory',
        {
          shown: true,
          forAnyone: false,
          about: '',
          place: '',
          link: '',
          showEmail: false,
          interestIds: [],
        },
      ],
      ['DELETE', 'application', undefined],
    ];
    for (const [method, path, body] of requests) {
      expectLooksMissing(
        await send(method, `/${memberId}/${path}`, body, stranger),
        await send(method, `/${randomUUID()}/${path}`, body, stranger),
      );
    }
    expect((await get<MyMemberships>('', stranger)).memberships).toEqual([]);
  });
});

describe('bringing in the members there are already', () => {
  const term = { number: null, joinedOn: day(-800), startsOn: day(-65), endsOn: day(299) };
  const row = (change: object) => ({
    partyId: null,
    newPerson: null,
    gradeId: grade('Member'),
    ...term,
    ...change,
  });
  const check = (kind: string, rows: object[], member?: Member) =>
    answer<MemberImportChecked>(send('POST', '/member-imports/check', { kind, rows }, member));
  const bring = (kind: string, rows: object[], member?: Member) =>
    send('POST', '/member-imports', { kind, rows }, member);

  it('finds each by email or by a name only they have, and says who belongs already', async () => {
    const mark = randomUUID().slice(0, 8);
    const email = `import-${mark}@example.org`;
    const byEmail = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { email, given_name: 'Ivy', family_name: mark }),
    );
    const byName = await aPerson(t.tenantA, 'Noor', mark);
    await aPerson(t.tenantA, 'Same', mark);
    await aPerson(t.tenantA, 'Same', mark);
    const held = await aMember({}, `Held${mark}`);
    const heldName = held.party.name ?? '';

    const { rows } = await check('person', [
      { name: 'Written differently', email: email.toUpperCase(), number: null },
      { name: ` noor ${mark} `, email: '', number: held.number },
      { name: `Same ${mark}`, email: '', number: null },
      { name: heldName, email: '', number: null },
    ]);
    expect(rows).toEqual([
      { party: { id: byEmail, name: `Ivy ${mark}` }, by: 'email', held: null, numberTaken: false },
      { party: { id: byName, name: `Noor ${mark}` }, by: 'name', held: null, numberTaken: true },
      { party: null, by: 'several', held: null, numberTaken: false },
      expect.objectContaining({ by: 'name', held: 'member' }),
    ]);
  });

  it('adds each with their own term, asks nobody to pay for it, and adds nobody twice', async () => {
    const [first, last] = [await aPerson(t.tenantA), await aPerson(t.tenantA)];
    const number = `OLD-${randomUUID().slice(0, 8)}`;
    const rows = [
      row({ partyId: first }),
      row({ partyId: last, number, gradeId: grade('Honorary member'), endsOn: null }),
      row({ partyId: first }),
    ];
    expect(await answer<Done>(bring('person', rows), 201)).toEqual({ done: 2, skipped: 1 });
    // The same file again, as after an answer that was lost.
    expect(await answer<Done>(bring('person', rows), 201)).toEqual({ done: 0, skipped: 3 });

    const page = await answer<MemberPage>(send('POST', '/members/search', { words: number }));
    const member = await get<Belongs>(`/members/${page.items[0]?.id ?? ''}`);
    expect(member).toMatchObject({ number, joinedOn: term.joinedOn, standing: 'current' });
    expect(member.terms).toMatchObject([{ startsOn: term.startsOn, endsOn: null }]);
    expect(await chargesOf(member.id)).toEqual([]);
    expect(member.emails).toEqual([]);
  });

  it('adds two people of one name with no email address as two, and a file sent twice once', async () => {
    const adder = await signedMember(t.tenantA, ['membership_manager', 'programme_manager']);
    const newPerson = { firstName: 'Edna', lastName: `Moss${randomUUID().slice(0, 8)}`, email: '' };
    const body = { kind: 'person', rows: [row({ newPerson }), row({ newPerson })] };
    const key = randomUUID();
    for (const time of ['the first', 'after an answer that was lost']) {
      const sent = t.send(adder, 'POST', `${BASE}/member-imports`, body, adder.app, null, key);
      expect(await answer<Done>(sent, 201), time).toEqual({ done: 2, skipped: 0 });
    }
    const people = await rowsOf(t.tenantA, 'SELECT id FROM party.person WHERE family_name = $1', [
      newPerson.lastName,
    ]);
    expect(people).toHaveLength(2);
    const { rows: found } = await check('person', [
      { name: `Edna ${newPerson.lastName}`, email: '', number: null },
    ]);
    expect(found).toMatchObject([{ party: null, by: 'several' }]);
  });

  it('adds people to the shared record once each, for someone who may', async () => {
    const newPerson = {
      firstName: 'Asha',
      lastName: 'Imported',
      email: `new-${randomUUID()}@example.org`,
    };
    const rows = [
      row({ newPerson }),
      row({ newPerson: { ...newPerson, email: newPerson.email.toUpperCase() } }),
    ];
    await refused(bring('person', rows), 'newPeople');
    const adder = await signedMember(t.tenantA, ['membership_manager', 'programme_manager']);
    expect(await answer<Done>(bring('person', rows, adder), 201)).toEqual({ done: 1, skipped: 1 });
    const people = await rowsOf(
      t.tenantA,
      'SELECT given_name FROM party.person WHERE lower(email) = $1',
      [newPerson.email],
    );
    expect(people).toEqual([{ given_name: 'Asha' }]);

    // Somebody of another name with that address is not taken for her, whoever adds them.
    const other = row({ newPerson: { ...newPerson, firstName: 'Ben' } });
    expect(await problemAt(bring('person', [rows[0] ?? {}, other], adder))).toEqual([
      'body.rows.1.newPerson.email',
      membershipRefusals.addressHeld,
    ]);
  });

  it('finds organisations by name, and leaves staff to say who looks after each', async () => {
    const name = `Synthetic Works ${randomUUID().slice(0, 8)}`;
    const id = await anOrganisation(await aPerson(t.tenantA), name);
    const { rows } = await check('organisation', [{ name, email: '', number: null }]);
    expect(rows).toEqual([{ party: { id, name }, by: 'name', held: null, numberTaken: false }]);
    const kept = [row({ partyId: id, gradeId: grade('Organisation') })];
    expect(await answer<Done>(bring('organisation', kept), 201)).toEqual({ done: 1, skipped: 0 });
    const waiting = await answer<MemberPage>(
      send('POST', '/members/search', { words: name, waiting: 'contact' }),
    );
    expect(waiting.items).toHaveLength(1);
  });

  it('adds nobody when a row cannot be right, and says which', async () => {
    const number = `DUP-${randomUUID().slice(0, 8)}`;
    const good = row({ partyId: await aPerson(t.tenantA) });
    const partyId = await aPerson(t.tenantA);
    const at = async (rows: object[], kind = 'person') => {
      const answered = await bring(kind, rows);
      expect(answered.statusCode, answered.body).toBe(400);
      return answered.json<Problem>().errors?.map((error) => error.field);
    };
    expect(await at([good, row({ partyId, gradeId: grade('Organisation') })])).toEqual([
      'body.rows.1.gradeId',
    ]);
    expect(await at([good, row({ partyId, joinedOn: day(1), startsOn: day(1) })])).toEqual([
      'body.rows.1.joinedOn',
    ]);
    expect(await at([good, row({ partyId: randomUUID() })])).toEqual(['body.rows.1.partyId']);
    expect(await at([{ ...good, number }, row({ partyId, number })])).toEqual([
      'body.rows.1.number',
    ]);
    const elsewhere = await aPerson(t.tenantB);
    expect(await at([row({ partyId: elsewhere })])).toEqual(['body.rows.0.partyId']);
    const { rows } = await check('person', [{ name: 'Nobody', email: '', number }]);
    expect(rows[0]?.numberTaken).toBe(false);
    expect(await answer<Done>(bring('person', [good]), 201)).toEqual({ done: 1, skipped: 0 });
  });
});

describe('joining', () => {
  it('goes from the public page to a member with a number, a term and something to pay', async () => {
    const page = await answer<PublicMembership>(
      t.send(undefined, 'GET', `/public/tenants/${t.tenantA.slug}/membership`),
    );
    expect(page.grades.map(({ name }) => name)).toEqual([
      'Member',
      'Student member',
      'Organisation',
    ]);
    const account = await anAccount('Rosalind');
    const state = await get<JoinState>('/joining', account);
    expect(state.parties).toMatchObject([{ kind: 'person', state: 'free' }]);
    await refused(applies(account, 'Honorary member'), 'gradeNotOpen', 400);
    await refused(applies(account, 'Organisation'), 'gradeWho', 400);
    const mine = await answer<MyMemberships>(applies(account));
    expect(mine.memberships).toMatchObject([
      { standing: 'applying', number: null, application: { status: 'waiting' } },
    ]);
    await refused(applies(account), 'alreadyApplied');

    const memberId = mine.memberships[0]?.id ?? '';
    const id = await applicationOf(memberId);
    const read = await get<Application>(`/applications/${id}`);
    expect(read).toMatchObject({
      message: 'I would like to belong.',
      wouldOwe: [
        { words: 'Joining fee, Member', amountMinor: 1000 },
        { words: 'Member subscription', amountMinor: 6000 },
      ],
      writesTo: account.email,
    });
    await answer(decide(id));
    await refused(decide(id), 'decided');
    const member = await get<Belongs>(`/members/${memberId}`);
    expect(member).toMatchObject({
      status: 'member',
      standing: 'current',
      joinedOn: today,
      endsOn: addDays(addMonths(today, 12), -1),
      owedMinor: 7000,
      postNominals: 'MSyn',
    });
    expect(member.number).toMatch(/^\d{4}$/);
    const after = await mineNow(account);
    expect(after).toMatchObject({ standing: 'current', application: { words: 'Welcome.' } });
    expect(after.owed.map(({ words }) => words).sort()).toEqual([
      'Joining fee, Member',
      'Member subscription',
    ]);
    expect(
      (await events(t.tenantA, 'membership.application.accepted')).map((row) => row.entity_id),
    ).toContain(id);
  });

  it('waits for the money where the organisation asks for it first, from the day it came', async () => {
    await save({ startsWhenPaid: true });
    try {
      const { memberId, account } = await joined('Orlando');
      expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({
        standing: 'unpaid',
        terms: [],
      });
      expect((await get<MyMemberships>('', account)).canSearchDirectory).toBe(false);
      const charge = (await chargesOf(memberId)).find(({ kind }) => kind === 'subscription');
      await answer(pay(charge?.id ?? '', 2000), 201);
      expect((await get<Belongs>(`/members/${memberId}`)).terms).toEqual([]);
      await refused(pay(charge?.id ?? '', 4001), 'tooMuch', 400);
      expect(await answer<Charge>(pay(charge?.id ?? '', 4000), 201)).toMatchObject({
        status: 'paid',
        madeTerm: true,
      });
      expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({
        standing: 'current',
        terms: [{ startsOn: today }],
      });
    } finally {
      await save({ startsWhenPaid: false });
    }
  });

  it('has a second person approve where the organisation wants one, and never whoever it is about', async () => {
    await save({ needsApproval: true });
    try {
      const account = await anAccount('Celia');
      const mine = await answer<MyMemberships>(applies(account));
      const id = await applicationOf(mine.memberships[0]?.id ?? '');
      const path = `/applications/${id}`;
      await refused(decide(id), 'askFirst');
      const asked = await answer<Application>(send('POST', `${path}/approval`));
      expect(asked).toMatchObject({ status: 'asked', askedBy: 'Mira Officer', askedByMe: true });
      expect((await decide(id)).statusCode).toBe(403);
      expect(await answer<Application>(send('DELETE', `${path}/approval`))).toMatchObject({
        status: 'waiting',
      });
      await answer(send('POST', `${path}/approval`));
      expect(await answer<Application>(decide(id, 'accept', second))).toMatchObject({
        status: 'accepted',
        decidedBy: 'Sam Officer',
      });
    } finally {
      await save({ needsApproval: false });
    }
    const own = await signedMember(t.tenantA, ['membership_manager'], 'Jaques');
    const application = await answer<Application>(
      send('POST', '/applications', {
        kind: 'person',
        partyId: own.personId,
        gradeId: grade('Member'),
        contactIds: [],
        message: '',
      }),
      201,
    );
    await refused(decide(application.id, 'accept', own), 'ownApplication');
  });

  it('asks for the form’s answers first, and says no kindly', async () => {
    const account = await anAccount('Audrey');
    const parts = await asMigratorIn(t.tenantA.id, async (client) => {
      const form = await insertRow(
        client,
        'forms.form',
        formRow(t.tenantA, manager.membershipId, { respondents: 'signed_in' }),
      );
      const version = await publishVersion(client, t.tenantA, form, manager.membershipId);
      return { member: account.membershipId, form, version };
    });
    const formId = parts.form;
    await save({}, (kept) => (kept.name === 'Member' ? { ...kept, formId } : kept));
    try {
      const state = await get<GradeState>(`/grades/${grade('Member')}`, account);
      expect(state).toMatchObject({ formId, answered: false });
      await refused(applies(account), 'answerFirst');
      await asMigratorIn(t.tenantA.id, (client) =>
        insertRow(
          client,
          'forms.response',
          responseRow(t.tenantA, { ...parts, person: account.personId }),
        ),
      );
      const mine = await answer<MyMemberships>(applies(account));
      const memberId = mine.memberships[0]?.id ?? '';
      const id = await applicationOf(memberId);
      expect((await get<Application>(`/applications/${id}`)).answers).not.toBeNull();
      await answer(decide(id, 'refuse'));
      // Their answers go when the form's own retention says so, and the application stays.
      await asMigratorIn(t.tenantA.id, async (client) => {
        await client.query('ALTER TABLE forms.response DISABLE TRIGGER keep_response');
        await client.query(
          `UPDATE forms.response SET retain_until = now() - interval '2 days'
            WHERE id = (SELECT response_id FROM membership.application WHERE id = $1)`,
          [id],
        );
        await client.query('ALTER TABLE forms.response ENABLE TRIGGER keep_response');
      });
      const { applied } = await asWorker((tx) => sweepTenant(tx, 20));
      expect(applied).toContainEqual(
        expect.objectContaining({ policy: 'forms_responses', table: 'forms.response', deleted: 1 }),
      );
      expect(await get<Application>(`/applications/${id}`)).toMatchObject({
        status: 'refused',
        answers: null,
      });
      expect(await mineNow(account)).toMatchObject({
        standing: 'refused',
        application: { status: 'refused', words: 'Welcome.' },
      });
      // Nothing stops someone who was turned down from asking again.
      expect((await applies(account, 'Student member')).statusCode).toBe(200);
      await answer(send('DELETE', `/${memberId}/application`, undefined, account));
      // The answers sent already belong to the application they came with.
      expect(await get<GradeState>(`/grades/${grade('Member')}`, account)).toMatchObject({
        answered: false,
      });
      await refused(applies(account), 'answerFirst');
      expect((await applies(account, 'Student member')).statusCode).toBe(200);
      await answer(send('DELETE', `/${memberId}/application`, undefined, account));
    } finally {
      await save({}, (kept) => ({ ...kept, formId: null }));
    }
  });

  it('is not accepted into a grade that has been taken out of use since', async () => {
    const { memberId, account } = await joined('Lucentio');
    await answer(applies(account, 'Student member'));
    const id = await applicationOf(memberId);
    const retire = (at: string) =>
      rowsOf(t.tenantA, `UPDATE membership.grade SET archived_at = ${at} WHERE id = $1`, [
        grade('Student member'),
      ]);
    await retire('now()');
    try {
      await refused(decide(id), 'gradeGone');
    } finally {
      await retire('NULL');
    }
    expect((await decide(id)).statusCode).toBe(200);
  });

  it('is done for an organisation by its contact, for as long as they are one', async () => {
    const account = await anAccount('Portia');
    const organisationId = await anOrganisation(account.personId);
    const stranger = await anAccount('Shylock');
    await refused(applies(stranger, 'Organisation', organisationId), 'notYours', 400);
    const mine = await answer<MyMemberships>(applies(account, 'Organisation', organisationId));
    const memberId = mine.memberships[0]?.id ?? '';
    await answer(decide(await applicationOf(memberId)));
    expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({
      party: { kind: 'organisation' },
      contacts: [{ name: 'Portia Applicant', current: true }],
      owedMinor: 25_000,
    });
    expect((await mineNow(account)).kind).toBe('organisation');
    const other = await signedMember(t.tenantB, ['membership_manager']);
    const contacts = `/organisations/${organisationId}/contacts`;
    expect((await get<OrganisationContacts>(contacts)).people).toEqual([
      { id: account.personId, name: 'Portia Applicant' },
    ]);
    expectLooksMissing(
      await send('GET', contacts, undefined, other),
      await send('GET', contacts.replace(organisationId, randomUUID()), undefined, other),
    );
    const before = await get<Overview>('/overview');
    await rowsOf(t.tenantA, 'DELETE FROM party.relationship WHERE subject_id = $1', [
      account.personId,
    ]);
    expect((await get<MyMemberships>('', account)).memberships).toEqual([]);
    expect((await get<Overview>('/overview')).waiting.noContact).toBe(before.waiting.noContact + 1);
    const every = await answer<MemberPage>(send('POST', '/members/search', { waiting: 'contact' }));
    expect(every.items.map(({ id }) => id)).toContain(memberId);
    expect(every.total).toBe(before.waiting.noContact + 1);
    const due = await answer<MemberPage>(send('POST', '/members/search', { waiting: 'renewal' }));
    expect(due.total).toBe(before.waiting.renewals);
  });
});

describe('money', () => {
  it('is recorded, put right and given back without a payment ever changing', async () => {
    const { memberId } = await joined('Bianca');
    const charges = await chargesOf(memberId);
    const subscription = charges.find(({ kind }) => kind === 'subscription')?.id ?? '';
    const joining = charges.find(({ kind }) => kind === 'joining')?.id ?? '';
    await refused(pay(subscription, 6000, day(1)), 'paidAhead', 400);
    const paid = await answer<Charge>(pay(subscription, 6000), 201);
    expect(paid).toMatchObject({ status: 'paid', owedMinor: 0 });
    await refused(pay(subscription, 1), 'settled');
    const correction = `/charges/${subscription}/payments/${paid.payments[0]?.id ?? ''}/correction`;
    const back = await answer<Charge>(send('POST', correction));
    expect(back).toMatchObject({ status: 'open', owedMinor: 6000 });
    expect(back.payments.map(({ amountMinor }) => amountMinor).sort((a, b) => a - b)).toEqual([
      -6000, 6000,
    ]);
    await refused(send('POST', correction), 'correctedAlready');
    // The term stays: a wrong entry on the wrong member ends nobody's membership.
    expect((await get<Belongs>(`/members/${memberId}`)).standing).toBe('current');

    await answer(pay(subscription, 6000), 201);
    const refund = (amountMinor: number) =>
      send('POST', `/charges/${subscription}/refunds`, {
        amountMinor,
        paidOn: today,
        methodId: null,
        reference: '',
      });
    await refused(refund(6001), 'refundTooMuch', 400);
    expect(await answer<Charge>(refund(6000), 201)).toMatchObject({ status: 'cancelled' });

    // Several at once, and what does not fit is counted and left.
    const bulk = { paidOn: today, methodId: item('Cheque'), reference: 'Slip 4' };
    expect(
      await answer<Done>(
        send('POST', '/charges/payments', { chargeIds: [joining, subscription], ...bulk }),
      ),
    ).toEqual({ done: 1, skipped: 1 });
    for (const path of [`/charges/${subscription}/history`, `/members/${memberId}/history`]) {
      expect((await get<{ events: unknown[] }>(path)).events.length).toBeGreaterThan(1);
    }
  });

  it('is found on a bank statement by number or by name, and only a clear match is suggested', async () => {
    const mark = randomUUID().slice(0, 8);
    const { memberId, member } = await joined(`Stella${mark}`);
    const [owes, sum] = await owing(memberId);
    const line = (words: string, amountMinor: number) => ({ paidOn: today, amountMinor, words });
    const { rows } = await answer<StatementChecked>(
      send('POST', '/statements/check', {
        rows: [
          line('RENT MILL LANE', 6000),
          line(`FPI ${member.number ?? ''} SUBS`, 6000),
          line(`APPLICANT STELLA${mark}`, sum - 6000),
          line(`APPLICANT STELLA${mark}`, 1),
          line(`${member.number ?? ''} TOO MUCH`, sum + 1),
        ],
      }),
    );
    expect(rows.map(({ suggested, recorded }) => [suggested, recorded])).toEqual([
      [null, null],
      [memberId, null],
      [memberId, null],
      // The two before it have paid everything they owe.
      [null, null],
      [null, null],
    ]);
    expect(rows[0]?.matches).toEqual([]);
    expect(rows[1]?.matches).toEqual([
      expect.objectContaining({
        by: 'number',
        owedMinor: sum,
        pays: [expect.objectContaining({ kind: 'subscription', amountMinor: 6000, leftMinor: 0 })],
      }),
    ]);
    expect(rows[2]?.matches[0]).toMatchObject({ by: 'name', owedMinor: sum - 6000 });
    // Nothing was recorded by looking.
    expect(await owing(memberId)).toEqual([owes, sum]);
  });

  it('pays everything one payment covers, once, and is known when the statement comes again', async () => {
    const mark = randomUUID().slice(0, 8);
    const { memberId } = await joined(`Petra${mark}`);
    const [owes, sum] = await owing(memberId);
    expect(owes).toBeGreaterThan(1);
    const words = `PETRA${mark} APPLICANT`;
    const row = { memberId, paidOn: today, amountMinor: sum, reference: words, owedMinor: sum };
    const record = (rows: object[], member?: Member) =>
      send('POST', '/statements', { methodId: item('Bank transfer'), rows }, member);
    // More than there is to pay refuses the lot.
    const refusedAt = await record([row, { ...row, amountMinor: 1 }]);
    expect(refusedAt.statusCode).toBe(400);
    expect(refusedAt.json<{ errors: { field: string }[] }>().errors[0]?.field).toBe(
      'body.rows.1.amountMinor',
    );
    expect(await owing(memberId)).toEqual([owes, sum]);

    expect(await answer<Done>(record([row]), 201)).toEqual({ done: 1, skipped: 0 });
    expect(await owing(memberId)).toEqual([0, 0]);
    expect((await get<Belongs>(`/members/${memberId}`)).standing).toBe('current');
    const again = await answer<StatementChecked>(
      send('POST', '/statements/check', { rows: [{ paidOn: today, amountMinor: sum, words }] }),
    );
    expect(again.rows).toHaveLength(1);
    expect(again.rows[0]).toMatchObject({
      matches: [],
      suggested: null,
      recorded: { id: memberId },
    });
    // Somebody else had checked it before that, and is not let record it again.
    expect(await problemAt(record([row]))).toEqual([
      'body.rows.0.memberId',
      membershipRefusals.owedChanged,
    ]);
  });

  it('knows two payments of one amount on one day from one shown twice', async () => {
    const mark = randomUUID().slice(0, 8);
    const { memberId } = await joined(`Twice${mark}`);
    const [, sum] = await owing(memberId);
    const words = `TWICE${mark} APPLICANT`;
    const row = { memberId, paidOn: today, amountMinor: 1000, reference: words, owedMinor: sum };
    await answer(send('POST', '/statements', { methodId: null, rows: [row, row] }), 201);
    const line = { paidOn: today, amountMinor: 1000, words };
    const { rows } = await answer<StatementChecked>(
      send('POST', '/statements/check', { rows: [line, line, line] }),
    );
    expect(rows.map(({ recorded, suggested }) => [recorded?.id ?? null, suggested])).toEqual([
      [memberId, null],
      [memberId, null],
      [null, memberId],
    ]);
  });

  it('is settled when a refund entered by mistake is taken back after the rest came in', async () => {
    await save({ startsWhenPaid: true });
    try {
      const { memberId } = await joined('Dogberry');
      const id = (await chargesOf(memberId)).find(({ kind }) => kind === 'subscription')?.id ?? '';
      await answer(pay(id, 3500), 201);
      const given = await answer<Charge>(
        send('POST', `/charges/${id}/refunds`, {
          amountMinor: 3500,
          paidOn: today,
          methodId: null,
          reference: '',
        }),
        201,
      );
      const refund = given.payments.find(({ kind }) => kind === 'refund')?.id ?? '';
      expect(await answer<Charge>(pay(id, 2500), 201)).toMatchObject({ status: 'open' });
      expect(
        await answer<Charge>(send('POST', `/charges/${id}/payments/${refund}/correction`)),
      ).toMatchObject({ status: 'paid', owedMinor: 0, madeTerm: true });
      expect((await get<Belongs>(`/members/${memberId}`)).standing).toBe('current');
    } finally {
      await save({ startsWhenPaid: false });
    }
  });

  it('is owed again when a refund is taken back and only part had been paid', async () => {
    const member = await aMember({}, 'Silvia');
    await answer(
      send('POST', '/charges', {
        memberIds: [member.id],
        words: 'Badge',
        amountMinor: 1000,
        dueOn: today,
      }),
      201,
    );
    const [charge] = await chargesOf(member.id);
    const at = `/charges/${charge?.id ?? ''}`;
    await answer(pay(charge?.id ?? '', 500), 201);
    const refunded = await answer<Charge>(
      send('POST', `${at}/refunds`, {
        amountMinor: 500,
        paidOn: today,
        methodId: null,
        reference: '',
      }),
      201,
    );
    const payment = refunded.payments.find(({ kind }) => kind === 'payment');
    await refused(send('POST', `${at}/payments/${payment?.id ?? ''}/correction`), 'refundedSince');
    await answer(send('DELETE', at));
    const refund = refunded.payments.find(({ kind }) => kind === 'refund');
    expect(
      await answer<Charge>(send('POST', `${at}/payments/${refund?.id ?? ''}/correction`)),
    ).toMatchObject({ status: 'open', paidMinor: 500, owedMinor: 500 });
  });

  it('asks several members for something else, and writes off what will not come', async () => {
    const [one, two] = [await aMember(), await aMember()];
    const asked = await answer<Done>(
      send('POST', '/charges', {
        memberIds: [one.id, two.id],
        words: 'Replacement badge',
        amountMinor: 500,
        dueOn: day(-3),
      }),
      201,
    );
    expect(asked).toEqual({ done: 2, skipped: 0 });
    const [charge] = await chargesOf(one.id);
    const search = (body: object) => answer<ChargePage>(send('POST', '/charges/search', body));
    expect(await search({ member: one.id, status: 'overdue' })).toMatchObject({
      total: 1,
      owedMinor: 500,
      overdueMinor: 500,
    });
    const chargeId = charge?.id ?? '';
    await answer(
      send('POST', '/charges/write-offs', {
        chargeIds: [chargeId],
        reasonId: item('Goodwill'),
        countsAsPaid: false,
      }),
    );
    expect(await get<Charge>(`/charges/${chargeId}`)).toMatchObject({
      status: 'written_off',
      writeOffReason: 'Goodwill',
    });
    const [other] = await chargesOf(two.id);
    const changed = await answer<Charge>(
      send('PUT', `/charges/${other?.id ?? ''}`, {
        words: 'New badge',
        amountMinor: 400,
        dueOn: day(5),
      }),
    );
    expect(changed).toMatchObject({ words: 'New badge', owedMinor: 400 });
    expect(await answer<Charge>(send('DELETE', `/charges/${other?.id ?? ''}`))).toMatchObject({
      status: 'cancelled',
    });
  });
});

describe('a membership of their own', () => {
  it('and one they look after, is left to somebody else', async () => {
    const own = await signedMember(t.tenantA, ['membership_manager'], 'Olive');
    const joining = {
      kind: 'person',
      partyId: own.personId,
      gradeId: grade('Member'),
      contactIds: [],
      number: null,
      joinedOn: day(-400),
      startsOn: day(-100),
      endsOn: day(265),
      note: '',
    };
    await refused(send('POST', '/members', joining, own), 'ownRecord');
    const { partyId, gradeId, number, joinedOn, startsOn, endsOn } = joining;
    const file = [{ partyId, newPerson: null, gradeId, number, joinedOn, startsOn, endsOn }];
    await refused(
      send('POST', '/member-imports', { kind: 'person', rows: file }, own),
      'ownRecord',
      400,
    );
    const mine = await answer<Belongs>(send('POST', '/members', joining), 201);
    await refused(
      send('POST', `/members/${mine.id}/grade`, { gradeId: grade('Honorary member') }, own),
      'ownRecord',
    );
    await answer(
      send('POST', '/charges', {
        memberIds: [mine.id],
        words: 'Badge',
        amountMinor: 1000,
        dueOn: today,
      }),
      201,
    );
    const [charge] = await chargesOf(mine.id);
    const id = charge?.id ?? '';
    const how = { paidOn: today, methodId: null, reference: '' };
    const tries: readonly (readonly [Method, string, object?])[] = [
      ['POST', `/charges/${id}/payments`, { ...how, amountMinor: 1000 }],
      ['POST', '/charges/payments', { ...how, chargeIds: [id] }],
      [
        'POST',
        '/charges/write-offs',
        { chargeIds: [id], reasonId: item('Goodwill'), countsAsPaid: false },
      ],
      ['PUT', `/charges/${id}`, { words: 'Badge', amountMinor: 1, dueOn: today }],
      ['DELETE', `/charges/${id}`],
    ];
    for (const [method, path, body] of tries) {
      await refused(send(method, path, body, own), 'ownRecord');
    }
    const row = { memberId: mine.id, ...how, amountMinor: 1000, owedMinor: 1000 };
    const rows = [
      { memberId: row.memberId, paidOn: today, amountMinor: 1000, reference: '', owedMinor: 1000 },
    ];
    expect(await problemAt(send('POST', '/statements', { methodId: null, rows }, own))).toEqual([
      'body.rows.0.memberId',
      membershipRefusals.ownRecord,
    ]);
    expect(await owing(mine.id)).toEqual([1, 1000]);

    const paid = await answer<Charge>(pay(id, 1000), 201);
    await refused(
      send('POST', `/charges/${id}/refunds`, { ...how, amountMinor: 1000 }, own),
      'ownRecord',
    );
    await refused(
      send(
        'POST',
        `/charges/${id}/payments/${paid.payments[0]?.id ?? ''}/correction`,
        undefined,
        own,
      ),
      'ownRecord',
    );
  });
});

describe('renewing, lapsing and leaving', () => {
  it('asks once when the time comes, reminds, and follows on from the last term', async () => {
    const ending = await aMember({ startsOn: day(-355), endsOn: day(10) }, 'Beatrice');
    const later = await aMember({ startsOn: day(-265), endsOn: day(100) });
    await scan();
    const charges = await chargesOf(ending.id);
    expect(charges).toMatchObject([
      {
        kind: 'subscription',
        amountMinor: 6000,
        dueOn: day(11),
        coversFrom: day(11),
        status: 'open',
      },
    ]);
    expect(await chargesOf(later.id)).toEqual([]);
    expect((await get<Belongs>(`/members/${ending.id}`)).emails).toHaveLength(1);
    // The next day's scan finds it done.
    await scan();
    expect(await chargesOf(ending.id)).toHaveLength(1);
    expect((await get<Belongs>(`/members/${ending.id}`)).emails).toHaveLength(1);

    await answer(pay(charges[0]?.id ?? '', 6000), 201);
    const renewed = await get<Belongs>(`/members/${ending.id}`);
    expect(renewed.terms.map(({ startsOn }) => startsOn).sort()).toEqual([day(-355), day(11)]);
    expect(renewed.standing).toBe('current');
  });

  it('emails a member that something is due and nothing of what it is', async () => {
    const ending = await aMember({ startsOn: day(-353), endsOn: day(12) }, 'Hero');
    await scan();
    const [notice] = await rowsOf<{ id: string }>(
      t.tenantA,
      'SELECT id FROM membership.notice WHERE member_id = $1',
      [ending.id],
    );
    const emails: Email[] = [];
    const deliver = sendMemberNotice((_tx, { requestId, words }) => {
      emails.push({
        to: 'hero@example.org',
        requestId,
        ...words({
          organisation: 'Riverside',
          givenName: 'Hero',
          link: 'https://portal.example.org/riverside/membership',
        }),
      });
      return Promise.resolve({ status: 'sent', code: null });
    });
    const run = () =>
      asWorker((tx) => deliver(tx, { noticeId: notice?.id ?? '', requestId: randomUUID() }));
    expect(await run()).toBe('done');
    expect(await run()).toBe('done');
    expect(emails).toHaveLength(1);
    expect(emails[0]?.subject).toBe('Your membership is due to be renewed: Riverside');
    expect(emails[0]?.text).not.toContain('60');
  });

  it('is asked for by the member too, and ends only when staff say so', async () => {
    const account = await anAccount('Benedick');
    const mine = await aMember({
      partyId: account.personId,
      startsOn: day(-380),
      endsOn: day(-15),
    });
    const running = await aMember();
    expect((await mineNow(account)).standing).toBe('late');
    const { memberships } = await answer<MyMemberships>(
      send('POST', `/${mine.id}/renewal`, undefined, account),
    );
    expect(memberships[0]?.owed).toMatchObject([{ owedMinor: 6000 }]);
    await refused(send('POST', `/${mine.id}/renewal`, undefined, account), 'nothingToRenew');

    // Only a term that has ended lapses, whoever is ticked.
    expect(
      await answer<Done>(send('POST', '/members/lapses', { memberIds: [mine.id, running.id] })),
    ).toEqual({ done: 1, skipped: 1 });
    expect(await get<Belongs>(`/members/${mine.id}`)).toMatchObject({
      status: 'lapsed',
      owedMinor: 0,
    });
    // Coming back is an application like any other, and keeps their number.
    await answer(applies(account));
    await answer(decide(await applicationOf(mine.id)));
    const again = await get<Belongs>(`/members/${mine.id}`);
    expect(again).toMatchObject({ status: 'member', number: mine.number, joinedOn: day(-400) });
    expect((await chargesOf(mine.id)).map(({ kind }) => kind)).not.toContain('joining');
  });

  it('changes grade from today, and leaves with a reason', async () => {
    const { account, memberId } = await joined('Hermia');
    await answer(applies(account, 'Student member'));
    await answer(decide(await applicationOf(memberId)));
    const moved = await get<Belongs>(`/members/${memberId}`);
    expect(moved.grade.name).toBe('Student member');
    await refused(
      send('POST', `/members/${memberId}/grade`, { gradeId: grade('Student member') }),
      'sameGrade',
      400,
    );
    await answer(send('POST', `/members/${memberId}/grade`, { gradeId: grade('Member') }));
    await answer(send('POST', `/${memberId}/leaving`, { reasonId: item('Cost') }, account));
    expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({
      status: 'left',
      leavingReason: 'Cost',
      endedOn: today,
    });
    await refused(
      send('POST', `/members/${memberId}/leaving`, { reasonId: null, leftOn: today }),
      'notMember',
    );
    const other = await aMember();
    await refused(
      send('POST', `/members/${other.id}/leaving`, { reasonId: null, leftOn: day(1) }),
      'leftEarly',
      400,
    );
  });

  it('asks for a new grade’s price for as long as that grade lasts', async () => {
    const term = async (memberId: string) => {
      const [charge] = await rowsOf<{ amount: number; covers: string; ends: string | null }>(
        t.tenantA,
        `SELECT amount_minor::int AS amount, covers_from::text AS covers, covers_to::text AS ends
           FROM membership.charge
          WHERE member_id = $1 AND kind = 'subscription' AND status = 'open'`,
        [memberId],
      );
      return charge;
    };
    const lasting = (months: number | null, priceMinor: number) => (kept: GradeInput) =>
      kept.name === 'Honorary member' ? { ...kept, months, priceMinor } : kept;
    try {
      await save({}, lasting(24, 9000));
      const renewing = await aMember({ startsOn: day(-355), endsOn: day(10) });
      await scan();
      const move = (memberId: string, name: string) =>
        answer(send('POST', `/members/${memberId}/grade`, { gradeId: grade(name) }));
      await move(renewing.id, 'Honorary member');
      expect(await term(renewing.id)).toEqual({
        amount: 9000,
        covers: day(11),
        ends: addDays(addMonths(day(11), 24), -1),
      });
      await save({}, lasting(null, 9000));
      await move(renewing.id, 'Member');
      await move(renewing.id, 'Honorary member');
      expect(await term(renewing.id)).toEqual({ amount: 9000, covers: day(11), ends: null });

      // Someone still to pay for a first part year pays for the same part of the new grade's.
      await save(
        {
          startsWhenPaid: true,
          yearKind: 'fixed',
          yearMonth: (Number(today.slice(5, 7)) % 12) + 1,
          partYear: true,
        },
        lasting(12, 12_000),
      );
      const { memberId } = await joined('Margaret');
      expect((await term(memberId))?.amount).toBe(500);
      await move(memberId, 'Honorary member');
      expect((await term(memberId))?.amount).toBe(1000);
    } finally {
      await save({ startsWhenPaid: false, yearKind: 'joined', partYear: false }, lasting(null, 0));
    }
  });

  it('asks someone who comes back within the days allowed only once', async () => {
    await save({ startsWhenPaid: true });
    try {
      const account = await anAccount('Hugh');
      const mine = await aMember({
        partyId: account.personId,
        startsOn: day(-380),
        endsOn: day(-15),
      });
      await answer(send('POST', '/members/lapses', { memberIds: [mine.id] }));
      await answer(applies(account));
      await answer(decide(await applicationOf(mine.id)));
      const open = async () =>
        (await chargesOf(mine.id)).filter(({ status }) => status === 'open').length;
      expect(await open()).toBe(1);
      await scan();
      expect(await open()).toBe(1);
    } finally {
      await save({ startsWhenPaid: false });
    }
  });

  it('records that someone left before a term they had been reminded about', async () => {
    const member = await aMember({ startsOn: day(-355), endsOn: day(-5) }, 'Verges');
    await answer(send('POST', '/members/renewals', { memberIds: [member.id] }));
    const [renewal] = await chargesOf(member.id);
    await answer(pay(renewal?.id ?? '', 6000), 201);
    await rowsOf(
      t.tenantA,
      `INSERT INTO membership.notice (tenant_id, member_id, person_id, kind, term_id, step)
       SELECT m.tenant_id, m.id, m.person_id, 'reminder', x.id, 0
         FROM membership.member m JOIN membership.term x ON x.member_id = m.id
        WHERE m.id = $1 AND x.starts_on = $2`,
      [member.id, day(-4)],
    );
    expect(
      await answer<Belongs>(
        send('POST', `/members/${member.id}/leaving`, { reasonId: null, leftOn: day(-10) }),
      ),
    ).toMatchObject({ status: 'left', endedOn: day(-10), terms: [{ endsOn: day(-10) }] });
    expect(
      await rowsOf(
        t.tenantA,
        `SELECT term_id, step FROM membership.notice
          WHERE member_id = $1 AND kind = 'reminder'`,
        [member.id],
      ),
    ).toEqual([{ term_id: null, step: null }]);
  });

  it('withdraws a change of grade nobody had answered when its member leaves', async () => {
    await save({ needsApproval: true });
    try {
      const account = await anAccount('Ursula');
      const { id: memberId } = await aMember({ partyId: account.personId });
      await answer(applies(account, 'Student member'));
      const id = await applicationOf(memberId);
      const { status } = await answer<Application>(send('POST', `/applications/${id}/approval`));
      expect(status).toBe('asked');
      // The member did not ask for the approval, so it is left, and no longer waits for anyone.
      await answer(send('POST', `/${memberId}/leaving`, { reasonId: null }, account));
      expect(await get<Application>(`/applications/${id}`)).toMatchObject({ status: 'withdrawn' });
      await refused(decide(id, 'accept', second), 'decided');
      expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({ status: 'left' });
      const waiting = await answer<{ requests: unknown[] }>(
        t.send(second, 'GET', '/console/approvals?view=to_decide'),
      );
      expect(waiting.requests).toEqual([]);
    } finally {
      await save({ needsApproval: false });
    }
  });

  it('does not lapse someone whose payment comes in at the same moment', async () => {
    const member = await aMember({ startsOn: day(-400), endsOn: day(-35) }, 'Rosalind');
    let lapsing: Promise<Done> | undefined;
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query('SELECT id FROM membership.member WHERE id = $1 FOR UPDATE', [member.id]);
      lapsing = answer<Done>(send('POST', '/members/lapses', { memberIds: [member.id] }));
      await vi.waitFor(async () => {
        const waiting = await client.query(
          `SELECT FROM pg_catalog.pg_locks WHERE NOT granted AND locktype IN ('transactionid', 'tuple')`,
        );
        expect(waiting.rowCount).toBeGreaterThan(0);
      });
      await client.query(
        `INSERT INTO membership.term
           (tenant_id, member_id, grade_id, starts_on, ends_on, created_by, updated_by)
         SELECT tenant_id, id, grade_id, $2, $3, created_by, created_by
           FROM membership.member WHERE id = $1`,
        [member.id, today, day(364)],
      );
    });
    expect(await lapsing).toEqual({ done: 0, skipped: 1 });
    expect(await get<Belongs>(`/members/${member.id}`)).toMatchObject({
      status: 'member',
      endsOn: day(364),
    });
  });

  it('gives someone who comes back the term they had paid for', async () => {
    const account = await anAccount('Celia');
    const mine = await aMember({
      partyId: account.personId,
      startsOn: day(-355),
      endsOn: day(9),
    });
    await answer(send('POST', '/members/renewals', { memberIds: [mine.id] }));
    const [renewal] = await chargesOf(mine.id);
    await answer(pay(renewal?.id ?? '', 6000), 201);
    await answer(send('POST', `/members/${mine.id}/leaving`, { reasonId: null, leftOn: day(-1) }));
    await answer(applies(account));
    await answer(decide(await applicationOf(mine.id)));
    const back = await get<Belongs>(`/members/${mine.id}`);
    expect(back).toMatchObject({ status: 'member', endsOn: renewal?.coversTo });
    expect(back.terms.map(({ startsOn }) => startsOn)).toContain(today);
    // Nothing more is asked, and the next renewal can be.
    expect(await chargesOf(mine.id)).toHaveLength(1);
  });

  describe('to a dearer grade', () => {
    const honorary = (change: Partial<GradeInput>) => (kept: GradeInput) =>
      kept.name === 'Honorary member' ? { ...kept, ...change } : kept;
    beforeAll(() => save({}, honorary({ open: true, months: 12, priceMinor: 9000 })));
    afterAll(() =>
      save({ startsWhenPaid: false }, honorary({ open: false, months: null, priceMinor: 0 })),
    );

    it('gives someone who comes back the term they had paid for, and says so first', async () => {
      const account = await anAccount('Orsino');
      const mine = await answer<MyMemberships>(applies(account));
      const memberId = mine.memberships[0]?.id ?? '';
      await answer(decide(await applicationOf(memberId)));
      const first = (await chargesOf(memberId)).find(({ kind }) => kind === 'subscription');
      await answer(pay(first?.id ?? '', 6000), 201);
      await answer(send('POST', `/members/${memberId}/leaving`, { reasonId: null, leftOn: today }));
      await answer(applies(account, 'Honorary member'));
      const waiting = await applicationOf(memberId);
      // As with a change of grade, the days paid for stay paid for, and staff ask for a difference.
      expect((await get<Application>(`/applications/${waiting}`)).wouldOwe).toEqual([]);
      await answer(decide(waiting));
      expect(await get<Belongs>(`/members/${memberId}`)).toMatchObject({
        grade: { name: 'Honorary member' },
        endsOn: first?.coversTo,
      });
      expect((await chargesOf(memberId)).map(({ kind }) => kind).sort()).toEqual([
        'joining',
        'subscription',
      ]);
    });

    it('puts a term they had paid for in part in the grade they come back to', async () => {
      await save({ startsWhenPaid: true });
      const account = await anAccount('Feste');
      const mine = await aMember({
        partyId: account.personId,
        startsOn: day(-355),
        endsOn: day(9),
      });
      await answer(send('POST', '/members/renewals', { memberIds: [mine.id] }));
      const [renewal] = await chargesOf(mine.id);
      await answer(pay(renewal?.id ?? '', 1000), 201);
      await answer(
        send('POST', `/members/${mine.id}/leaving`, { reasonId: null, leftOn: day(-1) }),
      );
      await answer(applies(account, 'Honorary member'));
      await answer(decide(await applicationOf(mine.id)));
      await answer(pay(renewal?.id ?? '', 5000), 201);
      expect(
        await rowsOf(
          t.tenantA,
          `SELECT g.name FROM membership.term x JOIN membership.grade g ON g.id = x.grade_id
            WHERE x.member_id = $1 ORDER BY x.starts_on DESC LIMIT 1`,
          [mine.id],
        ),
      ).toEqual([{ name: 'Honorary member' }]);
    });
  });

  it('refuses a leaving date from before someone came back', async () => {
    const mine = await aMember({ joinedOn: day(-800), startsOn: day(-800), endsOn: day(-436) });
    await answer(send('POST', '/members/lapses', { memberIds: [mine.id] }));
    await answer(
      send('POST', '/applications', {
        kind: 'person',
        partyId: mine.party.id,
        gradeId: grade('Member'),
        message: '',
        contactIds: [],
      }),
      201,
    );
    await answer(decide(await applicationOf(mine.id)));
    const leaves = (leftOn: string) =>
      send('POST', `/members/${mine.id}/leaving`, { reasonId: null, leftOn });
    expect((await leaves(day(-700))).statusCode).toBe(400);
    expect((await get<Belongs>(`/members/${mine.id}`)).terms).toHaveLength(2);
    await answer(leaves(today));
  });

  it('gives back on the same day what someone had paid for when they left', async () => {
    const account = await anAccount('Orlando');
    const mine = await answer<MyMemberships>(applies(account));
    const memberId = mine.memberships[0]?.id ?? '';
    await answer(decide(await applicationOf(memberId)));
    const first = (await chargesOf(memberId)).find(({ kind }) => kind === 'subscription');
    await answer(pay(first?.id ?? '', 6000), 201);
    await answer(send('POST', `/members/${memberId}/leaving`, { reasonId: null, leftOn: today }));
    await answer(applies(account));
    await answer(decide(await applicationOf(memberId)));
    const back = await get<Belongs>(`/members/${memberId}`);
    expect(back).toMatchObject({ standing: 'current', endsOn: first?.coversTo });
    await scan();
    expect((await chargesOf(memberId)).filter(({ kind }) => kind === 'subscription')).toHaveLength(
      1,
    );
  });

  it('says what was paid ahead and booked before a membership ends, and lists the money after', async () => {
    const { account, memberId } = await joined('Rosalind');
    for (const charge of await chargesOf(memberId)) {
      await answer(pay(charge.id, charge.amountMinor), 201);
    }
    const [term] = (await get<Belongs>(`/members/${memberId}`)).terms;
    await rowsOf(
      t.tenantA,
      'UPDATE membership.term SET starts_on = $2, ends_on = $3 WHERE id = $1',
      [term?.id ?? '', day(-345), day(20)],
    );
    await scan();
    const next = (await chargesOf(memberId)).find(({ coversFrom }) => coversFrom === day(21));
    await answer(pay(next?.id ?? '', next?.amountMinor ?? 0), 201);
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    await answer(send('POST', `/events/${event.id}/place`, { memberId }, account));

    const leaving = {
      paid: [{ words: next?.words, coversFrom: day(21), paidMinor: next?.amountMinor }],
      places: [{ title: event.title, startsOn: event.startsOn }],
    };
    const member = await get<Belongs>(`/members/${memberId}`);
    expect(member.leaving.paid).toEqual(expect.arrayContaining(leaving.paid));
    expect(member.leaving.places).toMatchObject(leaving.places);
    expect((await mineNow(account)).leaving).toEqual(member.leaving);

    const ahead = async () =>
      (await answer<ChargePage>(send('POST', '/charges/search', { status: 'ahead' }))).items.map(
        ({ id }) => id,
      );
    const waiting = async () => (await get<Overview>('/overview')).waiting.paidAhead;
    const before = await waiting();
    expect(await ahead()).not.toContain(next?.id);
    await answer(send('POST', `/members/${memberId}/leaving`, { reasonId: null, leftOn: today }));
    expect(await ahead()).toContain(next?.id);
    expect(await waiting()).toBe(before + 1);
    const [ended] = await rowsOf<{ changes: object }>(
      t.tenantA,
      "SELECT changes FROM app.audit_event WHERE entity_id = $1 AND changes ? 'membership.member.ended_on'",
      [memberId],
    );
    expect(ended?.changes).toMatchObject({
      'membership.member.ended_on': { after: today },
      'membership.term.ends_on': { before: day(20), after: today },
      'membership.term.starts_on': { before: [expect.stringContaining(formatDay(day(21)))] },
    });

    // Refunded, it is no longer anybody's to decide about.
    await answer(
      send('POST', `/charges/${next?.id ?? ''}/refunds`, {
        amountMinor: next?.amountMinor,
        paidOn: today,
        methodId: item('Bank transfer'),
        reference: '',
      }),
      201,
    );
    expect(await waiting()).toBe(before);
  });

  it('starts a term tomorrow for someone who comes back the day they left with nothing paid', async () => {
    for (const [name, price] of [
      ['Student member', 0],
      ['Member', 6000],
    ] as const) {
      const account = await anAccount('Rosalind');
      const mine = await aMember({
        partyId: account.personId,
        gradeId: grade(name),
        joinedOn: day(-100),
        startsOn: day(-100),
        endsOn: day(200),
      });
      await answer(send('POST', `/members/${mine.id}/leaving`, { reasonId: null, leftOn: today }));
      await answer(applies(account, name));
      const { wouldOwe } = await get<Application>(`/applications/${await applicationOf(mine.id)}`);
      await answer(decide(await applicationOf(mine.id)));
      const back = await get<Belongs>(`/members/${mine.id}`);
      expect(back.standing).toBe('current');
      expect(back.terms.map(({ startsOn }) => startsOn)).toContain(day(1));
      const asked = (await chargesOf(mine.id)).filter(({ status }) => status === 'open');
      expect(asked.map(({ coversFrom }) => coversFrom)).toEqual(price === 0 ? [] : [day(1)]);
      expect(asked.map(({ amountMinor }) => amountMinor)).toEqual(
        wouldOwe.map(({ amountMinor }) => amountMinor),
      );
      await scan();
      expect((await chargesOf(mine.id)).filter(({ status }) => status === 'open')).toHaveLength(
        asked.length,
      );
    }
  });

  it('does not hold an old term against someone who comes back and has yet to pay', async () => {
    await save({ startsWhenPaid: true });
    try {
      const account = await anAccount('Jaques');
      const mine = await aMember({
        partyId: account.personId,
        joinedOn: day(-800),
        startsOn: day(-800),
        endsOn: day(-436),
      });
      await answer(send('POST', '/members/lapses', { memberIds: [mine.id] }));
      await answer(applies(account));
      await answer(decide(await applicationOf(mine.id)));
      expect(await get<Belongs>(`/members/${mine.id}`)).toMatchObject({ standing: 'unpaid' });
      const over = await answer<MemberPage>(send('POST', '/members/search', { standing: 'over' }));
      expect(over.items.map(({ id }) => id)).not.toContain(mine.id);
      // Accepted four days ago, and pays today.
      await rowsOf(t.tenantA, 'UPDATE membership.member SET returned_on = $2 WHERE id = $1', [
        mine.id,
        day(-4),
      ]);
      await rowsOf(
        t.tenantA,
        `UPDATE membership.charge SET covers_from = $2, covers_to = $3
          WHERE member_id = $1 AND status = 'open'`,
        [mine.id, day(-4), day(360)],
      );
      const charge = (await chargesOf(mine.id)).find(({ status }) => status === 'open');
      await answer(pay(charge?.id ?? '', 6000), 201);
      const paid = await get<Belongs>(`/members/${mine.id}`);
      expect(paid.standing).toBe('current');
      expect(paid.terms.map(({ startsOn }) => startsOn)).toContain(today);
    } finally {
      await save({ startsWhenPaid: false });
    }
  });

  it('gives an end to a term for life when its member moves to a grade with one', async () => {
    const change = (id: string, name: string) =>
      send('POST', `/members/${id}/grade`, { gradeId: grade(name) });
    for (const startsOn of [day(-100), today]) {
      const member = await aMember({ startsOn, endsOn: null }, 'Sylvius');
      const moved = await answer<Belongs>(change(member.id, 'Student member'));
      expect(moved).toMatchObject({ forLife: false, endsOn: addDays(addMonths(today, 12), -1) });
    }
  });

  it('moves a renewal somebody has paid part of to the new grade, at the price they had', async () => {
    const member = await aMember({ startsOn: day(-355), endsOn: day(9) }, 'Corin');
    await answer(send('POST', '/members/renewals', { memberIds: [member.id] }));
    const [renewal] = await chargesOf(member.id);
    await answer(pay(renewal?.id ?? '', 1000), 201);
    await answer(send('POST', `/members/${member.id}/grade`, { gradeId: grade('Student member') }));
    await answer(pay(renewal?.id ?? '', 5000), 201);
    const after = await get<Belongs>(`/members/${member.id}`);
    expect(after.terms.filter(({ endsOn }) => (endsOn ?? '') >= today)).toHaveLength(2);
    expect(
      after.terms.filter(({ endsOn }) => (endsOn ?? '') >= today).map((term) => term.grade.name),
    ).toEqual(['Student member', 'Student member']);
  });

  it('still reminds a member who moved to a grade that costs nothing', async () => {
    const member = await aMember({ startsOn: day(-355), endsOn: day(9) }, 'Touchstone');
    await answer(send('POST', '/members/renewals', { memberIds: [member.id] }));
    await answer(send('POST', `/members/${member.id}/grade`, { gradeId: grade('Student member') }));
    expect((await chargesOf(member.id)).map(({ status }) => status)).toEqual(['cancelled']);
    await scan();
    expect(
      await rowsOf(
        t.tenantA,
        'SELECT kind FROM membership.notice WHERE member_id = $1 AND step IS NOT NULL',
        [member.id],
      ),
    ).toEqual([{ kind: 'reminder' }]);
  });

  it('records what the daily job asks a member for', async () => {
    const member = await aMember({ startsOn: day(-355), endsOn: day(9) }, 'Phebe');
    await scan();
    const [asked] = await chargesOf(member.id);
    expect(
      await rowsOf(
        t.tenantA,
        `SELECT actor_kind FROM app.audit_event
          WHERE action = 'membership.charge.asked' AND entity_id = $1`,
        [asked?.id],
      ),
    ).toEqual([{ actor_kind: 'system' }]);
  });

  it('asks only for the part left of a shared year when someone renews late', async () => {
    const starts = (Number(today.slice(5, 7)) % 12) + 1;
    await save({ yearKind: 'fixed', yearMonth: starts, partYear: true });
    try {
      const account = await anAccount('Audrey');
      const late = await aMember({
        partyId: account.personId,
        startsOn: day(-800),
        endsOn: day(-436),
        joinedOn: day(-800),
      });
      // The shared year starts next month, so one month is left of this one.
      expect((await mineNow(account)).renewal).toEqual({ priceMinor: 500 });
      await answer(send('POST', '/members/renewals', { memberIds: [late.id] }));
      expect((await chargesOf(late.id)).map(({ amountMinor }) => amountMinor)).toEqual([500]);
    } finally {
      await save({ yearKind: 'joined', partYear: false });
    }
  });

  it('keeps one currency once anyone has been asked to pay', async () => {
    const { currency } = await get<Settings>('/settings');
    const [{ base_currency: base } = { base_currency: '' }] = await rowsOf<{
      base_currency: string;
    }>(t.tenantA, 'SELECT base_currency FROM app.tenant WHERE id = $1', [t.tenantA.id]);
    await rowsOf(t.tenantA, `UPDATE app.tenant SET base_currency = 'EUR' WHERE id = $1`, [
      t.tenantA.id,
    ]);
    try {
      expect((await save()).currency).toBe(currency);
      expect((await get<Overview>('/overview')).currency).toBe(currency);
    } finally {
      await rowsOf(t.tenantA, 'UPDATE app.tenant SET base_currency = $2 WHERE id = $1', [
        t.tenantA.id,
        base,
      ]);
    }
  });

  it('gives everyone the same year where the organisation has one, and charges for the part left', async () => {
    const month = Number(today.slice(5, 7));
    const starts = (month % 12) + 1;
    await save({ yearKind: 'fixed', yearMonth: starts, partYear: true });
    try {
      const { memberId } = await joined('Helena');
      const member = await get<Belongs>(`/members/${memberId}`);
      // The shared year starts next month, so one month is left of this one.
      expect(member.endsOn).toBe(addDays(`${addMonths(today, 1).slice(0, 7)}-01`, -1));
      const charge = (await chargesOf(memberId)).find(({ kind }) => kind === 'subscription');
      expect(charge?.amountMinor).toBe(500);
    } finally {
      await save({ yearKind: 'joined', partYear: false });
    }
  });
});

describe('events for members', () => {
  it('are refused where they end before they start on the one day (#729)', async () => {
    const early = await send('POST', '/events', eventInput({ endsTime: '17:00' }));
    expect(early.statusCode, early.body).toBe(400);
    expect(early.json<Problem>().errors).toEqual([
      { field: 'body.endsTime', message: membershipMessages.eventEndsTime },
    ]);
    // Past midnight, the last day says so.
    await answer(
      send(
        'POST',
        '/events',
        eventInput({ endsOn: day(21), startsTime: '21:00', endsTime: '01:00' }),
      ),
      201,
    );
  });

  it('are booked at their grade’s price until full, and shown in Communications’ own record', async () => {
    const event = await answer<MemberEvent>(
      send('POST', '/events', eventInput({ capacity: 2 })),
      201,
    );
    const [first, student, third] = [
      await joined('Puck'),
      await joined('Moth', 'Student member'),
      await joined('Cobweb'),
    ];
    const seen = (await get<MyEvents>('/events', first.account)).coming.find(
      ({ id }) => id === event.id,
    );
    expect(seen).toMatchObject({
      placesLeft: 2,
      bookAs: [{ memberId: first.memberId, priceMinor: 1500 }],
      joiningWords: '',
      mine: null,
    });
    const book = (who: { account: Member; memberId: string }) =>
      send('POST', `/events/${event.id}/place`, { memberId: who.memberId }, who.account);
    const booked = await answer<MyEvents>(book(first));
    const place = booked.coming.find(({ id }) => id === event.id);
    expect(place).toMatchObject({
      joiningWords: 'Bring your number.',
      mine: { charge: { amountMinor: 1500, status: 'open' }, canCancel: true },
    });
    await refused(book(first), 'booked');
    await answer(book(student));
    await refused(book(third), 'full');
    const shared = await rowsOf(
      t.tenantA,
      `SELECT person_id FROM engage.event_attendee
        WHERE event_id = (SELECT event_id FROM membership.event WHERE id = $1)`,
      [event.id],
    );
    expect(shared).toHaveLength(2);

    // Giving the place up frees it and cancels what was owed.
    await answer(send('DELETE', `/events/${event.id}/place`, undefined, first.account));
    expect((await chargesOf(first.memberId)).find(({ kind }) => kind === 'event')?.status).toBe(
      'cancelled',
    );
    await answer(book(third));
    const paidFor = (await chargesOf(third.memberId)).find(({ kind }) => kind === 'event');
    await answer(pay(paidFor?.id ?? '', 1500), 201);
    await refused(send('DELETE', `/events/${event.id}/place`, undefined, third.account), 'tooLate');
    await refused(
      send('PUT', `/events/${event.id}`, eventInput({ capacity: 1 })),
      'eventUsed',
      400,
    );

    const past = `/events/${event.id}/attendance`;
    const now = await get<MemberEvent>(`/events/${event.id}`);
    const bookingIds = now.bookings.map(({ id }) => id);
    await refused(send('POST', past, { bookingIds, attendance: 'attended' }), 'eventNotOver');
    await held(event.id, 2);
    const before = await get<Overview>('/overview');
    const from = (openedAt: string, attendance: string) =>
      t.send(
        manager,
        'POST',
        `${BASE}${past}`,
        { bookingIds, attendance },
        manager.app,
        new Date(),
        randomUUID(),
        { 'opened-at': openedAt },
      );
    const came = await answer<MemberEvent>(from(now.attendanceUpdatedAt, 'attended'));
    expect(came).toMatchObject({ came: 2, toRecord: 0 });
    // Recorded from a page that shows nobody recorded yet, then from the page as it is (#1213).
    await expectRecordChanged(from(now.attendanceUpdatedAt, 'did_not_attend'));
    expect(await get<MemberEvent>(`/events/${event.id}`)).toEqual(came);
    await answer(from(came.attendanceUpdatedAt, 'attended'));
    expect((await get<Overview>('/overview')).waiting.attendance).toBe(
      before.waiting.attendance - 1,
    );
    expect((await get<Figures>('/figures')).events.came).toBeGreaterThanOrEqual(2);
  });

  it('are booked and asked for whatever the length of their title', async () => {
    const { account, memberId } = await joined('Celia');
    // Cut to fit what the member is asked for, this title would end in a space.
    const title = `${'A'.repeat(188)} ${'B'.repeat(11)}`;
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput({ title })), 201);
    await answer(send('POST', `/events/${event.id}/place`, { memberId }, account));
    const charge = (await chargesOf(memberId)).find(({ kind }) => kind === 'event');
    expect(charge?.words).toBe(`A place at ${'A'.repeat(188)}`);
  });

  it('keep a place that is paid for at the moment it is given up', async () => {
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    const { account, memberId } = await joined('Adriana');
    await answer(send('POST', `/events/${event.id}/place`, { memberId }, account));
    const charge = (await chargesOf(memberId)).find(({ kind }) => kind === 'event')?.id ?? '';
    // A payment holds the member and the amount, and is not finished when the place is given up.
    const givingUp = await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query('SELECT FROM membership.member WHERE id = $1 FOR UPDATE', [memberId]);
      await client.query('SELECT FROM membership.charge WHERE id = $1 FOR UPDATE', [charge]);
      const answering = send('DELETE', `/events/${event.id}/place`, undefined, account);
      const waiting = () =>
        client.query(
          `SELECT FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
            WHERE NOT l.granted AND a.datname = current_database()
              AND pg_backend_pid() = ANY (pg_blocking_pids(l.pid))`,
        );
      await vi.waitFor(async () => {
        expect((await waiting()).rowCount).toBeGreaterThan(0);
      }, 5_000);
      await client.query(
        `INSERT INTO membership.payment (tenant_id, charge_id, amount_minor, kind, paid_on, created_by)
         VALUES ($1, $2, 1500, 'payment', $3, $4)`,
        [t.tenantA.id, charge, today, manager.membershipId],
      );
      await client.query(
        "UPDATE membership.charge SET status = 'paid', settled_on = $2 WHERE id = $1",
        [charge, today],
      );
      return { answering };
    });
    await refused(givingUp.answering, 'tooLate');
    expect(await get<Charge>(`/charges/${charge}`)).toMatchObject({ status: 'paid' });
    expect((await get<MemberEvent>(`/events/${event.id}`)).bookings).toHaveLength(1);
  });

  it('are for people whose membership is up to date, and tell those with a place when they change', async () => {
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    const over = await aMember({ joinedOn: day(-500), startsOn: day(-500), endsOn: day(-135) });
    await refused(
      send('POST', `/events/${event.id}/bookings`, { memberId: over.id, personId: null }),
      'notStanding',
    );
    const account = await anAccount('Oberon');
    const organisationId = await anOrganisation(account.personId);
    const works = await aMember({
      kind: 'organisation',
      partyId: organisationId,
      gradeId: grade('Organisation'),
      contactIds: [account.personId],
    });
    await refused(
      send('POST', `/events/${event.id}/bookings`, { memberId: works.id, personId: null }),
      'chooseWho',
      400,
    );
    const booked = await answer<MemberEvent>(
      send('POST', `/events/${event.id}/bookings`, {
        memberId: works.id,
        personId: account.personId,
      }),
    );
    expect(booked.bookings).toMatchObject([{ person: 'Oberon Applicant', owedMinor: 1500 }]);
    await answer(send('DELETE', `/events/${event.id}`));
    await refused(send('PUT', `/events/${event.id}`, eventInput()), 'eventCancelled');
    const [notice] = await rowsOf(
      t.tenantA,
      "SELECT id FROM membership.notice WHERE person_id = $1 AND kind = 'event'",
      [account.personId],
    );
    expect(notice).toBeDefined();
  });
});

describe('an event that moves', () => {
  it('tells everybody with a place where and when it was and is, and nobody when neither changed', async () => {
    const { account, memberId } = await joined('Viola');
    const input = eventInput();
    const event = await answer<MemberEvent>(send('POST', '/events', input), 201);
    await answer(send('POST', `/events/${event.id}/place`, { memberId }, account));
    const moved = () =>
      rowsOf<{ id: string }>(
        t.tenantA,
        "SELECT id FROM membership.notice WHERE person_id = $1 AND kind = 'event_moved'",
        [account.personId],
      );
    await answer(send('PUT', `/events/${event.id}`, { ...input, description: 'Another talk.' }));
    expect(await moved()).toEqual([]);
    await answer(
      send('PUT', `/events/${event.id}`, { ...input, startsOn: day(27), place: 'The library' }),
    );
    const notices = await moved();
    expect(notices).toHaveLength(1);
    const emails: string[] = [];
    const deliver = sendMemberNotice((_tx, { words }) => {
      emails.push(
        words({ organisation: 'Riverside', givenName: 'Viola', link: 'https://example.org/m' })
          .text,
      );
      return Promise.resolve({ status: 'sent', code: null });
    });
    await asWorker((tx) =>
      deliver(tx, { noticeId: notices[0]?.id ?? '', requestId: randomUUID() }),
    );
    expect(emails[0]).toContain(`It was: ${formatDay(day(20))}, 6:30pm to 8pm, at The hall`);
    expect(emails[0]).toContain(`It is now: ${formatDay(day(27))}, 6:30pm to 8pm, at The library`);
    expect(emails[0]).not.toContain(event.title);
  });
});

describe('professional development', () => {
  const activity = (change: object = {}) => ({
    doneOn: today,
    kindId: item('Course or training'),
    title: 'A course on bridges',
    amount: 4.5,
    learned: 'How a truss carries load.',
    goalId: null,
    bookingId: null,
    ...change,
  });

  it('is planned, logged with evidence and added up by the member alone', async () => {
    const { account, memberId } = await joined('Prospero');
    const goals = await answer<MyDevelopment>(
      send(
        'POST',
        '/development/goals',
        { words: 'Learn to weld', how: '', dueOn: null, doneOn: null, cameOfIt: '' },
        account,
      ),
    );
    const goalId = goals.year.plan?.goals[0]?.id ?? '';
    const logged = await answer<MyDevelopment>(
      send('POST', '/development/activities', activity({ goalId }), account),
    );
    expect(logged.year).toMatchObject({ done: 4.5, target: 10, unit: 'hours' });
    const activityId = logged.year.activities[0]?.id ?? '';
    // On the last day of the year tomorrow is in the next one, which is not open at all.
    await refused(
      send('POST', '/development/activities', activity({ doneOn: day(1) }), account),
      'outsideYear',
      day(1).slice(0, 4) === today.slice(0, 4) ? 400 : 409,
    );
    // Their record's history tells of it only to somebody who may read members' development.
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
         VALUES ($1, 'custom_members_only', 'Members only', '{membership.records.read}', $2, $2)`,
        [t.tenantA.id, manager.membershipId],
      ),
    );
    const clerk = await signedMember(t.tenantA, ['custom_members_only']);
    const told = async (member?: Member) =>
      (
        await get<{ events: { entityId: string }[] }>(`/members/${memberId}/history`, member)
      ).events.map(({ entityId }) => entityId);
    expect(await told()).toContain(activityId);
    const clerkReads = await told(clerk);
    expect(clerkReads).toContain(memberId);
    expect(clerkReads).not.toContain(activityId);
    const files = `/development/activities/${activityId}/files`;
    const key = randomUUID();
    const file = await answer<{ id: string }>(
      t.upload(account, `${MINE}${files}`, 'certificate.pdf', PDF, key),
      201,
    );
    // Sent again when the connection dropped before the answer: one file, and the same answer.
    expect(
      await answer(t.upload(account, `${MINE}${files}`, 'certificate.pdf', PDF, key), 201),
    ).toEqual(file);
    expect((await send('GET', `${files}/${file.id}`, undefined, account)).statusCode).toBe(200);
    const stranger = await joined('Caliban');
    expectLooksMissing(
      await send('GET', `${files}/${file.id}`, undefined, stranger.account),
      await send('GET', `${files}/${randomUUID()}`, undefined, stranger.account),
    );
    const read = await get<DevelopmentYear>(`/members/${memberId}/development`);
    expect(read.activities[0]?.files.map(({ name }) => name)).toEqual(['certificate.pdf']);
    expect((await send('GET', `/members/${memberId}/evidence/${file.id}`)).statusCode).toBe(200);
    // Opening someone's evidence is itself recorded.
    expect(
      (await events(t.tenantA, 'platform.file.downloaded')).map((row) => row.entity_id),
    ).toContain(file.id);
    const page = await answer<DevelopmentPage>(
      send('POST', '/development/search', { words: 'Prospero' }),
    );
    expect(page.items).toMatchObject([{ done: 4.5, target: 10, activities: 1, hasPlan: true }]);
    expect((await send('DELETE', `${files}/${file.id}`, undefined, account)).statusCode).toBe(204);
    await answer(send('DELETE', `/development/activities/${activityId}`, undefined, account));
    expect((await get<MyDevelopment>('/development', account)).year.done).toBe(0);
    // Removed, it is still in their history, for the same readers (#1211).
    expect(await told()).toContain(activityId);
    expect(await told(clerk)).not.toContain(activityId);
  });

  it('adds an event they came to once', async () => {
    const { account, memberId } = await joined('Miranda');
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    await answer(send('POST', `/events/${event.id}/place`, { memberId }, account));
    await held(event.id, 1);
    const { bookings } = await get<MemberEvent>(`/events/${event.id}`);
    const bookingId = bookings[0]?.id ?? '';
    await answer(
      send('POST', `/events/${event.id}/attendance`, {
        bookingIds: [bookingId],
        attendance: 'attended',
      }),
    );
    const log = () =>
      send(
        'POST',
        '/development/activities',
        activity({ doneOn: day(-1), bookingId, amount: 1.5 }),
        account,
      );
    expect((await answer<MyDevelopment>(log())).year.activities[0]?.fromEvent).toBe(true);
    await refused(log(), 'loggedAlready');
  });

  it('shows whoever decides what they asked and what has changed since', async () => {
    const { account, memberId } = await joined('Trinculo');
    const log = (change: object) =>
      answer<MyDevelopment>(send('POST', '/development/activities', activity(change), account));
    const idOf = ({ year }: MyDevelopment, title: string) =>
      year.activities.find((one) => one.title === title)?.id ?? '';
    const firstAid = idOf(await log({ title: 'First aid', amount: 18 }), 'First aid');
    const reading = idOf(await log({ title: 'Reading', amount: 3 }), 'Reading');
    const review = await answer<Review>(
      send('POST', '/reviews', {
        year: Number(today.slice(0, 4)),
        gradeIds: [],
        skipYears: 0,
        title: 'A second look',
        size: 1000,
        words: 'Send us your record.',
        replyBy: day(21),
      }),
      201,
    );
    const mine = `/development/reviews/${review.id}`;
    const path = `/reviews/${review.id}/members/${memberId}`;
    const part = async () =>
      (await get<Review>(`/reviews/${review.id}`)).members.find(
        ({ member }) => member.id === memberId,
      );
    await answer(send('POST', mine, undefined, account));
    expect(await part()).toMatchObject({ sentBack: null, pointedOut: [] });
    await answer(
      send('POST', path, { outcome: 'returned', answer: 'Where was First aid?', note: '' }),
    );
    await answer(send('DELETE', `/development/activities/${firstAid}`, undefined, account));
    await answer(
      send(
        'PUT',
        `/development/activities/${reading}`,
        activity({ title: 'Reading', amount: 999 }),
        account,
      ),
    );
    await log({ title: 'Conference', amount: 6, doneOn: day(-1) });
    await log({ title: 'Conference', amount: 6, doneOn: day(-1) });
    await answer(send('POST', mine, undefined, account));
    const again = await part();
    const kind = 'Course or training';
    expect(again?.sentBack).toMatchObject({
      question: 'Where was First aid?',
      changes: expect.arrayContaining([
        `Removed: ${kind}, ${formatDay(today)}, 18 hours`,
        `Changed: “Reading”, ${kind}, ${formatDay(today)}, 999 hours. It was: ${kind}, ${formatDay(today)}, 3 hours`,
      ]) as unknown,
    });
    expect(again?.pointedOut).toContain(`999 hours logged for ${formatDay(today)}`);
    // On the first day of a year, yesterday belongs to the year before.
    if (day(-1).slice(0, 4) === today.slice(0, 4)) {
      expect(again?.sentBack?.changes).toHaveLength(4);
      expect(again?.pointedOut).toContain(`“Conference” logged 2 times for ${formatDay(day(-1))}`);
    }
    const [removed] = await rowsOf<{ changes: object }>(
      t.tenantA,
      "SELECT changes FROM app.audit_event WHERE entity_id = $1 AND action = 'membership.activity.removed'",
      [firstAid],
    );
    expect(removed?.changes).toMatchObject({
      'membership.activity.amount': { before: 18, after: null },
    });
  });

  it('is reviewed by a sample anyone can draw again, and decided by a person who is not in it', async () => {
    const { account, memberId } = await joined('Ferdinand');
    const year = Number(today.slice(0, 4));
    const sample = { year, gradeIds: [], skipYears: 0 };
    const { members } = await answer<{ members: number }>(send('POST', '/reviews/pool', sample));
    expect(members).toBeGreaterThan(0);
    const review = await answer<Review>(
      send('POST', '/reviews', {
        ...sample,
        title: 'Yearly review',
        size: 1000,
        words: 'Send us your record.',
        replyBy: day(21),
      }),
      201,
    );
    expect(review.members).toHaveLength(members);
    expect(review.seed).not.toBe('');
    const picked = review.members.find(({ member }) => member.id === memberId);
    const path = `/reviews/${review.id}/members/${memberId}`;
    const decision = (outcome: string) => ({ outcome, answer: 'Thank you.', note: 'All there.' });
    await refused(send('POST', path, decision('met')), 'notSent');
    expect((await get<MyMemberships>('', account)).review).toMatchObject({ status: 'asked' });
    await answer(send('POST', '/development/activities', activity(), account));
    const mine = `/development/reviews/${review.id}`;
    await answer(send('POST', mine, undefined, account));
    await refused(send('POST', mine, undefined, account), 'sent');
    // Sent, the record stays as it was read until it is sent back.
    await refused(send('POST', '/development/activities', activity(), account), 'underReview');
    const opened = (await get<Review>(`/reviews/${review.id}`)).members.find(
      ({ member }) => member.id === memberId,
    );
    await answer(send('POST', path, decision('returned')));
    await answer(send('POST', '/development/activities', activity(), account));
    await answer(send('POST', mine, undefined, account));
    // Decided from a page that shows the record as it was first sent (#1213).
    await expectRecordChanged(
      t.send(
        manager,
        'POST',
        `${BASE}${path}`,
        decision('met'),
        manager.app,
        new Date(),
        randomUUID(),
        { 'opened-at': opened?.updatedAt ?? '' },
      ),
    );
    const decided = await answer<Review>(send('POST', path, decision('met')));
    expect(decided.members.find(({ id }) => id === picked?.id)).toMatchObject({
      status: 'met',
      decidedBy: 'Mira Officer',
      done: 9,
    });
    const told = await get<MyMemberships>('', account);
    expect(JSON.stringify(told)).not.toContain('All there.');
    await refused(send('POST', `/reviews/${review.id}/closing`), 'reviewOpen');
    for (const { member, status } of decided.members) {
      if (status === 'met') continue;
      await answer(
        send('POST', `/reviews/${review.id}/members/${member.id}`, {
          outcome: 'excused',
          answer: '',
          note: '',
        }),
      );
    }
    expect((await answer<Review>(send('POST', `/reviews/${review.id}/closing`))).closed).toBe(true);
  });
});

describe('the directory', () => {
  const entry = (change: object = {}) => ({
    shown: true,
    forAnyone: false,
    about: 'I build small bridges.',
    place: 'Leeds',
    link: 'https://example.org/ariel',
    showEmail: false,
    interestIds: [item('Mentoring')],
    ...change,
  });
  const look = (member: Member, body: object = {}) =>
    send('POST', '/directory/search', body, member);
  const inPublic = (body: object = {}) =>
    t.send(
      undefined,
      'POST',
      `/public/tenants/${t.tenantA.slug}/membership/directory`,
      body,
      'portal',
    );

  it('holds only those who chose it, shows only what they chose, and is public only if opened', async () => {
    const { account, memberId } = await joined('Ariel');
    const reader = await joined('Gonzalo');
    const names = async () =>
      (await answer<DirectoryPage>(look(reader.account, { words: 'Ariel' }))).items;
    expect(await names()).toEqual([]);
    await answer(send('PUT', `/${memberId}/directory`, entry(), account));
    expect(await names()).toMatchObject([
      { name: 'Ariel Applicant', postNominals: 'MSyn', email: null, interests: ['Mentoring'] },
    ]);
    await answer(send('PUT', `/${memberId}/directory`, entry({ showEmail: true }), account));
    expect((await names())[0]?.email).toBe(account.email);
    await refused(look(await anAccount('Sebastian')), 'directoryMembers');

    expect((await answer<PublicDirectory>(inPublic())).items).toEqual([]);
    await save({ directory: 'anyone' });
    try {
      // They agreed to be found by other members, and that is not the same as by anyone.
      expect((await answer<PublicDirectory>(inPublic({ words: 'ariel' }))).items).toEqual([]);
      expect((await mineNow(account)).directory).toMatchObject({ shown: true, forAnyone: false });
      expect(await names()).toHaveLength(1);
      // Nor is it the same as by anyone who has signed in.
      const outsider = await anAccount('Stephano');
      const seen = async () =>
        (await answer<DirectoryPage>(look(outsider, { words: 'Ariel' }))).items;
      expect(await seen()).toEqual([]);
      await answer(send('PUT', `/${memberId}/directory`, entry({ forAnyone: true }), account));
      expect(await seen()).toHaveLength(1);
      const open = await answer<PublicDirectory>(inPublic({ words: 'ariel' }));
      expect(open.items.map(({ name }) => name)).toEqual(['Ariel Applicant']);
      await answer(send('POST', `/${memberId}/leaving`, { reasonId: null }, account));
      expect((await answer<PublicDirectory>(inPublic({ words: 'ariel' }))).items).toEqual([]);
    } finally {
      await save({ directory: 'members' });
    }
  });
});

describe('a save from a copy that is out of date', () => {
  const plan = (aims: string) => ({ aims, lookingBack: '' });
  const goal = (words: string) => ({
    words,
    how: '',
    dueOn: null,
    doneOn: null,
    cameOfIt: '',
  });

  it('is refused for what a member was asked for, and keeps what it said', async () => {
    const held = await aMember({}, 'Trinculo');
    await answer(
      send('POST', '/charges', {
        memberIds: [held.id],
        words: 'Late fee',
        amountMinor: 500,
        dueOn: day(10),
      }),
      201,
    );
    const found = (await chargesOf(held.id)).find(({ words }) => words === 'Late fee');
    const path = `/charges/${found?.id ?? ''}`;
    const change = savingFrom(t, manager, `${BASE}${path}`);
    await expectChecksItsCopy<Charge>({
      read: () => get(path),
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) =>
        change(
          { words: `Late fee ${String(turn)}`, amountMinor: 500, dueOn: day(10 + turn) },
          openedAt,
        ),
    });
    const { events: said } = await get<AuditEventPage>(`${path}/history`);
    expect(said[0]?.changes).toMatchObject({
      'membership.charge.words': { before: 'Late fee 1' },
      'membership.charge.due_on': { before: day(11), after: day(13) },
    });
  });

  it('is refused for an event, whichever tool changed it since', async () => {
    const input = eventInput();
    const event = await answer<MemberEvent>(send('POST', '/events', input), 201);
    const path = `/events/${event.id}`;
    const change = savingFrom(t, manager, `${BASE}${path}`);
    const read = () => get<MemberEvent>(path);
    await expectChecksItsCopy<MemberEvent>({
      read,
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) =>
        change({ ...input, joiningWords: `Ring ${String(turn)}.` }, openedAt),
    });
    const { updatedAt } = await read();
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `UPDATE engage.event SET place = 'The barn'
          WHERE id = (SELECT event_id FROM membership.event WHERE id = $1)`,
        [event.id],
      ),
    );
    await expectRecordChanged(change(input, updatedAt));
    expect((await read()).place).toBe('The barn');
  });

  it('is refused for what a member wrote themselves', async () => {
    const { account, memberId } = await joined('Antonio');
    const mine = () => get<MyDevelopment>('/development', account);
    const save = (path: string) => savingFrom(t, account, `${MINE}${path}`);

    await answer(send('PUT', '/development/plan', plan('To begin.'), account));
    await answer(send('POST', '/development/goals', goal('Learn to weld'), account));
    const logged = {
      doneOn: today,
      kindId: item('Course or training'),
      title: 'A course on bridges',
      amount: 1,
      learned: '',
      goalId: null,
      bookingId: null,
    };
    await answer(send('POST', '/development/activities', logged, account));
    const begun = (await mine()).year;
    await expectChecksItsCopy<MyDevelopment>({
      read: mine,
      at: ({ year }) => year.plan?.updatedAt,
      save: (openedAt, turn) => save('/development/plan')(plan(`Aim ${String(turn)}.`), openedAt),
    });
    await expectChecksItsCopy<MyDevelopment>({
      read: mine,
      at: ({ year }) => year.plan?.goals[0]?.updatedAt,
      save: (openedAt, turn) =>
        save(`/development/goals/${begun.plan?.goals[0]?.id ?? ''}`)(
          goal(`Goal ${String(turn)}`),
          openedAt,
        ),
    });
    await expectChecksItsCopy<MyDevelopment>({
      read: mine,
      at: ({ year }) => year.activities[0]?.updatedAt,
      save: (openedAt, turn) =>
        save(`/development/activities/${begun.activities[0]?.id ?? ''}`)(
          { ...logged, amount: turn + 1 },
          openedAt,
        ),
    });

    const entry = {
      shown: false,
      forAnyone: false,
      about: '',
      place: '',
      link: '',
      showEmail: false,
      interestIds: [],
    };
    expect((await mineNow(account)).directory?.updatedAt).toBeNull();
    await answer(send('PUT', `/${memberId}/directory`, entry, account));
    await expectChecksItsCopy<MyMembership>({
      read: () => mineNow(account),
      at: ({ directory }) => directory?.updatedAt,
      save: (openedAt, turn) =>
        save(`/${memberId}/directory`)({ ...entry, place: `Town ${String(turn)}` }, openedAt),
    });
    // Somebody else's reads as missing, and never as changed.
    const stranger = await joined('Alonso');
    const old = new Date(0).toISOString();
    for (const [path, body] of [
      [`/${memberId}/directory`, entry],
      [`/development/goals/${begun.plan?.goals[0]?.id ?? ''}`, goal('Not mine')],
      [`/development/activities/${begun.activities[0]?.id ?? ''}`, logged],
    ] as const) {
      await answer(savingFrom(t, stranger.account, `${MINE}${path}`)(body, old), 404);
    }
  });
});

describe('the landing page and the figures', () => {
  it('count who belongs, what is owed and what is waiting', async () => {
    const before = await get<Overview>('/overview');
    const over = await aMember({ joinedOn: day(-420), startsOn: day(-420), endsOn: day(-55) });
    const soon = await aMember({ startsOn: day(-345), endsOn: day(20) });
    await answer(
      send('POST', '/charges', {
        memberIds: [soon.id],
        words: 'Badge',
        amountMinor: 700,
        dueOn: day(-1),
      }),
      201,
    );
    const { account, memberId } = await joined('Titania');
    for (const charge of await chargesOf(memberId)) {
      await answer(pay(charge.id, charge.amountMinor), 201);
    }
    await answer(send('POST', `/${memberId}/leaving`, { reasonId: item('Cost') }, account));
    const after = await get<Overview>('/overview');
    expect(after.now.members).toBe(before.now.members + 2);
    expect(after.now.owedMinor).toBe(before.now.owedMinor + 700);
    expect(after.waiting).toMatchObject({
      over: before.waiting.over + 1,
      renewals: before.waiting.renewals + 1,
      overdue: before.waiting.overdue + 1,
    });
    expect(
      (await answer<MemberPage>(send('POST', '/members/search', { standing: 'over' }))).items.map(
        ({ id }) => id,
      ),
    ).toContain(over.id);

    const figures = await get<Figures>('/figures');
    expect(figures.months).toHaveLength(12);
    const month = figures.months.at(-1);
    // Someone whose term ran out does not count as a member on the last day.
    expect(month?.members).toBeGreaterThan(0);
    expect(month?.members).toBeLessThan(after.now.members);
    expect(month?.joined).toBeGreaterThan(0);
    expect(month?.left).toBeGreaterThan(0);
    expect(month?.paidMinor).toBeGreaterThan(0);
    expect(figures.reasons.map(({ reason }) => reason)).toContain('Cost');
    expect(figures.ended).toBeGreaterThan(0);
    const students = await get<Figures>(`/figures?grade=${grade('Student member')}`);
    expect(students.months.at(-1)?.members).toBeLessThan(month?.members ?? 0);
    expect(students.development).toEqual({ withTarget: 0, met: 0 });
  });
});

describe('the person or organisation behind it', () => {
  it('is erased with what they wrote, while the money stays', async () => {
    const lear = await aMember({ note: 'Lear rang about the fee.' }, 'Lear');
    const [memberId, party] = [lear.id, lear.party.id];
    await answer(
      send('POST', '/charges', {
        memberIds: [memberId],
        words: 'Badge',
        amountMinor: 700,
        dueOn: today,
      }),
      201,
    );
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    await answer(send('POST', `/events/${event.id}/bookings`, { memberId, personId: null }));
    const request = await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, manager.membershipId, party),
    );
    // The platform erases the shared record first, then asks each tool.
    expect(await erase(t.tenantA, party, request)).toHaveProperty('row');
    const counts = await asWorker((tx) =>
      membershipErasure({ events: sharedEvents }).erase(tx, [
        { partyId: party, givenName: null, familyName: null, email: null, accountId: null },
      ]),
    );
    expect(counts).toMatchObject({ 'membership.member': 1 });
    const after = await get<Belongs>(`/members/${memberId}`);
    expect(JSON.stringify(after)).not.toContain('Lear');
    expect(after).toMatchObject({ status: 'left', party: { name: null, current: false } });
    expect(await chargesOf(memberId)).not.toEqual([]);
    expect((await get<MemberEvent>(`/events/${event.id}`)).booked).toBe(0);
  });

  it('gives up the place an erased contact had at an event to come', async () => {
    const personId = await aPerson(t.tenantA, 'Oswald');
    const works = await aMember({
      kind: 'organisation',
      partyId: await anOrganisation(personId),
      gradeId: grade('Organisation'),
      contactIds: [personId],
    });
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    await answer(send('POST', `/events/${event.id}/bookings`, { memberId: works.id, personId }));
    expect((await get<MemberEvent>(`/events/${event.id}`)).booked).toBe(1);
    const request = await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, manager.membershipId, personId),
    );
    expect(await erase(t.tenantA, personId, request)).toHaveProperty('row');
    const counts = await asWorker((tx) =>
      membershipErasure({ events: sharedEvents }).erase(tx, [
        { partyId: personId, givenName: null, familyName: null, email: null, accountId: null },
      ]),
    );
    expect(counts).toMatchObject({ 'membership.member': 0, 'membership.booking': 1 });
    expect((await get<MemberEvent>(`/events/${event.id}`)).booked).toBe(0);
  });

  it('is merged, handed over whole in a subject access request, and named nowhere in the warehouse', async () => {
    const loser = await aMember(
      { startsOn: day(-400), endsOn: day(-101), note: 'Cordelia asked for large print.' },
      'Cordelia',
    );
    const keeps = await aMember({}, 'Regan');
    const [loserId, survivorId] = [loser.party.id, keeps.party.id];
    const merge = (tenant: TestTenant) =>
      withTenant(asApi, trustedTenantId(tenant.id), (tx) =>
        repoints.repoint(tx, { loserId, survivorId, kind: 'person' }),
      );
    expect(await merge(t.tenantB)).toEqual({ ok: true, rows: [] });
    const joined = await merge(t.tenantA);
    expect(joined.ok).toBe(true);
    const about = await answer<PartyMembership>(
      send('POST', '/parties/search', { kind: 'person', partyId: survivorId }),
    );
    expect(about.members).toHaveLength(1);
    // Two memberships made into one cannot be told apart again.
    const undo = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      repoints.restore(tx, {
        loserId,
        survivorId,
        kind: 'person',
        rows: joined.ok ? joined.rows : [],
      }),
    );
    expect(undo).toEqual({ ok: false, conflict: 'module_refused' });

    const data = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      collectModuleData(tx, [membershipSubjectData], [survivorId]),
    );
    const text = JSON.stringify(data);
    expect(text).toContain('Cordelia asked for large print.');
    expect(text).toContain('membership.member.note');

    await withTenant(asApi, trustedTenantId(t.tenantA.id), async (tx) => {
      const tenant = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };
      for (const [name, read] of Object.entries(membershipWarehouse.tables)) {
        const rows = JSON.stringify(await read(tx, tenant));
        expect(rows, name).not.toBe('[]');
        expect(rows, name).not.toMatch(/Cordelia|STMT 12|truss/);
      }
    });
  });

  it('names each booking once when two members are merged and one has booked an event', async () => {
    const [loser, keeps] = [await aMember({}, 'Curan'), await aMember({}, 'Oswin')];
    const event = await answer<MemberEvent>(send('POST', '/events', eventInput()), 201);
    await answer(
      send('POST', `/events/${event.id}/bookings`, { memberId: loser.id, personId: null }),
    );
    const merged = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      repoints.repoint(tx, {
        loserId: loser.party.id,
        survivorId: keeps.party.id,
        kind: 'person',
      }),
    );
    // The merge keeps one line for each row, so a row named twice fails the whole merge.
    const named = (merged.ok ? merged.rows : []).map(({ table, rowId }) => `${table}:${rowId}`);
    expect(named.filter((row) => row.startsWith('membership.booking:'))).toHaveLength(1);
    expect(new Set(named).size).toBe(named.length);
    expect(
      await rowsOf(
        t.tenantA,
        'SELECT person_id, member_id FROM membership.booking WHERE event_id = $1',
        [event.id],
      ),
    ).toEqual([{ person_id: keeps.party.id, member_id: keeps.id }]);
  });

  it.each([
    { paid: 'neither', stays: 'keeps' },
    { paid: 'loser', stays: 'loser' },
    { paid: 'keeps', stays: 'keeps' },
  ] as const)(
    'keeps one place at an event to come when both had one and $paid had paid (#1223)',
    async ({ paid, stays }) => {
      const members = { loser: await aMember({}, 'Curan'), keeps: await aMember({}, 'Oswin') };
      const event = await answer<MemberEvent>(
        send('POST', '/events', eventInput({ prices: [] })),
        201,
      );
      const book = (memberId: string, status = 200) =>
        answer(send('POST', `/events/${event.id}/bookings`, { memberId, personId: null }), status);
      await book(members.loser.id);
      await book(members.keeps.id);
      const asked = async (memberId: string) => {
        const [row] = await rowsOf<{ charge_id: string }>(
          t.tenantA,
          'SELECT charge_id FROM membership.booking WHERE event_id = $1 AND member_id = $2',
          [event.id, memberId],
        );
        return row?.charge_id ?? '';
      };
      const charges = {
        loser: await asked(members.loser.id),
        keeps: await asked(members.keeps.id),
      };
      if (paid !== 'neither') await answer(pay(charges[paid], 1500), 201);
      const merged = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
        repoints.repoint(tx, {
          loserId: members.loser.party.id,
          survivorId: members.keeps.party.id,
          kind: 'person',
        }),
      );
      const spare = charges[stays === 'keeps' ? 'loser' : 'keeps'];
      expect(merged.ok ? merged.rows : []).toEqual(
        expect.arrayContaining([
          {
            table: 'membership.booking',
            rowId: expect.any(String) as string,
            change: 'link_ended',
          },
          { table: 'membership.charge', rowId: spare, change: 'link_ended' },
        ]),
      );
      expect(
        await rowsOf(
          t.tenantA,
          `SELECT person_id, member_id, charge_id FROM membership.booking
            WHERE event_id = $1 AND status = 'booked'`,
          [event.id],
        ),
      ).toEqual([
        {
          person_id: members.keeps.party.id,
          member_id: members.keeps.id,
          charge_id: charges[stays],
        },
      ]);
      expect(
        await rowsOf(
          t.tenantA,
          'SELECT id, status FROM membership.charge WHERE id = ANY($1) ORDER BY id = $2',
          [Object.values(charges), spare],
        ),
      ).toEqual([
        { id: charges[stays], status: paid === 'neither' ? 'open' : 'paid' },
        { id: spare, status: 'cancelled' },
      ]);
      // The place given back is free, and nobody can be booked twice after it.
      expect(await get<MemberEvent>(`/events/${event.id}`)).toMatchObject({ taken: 1 });
      await book(members.keeps.id, 409);
    },
  );

  it('is given back when a merge with somebody who was never a member is undone', async () => {
    const member = await aMember({}, 'Viola');
    const parties = {
      loserId: member.party.id,
      survivorId: (await anAccount('Sebastian')).personId,
      kind: 'person' as const,
    };
    const holder = async (partyId: string) =>
      (
        await answer<PartyMembership>(send('POST', '/parties/search', { kind: 'person', partyId }))
      ).members.map(({ id }) => id);
    const merged = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      repoints.repoint(tx, parties),
    );
    const rows = merged.ok ? merged.rows : [];
    expect(rows.map(({ table }) => table)).toContain('membership.member');
    expect(await holder(parties.survivorId)).toEqual([member.id]);
    const undo = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      repoints.restore(tx, { ...parties, rows }),
    );
    expect(undo).toEqual({ ok: true, rows });
    expect(await holder(parties.loserId)).toEqual([member.id]);
    expect(await holder(parties.survivorId)).toEqual([]);
  });

  it('keeps someone a member when two records with terms over the same days are merged', async () => {
    const loser = await aMember(
      { joinedOn: day(-700), startsOn: day(-700), endsOn: day(-336) },
      'Edgar',
    );
    const term = (memberId: string, from: number, to: number) =>
      rowsOf(
        t.tenantA,
        `INSERT INTO membership.term
           (tenant_id, member_id, grade_id, starts_on, ends_on, created_by, updated_by)
         SELECT tenant_id, id, grade_id, $2, $3, created_by, created_by
           FROM membership.member WHERE id = $1`,
        [memberId, day(from), day(to)],
      );
    await term(loser.id, -335, 29);
    const account = await anAccount('Edmund');
    const keeps = await aMember({
      partyId: account.personId,
      joinedOn: day(-690),
      startsOn: day(-690),
      endsOn: day(-326),
    });
    await answer(send('POST', '/members/lapses', { memberIds: [keeps.id] }));
    await answer(applies(account));
    await answer(
      send('POST', '/applications', {
        kind: 'person',
        partyId: loser.party.id,
        gradeId: grade('Student member'),
        message: '',
        contactIds: [],
      }),
      201,
    );
    const merged = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      repoints.repoint(tx, {
        loserId: loser.party.id,
        survivorId: account.personId,
        kind: 'person',
      }),
    );
    expect(merged.ok).toBe(true);
    // One of the two applications was withdrawn, and the merge says which.
    expect(merged.ok ? merged.rows : []).toContainEqual({
      table: 'membership.application',
      rowId: expect.any(String) as string,
      change: 'link_ended',
    });
    const kept = await get<Belongs>(`/members/${keeps.id}`);
    expect(kept).toMatchObject({ status: 'member', standing: 'current', endsOn: day(29) });
    // The days both had stay where they were, and the rest follow on.
    expect(kept.terms.map(({ startsOn, endsOn }) => [startsOn, endsOn])).toEqual(
      expect.arrayContaining([
        [day(-690), day(-326)],
        [day(-325), day(29)],
      ]),
    );
    expect((await mineNow(account)).id).toBe(keeps.id);
    expect(
      await rowsOf(
        t.tenantA,
        `SELECT m.status, m.joined_on, (SELECT count(*)::int FROM membership.term x WHERE x.member_id = m.id) AS terms,
                (SELECT count(*)::int FROM membership.application a
                  WHERE a.member_id IN ($1, $2) AND a.status = 'waiting') AS open
           FROM membership.member m WHERE m.id = $1`,
        [loser.id, keeps.id],
      ),
    ).toEqual([{ status: 'left', joined_on: null, terms: 1, open: 1 }]);
  });
});
