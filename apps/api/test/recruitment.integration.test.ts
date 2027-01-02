// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recruitment's routes through the whole API against the test database, as
// app_api: the module switch, the policy, row-level security, the approval
// service with the shipped vacancy workflow, uploads and the audit log, for
// two organisations. The database keeps its own clock, so days are counted from
// today. The
// worker's jobs run as app_worker with a recorder for a mail server, and
// every name and address is invented.

import { randomBytes, randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import type { FormResponse, ResponseExport } from '@pixel-scientists/forms/contracts';
import { todayIn } from '@pixel-scientists/domain/platform';
import {
  formatSalary,
  peopleRefusals,
  shortOfScores,
  suggestedSettings,
  type Candidate,
  type CandidatePage,
  type CandidateQuery,
  type EqualityAnswer,
  type EqualityQuestions,
  type Figures,
  type JobApplyState,
  type MyApplication,
  type MyApplications,
  type MyScoringList,
  type Overview,
  type PersonRecruitment,
  type PublicJobList,
  type ScoreBoard,
  type ScoringPage,
  type Settings,
  type SlotList,
  type Vacancy,
  type VacancyChoices,
  type VacancyPage,
} from '@pixel-scientists/people/contracts';
import {
  clearDueCandidates,
  peopleErasure,
  peopleRepoint,
  peopleSubjectData,
  peopleWarehouse,
  recruitmentMonitoringCounts,
  recruitmentMonitoringYears,
  sendCandidateNotice,
} from '@pixel-scientists/people/server';
import { privacyHold } from '@pixel-scientists/privacy/server';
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
import { holdRow } from '../../../packages/db/test/privacy/fixtures.ts';
import type { Email } from '../src/email/sender.ts';
import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
import { collectModuleData } from '../src/platform/subject-access/registry.ts';
import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused, sending } from './older-copy.ts';
import { expectRecordChanged } from './opened-at.ts';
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

const BASE = '/console/recruitment';
const MINE = '/portal/recruitment';
const DAY = 86_400_000;
const NOW = new Date();
/** The time some days from now, and the day it falls on in an organisation on London time. */
const at = (days: number): string => new Date(NOW.getTime() + days * DAY).toISOString();
const day = (days: number): string => todayIn('Europe/London', new Date(at(days)));

const PDF = Buffer.from('%PDF-1.7\nA synthetic document.\n%%EOF\n');

type Signed = Member & { readonly token: Buffer };

let t: ProgrammeApi;
let recruiter: Signed;
let approver: Signed;
let ann: Signed;
let ben: Signed;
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
  role: string,
  given?: string,
  ...more: readonly string[]
): Promise<Signed> => {
  const actor = await addActor(tenant, [role, ...more]);
  if (given !== undefined) {
    await asMigratorIn(tenant.id, (client) =>
      addPerson(client, tenant, {
        user_id: actor.userId,
        given_name: given,
        family_name: 'Panellist',
      }),
    );
  }
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const send = (
  method: Method,
  path: string,
  body?: unknown,
  member: Member = recruiter,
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

const search = (body: CandidateQuery, member?: Member) =>
  answer<CandidatePage>(send('POST', '/candidates/search', body, member));

const refused = async (
  response: ReturnType<typeof send>,
  code: keyof typeof peopleRefusals,
  /** 400 for a field that can be put right on the form it came from. */
  status: 400 | 409 = 409,
): Promise<void> => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(peopleRefusals[code]);
};

const stage = (name: string) => {
  const found = settings.stages.find((item) => item.name === name);
  if (found === undefined) throw new Error(`No stage called ${name}.`);
  return found.id;
};
const item = (name: string) => {
  const found = settings.lists.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`No list item called ${name}.`);
  return found.id;
};

const vacancyBody = (change: object = {}) => ({
  title: `Community organiser ${randomUUID().slice(0, 8)}`,
  reference: 'CO-1',
  summary: 'Bring neighbours together.',
  description: 'You will run three events a year.',
  place: 'The old library',
  hours: '21 hours a week',
  contractId: item('Fixed term'),
  salaryFromMinor: 2_800_000,
  salaryToMinor: 3_100_000,
  salaryPer: 'year',
  salaryNote: '',
  posts: 1,
  businessCase: 'The last organiser left in September.',
  closesAt: at(14),
  formId: null,
  leadId: recruiter.membershipId,
  documents: [],
  ...change,
});

const criterion = (name: string, change: object = {}) => ({
  id: null,
  name,
  guidance: '',
  essential: true,
  atSift: true,
  atInterview: false,
  weight: 1,
  ...change,
});

const selection = (change: object = {}) => ({
  blind: true,
  scorersNeeded: 2,
  refereesWanted: 0,
  hiddenFields: [],
  criteria: [
    criterion('Has organised events', { weight: 3 }),
    criterion('Listens well', { atInterview: true }),
  ],
  panel: [ann, ben].map(({ membershipId }) => ({ membershipId, sifts: true, interviews: true })),
  ...change,
});

/** Drafted, set up with a panel, approved by a second person and advertised. */
const anOpenJob = async (change: object = {}, chosen: object = {}): Promise<Vacancy> => {
  const { id } = await answer<Vacancy>(send('POST', '/vacancies', vacancyBody(change)), 201);
  await answer(send('PUT', `/vacancies/${id}/selection`, selection(chosen)));
  await answer(send('POST', `/vacancies/${id}/approval`));
  await answer(send('POST', `/vacancies/${id}/decision`, { outcome: 'approve' }, approver));
  return answer<Vacancy>(
    send('POST', `/vacancies/${id}/status`, { status: 'open', goAhead: false }),
  );
};

const aPerson = (tenant: TestTenant, given = 'Synthetic', family = 'Candidate') =>
  asMigratorIn(tenant.id, (client) =>
    addPerson(client, tenant, { given_name: given, family_name: family }),
  );

/** Someone added by staff. */
const aCandidate = async (vacancy: Vacancy, given = 'Synthetic', family = 'Candidate') =>
  answer<Candidate>(
    send('POST', '/candidates', {
      vacancyId: vacancy.id,
      personId: await aPerson(t.tenantA, given, family),
      heardId: null,
      message: 'I ran the summer fair.',
    }),
    201,
  );

/** A portal account in tenant A with its own address and a person who has a name. */
const anAccount = async (given = 'Portal'): Promise<Member & { personId: string }> => {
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

const applies = (vacancy: Vacancy, member: Member, message = 'I ran the summer fair.') =>
  answer<MyApplication>(
    send('POST', `/jobs/${vacancy.id}/application`, { message, heardId: null }, member),
  );

const move = (candidateIds: readonly string[], to: string, change: object = {}) =>
  send('POST', '/candidates/moves', {
    candidateIds,
    stageId: stage(to),
    reasonId: null,
    note: '',
    tell: false,
    goAhead: false,
    ...change,
  });

const scores = (page: ScoringPage, score: number, change: object = {}) => ({
  scores: page.criteria.map(({ id }) => ({ criterionId: id, score, note: '' })),
  comment: '',
  send: true,
  ...change,
});

/** A member scores a candidate at a step, every criterion the same. */
const score = async (candidateId: string, member: Member, value: number, step = 'sift') => {
  const path = `/scoring/${candidateId}?step=${step}`;
  const page = await get<ScoringPage>(path, member);
  return answer<ScoringPage>(send('PUT', path, scores(page, value), member));
};

const close = (vacancy: Vacancy) =>
  answer<Vacancy>(
    send('POST', `/vacancies/${vacancy.id}/status`, { status: 'closed', goAhead: false }),
  );

const asWorker = <T>(work: Parameters<typeof withTenant<unknown, T>>[2]) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), work);

beforeAll(async () => {
  t = await startProgrammeApi(
    '41491',
    undefined,
    createFileService(loadFileSettings(process.env)),
    (database) => ({ database }),
  );
  await Promise.all([t.tenantA, t.tenantB].map((tenant) => switchModule(tenant, 'people')));
  recruiter = await signedMember(t.tenantA, 'recruiter', 'Rhea');
  approver = await signedMember(t.tenantA, 'tenant_admin', 'Ada');
  ann = await signedMember(t.tenantA, 'reviewer', 'Ann');
  ben = await signedMember(t.tenantA, 'reviewer', 'Ben');
  settings = await answer<Settings>(send('POST', '/settings'));
}, 60_000);

afterAll(async () => {
  await rowsOf(t.tenantA, "DELETE FROM pgboss.job WHERE name LIKE 'people.%'");
  await asApi.destroy();
  await worker.destroy();
  await t.close();
});

describe('setting recruitment up', () => {
  it('shows what Fairfold suggests first, and needs it set up before a vacancy is written', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'recruiter');
    await switchModule(tenant, 'people');
    const before = await get<Settings>('/settings', own);
    expect(before.setUp).toBe(false);
    expect(before.stages.map(({ name }) => name)).toEqual(
      suggestedSettings.stages.map(({ name }) => name),
    );
    await refused(
      send('POST', '/vacancies', vacancyBody({ contractId: null, leadId: null }), own),
      'notSetUp',
    );
    expect((await get<Overview>('/overview', own)).setUp).toBe(false);
    expect((await answer<Settings>(send('POST', '/settings', undefined, own))).setUp).toBe(true);
    await refused(send('POST', '/settings', undefined, own), 'alreadySetUp');
    const versions = await rowsOf(
      tenant,
      "SELECT 1 FROM app.config_version WHERE entity_type LIKE 'people.%'",
    );
    expect(versions.length).toBeGreaterThan(0);
  });

  it('refuses to take out a stage candidates are at', async () => {
    const vacancy = await anOpenJob();
    await aCandidate(vacancy);
    const now = await get<Settings>('/settings');
    const input = {
      rules: now.rules,
      stages: [
        { id: null, name: 'First look', kind: 'sift', portalWords: '' },
        ...now.stages
          .filter(({ kind }) => kind !== 'sift')
          .map(({ id, name, kind, portalWords }) => ({ id, name, kind, portalWords })),
      ],
      lists: now.lists,
    };
    await refused(send('PUT', '/settings', input), 'stageInUse');
  });
});

describe('who may use it', () => {
  it('lets only the roles that hold each permission in, and no one while the tool is off', async () => {
    const off = await createTestTenant();
    const own = await signedMember(off, 'recruiter');
    expect((await send('GET', '/overview', undefined, own)).statusCode).toBe(404);

    // A panel member scores and reads nothing else of the tool.
    for (const path of ['/overview', '/vacancies', '/interviews', '/settings', '/figures']) {
      expect((await send('GET', path, undefined, ann)).statusCode, path).toBe(403);
    }
    expect((await send('POST', '/candidates/search', {}, ann)).statusCode).toBe(403);
    expect((await get<MyScoringList>('/scoring', ann)).scoring).toBeInstanceOf(Array);

    // Whoever writes a vacancy cannot approve one, and approving needs a recent sign-in.
    const { id } = await answer<Vacancy>(send('POST', '/vacancies', vacancyBody()), 201);
    await answer(send('POST', `/vacancies/${id}/approval`));
    const decision = `/vacancies/${id}/decision`;
    expect((await send('POST', decision, { outcome: 'approve' })).statusCode).toBe(403);
    expect((await send('POST', decision, { outcome: 'approve' }, approver, null)).statusCode).toBe(
      403,
    );
  });

  it('answers another organisation as if nothing were there', async () => {
    const other = await signedMember(t.tenantB, 'recruiter');
    await answer(send('POST', '/settings', undefined, other));
    const vacancy = await anOpenJob();
    const candidate = await aCandidate(vacancy);
    for (const path of [
      `/vacancies/${vacancy.id}`,
      `/vacancies/${vacancy.id}/history`,
      `/vacancies/${vacancy.id}/scores?step=sift`,
      `/candidates/${candidate.id}`,
      `/candidates/${candidate.id}/history`,
      `/scoring/${candidate.id}?step=sift`,
    ]) {
      expectLooksMissing(
        await send('GET', path, undefined, other),
        await send(
          'GET',
          path.replace(vacancy.id, randomUUID()).replace(candidate.id, randomUUID()),
          undefined,
          other,
        ),
      );
    }
    expect((await search({}, other)).total).toBe(0);
    expect((await get<VacancyPage>('/vacancies', other)).total).toBe(0);
    expect((await search({ vacancy: vacancy.id }, other)).items).toEqual([]);
  });
});

describe('a vacancy', () => {
  it('is approved by a second person before it is advertised, and shows on the public page', async () => {
    const draft = await answer<Vacancy>(send('POST', '/vacancies', vacancyBody()), 201);
    const path = `/vacancies/${draft.id}`;
    const open = () => send('POST', `${path}/status`, { status: 'open', goAhead: false });
    await refused(open(), 'needsApproval');
    await answer(send('PUT', `${path}/selection`, selection()));
    const asked = await answer<Vacancy>(send('POST', `${path}/approval`));
    expect(asked).toMatchObject({
      status: 'asked',
      approval: { standing: 'pending', mine: true, askedBy: 'Rhea Panellist' },
    });
    await refused(send('PUT', path, vacancyBody()), 'beingApproved');
    const approved = await answer<Vacancy>(
      send('POST', `${path}/decision`, { outcome: 'approve' }, approver),
    );
    expect(approved.status).toBe('approved');

    // A bigger salary is a different ask.
    const again = await answer<Vacancy>(
      send('PUT', path, vacancyBody({ title: draft.title, salaryToMinor: 4_000_000 })),
    );
    expect(again.status).toBe('draft');
    const { events: seen } = await get<{
      events: { changes: Record<string, { before?: unknown; after?: unknown }> }[];
    }>(`${path}/history`);
    const pay = seen.flatMap(({ changes }) => changes['people.vacancy.salary_from_minor'] ?? []);
    const { salaryFromMinor, salaryToMinor, salaryPer, currency } = draft;
    const paid = { salaryFromMinor, salaryPer, currency };
    expect(pay).toEqual([
      {
        before: formatSalary({ ...paid, salaryToMinor }),
        after: formatSalary({ ...paid, salaryToMinor: 4_000_000 }),
      },
    ]);
    await answer(send('POST', `${path}/approval`));
    await answer(send('POST', `${path}/decision`, { outcome: 'approve' }, approver));
    expect((await answer<Vacancy>(open())).status).toBe('open');

    const list = await answer<PublicJobList>(
      t.send(undefined, 'GET', `/public/tenants/${t.tenantA.slug}/jobs`),
    );
    const advert = list.jobs.find((entry) => entry.id === draft.id);
    expect(advert).toMatchObject({
      title: draft.title,
      contract: 'Fixed term',
      salaryToMinor: 4_000_000,
      essential: ['Has organised events', 'Listens well'],
    });
    // Why it is needed, who runs it and who scores stay inside.
    expect(JSON.stringify(advert)).not.toContain('September');
    expect(JSON.stringify(advert)).not.toContain('Panellist');

    // How it was approved and what the panel is shown are fixed from here.
    await refused(send('PUT', `${path}/selection`, selection({ blind: false })), 'advertised');
    await refused(send('PUT', path, vacancyBody({ posts: 4 })), 'advertised');
    for (const action of ['people.vacancy.approved', 'people.vacancy.opened']) {
      expect((await events(t.tenantA, action)).map((event) => event.entity_id)).toContain(draft.id);
    }
  });

  it('goes back to a draft when it is refused or taken back, and is copied once it is over', async () => {
    const { id } = await answer<Vacancy>(send('POST', '/vacancies', vacancyBody()), 201);
    const path = `/vacancies/${id}`;
    await answer(send('PUT', `${path}/selection`, selection()));
    await answer(send('POST', `${path}/approval`));
    expect((await answer<Vacancy>(send('DELETE', `${path}/approval`))).status).toBe('draft');
    await answer(send('POST', `${path}/approval`));
    const no = await answer<Vacancy>(
      send('POST', `${path}/decision`, { outcome: 'reject' }, approver),
    );
    expect(no).toMatchObject({ status: 'draft', approval: { standing: 'rejected' } });
    await answer(send('POST', `${path}/status`, { status: 'cancelled', goAhead: false }));
    await refused(send('PUT', path, vacancyBody()), 'vacancyCancelled');
    const copy = await answer<Vacancy>(send('POST', `${path}/copies`), 201);
    expect(copy).toMatchObject({ status: 'draft', approval: null, applied: 0 });
    expect(copy.criteria.map(({ name }) => name)).toEqual(['Has organised events', 'Listens well']);
    expect(copy.panel).toHaveLength(2);
    expect((await send('DELETE', `/vacancies/${copy.id}`)).statusCode).toBe(204);
    expect((await send('GET', `/vacancies/${copy.id}`)).statusCode).toBe(404);
  });

  it('takes no selection or questions from a copy somebody has changed since (ADR 0089)', async () => {
    const { id } = await answer<Vacancy>(send('POST', '/vacancies', vacancyBody()), 201);
    const url = `${BASE}/vacancies/${id}`;
    const chosen = { criteria: [], panel: [] };
    await expectOlderCopyRefused<Vacancy>(sending(t, recruiter), {
      url: `${url}/selection`,
      read: url,
      bodies: [selection(chosen), selection({ ...chosen, scorersNeeded: 3 })],
    });

    const asks = (...questions: string[]) => ({
      questions: questions.map((words) => ({ id: null, words, listenFor: '', criterionId: null })),
    });
    const saves = {
      url: `${url}/questions`,
      read: url,
      timeOf: (read: Vacancy) => read.questionsUpdatedAt,
    };
    // The first questions of all, and the last one taken out, are changes like any other.
    await expectOlderCopyRefused<Vacancy>(sending(t, recruiter), {
      ...saves,
      bodies: [asks('Why us?'), asks('Why now?', 'Why us?')],
    });
    await expectOlderCopyRefused<Vacancy>(sending(t, recruiter), {
      ...saves,
      bodies: [asks(), asks('Why you?')],
    });
    // Changing the questions is no reason to refuse the advert, nor the other way round.
    const before = await get<Vacancy>(`/vacancies/${id}`);
    await answer(send('PUT', `/vacancies/${id}`, vacancyBody({ place: 'Leeds' })));
    const after = await get<Vacancy>(`/vacancies/${id}`);
    expect(after.questionsUpdatedAt).toBe(before.questionsUpdatedAt);
    await answer(send('PUT', `/vacancies/${id}/questions`, asks('Why not?')));
    expect((await get<Vacancy>(`/vacancies/${id}`)).updatedAt).toBe(after.updatedAt);
  });

  it('offers only what it can use, and refuses the rest by field', async () => {
    const choices = await get<VacancyChoices>('/vacancy-choices');
    expect(choices.scorers.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Ann Panellist', 'Ben Panellist']),
    );
    await refused(
      send('POST', '/vacancies', vacancyBody({ contractId: item('CV') })),
      'itemGone',
      400,
    );
    await refused(send('POST', '/vacancies', vacancyBody({ formId: randomUUID() })), 'noForm', 400);
    await refused(
      send('POST', '/vacancies', vacancyBody({ leadId: ann.membershipId })),
      'noMember',
      400,
    );
    const upside = await send('POST', '/vacancies', vacancyBody({ salaryToMinor: 1 }));
    expect(upside.statusCode).toBe(400);
  });
});

describe('naming referees on the portal', () => {
  const named = (change: object = {}) => ({
    name: 'Rowan Referee',
    email: `referee-${randomUUID()}@example.org`,
    capacity: 'My last manager',
    askFirst: false,
    ...change,
  });
  type References = {
    references: { id: string }[];
    named: { id: string; name: string; askFirst: boolean }[];
    sameName: string[];
  };

  it('asks for as many as the job wants, emails nobody, and shows staff who they are', async () => {
    const vacancy = await anOpenJob({}, { blind: false, refereesWanted: 2 });
    const applicant = await anAccount();
    expect(await get<JobApplyState>(`/jobs/${vacancy.id}/application`, applicant)).toMatchObject({
      refereesWanted: 2,
    });
    const mine = await applies(vacancy, applicant);
    expect(mine).toMatchObject({ toDo: ['referees'], refereesWanted: 2, referees: [] });
    const path = `/applications/${mine.id}/referees`;
    const name = (change?: object, member: Member = applicant) =>
      send('POST', path, named(change), member);

    const one = await answer<MyApplication>(
      name({ email: 'Rowan.Referee@Example.org', askFirst: true }),
    );
    expect(one.referees).toMatchObject([
      { name: 'Rowan Referee', email: 'rowan.referee@example.org', askFirst: true, asked: false },
    ]);
    expect(one.toDo).toEqual(['referees']);
    await refused(name({ email: 'rowan.referee@example.org' }), 'refereeNamed', 400);
    await refused(name({ email: applicant.email?.toUpperCase() ?? '' }), 'refereeSelf', 400);
    expect((await name({ capacity: ' ' })).statusCode).toBe(400);
    const two = await answer<MyApplication>(name({ name: 'Second Referee' }));
    expect(two.toDo).toEqual([]);
    await refused(name(), 'refereesEnough');

    // Somebody else on the portal finds nothing to add to or take from.
    const other = await anAccount();
    expect((await name({}, other)).statusCode).toBe(404);
    const [first, second] = two.referees;
    expect((await send('DELETE', `${path}/${first?.id ?? ''}`, undefined, other)).statusCode).toBe(
      404,
    );

    const list = `/candidates/${mine.id}/references`;
    expect((await get<References>(list)).named.map((referee) => referee.name)).toEqual([
      'Rowan Referee',
      'Second Referee',
    ]);

    // Another address does not hide that a referee has the candidate's own name.
    expect((await get<References>(list)).sameName).toEqual([]);
    const renamed = (name: string) =>
      rowsOf(t.tenantA, 'UPDATE people.named_referee SET name = $2 WHERE id = $1', [
        second?.id ?? '',
        name,
      ]);
    await renamed('PORTAL Applicant, my manager');
    expect((await get<References>(list)).sameName).toEqual(['PORTAL Applicant, my manager']);
    await renamed('Second Referee');

    // Once a reference is asked for, that one is no longer waiting and cannot be taken out.
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'people.reference', {
        tenant_id: t.tenantA.id,
        candidate_id: mine.id,
        name: 'Rowan Referee',
        email: 'Rowan.Referee@example.org',
        // A new one each run: the column is unique, and a test database is used more than once.
        token_hash: randomBytes(32),
        created_by: recruiter.membershipId,
        updated_by: recruiter.membershipId,
      }),
    );
    expect((await get<References>(list)).named.map(({ id }) => id)).toEqual([second?.id]);
    await refused(
      send('DELETE', `${path}/${first?.id ?? ''}`, undefined, applicant),
      'refereeAsked',
    );
    const left = await answer<MyApplication>(
      send('DELETE', `${path}/${second?.id ?? ''}`, undefined, applicant),
    );
    expect(left.referees).toMatchObject([{ id: first?.id, asked: true }]);
    expect(left.toDo).toEqual(['referees']);
    // Taking the reference out takes out the name the candidate gave with it.
    const { references } = await get<References>(list);
    const emptied = await answer<References>(send('DELETE', `${list}/${references[0]?.id ?? ''}`));
    expect(emptied).toMatchObject({ references: [], named: [] });
    // The history still says that each was there and was taken out, and never who (#1211).
    const { events: seen } = await get<{ events: { action: string; entityId: string }[] }>(
      `/candidates/${mine.id}/history`,
    );
    expect(seen.map(({ action, entityId }) => [action, entityId])).toEqual(
      expect.arrayContaining([
        ['people.named_referee.added', second?.id],
        ['people.named_referee.removed', second?.id],
        ['people.named_referee.removed', first?.id],
        ['people.reference.removed', references[0]?.id],
      ]),
    );
    expect(JSON.stringify(seen)).not.toMatch(/Referee"|example\.org/);
    for (const action of ['people.named_referee.added', 'people.named_referee.removed']) {
      const logged = await events(t.tenantA, action);
      expect(logged.map((event) => event.entity_id)).toContain(second?.id);
      expect(JSON.stringify(logged)).not.toMatch(/Referee"|example\.org/);
    }
    await answer(send('POST', `/applications/${mine.id}/withdraw`, undefined, applicant));
    await refused(name(), 'ended');
  });

  it('keeps them from whoever is shortlisting without names, and asks for none by default', async () => {
    const vacancy = await anOpenJob({}, { refereesWanted: 1 });
    const applicant = await anAccount();
    const mine = await applies(vacancy, applicant);
    await answer(send('POST', `/applications/${mine.id}/referees`, named(), applicant));
    expect(
      (await send('GET', `/candidates/${mine.id}/references`, undefined, ann)).statusCode,
    ).not.toBe(200);
    const plain = await applies(await anOpenJob(), applicant);
    expect(plain).toMatchObject({ toDo: [], refereesWanted: 0 });
    await refused(
      send('POST', `/applications/${plain.id}/referees`, named(), applicant),
      'refereesEnough',
    );
  });
});

describe('applying on the portal', () => {
  it('takes a message and files once, and shows where it stands in the organisation’s words', async () => {
    const vacancy = await anOpenJob({ documents: [{ itemId: item('CV'), required: true }] });
    const applicant = await anAccount();
    const state = await get<JobApplyState>(`/jobs/${vacancy.id}/application`, applicant);
    expect(state).toMatchObject({ applicationId: null, blind: true, formId: null });
    await refused(
      send('POST', `/jobs/${vacancy.id}/application`, { message: '', heardId: null }, applicant),
      'sayMore',
      400,
    );
    const mine = await applies(vacancy, applicant);
    expect(mine).toMatchObject({
      kind: 'sift',
      standing: suggestedSettings.stages[0]?.portalWords,
      toDo: ['documents'],
      documentsOpen: true,
      canWithdraw: true,
    });
    await refused(
      send(
        'POST',
        `/jobs/${vacancy.id}/application`,
        { message: 'Again', heardId: null },
        applicant,
      ),
      'alreadyApplied',
    );

    const upload = (itemId: string, member: Member = applicant) =>
      t.upload(member, `${MINE}/applications/${mine.id}/documents/${itemId}/files`, 'cv.pdf', PDF);
    await refused(upload(item('Covering letter')), 'documentKind');
    const file = await answer<{ id: string }>(upload(item('CV')), 201);
    const after = await get<MyApplication>(`/applications/${mine.id}`, applicant);
    expect(after.toDo).toEqual([]);
    expect(after.documents.map(({ name }) => name)).toEqual(['cv.pdf']);
    // Staff can open it, and so may nobody else on the portal.
    const down = await send('GET', `/candidates/${mine.id}/files/${file.id}`);
    expect(down.statusCode).toBe(200);
    const other = await anAccount();
    expectLooksMissing(
      await send('GET', `/applications/${mine.id}`, undefined, other),
      await send('GET', `/applications/${randomUUID()}`, undefined, other),
    );
    expect(
      (await send('GET', `/applications/${mine.id}/files/${file.id}`, undefined, other)).statusCode,
    ).toBe(404);
    expect((await get<MyApplications>('/applications', other)).applications).toEqual([]);

    const gone = await answer<MyApplication>(
      send('POST', `/applications/${mine.id}/withdraw`, undefined, applicant),
    );
    expect(gone).toMatchObject({ kind: 'withdrawn', ended: true });
    expect(
      (await send('DELETE', `/applications/${mine.id}/files/${file.id}`, undefined, applicant))
        .statusCode,
    ).toBe(409);
  });

  it('says that someone has applied before, links the two once names show, and counts them once', async () => {
    const vacancy = await anOpenJob(
      {},
      {
        panel: [recruiter, ann].map(({ membershipId }) => ({
          membershipId,
          sifts: true,
          interviews: true,
        })),
      },
    );
    const applicant = await anAccount('Rosa');
    const first = await applies(vacancy, applicant);
    await answer(send('POST', `/applications/${first.id}/withdraw`, undefined, applicant));
    const again = await applies(vacancy, applicant);
    // Whoever shortlists without names is not told which number they were.
    const blind = await get<Candidate>(`/candidates/${again.id}`);
    expect(blind).toMatchObject({ hidden: true, appliedBefore: true, otherApplications: [] });
    const shown = await get<Candidate>(`/candidates/${again.id}`, approver);
    expect(shown).toMatchObject({
      hidden: false,
      appliedBefore: true,
      otherApplications: [{ id: first.id, number: shown.number - 1 }],
    });
    expect(await get<Candidate>(`/candidates/${first.id}`, approver)).toMatchObject({
      appliedBefore: false,
      otherApplications: [{ id: again.id, number: shown.number }],
    });
    await applies(vacancy, await anAccount());
    expect((await get<Vacancy>(`/vacancies/${vacancy.id}`)).applied).toBe(2);
    const figures = await get<Figures>(`/figures?vacancy=${vacancy.id}`);
    expect(figures.months.at(-1)?.applied).toBe(2);
    expect(figures.vacancies[0]?.applied).toBe(2);
    // The first application's end still counts among how far people got.
    expect(figures.reached).toContainEqual({ kind: 'withdrawn', candidates: 1 });
  });

  it('asks for the form’s answers first, and shows the panel only what it may see', async () => {
    await switchModule(t.tenantA, 'forms');
    const applicant = await anAccount('Zebedee');
    const parts = await asMigratorIn(t.tenantA.id, async (client) => {
      const form = await insertRow(
        client,
        'forms.form',
        formRow(t.tenantA, recruiter.membershipId, { respondents: 'signed_in' }),
      );
      const version = await publishVersion(client, t.tenantA, form, recruiter.membershipId);
      return { member: applicant.membershipId, form, version };
    });
    // Someone who shortlists and may also read the responses to forms, and someone who only reads.
    const sifter = await signedMember(t.tenantA, 'reviewer', 'Sefa', 'programme_manager');
    const reader = await signedMember(t.tenantA, 'programme_manager', 'Rafi');
    const panel = [ann, sifter].map(({ membershipId }) => ({
      membershipId,
      sifts: true,
      interviews: true,
    }));
    const vacancy = await anOpenJob({ formId: parts.form }, { hiddenFields: ['f_venue'], panel });
    expect(vacancy.formQuestions.find(({ id }) => id === 'f_venue')?.hidden).toBe(true);
    const path = `/jobs/${vacancy.id}/application`;
    await refused(send('POST', path, { message: '', heardId: null }, applicant), 'answerFirst');
    const responseId = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(
        client,
        'forms.response',
        responseRow(t.tenantA, { ...parts, person: applicant.personId }),
      ),
    );
    expect((await get<JobApplyState>(path, applicant)).answered).toBe(true);
    const mine = await applies(vacancy, applicant, '');

    const scoring = await get<ScoringPage>(`/scoring/${mine.id}?step=sift`, ann);
    expect(scoring.name).toBeNull();
    expect(scoring.answers?.answers).not.toHaveProperty('f_venue');
    expect(JSON.stringify(scoring)).not.toContain('Zebedee');
    expect(scoring.answers?.hidden).toBeGreaterThan(0);
    const staff = await get<Candidate>(`/candidates/${mine.id}`);
    expect(staff.answers?.answers).toHaveProperty('f_venue', 'north');
    expect(staff.person?.name).toBe('Zebedee Applicant');

    // Forms keeps the same answers, and must not tell the panel what Recruitment does not.
    const sentBy = async (member: Member) => {
      const one = `/console/form-responses/${responseId}`;
      const all = `/console/forms/${parts.form}/response-export`;
      const read = await answer<FormResponse>(t.send(member, 'GET', one));
      const file = await answer<ResponseExport>(t.send(member, 'GET', all));
      return [read.respondent, file.responses.map(({ respondent }) => respondent)];
    };
    const zebedee = { name: 'Zebedee Applicant', email: applicant.email };
    expect(await sentBy(reader)).toEqual([zebedee, [zebedee]]);
    expect(await sentBy(sifter)).toEqual([null, [null]]);

    // Whoever has applied for the job reads none of them, whatever their role.
    const rival = await signedMember(t.tenantA, 'programme_manager', 'Remi', 'recruiter');
    const [person] = await rowsOf<{ id: string }>(
      t.tenantA,
      `SELECT id FROM party.person WHERE user_id = '${rival.userId}'`,
    );
    expect(await sentBy(rival)).toEqual([zebedee, [zebedee]]);
    await answer(
      send('POST', '/candidates', {
        vacancyId: vacancy.id,
        personId: person?.id,
        heardId: null,
        message: 'I would like to.',
      }),
      201,
    );
    for (const url of [
      `/console/form-responses/${responseId}`,
      `/console/forms/${parts.form}/responses`,
      `/console/forms/${parts.form}/response-export`,
      `/console/forms/${parts.form}/answer-summary`,
    ]) {
      await refused(t.send(rival, 'GET', url), 'appliedHere');
    }
  });

  it('reads a job that is not advertised as a missing one', async () => {
    const applicant = await anAccount();
    const draft = await answer<Vacancy>(send('POST', '/vacancies', vacancyBody()), 201);
    expectLooksMissing(
      await send('GET', `/jobs/${draft.id}/application`, undefined, applicant),
      await send('GET', `/jobs/${randomUUID()}/application`, undefined, applicant),
    );
  });
});

describe('shortlisting', () => {
  it('hides who candidates are from someone who scores blind, whatever else they may do', async () => {
    const vacancy = await anOpenJob(
      {},
      {
        panel: [recruiter, ann].map(({ membershipId }) => ({
          membershipId,
          sifts: true,
          interviews: true,
        })),
      },
    );
    const family = `Quill${randomUUID().slice(0, 6)}`;
    const candidate = await aCandidate(vacancy, 'Odette', family);
    expect(candidate.person).toBeNull();
    expect(JSON.stringify(await get(`/vacancies/${vacancy.id}`))).not.toContain(family);
    expect(JSON.stringify(await search({ vacancy: vacancy.id }))).not.toContain(family);
    expect(JSON.stringify(await get('/overview'))).not.toContain(family);
    // Finding them by name would say which number they are.
    expect((await search({ words: family })).total).toBe(0);
    await refused(send('GET', `/candidates/${candidate.id}/history`), 'siftGoing');
    // Someone who is not on the panel is not kept in the dark.
    expect((await search({ words: family }, approver)).total).toBe(1);
  });

  it('still hides someone whom the caller may name in another job', async () => {
    const both = {
      panel: [recruiter, ann].map(({ membershipId }) => ({
        membershipId,
        sifts: true,
        interviews: true,
      })),
    };
    const hiding = await anOpenJob({}, both);
    const naming = await anOpenJob({}, { ...both, blind: false });
    const family = `Tarn${randomUUID().slice(0, 6)}`;
    const personId = await aPerson(t.tenantA, 'Odette', family);
    const [unnamed, named] = [
      await answer<Candidate>(
        send('POST', '/candidates', {
          vacancyId: hiding.id,
          personId,
          heardId: null,
          message: 'One',
        }),
        201,
      ),
      await answer<Candidate>(
        send('POST', '/candidates', {
          vacancyId: naming.id,
          personId,
          heardId: null,
          message: 'Two',
        }),
        201,
      ),
    ];
    const everywhere = [
      ...(await get<MyScoringList>('/scoring')).scoring.flatMap(({ candidates }) => candidates),
      ...(await search({})).items,
    ];
    const namesOf = (id: string) =>
      new Set(everywhere.flatMap((row) => (row.id === id ? [row.name] : [])));
    expect(namesOf(named.id)).toEqual(new Set([`Odette ${family}`]));
    expect(namesOf(unnamed.id)).toEqual(new Set([null]));

    // Interviewed, then put back to shortlisting: the time stays on record without a name.
    await answer(move([unnamed.id, named.id], 'Interview', { goAhead: true }));
    for (const { vacancy, id } of [
      { vacancy: hiding, id: unnamed.id },
      { vacancy: naming, id: named.id },
    ]) {
      const { slots } = await answer<SlotList>(
        send('POST', `/vacancies/${vacancy.id}/interviews`, {
          stageId: stage('Interview'),
          startsAt: '2099-11-24T09:00:00.000Z',
          minutes: 45,
          gap: 0,
          count: 1,
          place: '',
        }),
        201,
      );
      await answer(
        send('POST', `/interviews/${slots[0]?.id ?? ''}/candidate`, {
          candidateId: id,
          tell: false,
        }),
      );
    }
    await answer(move([unnamed.id], 'Shortlisting', { goAhead: true }));
    const { slots } = await get<SlotList>('/interviews');
    const inSlot = (id: string) => slots.find(({ candidate }) => candidate?.id === id)?.candidate;
    expect(inSlot(named.id)?.name).toBe(`Odette ${family}`);
    expect(inSlot(unnamed.id)).toMatchObject({ number: unnamed.number, name: null });
  });

  it('keeps each scorer’s sheet from the others until they send their own', async () => {
    const vacancy = await anOpenJob();
    const candidate = await aCandidate(vacancy);
    const path = `/scoring/${candidate.id}?step=sift`;
    const first = await score(candidate.id, ann, 4);
    expect(first).toMatchObject({ others: [], nextId: null });
    expect(first.mine.sentAt).not.toBeNull();

    const waiting = await get<ScoringPage>(path, ben);
    expect(waiting.others).toEqual([]);
    const half = scores(waiting, 2);
    await refused(
      send('PUT', path, { ...half, scores: half.scores.slice(1) }, ben),
      'scoreAll',
      400,
    );
    const sent = await answer<ScoringPage>(send('PUT', path, half, ben));
    expect(sent.others).toMatchObject([{ scorer: 'Ann Panellist', average: 4 }]);
    await refused(send('PUT', path, half, ben), 'sheetSent');

    const board = await get<ScoreBoard>(`/vacancies/${vacancy.id}/scores?step=sift`);
    expect(board.candidates[0]).toMatchObject({ average: 3 });
    const record = await get<Candidate>(`/candidates/${candidate.id}`);
    expect(record.sheets).toHaveLength(2);
    await answer(
      send('POST', `/candidates/${candidate.id}/sheets/${record.sheets[0]?.id ?? ''}/return`),
    );
    expect((await get<Candidate>(`/candidates/${candidate.id}`)).sheets).toHaveLength(1);
  });

  it('takes no scores from an older copy of the scorer’s own, whatever the others do (ADR 0089)', async () => {
    const candidate = await aCandidate(await anOpenJob());
    const path = `/scoring/${candidate.id}?step=sift`;
    const page = await get<ScoringPage>(path, ann);
    await answer(send('PUT', path, scores(page, 1), ben));
    expect((await get<ScoringPage>(path, ann)).updatedAt).toBe(page.updatedAt);
    await expectOlderCopyRefused<ScoringPage>(sending(t, ann), {
      url: `${BASE}${path}`,
      bodies: [scores(page, 2, { send: false }), scores(page, 3)],
    });
  });

  it('asks nobody for more scores than the job wants, though they may still give them', async () => {
    const vacancy = await anOpenJob({}, { scorersNeeded: 1 });
    const [one, two] = [await aCandidate(vacancy), await aCandidate(vacancy)];
    const standings = async (member: Member) =>
      (await get<MyScoringList>('/scoring', member)).scoring
        .find((list) => list.vacancy.id === vacancy.id)
        ?.candidates.map(({ standing }) => standing);
    expect(await standings(ben)).toEqual(['to_do', 'to_do']);

    await score(one.id, ann, 3);
    expect(await standings(ann)).toEqual(['sent', 'to_do']);
    expect(await standings(ben)).toEqual(['enough', 'to_do']);
    expect((await get<ScoringPage>(`/scoring/${two.id}?step=sift`, ben)).nextId).toBeNull();
    await score(one.id, ben, 2);
    expect(await standings(ben)).toEqual(['sent', 'to_do']);
  });

  it('warns about too few scores, records why someone was not taken further, and fixes scores at the end', async () => {
    const vacancy = await anOpenJob();
    const [one, two] = [await aCandidate(vacancy), await aCandidate(vacancy)];
    await refused(move([two.id], 'Not shortlisted'), 'reasonNeeded', 400);
    const reasonId = item('Did not show the essential criteria');
    await refused(move([one.id, two.id], 'Not shortlisted', { reasonId }), 'notScored', 400);
    await score(one.id, ann, 3);
    await answer(
      move([two.id], 'Not shortlisted', { reasonId, goAhead: true, note: 'No examples given.' }),
    );
    const record = await get<Candidate>(`/candidates/${two.id}`);
    expect(record.moves).toContainEqual(
      expect.objectContaining({
        to: 'Not shortlisted',
        by: 'Rhea Panellist',
        reason: 'Did not show the essential criteria',
        note: 'No examples given.',
      }),
    );

    const sift = (goAhead: boolean) => send('POST', `/vacancies/${vacancy.id}/sift`, { goAhead });
    await refused(sift(true), 'siftOpen');
    await close(vacancy);
    await refused(sift(false), 'notScored', 400);
    expect((await sift(false)).json<Problem>().errors).toEqual([
      { field: 'body.goAhead', message: shortOfScores(1, 1) },
    ]);
    expect((await answer<Vacancy>(sift(true))).siftFinishedAt).not.toBeNull();
    const path = `/scoring/${one.id}?step=sift`;
    const page = await get<ScoringPage>(path, ann);
    expect(page).toMatchObject({ open: false, name: 'Synthetic Candidate' });
    await refused(send('PUT', path, scores(page, 3), ann), 'siftOver');
  });
});

describe('interviews and offers', () => {
  it('keeps who came from a colleague with an older copy of the list (#1213)', async () => {
    const vacancy = await anOpenJob();
    const { id: candidateId } = await aCandidate(vacancy);
    await answer(move([candidateId], 'Interview', { goAhead: true }));
    const made = await answer<SlotList>(
      send('POST', `/vacancies/${vacancy.id}/interviews`, {
        stageId: stage('Interview'),
        startsAt: at(5),
        minutes: 45,
        gap: 15,
        count: 1,
        place: 'Room 2',
      }),
      201,
    );
    const slotId = made.slots[0]?.id ?? '';
    await answer(send('POST', `/interviews/${slotId}/candidate`, { candidateId, tell: false }));
    await rowsOf(
      t.tenantA,
      `UPDATE people.slot SET starts_at = starts_at - interval '6 days',
              ends_at = ends_at - interval '6 days' WHERE id = $1`,
      [slotId],
    );
    const list = () => get<SlotList>(`/interviews?vacancy=${vacancy.id}`);
    const [opened] = (await list()).slots;
    const record = (outcome: string, openedAt = '') =>
      t.send(
        recruiter,
        'POST',
        `${BASE}/interviews/${slotId}/outcome`,
        { outcome },
        recruiter.app,
        null,
        randomUUID(),
        { 'opened-at': openedAt },
      );
    const { slots } = await answer<SlotList>(record('came', opened?.updatedAt));
    expect(slots).toMatchObject([{ outcome: 'came' }]);
    await expectRecordChanged(record('missed', opened?.updatedAt));
    expect((await list()).slots).toEqual(slots);
    const again = await answer<SlotList>(record('missed', slots[0]?.updatedAt));
    expect(again.slots).toMatchObject([{ outcome: 'missed' }]);
  });

  it('goes from a time chosen on the portal to a job accepted, with checks recorded as seen', async () => {
    const vacancy = await anOpenJob();
    const applicant = await anAccount('Iris');
    const mine = await applies(vacancy, applicant);
    await score(mine.id, ann, 4);
    await score(mine.id, ben, 3);
    await answer(move([mine.id], 'Interview', { tell: true }));
    const times = await answer<SlotList>(
      send('POST', `/vacancies/${vacancy.id}/interviews`, {
        stageId: stage('Interview'),
        startsAt: at(5),
        minutes: 45,
        gap: 15,
        count: 3,
        place: 'Room 2',
      }),
      201,
    );
    // Forty-five minutes each, with a quarter of an hour between.
    expect(times.slots.map(({ startsAt }) => startsAt)).toEqual([
      at(5),
      at(5 + 1 / 24),
      at(5 + 2 / 24),
    ]);
    const last = times.slots[2]?.id ?? '';
    const lasts = { startsAt: at(5 + 2 / 24), minutes: 45, place: 'Room 2' };
    await expectOlderCopyRefused<SlotList>(sending(t, recruiter), {
      url: `${BASE}/interviews/${last}`,
      read: `${BASE}/interviews?vacancy=${vacancy.id}`,
      bodies: [{ startsAt: at(6), minutes: 30, place: 'Room 9' }, lasts],
      timeOf: ({ slots }) => slots.find(({ id }) => id === last)?.updatedAt,
    });
    const retimed = (await events(t.tenantA, 'people.slot.changed')).filter(
      (event) => event.entity_id === last,
    );
    expect(retimed.map(({ changes }) => changes['people.slot.place'])).toEqual([
      { before: 'Room 2', after: 'Room 9' },
      { before: 'Room 9', after: 'Room 2' },
    ]);
    const choosing = await get<MyApplication>(`/applications/${mine.id}`, applicant);
    expect(choosing).toMatchObject({ toDo: ['interview'], interview: null });
    expect(choosing.slots).toHaveLength(3);
    const wanted = choosing.slots[1]?.id ?? '';
    const chosen = await answer<MyApplication>(
      send('POST', `/applications/${mine.id}/interviews/${wanted}`, undefined, applicant),
    );
    expect(chosen).toMatchObject({ toDo: [], interview: { id: wanted, place: 'Room 2' } });

    const rival = await anAccount();
    const theirs = await applies(vacancy, rival);
    await answer(move([theirs.id], 'Interview', { goAhead: true }));
    await refused(
      send('POST', `/applications/${theirs.id}/interviews/${wanted}`, undefined, rival),
      'slotTaken',
    );
    await refused(
      send('POST', `/interviews/${wanted}/outcome`, { outcome: 'came' }),
      'slotStarted',
    );
    await refused(send('DELETE', `/interviews/${wanted}`), 'slotBooked');
    await score(mine.id, ann, 4, 'interview');

    const offered = await answer<Candidate>(
      send('POST', `/candidates/${mine.id}/offers`, {
        salaryMinor: 3_000_000,
        salaryPer: 'year',
        startsOn: day(40),
        replyBy: day(7),
        terms: 'Six months’ probation.',
        why: 'The strongest example of running an event.',
        tell: true,
      }),
      201,
    );
    expect(offered.stage.kind).toBe('offer');
    const reading = await get<MyApplication>(`/applications/${mine.id}`, applicant);
    expect(reading).toMatchObject({
      toDo: ['offer'],
      offer: { status: 'made', salaryMinor: 3_000_000, terms: 'Six months’ probation.' },
    });
    // Why them, and what the panel thought, are not theirs to read here.
    expect(JSON.stringify(reading)).not.toContain('strongest');
    const yes = { answer: 'accept', note: '' };
    const offerPath = `/applications/${mine.id}/offer`;
    expect(
      (await answer<MyApplication>(send('POST', offerPath, yes, applicant))).offer?.status,
    ).toBe('accepted');
    await refused(send('POST', offerPath, yes, applicant), 'offerDone');

    const check = item('Criminal record check');
    await expectOlderCopyRefused<Candidate>(sending(t, recruiter), {
      url: `${BASE}/candidates/${mine.id}/checks/${check}`,
      read: `${BASE}/candidates/${mine.id}`,
      bodies: [
        { seenOn: day(0), level: 'Basic' },
        { seenOn: null, level: '' },
      ],
      timeOf: ({ checks }) => checks.find(({ itemId }) => itemId === check)?.updatedAt,
    });
    await refused(
      send('PUT', `/candidates/${mine.id}/checks/${check}`, { seenOn: day(2), level: '' }),
      'futureDay',
      400,
    );
    const checked = await answer<Candidate>(
      send('PUT', `/candidates/${mine.id}/checks/${check}`, { seenOn: day(0), level: 'Enhanced' }),
    );
    expect(checked.checks.find(({ itemId }) => itemId === check)).toMatchObject({
      seenOn: day(0),
      seenBy: 'Rhea Panellist',
      level: 'Enhanced',
    });
    // Cleared, the history still says when it was seen, by whom and at what level.
    await answer(
      send('PUT', `/candidates/${mine.id}/checks/${check}`, { seenOn: null, level: '' }),
    );
    const cleared = (await events(t.tenantA, 'people.offer_check.recorded')).map(
      (event) => event.changes,
    );
    expect(cleared).toContainEqual({
      'people.offer_check.seen_on': { before: day(0), after: null },
      'people.offer_check.seen_by': { before: recruiter.membershipId, after: null },
      'people.offer_check.level': { before: 'Enhanced', after: null },
    });
    await answer(move([mine.id], 'Hired'));
    expect((await get<Vacancy>(`/vacancies/${vacancy.id}`)).hired).toBe(1);
    const history = await get<{ events: { action: string }[] }>(`/candidates/${mine.id}/history`);
    expect(history.events.map(({ action }) => action)).toEqual(
      expect.arrayContaining([
        'people.candidate.applied',
        'people.slot.booked',
        'people.offer.answered',
        'people.offer_check.recorded',
      ]),
    );
  });

  it('emails a candidate that there is news and nothing of what it is', async () => {
    const vacancy = await anOpenJob();
    const applicant = await anAccount('Noor');
    const mine = await applies(vacancy, applicant);
    const [notice] = await rowsOf<{ id: string }>(
      t.tenantA,
      'SELECT id FROM people.notice WHERE candidate_id = $1',
      [mine.id],
    );
    const emails: Email[] = [];
    const deliver = sendCandidateNotice((_tx, { requestId, words }) => {
      emails.push({
        to: 'noor@example.org',
        requestId,
        ...words({
          organisation: 'Riverside',
          givenName: 'Noor',
          link: 'https://portal.example.org/riverside/job-applications',
        }),
      });
      return Promise.resolve({ status: 'sent', code: null });
    });
    const run = () =>
      asWorker((tx) => deliver(tx, { noticeId: notice?.id ?? '', requestId: randomUUID() }));
    expect(await run()).toBe('done');
    expect(await run()).toBe('done');
    expect(emails).toHaveLength(1);
    expect(emails[0]?.text).toContain('Riverside');
    expect(emails[0]?.text).not.toContain(vacancy.title);
    // Someone staff added has no page to read, so nothing is written for them.
    const added = await aCandidate(vacancy);
    await answer(move([added.id], 'Interview', { tell: true, goAhead: true }));
    expect(
      await rowsOf(t.tenantA, 'SELECT id FROM people.notice WHERE candidate_id = $1', [added.id]),
    ).toEqual([]);
  });
});

describe('equality questions', () => {
  it('are asked under their own consent, kept from staff, and removed when consent is withdrawn', async () => {
    const vacancy = await anOpenJob();
    const applicant = await anAccount();
    const mine = await applies(vacancy, applicant);
    expect(mine.asksMonitoring).toBe(true);
    const path = `/applications/${mine.id}/equality`;
    const asked = await get<EqualityQuestions>(
      `/applications/${mine.id}/equality-questions`,
      applicant,
    );
    const fields = asked.definition.sections.flatMap((section) => section.fields);
    const [field] = fields;
    if (field === undefined || !('options' in field)) throw new Error('No question to answer.');
    const chosen = field.options.at(-1)?.value ?? '';
    const body = {
      questions: fields.map(({ id }) => id),
      answers: { [field.id]: field.type === 'multiple_choice' ? [chosen] : chosen },
      privacyNoticeVersion: asked.privacyNoticeVersion,
      consent: true,
    };
    await refused(
      send('PUT', path, { ...body, questions: ['other'] }, applicant),
      'questionsChanged',
    );
    await refused(
      send('PUT', path, { ...body, privacyNoticeVersion: '0.1' }, applicant),
      'privacyNotice',
    );
    await answer<EqualityAnswer>(send('PUT', path, body, applicant), 201);
    await refused(send('PUT', path, body, applicant), 'monitoringAnswered');
    expect((await get<EqualityAnswer>(path, applicant)).response?.answers).toEqual(body.answers);

    // Staff are told neither what they said nor that they answered.
    const record = JSON.stringify(await get(`/candidates/${mine.id}`));
    expect(record).not.toContain('monitoring');
    const history = await get<{ events: { action: string }[] }>(`/candidates/${mine.id}/history`);
    expect(history.events.filter(({ action }) => action.includes('monitoring'))).toEqual([]);

    // Counted once the financial year its shortlisting finished in is over.
    await close(vacancy);
    await answer(send('POST', `/vacancies/${vacancy.id}/sift`, { goAhead: true }));
    const other = await anAccount();
    expect((await send('GET', path, undefined, other)).statusCode).toBe(404);
    await withTenant(asApi, trustedTenantId(t.tenantA.id), async (tx) => {
      expect(await recruitmentMonitoringYears(tx, new Date())).toEqual([]);
      const later = new Date(at(400));
      const year = (await recruitmentMonitoringYears(tx, later)).at(-1);
      expect(year?.title).toMatch(/^April \d{4} to March \d{4}$/);
      const counted = await recruitmentMonitoringCounts(tx, year?.id ?? '', later);
      expect(counted?.responses).toBe(1);
      expect(
        counted?.questions
          .find(({ fieldId }) => fieldId === field.id)
          ?.options.find(({ value }) => value === chosen)?.count,
      ).toBe(1);
    });
    expect((await send('DELETE', path, undefined, applicant)).statusCode).toBe(204);
    expect((await get<EqualityAnswer>(path, applicant)).response).toBeNull();
    await refused(send('PUT', path, body, applicant), 'monitoringClosed');
  });
});

describe('the landing page and the figures', () => {
  it('counts what is waiting, how far people got and how long a job took to fill', async () => {
    const tenant = await createTestTenant();
    const own = await signedMember(tenant, 'recruiter', 'Oona');
    await switchModule(tenant, 'people');
    await answer(send('POST', '/settings', undefined, own));
    const empty = await get<Overview>('/overview', own);
    expect(empty).toMatchObject({ setUp: true, now: { openVacancies: 0, candidates: 0 } });
    expect((await get<Figures>('/figures', own)).months).toHaveLength(12);

    const overview = await get<Overview>('/overview');
    expect(overview.waiting.toSift).toBeGreaterThan(0);
    expect(overview.now.offersOut).toBe(0);
    expect(overview.vacancies.length).toBeGreaterThan(0);
    const figures = await get<Figures>('/figures');
    const reached = (kind: string) =>
      figures.reached.find((row) => row.kind === kind)?.candidates ?? 0;
    expect(reached('sift')).toBeGreaterThan(reached('interview'));
    expect(reached('hired')).toBe(1);
    expect(figures).toMatchObject({ filled: 1, offersAnswered: 1, offersAccepted: 1 });
    expect(figures.reasons).toContainEqual({
      reason: 'Did not show the essential criteria',
      candidates: 1,
    });
    // A job's own figures are a part of the whole.
    const [filled] = figures.vacancies.filter(({ hired }) => hired === 1);
    const one = await get<Figures>(`/figures?vacancy=${filled?.id ?? ''}`);
    expect(one.vacancies).toEqual([filled]);
  });
});

describe('the person behind it', () => {
  const settled = async (monthsAgo: number) => {
    const vacancy = await anOpenJob();
    const candidate = await aCandidate(vacancy, 'Perdita');
    await answer(
      move([candidate.id], 'Not shortlisted', {
        reasonId: item('Did not show the essential criteria'),
        goAhead: true,
        note: 'Perdita was unsure.',
      }),
    );
    await rowsOf(
      t.tenantA,
      `UPDATE people.candidate
          SET ended_at = now() - make_interval(months => $2) WHERE id = $1`,
      [candidate.id, monthsAgo],
    );
    return { vacancy, candidate };
  };

  /** Runs the worker's scan, and answers who it cleared. */
  const clearDue = async () => {
    const cleared: string[] = [];
    await asWorker((tx) =>
      clearDueCandidates(
        tx,
        (_tx, id) => {
          cleared.push(id);
          return Promise.resolve();
        },
        privacyHold,
      ),
    );
    return cleared;
  };

  it('is deleted once the organisation’s time is up, and not before', async () => {
    const [due, kept] = [await settled(7), await settled(2)];
    expect(await clearDue()).toEqual([due.candidate.id]);
    const after = await get<Candidate>(`/candidates/${due.candidate.id}`);
    expect(JSON.stringify(after)).not.toContain('Perdita');
    expect(after.person).toBeNull();
    await refused(move([due.candidate.id], 'Interview', { goAhead: true }), 'cleared');
    expect((await get<Candidate>(`/candidates/${kept.candidate.id}`)).person?.name).toBe(
      'Perdita Candidate',
    );
    // The figures still count them.
    expect((await get<Vacancy>(`/vacancies/${due.vacancy.id}`)).applied).toBe(1);
  });

  it('stays while they are under a legal hold, and goes once it is lifted', async () => {
    const { candidate } = await settled(7);
    const person = candidate.person?.personId ?? '';
    await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'privacy.legal_hold', holdRow(t.tenantA, person, recruiter.membershipId)),
    );
    expect(await clearDue()).toEqual([]);
    expect((await get<Candidate>(`/candidates/${candidate.id}`)).person?.personId).toBe(person);

    await rowsOf(
      t.tenantA,
      `UPDATE privacy.legal_hold SET lifted_at = now(), lifted_by = created_by
        WHERE person_id = $1`,
      [person],
    );
    expect(await clearDue()).toEqual([candidate.id]);
  });

  it('is erased at once, which frees their interview time', async () => {
    const vacancy = await anOpenJob();
    const candidate = await aCandidate(vacancy, 'Leontes');
    await answer(move([candidate.id], 'Interview', { goAhead: true }));
    const { slots } = await answer<SlotList>(
      send('POST', `/vacancies/${vacancy.id}/interviews`, {
        stageId: stage('Interview'),
        startsAt: '2099-11-24T09:00:00.000Z',
        minutes: 45,
        gap: 0,
        count: 1,
        place: '',
      }),
      201,
    );
    const slotId = slots[0]?.id ?? '';
    await answer(
      send('POST', `/interviews/${slotId}/candidate`, { candidateId: candidate.id, tell: false }),
    );
    const party = candidate.person?.personId ?? '';
    const request = await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, recruiter.membershipId, party),
    );
    // The platform erases the shared record first, then asks each tool.
    expect(await erase(t.tenantA, party, request)).toHaveProperty('row');
    const counts = await asWorker((tx) =>
      peopleErasure.erase(tx, [
        { partyId: party, givenName: null, familyName: null, email: null, accountId: null },
      ]),
    );
    expect(counts).toEqual({ 'people.candidate': 1 });
    const after = await get<SlotList>(`/interviews?vacancy=${vacancy.id}`);
    expect(after.slots).toMatchObject([{ id: slotId, candidate: null }]);
  });

  it('is merged, handed over whole in a subject access request, and named nowhere in the warehouse', async () => {
    const { vacancy, candidate } = await settled(0);
    const loserId = candidate.person?.personId ?? '';
    const survivorId = await aPerson(t.tenantA, 'Hermione');
    const merge = (tenant: TestTenant) =>
      withTenant(asApi, trustedTenantId(tenant.id), (tx) =>
        peopleRepoint.repoint(tx, { loserId, survivorId, kind: 'person' }),
      );
    expect(await merge(t.tenantB)).toEqual({ ok: true, rows: [] });
    const merged = await merge(t.tenantA);
    expect(merged).toMatchObject({ ok: true, rows: [{ rowId: candidate.id }] });
    const about = await answer<PersonRecruitment>(
      send('POST', '/people/search', { person: survivorId }),
    );
    expect(about.candidates.map(({ id }) => id)).toEqual([candidate.id]);

    const data = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      collectModuleData(tx, [peopleSubjectData], [survivorId]),
    );
    const text = JSON.stringify(data);
    expect(text).toContain('Perdita was unsure.');
    expect(text).toContain('people.candidate.message');

    await withTenant(asApi, trustedTenantId(t.tenantA.id), async (tx) => {
      const tenant = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };
      const applications = await peopleWarehouse.tables.job_application(tx, tenant);
      expect(applications.some((row) => row.vacancy_id === vacancy.id)).toBe(true);
      expect(JSON.stringify(applications)).not.toContain(survivorId);
      expect(
        JSON.stringify(await peopleWarehouse.tables.job_application_move(tx, tenant)),
      ).toContain('Did not show the essential criteria');
    });

    const rows = merged.ok ? merged.rows : [];
    const undo = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      peopleRepoint.restore(tx, { loserId, survivorId, kind: 'person', rows }),
    );
    expect(undo).toEqual({ ok: true, rows });
    const back = await answer<PersonRecruitment>(
      send('POST', '/people/search', { person: loserId }),
    );
    expect(back.candidates.map(({ id }) => id)).toEqual([candidate.id]);
  });
});

describe('an application of their own', () => {
  it('is left to somebody else at every step', async () => {
    const own = await signedMember(t.tenantA, 'recruiter', 'Orla', 'reviewer');
    const [person] = await rowsOf<{ id: string }>(
      t.tenantA,
      `SELECT id FROM party.person WHERE user_id = '${own.userId}'`,
    );
    const personId = person?.id ?? '';
    const vacancy = await anOpenJob(
      {},
      {
        scorersNeeded: 1,
        panel: [{ membershipId: own.membershipId, sifts: true, interviews: true }],
      },
    );
    const add = (member: Member) =>
      send(
        'POST',
        '/candidates',
        { vacancyId: vacancy.id, personId, heardId: null, message: 'I would like to.' },
        member,
      );
    await refused(add(own), 'ownRecord');
    const { id } = await answer<Candidate>(add(recruiter), 201);

    const path = `/scoring/${id}?step=sift`;
    await refused(send('GET', path, undefined, own), 'appliedHere');
    expect((await get<MyScoringList>('/scoring', own)).scoring).toEqual([]);
    await refused(
      send('PUT', `/candidates/${id}`, { heardId: null, note: 'Good.' }, own),
      'appliedHere',
    );

    const moveTo = (name: string, member: Member) =>
      send(
        'POST',
        '/candidates/moves',
        {
          candidateIds: [id],
          stageId: stage(name),
          reasonId: null,
          note: '',
          tell: false,
          goAhead: true,
        },
        member,
      );
    const hired = settings.stages.find(({ kind }) => kind === 'hired')?.name ?? '';
    await refused(moveTo(hired, own), 'appliedHere');

    await close(vacancy);
    await answer(send('POST', `/vacancies/${vacancy.id}/sift`, { goAhead: true }));
    const offer = {
      salaryMinor: 9_000_000,
      salaryPer: 'year',
      startsOn: null,
      replyBy: null,
      terms: '',
      why: 'The best of them.',
      tell: false,
    };
    await refused(send('POST', `/candidates/${id}/offers`, offer, own), 'appliedHere');
    await answer(send('POST', `/candidates/${id}/offers`, offer), 201);
    await refused(
      send('POST', `/candidates/${id}/offer`, { status: 'accepted', note: '' }, own),
      'appliedHere',
    );
    const check = item('Criminal record check');
    const seen = { seenOn: day(0), level: '' };
    await refused(send('PUT', `/candidates/${id}/checks/${check}`, seen, own), 'appliedHere');
    await answer(send('PUT', `/candidates/${id}/checks/${check}`, seen));
    await answer(send('POST', `/candidates/${id}/offer`, { status: 'accepted', note: '' }));
    await answer(moveTo(hired, recruiter));
  });

  it('stops them scoring and moving the people they are up against, and undoes what they sent', async () => {
    const own = {
      ...(await signedMember(t.tenantA, 'recruiter', 'Orla', 'reviewer', 'applicant')),
      email: `synthetic-${randomUUID()}@example.org`,
    };
    const vacancy = await anOpenJob(
      {},
      {
        scorersNeeded: 1,
        panel: [own, ann].map(({ membershipId }) => ({
          membershipId,
          sifts: true,
          interviews: true,
        })),
      },
    );
    const rival = await aCandidate(vacancy, 'Rival');
    await score(rival.id, own, 0);
    await score(rival.id, ann, 4);
    const sent = async () =>
      (await get<Vacancy>(`/vacancies/${vacancy.id}`)).panel.map(({ siftSent }) => siftSent);
    expect(await sent()).toEqual([1, 1]);

    const { total } = await answer<CandidatePage>(send('POST', '/candidates/search', {}, own));
    await applies(vacancy, { ...own, app: 'portal' });
    expect((await sent()).sort()).toEqual([0, 1]);

    // Nor do they read about them: the page, a list, a reference, a score or an interview.
    for (const url of [
      `/candidates/${rival.id}`,
      `/candidates/${rival.id}/references`,
      `/candidates/${rival.id}/history`,
      `/vacancies/${vacancy.id}/scores?step=sift`,
      `/interviews?vacancy=${vacancy.id}`,
    ]) {
      await refused(send('GET', url, undefined, own), 'appliedHere');
    }
    await refused(send('POST', '/candidates/search', { vacancy: vacancy.id }, own), 'appliedHere');
    const left = await answer<CandidatePage>(send('POST', '/candidates/search', {}, own));
    expect(left.total).toBe(total - 1);
    expect(left.items.map(({ id }) => id)).not.toContain(rival.id);
    expect((await get<Overview>('/overview', own)).candidates.map(({ id }) => id)).not.toContain(
      rival.id,
    );
    expect(
      await answer<PersonRecruitment>(
        send('POST', '/people/search', { person: rival.person?.personId }, own),
      ),
    ).toEqual({ candidates: [], heldBack: true });

    const path = `/scoring/${rival.id}?step=sift`;
    await refused(send('GET', path, undefined, own), 'appliedHere');
    await refused(send('PUT', path, { scores: [], comment: '', send: false }, own), 'appliedHere');
    expect((await get<MyScoringList>('/scoring', own)).scoring).toEqual([]);
    const turnedDown = {
      candidateIds: [rival.id],
      stageId: stage('Interview'),
      reasonId: null,
      note: '',
      tell: false,
      goAhead: true,
    };
    await refused(send('POST', '/candidates/moves', turnedDown, own), 'appliedHere');
    await refused(
      send('PUT', `/vacancies/${vacancy.id}/selection`, selection(), own),
      'appliedHere',
    );

    // Nor what the panel will ask and listen for, and they do not change or close the job.
    const asks = {
      questions: [
        { id: null, words: 'Why us?', listenFor: 'They have read the plan.', criterionId: null },
      ],
    };
    await answer(send('PUT', `/vacancies/${vacancy.id}/questions`, asks));
    const shown = await get<Vacancy>(`/vacancies/${vacancy.id}`, own);
    expect(shown).toMatchObject({ appliedMyself: true, questions: [] });
    expect(shown.criteria.every(({ guidance }) => guidance === '')).toBe(true);
    expect(await get<Vacancy>(`/vacancies/${vacancy.id}`)).toMatchObject({
      appliedMyself: false,
      questions: [{ words: 'Why us?' }],
    });
    await refused(send('PUT', `/vacancies/${vacancy.id}/questions`, asks, own), 'ownJob');
    await refused(send('PUT', `/vacancies/${vacancy.id}`, vacancyBody(), own), 'ownJob');
    await refused(send('POST', `/vacancies/${vacancy.id}/copies`, undefined, own), 'ownJob');
    const shut = { status: 'closed', goAhead: false };
    await refused(send('POST', `/vacancies/${vacancy.id}/status`, shut, own), 'ownJob');

    await close(vacancy);
    await refused(
      send('POST', `/vacancies/${vacancy.id}/sift`, { goAhead: true }, own),
      'appliedHere',
    );
    await answer(send('POST', '/candidates/moves', turnedDown));

    // Another job is no business of theirs to stay out of.
    const other = await anOpenJob();
    const stranger = await aCandidate(other);
    await answer(
      send('POST', '/candidates/moves', { ...turnedDown, candidateIds: [stranger.id] }, own),
    );
  });
});
