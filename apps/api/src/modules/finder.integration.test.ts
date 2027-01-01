// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bid Manager against the test database as app_api: setting up, a funder and
// its funds, a fit check, a bid from its first question to its last report,
// signing off, the figures, and who may do none of it. Every name is
// invented.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type {
  Answer,
  AnswerList,
  Bid,
  BidList,
  Board,
  Choice,
  Figures,
  FinderSettings,
  FitQuestion,
  Fund,
  Funder,
  FunderList,
  FundList,
  Material,
  OrganisationBids,
  Overview,
  Stage,
  SuggestionList,
} from '@pixel-scientists/finder/contracts';
import { finderRoutes } from '@pixel-scientists/finder/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addOrganisation } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { addActor, type Actor } from '../../test/approvals-support.ts';
import { switchModule } from '../../test/modules-on.ts';
import { events } from '../../test/settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { approvalKinds, createWorkflowService } from '../platform/approvals/index.ts';
import { createFileService, loadFileSettings } from '../platform/files/index.ts';

vi.setConfig({ testTimeout: 60_000 });

const settings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};
const auth = testAuth();
const AT = '/console/bid-manager';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

let api: FastifyInstance;
let database: ApiDatabase;
let tenant: TestTenant;
let elsewhere: TestTenant;
let admin: Actor;
let writer: Actor;
let signatory: Actor;
let outsider: Actor;

beforeAll(async () => {
  const { database: databaseConfig } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41143',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(databaseConfig, logger);
  const jobs = await database.startJobs(() => undefined);
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(loadFileSettings(process.env)),
    auth: auth.module,
    workflow: createWorkflowService(approvalKinds, () => Promise.resolve()),
    ...composeModules({ publicTenants: database.publicTenants, jobs, settings }),
  });
  tenant = await createTestTenant();
  admin = await addActor(tenant, ['tenant_admin']);
  writer = await addActor(tenant, ['bid_manager']);
  signatory = await addActor(tenant, ['bid_signatory']);
  await switchModule(tenant, 'finder');
  elsewhere = await createTestTenant();
  outsider = await addActor(elsewhere, ['tenant_admin']);
  await switchModule(elsewhere, 'finder');
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

const headersOf = (member: Actor) =>
  auth.as(
    {
      app: 'console',
      session: testSession({
        userId: member.userId,
        tenant: member.tenant.id,
        recentAuthAt: new Date(),
      }),
    },
    member.token,
  );

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

const send = (
  member: Actor,
  method: Method,
  path: string,
  body?: object,
  key: string = randomUUID(),
  openedAt?: string,
) =>
  api.inject({
    method,
    url: `/api${AT}${path}`,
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
  member: Actor = writer,
): Promise<T> {
  const response = await send(member, method, path, body);
  expect([200, 201, 204], `${method} ${path}: ${response.body}`).toContain(response.statusCode);
  return (response.body === '' ? undefined : response.json()) as T;
}

/** What a refused request says, and with which status. */
async function refused(method: Method, path: string, body?: object, member: Actor = writer) {
  const response = await send(member, method, path, body);
  const said = response.json<{ detail?: string; errors?: { message: string }[] }>();
  return [response.statusCode, said.errors?.[0]?.message ?? said.detail] as const;
}

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const funderBody = (change: object = {}) => ({
  name: 'Harbourlight Foundation',
  website: 'https://example.org',
  about: '',
  ownerId: writer.id,
  openFunderId: null,
  organisationId: null,
  ...change,
});
const fundFields = () => ({
  name: 'Strong Communities',
  about: '',
  link: '',
  currency: 'GBP',
  smallestMinor: 100_000,
  largestMinor: 5_000_000,
  opensOn: null,
  closesOn: day(20),
  decisionOn: null,
});
const fundBody = (funderId: string, change: object = {}) => ({
  funderId,
  ...fundFields(),
  ...change,
});
const bidBody = (funderId: string, change: object = {}) => ({
  title: 'A youth club in Brantmoor',
  funderId,
  fundId: null,
  ownerId: writer.id,
  summary: '',
  currency: 'GBP',
  askedMinor: 2_000_000,
  startsOn: null,
  endsOn: null,
  deadlineOn: day(10),
  expectedOn: null,
  ...change,
});
const nothingYet = {
  sentOn: null,
  expectedOn: null,
  decidedOn: null,
  awardedMinor: null,
  reasonId: null,
  feedback: '',
  learned: '',
};

const stages = async () => (await ok<{ stages: Stage[] }>('GET', '/stages')).stages;
const stageOf = async (kind: string) =>
  (await stages()).find((stage) => stage.kind === kind && !stage.archived)?.id ?? '';
const move = async (bidId: string, kind: string, change: object = {}) =>
  ok<Bid>('POST', `/bids/${bidId}/move`, {
    ...nothingYet,
    stageId: await stageOf(kind),
    ...change,
  });
const overview = (member?: Actor) => ok<Overview>('GET', '', undefined, member);

let funder: Funder;
let fund: Fund;
let bid: Bid;

describe('setting up', () => {
  it('starts empty, and one press writes the usual stages, questions and lists once', async () => {
    expect(await overview()).toMatchObject({ setUp: false, stages: [], waiting: 0 });
    expect((await send(writer, 'POST', '/set-up')).statusCode).toBe(403);
    // Settings saved first, or a stage of its own, are kept and do not stand in for the rest.
    const kept = await ok<object>('GET', '/settings', undefined, admin);
    // The currency is the workspace's, shown here and not set here.
    const early = { ...kept, currency: undefined, updatedAt: undefined };
    await ok('PUT', '/settings', { ...early, closingDays: 45 }, admin);
    await ok('POST', '/stages', { name: 'Ours', kind: 'dropped' }, admin);
    expect(await overview()).toMatchObject({ setUp: false });
    const [first, second] = [
      await ok<Overview>('POST', '/set-up', undefined, admin),
      await ok<Overview>('POST', '/set-up', undefined, admin),
    ];
    expect(first.setUp).toBe(true);
    expect(first.stages.map(({ stage }) => stage.name)).toEqual([
      'Planning',
      'Writing',
      'Checking',
      'Sent',
      'Questions from the funder',
    ]);
    expect(second.stages).toEqual(first.stages);
    expect(await ok('GET', '/settings', undefined, admin)).toMatchObject({ closingDays: 45 });
    await ok('PUT', '/settings', early, admin);
    expect((await stages()).map(({ kind }) => kind)).toEqual(
      expect.arrayContaining(['preparing', 'sent', 'won', 'lost', 'dropped']),
    );
  });

  it('lets an administrator rename, add, order and drop a stage, but keeps one of each kind', async () => {
    const added = await ok<Stage>(
      'POST',
      '/stages',
      { name: 'With the trustees', kind: 'preparing' },
      admin,
    );
    const before = await stages();
    const ids = before.map(({ id }) => id).reverse();
    const { stages: ordered } = await ok<{ stages: Stage[] }>(
      'PUT',
      '/stage-order',
      { ids },
      admin,
    );
    expect(ordered.map(({ id }) => id)).toEqual(ids);
    await ok('PUT', '/stage-order', { ids: [...ids].reverse() }, admin);
    const update = (id: string, body: object) => refused('PUT', `/stages/${id}`, body, admin);
    expect(await update(added.id, { name: 'sent', kind: 'preparing', archived: false })).toEqual([
      expect.any(Number),
      'There is already one with this name.',
    ]);
    expect(
      await update(await stageOf('won'), { name: 'Won', kind: 'won', archived: true }),
    ).toEqual([409, 'Keep at least one stage of each kind.']);
    const dropped = await ok<Stage>(
      'PUT',
      `/stages/${added.id}`,
      { name: 'With the trustees', kind: 'preparing', archived: true },
      admin,
    );
    expect(dropped).toMatchObject({ archived: true, bids: 0 });
  });

  it('keeps the settings, fit questions and lists the organisation writes', async () => {
    const change = {
      signOff: 'over',
      signOffOverMinor: 1_000_000,
      closingDays: 30,
      reportDays: 14,
      lookingFor: ['youth', 'digital skills'],
      lookingIn: [],
    };
    // The reminder emails a caller does not mention stay as they were.
    const usual = {
      remindDays: 14,
      remindAgainDays: 3,
      currency: 'GBP',
      updatedAt: expect.any(String) as string,
    };
    expect(await ok('PUT', '/settings', change, admin)).toEqual({ ...change, ...usual });
    expect(await ok('GET', '/settings')).toEqual({ ...change, ...usual });
    const none = { ...change, remindDays: null, remindAgainDays: null };
    expect(await ok('PUT', '/settings', none, admin)).toMatchObject(none);
    for (const days of [
      { remindDays: 5, remindAgainDays: 5 },
      { remindDays: null, remindAgainDays: 2 },
      { remindAgainDays: 2 },
    ]) {
      expect(await refused('PUT', '/settings', { ...change, ...days }, admin)).toEqual([
        400,
        'Enter fewer days than the first email, or leave it empty.',
      ]);
    }
    expect(await refused('PUT', '/settings', { ...change, signOffOverMinor: null }, admin)).toEqual(
      [400, 'Enter the amount above which a bid must be signed off.'],
    );

    const question = { question: 'Do we know them?', guidance: '', weight: 1, must: false };
    const added = await ok<FitQuestion>('POST', '/fit-questions', question, admin);
    const changed = await ok<FitQuestion>(
      'PUT',
      `/fit-questions/${added.id}`,
      { ...question, weight: 2, archived: true },
      admin,
    );
    expect(changed).toMatchObject({ weight: 2, archived: true });
    const { questions } = await ok<{ questions: FitQuestion[] }>('GET', '/fit-questions');
    const order = questions.map(({ id }) => id);
    expect(order).toContain(added.id);
    const reversed = await ok<{ questions: FitQuestion[] }>(
      'PUT',
      '/fit-question-order',
      { ids: [...order].reverse() },
      admin,
    );
    expect(reversed.questions.map(({ id }) => id)).toEqual([...order].reverse());
    await ok('PUT', '/fit-question-order', { ids: order }, admin);

    const choice = await ok<Choice>(
      'POST',
      '/choices',
      { list: 'result_reason', name: 'Too local' },
      admin,
    );
    expect(
      await refused('POST', '/choices', { list: 'result_reason', name: 'TOO LOCAL' }, admin),
    ).toEqual([expect.any(Number), 'There is already one with this name.']);
    expect(
      await ok<Choice>(
        'PUT',
        `/choices/${choice.id}`,
        { name: 'Too local', archived: true },
        admin,
      ),
    ).toMatchObject({ archived: true });
  });

  it('is for administrators alone', async () => {
    for (const [method, path, body] of [
      ['POST', '/stages', { name: 'Mine', kind: 'sent' }],
      ['POST', '/choices', { list: 'answer_topic', name: 'Mine' }],
      ['POST', '/fit-questions', { question: 'Mine?', guidance: '', weight: 1, must: false }],
    ] as const) {
      for (const member of [writer, signatory]) {
        expect((await send(member, method, path, body)).statusCode, path).toBe(403);
      }
    }
  });
});

describe('a funder and its funds', () => {
  it('is added once under its name, with people from the shared record', async () => {
    funder = await ok<Funder>('POST', '/funders', funderBody());
    expect(funder).toMatchObject({ name: 'Harbourlight Foundation', openBids: 0, contacts: [] });
    expect(
      await refused('POST', '/funders', funderBody({ name: 'HARBOURLIGHT foundation' })),
    ).toEqual([expect.any(Number), 'There is already one with this name.']);
    const contacts = `/funders/${funder.id}/contacts`;
    const newPerson = { givenName: 'Perpetua', familyName: 'Winterbourne', email: 'p@example.org' };
    const added = await ok<Funder>('POST', contacts, {
      personId: null,
      newPerson,
      role: 'Grants officer',
      isMain: true,
    });
    expect(added.contacts).toMatchObject([{ name: 'Perpetua Winterbourne', isMain: true }]);
    const contact = added.contacts[0];
    expect(
      await refused('POST', contacts, { personId: null, newPerson, role: 'Chair', isMain: false }),
    ).toEqual([expect.any(Number), expect.stringContaining('already on record')]);
    const person = { personId: contact?.personId, newPerson: null, role: 'Chair', isMain: false };
    expect(await refused('POST', contacts, person)).toEqual([
      expect.any(Number),
      'This person is already listed for this funder.',
    ]);
    const seat = `${contacts}/${contact?.id ?? ''}`;
    const changed = await ok<Funder>('PUT', seat, { role: 'Director', isMain: false });
    expect(changed.contacts).toMatchObject([{ role: 'Director', isMain: false }]);
    expect((await send(writer, 'DELETE', seat)).statusCode).toBe(204);
    expect((await ok<Funder>('GET', `/funders/${funder.id}`)).contacts).toEqual([]);
    expect(await events(tenant, 'party.person.created')).toHaveLength(1);
  });

  it('has funds, each open, closing, to come or closed by its dates', async () => {
    fund = await ok<Fund>('POST', '/funds', fundBody(funder.id));
    expect(fund).toMatchObject({ state: 'closing', fit: null, funder: { id: funder.id } });
    const add = (name: string, change: object) =>
      ok<Fund>('POST', '/funds', fundBody(funder.id, { name, ...change }));
    expect((await add('All year', { closesOn: null })).state).toBe('all_year');
    expect((await add('Far off', { closesOn: day(90) })).state).toBe('open');
    expect((await add('Next year', { opensOn: day(60), closesOn: day(90) })).state).toBe('later');
    expect((await add('Gone', { closesOn: day(-1) })).state).toBe('closed');
    const names = async (show: string) =>
      (await ok<FundList>('GET', `/funds?show=${show}`)).items.map(({ name }) => name);
    expect(await names('open')).toEqual(['Strong Communities', 'Far off', 'All year']);
    expect(await names('closing')).toEqual(['Strong Communities']);
    expect(await names('later')).toEqual(['Next year']);
    expect(await names('closed')).toEqual(['Gone']);
    expect(await refused('POST', '/funds', fundBody(funder.id, { name: 'gone' }))).toEqual([
      expect.any(Number),
      'There is already one with this name.',
    ]);
    expect(
      await refused('POST', '/funds', fundBody(funder.id, { name: 'Wrong', largestMinor: 1 })),
    ).toEqual([400, 'Enter a largest amount that is not below the smallest.']);
    const fields = fundFields();
    const updated = await ok<Fund>('PUT', `/funds/${fund.id}`, {
      ...fields,
      about: 'For groups with an income under £500,000.',
      archived: false,
    });
    expect(updated.about).toContain('income');
    const { funders } = await ok<{ funders: { id: string; funds: object[] }[] }>(
      'GET',
      '/funder-names',
    );
    expect(funders[0]).toMatchObject({ id: funder.id });
    const { items } = await ok<FunderList>('GET', '/funders?search=harbour');
    expect(items).toMatchObject([{ id: funder.id, openFunds: 3 }]);
  });

  it('is checked against the organisation’s own questions, and a no that matters rules it out', async () => {
    const { questions } = await ok<{ questions: FitQuestion[] }>('GET', '/fit-questions');
    const asked = questions.filter(({ archived }) => !archived);
    const answers = (answer: string, first = answer) =>
      asked.map(({ id }, index) => ({
        questionId: id,
        answer: index === 0 ? first : answer,
        note: '',
      }));
    const check = (body: object) => ok<Fund>('POST', `/funds/${fund.id}/fit-checks`, body);
    const out = await check({ answers: answers('yes', 'no'), decision: 'wait', note: 'Ask them.' });
    expect(out.fit).toMatchObject({ ruledOut: true, decision: 'wait' });
    expect(out.checks[0]?.answers[0]).toMatchObject({ question: asked[0]?.question, answer: 'no' });
    const yes = await check({ answers: answers('yes'), decision: 'bid', note: '' });
    expect(yes.fit).toMatchObject({ score: 100, ruledOut: false, decision: 'bid' });
    expect(yes.checks.map(({ decision }) => decision)).toEqual(['bid', 'wait']);
    expect(
      await refused('POST', `/funds/${fund.id}/fit-checks`, {
        answers: answers('yes').slice(1),
        decision: 'bid',
        note: '',
      }),
    ).toEqual([expect.any(Number), expect.stringContaining('Somebody has changed them')]);
    const { items } = await ok<FundList>('GET', '/funds?decision=bid');
    expect(items.map(({ id }) => id)).toEqual([fund.id]);
    const { todo } = await overview();
    expect(todo.items).toMatchObject([{ kind: 'fund_closing', id: fund.id }]);
  });

  it('stops asking about a fund once its funder is no longer followed', async () => {
    const follow = (archived: boolean) =>
      ok<Funder>('PUT', `/funders/${funder.id}`, { ...funderBody(), archived });
    const names = async (show: string) =>
      (await ok<FundList>('GET', `/funds?show=${show}`)).items.map(({ name }) => name);
    await follow(true);
    expect((await overview()).todo.items).toEqual([]);
    expect(await names('closing')).toEqual([]);
    expect(await names('archived')).toContain('Strong Communities');
    await follow(false);
    expect((await overview()).todo.items).toMatchObject([{ kind: 'fund_closing', id: fund.id }]);
    expect(await names('archived')).toEqual([]);
  });

  it('keeps its match in open data when it is changed while the Funding Map is off', async () => {
    const openFunderId = randomUUID();
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE finder.funder SET open_funder_id = $2 WHERE id = $1', [
        funder.id,
        openFunderId,
      ]),
    );
    const read = await ok<Funder>('GET', `/funders/${funder.id}`);
    expect(read.openFunderId).toBe(openFunderId);
    const saved = await ok<Funder>('PUT', `/funders/${funder.id}`, {
      ...funderBody({ about: 'Likes a call first.', openFunderId: read.openFunderId }),
      archived: false,
    });
    expect(saved).toMatchObject({ about: 'Likes a call first.', openFunderId });
  });

  it('is linked to its organisation in the shared record, whose page then has the bids', async () => {
    const [ours, theirs] = await Promise.all(
      [tenant, elsewhere].map((each) =>
        asMigratorIn(each.id, (client) => addOrganisation(client, each)),
      ),
    );
    const link = (organisationId: string | null | undefined) => ({
      ...funderBody({ organisationId }),
      archived: false,
    });
    const bidsTo = (id: string | undefined) =>
      ok<OrganisationBids>('GET', `/organisations/${String(id)}`);
    const none = () => refused('GET', `/organisations/${String(ours)}`);
    const [missing] = await none();
    expect(missing).toBe(404);

    const saved = await ok<Funder>('PUT', `/funders/${funder.id}`, link(ours));
    expect(saved.organisation).toEqual({ id: ours, name: expect.any(String) as string });
    expect((await bidsTo(ours)).funders).toEqual([{ id: funder.id, name: saved.name }]);
    // Another workspace's organisation is no different from one that does not exist.
    for (const id of [theirs, randomUUID()]) {
      expect(await refused('PUT', `/funders/${funder.id}`, link(id))).toEqual([
        expect.any(Number),
        'Choose an organisation from the results.',
      ]);
    }
    expect((await ok<Funder>('PUT', `/funders/${funder.id}`, link(null))).organisation).toBeNull();
    expect((await none())[0]).toBe(404);
  });

  it('finds nobody to suggest while the Funding Map is off, and says so', async () => {
    expect(await ok<SuggestionList>('GET', '/suggestions')).toMatchObject({
      mapOn: false,
      lookingFor: ['youth', 'digital skills'],
      suggestions: [],
    });
    await switchModule(tenant, 'atlas');
    expect(await ok<SuggestionList>('GET', '/suggestions')).toMatchObject({ mapOn: true });
    expect(
      await refused('POST', '/funders', funderBody({ name: 'Other', openFunderId: randomUUID() })),
    ).toEqual([expect.any(Number), 'Choose a funder from the list.']);
  });
});

describe('the answers kept to use again', () => {
  let answer: Answer;

  it('adds a version only when what an answer says changes', async () => {
    const body = {
      title: 'Who we are',
      topicId: null,
      reviewOn: day(-1),
      body: 'A small charity.',
    };
    answer = await ok<Answer>('POST', '/answers', body);
    expect(answer).toMatchObject({ words: 3, reviewDue: true, usedIn: 0 });
    const path = `/answers/${answer.id}`;
    const same = await ok<Answer>('PUT', path, { ...body, title: 'About us', archived: false });
    expect(same.versions).toHaveLength(1);
    answer = await ok<Answer>('PUT', path, {
      ...body,
      title: 'About us',
      reviewOn: day(100),
      body: 'A small charity in Brantmoor.',
      archived: false,
    });
    expect(answer.versions.map(({ number }) => number)).toEqual([2, 1]);
    expect(await refused('POST', '/answers', { ...body, title: 'ABOUT us' })).toEqual([
      expect.any(Number),
      'There is already one with this name.',
    ]);
    const { items } = await ok<AnswerList>('GET', '/answers?search=brantmoor');
    expect(items).toMatchObject([{ id: answer.id, reviewDue: false }]);
    expect((await ok<AnswerList>('GET', '/answers?show=review')).total).toBe(0);
  });

  it('are offered beside what the Organisation Profile says, once there is one', async () => {
    const found = await ok<Material>('GET', '/material?search=charity');
    expect(found).toMatchObject({ profile: null, answers: [{ title: 'About us' }] });
    await switchModule(tenant, 'passport');
    expect((await ok<Material>('GET', '/material')).profile).toBeNull();
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO passport.profile (tenant_id, name, purpose, created_by, updated_by)
         VALUES ($1, 'Brantmoor Digital', 'To help people get online.', $2, $2)`,
        [tenant.id, admin.id],
      ),
    );
    expect((await ok<Material>('GET', '/material')).profile).toEqual([
      { label: 'Name', text: 'Brantmoor Digital' },
      { label: 'Purpose', text: 'To help people get online.' },
    ]);
  });
});

describe('a bid', () => {
  const at = (rest = '') => `/bids/${bid.id}${rest}`;

  it('starts in the first stage, for a fund of its own funder and an owner who writes bids', async () => {
    bid = await ok<Bid>('POST', '/bids', bidBody(funder.id, { fundId: fund.id }));
    expect(bid).toMatchObject({
      stage: { name: 'Planning', kind: 'preparing' },
      daysLeft: 10,
      signOff: { state: 'needed', required: true },
      gaps: ['sign_off'],
    });
    expect(await refused('POST', '/bids', bidBody(funder.id, { fundId: randomUUID() }))).toEqual([
      expect.any(Number),
      'Choose a fund this funder runs.',
    ]);
    expect(await refused('POST', '/bids', bidBody(funder.id, { ownerId: signatory.id }))).toEqual([
      expect.any(Number),
      'Choose somebody from the list.',
    ]);
    const { owners } = await ok<{ owners: { id: string }[] }>('GET', '/owners');
    expect(owners.map(({ id }) => id).sort()).toEqual([admin.id, writer.id].sort());
    expect((await overview()).todo.items).toMatchObject([{ kind: 'bid_due', id: bid.id }]);
  });

  it('keeps the funder’s questions, each answer’s limit and where it started from', async () => {
    const ask = (question: string, count: number | null) => ({
      question,
      limit: count === null ? null : { kind: 'words', count },
    });
    bid = await ok<Bid>('POST', at('/questions'), {
      questions: [ask('Who are you?', 3), ask('What will you do?', null), ask('Why?', null)],
    });
    const [who, what, why] = bid.questions;
    expect(bid.gaps).toEqual(['questions_not_ready', 'sign_off']);
    const { answers } = await ok<Material>('GET', '/material');
    const from = answers[0];
    const reply = (body: object) => ({
      question: 'Who are you?',
      limit: { kind: 'words', count: 3 },
      answer: from?.body,
      ready: true,
      fromVersionId: from?.versionId,
      ...body,
    });
    bid = await ok<Bid>('PUT', at(`/questions/${who?.id ?? ''}`), reply({}));
    expect(bid.gaps).toContain('answer_too_long');
    expect(bid.questions[0]?.from).toMatchObject({
      name: 'About us',
      versionId: from?.versionId,
      version: 2,
      newer: false,
    });
    expect(await refused('PUT', at(`/questions/${who?.id ?? ''}`), reply({ answer: '' }))).toEqual([
      400,
      'Write an answer before you mark it ready.',
    ]);
    await ok('PUT', at(`/questions/${who?.id ?? ''}`), reply({ answer: 'A small charity' }));
    await ok('PUT', at(`/questions/${what?.id ?? ''}`), {
      question: 'What will you do?',
      limit: null,
      answer: 'Open a youth club.',
      ready: true,
      fromVersionId: null,
    });
    expect((await send(writer, 'DELETE', at(`/questions/${why?.id ?? ''}`))).statusCode).toBe(204);
    bid = await ok<Bid>('PUT', at('/question-order'), { ids: [what?.id, who?.id] });
    expect(bid.questions.map(({ question }) => question)).toEqual([
      'What will you do?',
      'Who are you?',
    ]);
    expect(bid.gaps).toEqual(['sign_off']);
    const kept = await ok<Answer>('GET', `/answers/${from === undefined ? '' : await aboutUs()}`);
    expect(kept.bids).toMatchObject([{ id: bid.id, version: 2 }]);
  });

  const aboutUs = async () => (await ok<AnswerList>('GET', '/answers')).items[0]?.id ?? '';

  it('keeps a budget, and says when what the funder pays is not what the bid asks for', async () => {
    const line = (what: string, paidBy: string, amountMinor: number) => ({
      headingId: null,
      what,
      year: 1,
      paidBy,
      amountMinor,
    });
    bid = await ok<Bid>('PUT', at('/budget'), {
      lines: [line('A youth worker', 'funder', 1_500_000), line('The hall', 'us', 300_000)],
    });
    expect(bid.gaps).toEqual(['budget_differs', 'sign_off']);
    bid = await ok<Bid>('PUT', at('/budget'), {
      lines: [line('A youth worker', 'funder', 2_000_000), line('The hall', 'us', 300_000)],
    });
    expect(bid.gaps).toEqual(['sign_off']);
    expect(
      await refused('PUT', at('/budget'), {
        lines: [{ ...line('A van', 'funder', 1), headingId: randomUUID() }],
      }),
    ).toEqual([expect.any(Number), 'Choose one from the list.']);
  });

  it('holds its stage to what the stage means', async () => {
    const stage = (await stages()).find(({ bids }) => bids > 0);
    const { id = '', name = '' } = stage ?? {};
    const turned = { name, kind: 'won', archived: false };
    expect(await refused('PUT', `/stages/${id}`, turned, admin)).toEqual([
      409,
      'What a stage means cannot change while bids are in it. Move them first.',
    ]);
    await ok('PUT', `/stages/${id}`, { ...turned, kind: stage?.kind }, admin);
  });

  it('keeps notes, files and tasks', async () => {
    bid = await ok<Bid>('POST', at('/notes'), { body: 'They like to hear about places.' });
    expect(bid.notes).toMatchObject([{ body: 'They like to hear about places.' }]);
    const uploaded = await api.inject({
      method: 'POST',
      url: `/api${AT}/files`,
      headers: {
        ...headersOf(writer),
        'content-type': 'application/octet-stream',
        'file-name': encodeFileNameHeader('Budget.pdf'),
        'idempotency-key': randomUUID(),
      },
      payload: PDF,
    });
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const { id: fileId } = uploaded.json<{ id: string }>();
    bid = await ok<Bid>('POST', at('/files'), { fileId, what: 'Our budget' });
    const file = bid.files[0];
    expect(file).toMatchObject({ what: 'Our budget', file: { name: 'Budget.pdf' } });
    expect(await refused('POST', at('/files'), { fileId, what: 'Again' })).toEqual([
      expect.any(Number),
      'Choose a file you have just added.',
    ]);
    const download = `/files/${file?.id ?? ''}/download`;
    expect((await send(writer, 'GET', at(download))).rawPayload.equals(PDF)).toBe(true);
    expect((await send(outsider, 'GET', at(download))).statusCode).toBe(404);
    expect((await send(writer, 'DELETE', at(`/files/${file?.id ?? ''}`))).statusCode).toBe(204);
    expect((await send(writer, 'GET', at(download))).statusCode).toBe(404);

    const task = {
      title: 'Ask for a letter of support',
      detail: '',
      dueOn: day(5),
      assigneeId: writer.id,
    };
    await ok('POST', at('/tasks'), task);
    const { tasks } = await ok<{ tasks: { title: string }[] }>('GET', at('/tasks'));
    expect(tasks).toMatchObject([{ title: 'Ask for a letter of support' }]);
  });

  it('goes to the funder only once somebody else has signed it off as it stands', async () => {
    const sent = { ...nothingYet, stageId: await stageOf('sent'), sentOn: day(0) };
    const tryMove = () => refused('POST', at('/move'), sent);
    const needed = [409, 'This bid must be signed off as it stands before it is sent.'];
    expect(await tryMove()).toEqual(needed);

    bid = await ok<Bid>('POST', at('/sign-off'));
    expect(bid.signOff).toMatchObject({ state: 'waiting', canDecide: false, canWithdraw: true });
    expect(await refused('POST', at('/sign-off'))).toEqual([
      409,
      'This bid is already waiting to be signed off.',
    ]);
    // It cannot change under whoever is reading it.
    expect(await refused('PUT', at('/budget'), { lines: [] })).toEqual([
      409,
      'This bid is waiting to be signed off. Take the request back to change it.',
    ]);
    // Nobody signs their own off, even with the right to sign.
    expect(
      (await send(writer, 'POST', at('/sign-off/decision'), { outcome: 'sign_off' })).statusCode,
    ).toBe(403);
    // The signatory is asked to sign it off and not to finish it, and the writer the other way about.
    const asked = async (who?: Actor) =>
      (await overview(who)).todo.items.filter(({ id }) => id === bid.id).map(({ kind }) => kind);
    expect(await asked(signatory)).toEqual(['sign_off']);
    expect(await asked()).toEqual(['bid_due']);

    const back = { outcome: 'turn_back', reasonCode: 'incorrect_details' };
    bid = await ok<Bid>('POST', at('/sign-off/decision'), back, signatory);
    expect(bid.signOff.state).toBe('turned_back');
    expect(await tryMove()).toEqual(needed);

    await ok('POST', at('/sign-off'));
    bid = await ok<Bid>('POST', at('/sign-off/withdraw'));
    expect(bid.signOff.state).toBe('needed');

    await ok('POST', at('/sign-off'));
    bid = await ok<Bid>('POST', at('/sign-off/decision'), { outcome: 'sign_off' }, signatory);
    expect(bid.signOff).toMatchObject({ state: 'signed_off', latest: { approvals: 1 } });
    expect(bid.gaps).toEqual([]);
  });

  it('needs signing off again once it says something else', async () => {
    const change = (askedMinor: number) =>
      ok<Bid>('PUT', at(), bidBody(funder.id, { fundId: fund.id, askedMinor }));
    expect((await change(1_900_000)).signOff.state).toBe('changed');
    expect(
      await refused('POST', at('/move'), {
        ...nothingYet,
        stageId: await stageOf('sent'),
        sentOn: day(0),
      }),
    ).toEqual([409, 'This bid must be signed off as it stands before it is sent.']);
    // Put back as it was, it is what was signed off.
    expect((await change(2_000_000)).signOff.state).toBe('signed_off');
    // Signed off for one funder, it is not signed off for another.
    const other = await ok<Funder>('POST', '/funders', funderBody({ name: 'Another funder' }));
    const moved = bidBody(other.id, { askedMinor: 2_000_000 });
    expect((await ok<Bid>('PUT', at(), moved)).signOff.state).toBe('changed');
    expect((await change(2_000_000)).signOff.state).toBe('signed_off');
    // An amount up to the line needs nobody.
    expect((await change(1_000_000)).signOff.required).toBe(false);
    await change(2_000_000);
  });

  it('cannot get round its sign-off by being dropped and brought back', async () => {
    const asked = await ok<Funder>('POST', '/funders', funderBody({ name: 'A third funder' }));
    const { id } = await ok<Bid>('POST', '/bids', bidBody(asked.id));
    await move(id, 'dropped');
    for (const kind of ['sent', 'won'] as const) {
      expect(
        await refused('POST', `/bids/${id}/move`, {
          ...nothingYet,
          stageId: await stageOf(kind),
          sentOn: day(0),
          decidedOn: kind === 'won' ? day(0) : null,
          awardedMinor: kind === 'won' ? 1 : null,
        }),
      ).toEqual([409, 'This bid must be signed off as it stands before it is sent.']);
    }
  });

  it('stays as it was sent, and waits for an answer', async () => {
    expect(
      await refused('POST', at('/move'), {
        ...nothingYet,
        stageId: await stageOf('sent'),
        sentOn: day(2),
      }),
    ).toEqual([400, 'Enter the day it was sent, which cannot be in the future.']);
    bid = await move(bid.id, 'sent', { sentOn: day(-30), expectedOn: day(-1) });
    expect(bid).toMatchObject({ stage: { kind: 'sent' }, sentOn: day(-30), daysLeft: null });
    const fixed =
      'This bid has been sent, so what it asked for does not change. Move it back first.';
    expect(await refused('PUT', at('/budget'), { lines: [] })).toEqual([409, fixed]);
    expect(await refused('PUT', at(), bidBody(funder.id, { askedMinor: 1 }))).toEqual([409, fixed]);
    expect(
      await refused('POST', at('/questions'), { questions: [{ question: 'More?', limit: null }] }),
    ).toEqual([409, fixed]);
    const { todo, waiting, waitingMinor } = await overview();
    expect([waiting, waitingMinor]).toEqual([1, 2_000_000]);
    expect(todo.items).toMatchObject([{ kind: 'answer_overdue', id: bid.id }]);
  });

  it('is won with an amount, and then has reports to send', async () => {
    const reports = at('/reports');
    const report = { name: 'First year report', dueOn: day(7), sentOn: null };
    expect(await refused('POST', reports, report)).toEqual([
      409,
      'Only a bid you won has reports to send.',
    ]);
    expect(
      await refused('PUT', at('/result'), {
        decidedOn: day(0),
        awardedMinor: 1,
        reasonId: null,
        feedback: '',
        learned: '',
      }),
    ).toEqual([409, expect.stringContaining('still open')]);
    const won = { ...nothingYet, stageId: await stageOf('won'), decidedOn: day(-2) };
    expect(await refused('POST', at('/move'), won)).toEqual([400, 'Enter how much was awarded.']);
    expect(await refused('POST', at('/move'), { ...won, awardedMinor: 0 })).toEqual([
      400,
      expect.stringMatching(/^Enter more than nothing\./),
    ]);
    const { choices } = await ok<{ choices: Choice[] }>('GET', '/choices');
    const reason = choices.find(({ list }) => list === 'result_reason');
    bid = await ok<Bid>('POST', at('/move'), {
      ...won,
      awardedMinor: 1_800_000,
      reasonId: reason?.id,
      feedback: 'Clear and local.',
    });
    expect(bid).toMatchObject({ awardedMinor: 1_800_000, reason: { id: reason?.id } });
    bid = await ok<Bid>('PUT', at('/result'), {
      decidedOn: day(-2),
      awardedMinor: 1_700_000,
      reasonId: reason?.id,
      feedback: 'Clear and local.',
      learned: 'Name the street.',
    });
    expect(bid).toMatchObject({ awardedMinor: 1_700_000, learned: 'Name the street.' });

    bid = await ok<Bid>('POST', reports, report);
    const due = bid.reports[0];
    expect(due).toMatchObject({ daysLeft: 7, sentOn: null });
    expect((await overview()).todo.items).toMatchObject([{ kind: 'report_due', id: bid.id }]);
    const one = `${reports}/${due?.id ?? ''}`;
    bid = await ok<Bid>('PUT', one, { ...report, sentOn: day(0) });
    expect(bid.reports[0]).toMatchObject({ daysLeft: null, sentOn: day(0) });
    expect((await overview()).todo.items).toEqual([]);
    await ok<Bid>('PUT', one, { ...report, name: 'The last report', dueOn: day(372) });
    expect((await send(writer, 'DELETE', one)).statusCode).toBe(204);
    // Put off, renamed or removed, the bid's own history says so, and what it said (#1215).
    const { events: seen } = await ok<{ events: { entityId: string; changes: object }[] }>(
      'GET',
      at('/history'),
    );
    const told = seen.filter(({ entityId }) => entityId === due?.id).map(({ changes }) => changes);
    expect(told).toEqual([
      {
        'finder.bid_report.name': { before: 'The last report', after: null },
        'finder.bid_report.due_on': { before: day(372), after: null },
      },
      {
        'finder.bid_report.name': { before: report.name, after: 'The last report' },
        'finder.bid_report.due_on': { before: report.dueOn, after: day(372) },
        'finder.bid_report.sent_on': { before: day(0), after: null },
      },
      { 'finder.bid_report.sent_on': { before: null, after: day(0) } },
      {
        'finder.bid_report.name': { before: null, after: report.name },
        'finder.bid_report.due_on': { before: null, after: report.dueOn },
      },
    ]);
  });

  it('keeps how it went when it is moved from a page opened before that was said (#1213)', async () => {
    const opened = bid.updatedAt;
    const waiting = { ...nothingYet, stageId: await stageOf('sent'), sentOn: day(-30) };
    const from = (openedAt: string) =>
      send(writer, 'POST', `/bids/${bid.id}/move`, waiting, randomUUID(), openedAt);
    bid = await ok<Bid>('PUT', at('/result'), {
      decidedOn: bid.decidedOn,
      awardedMinor: bid.awardedMinor,
      reasonId: bid.reason?.id ?? null,
      feedback: 'Clear, local and ready to start.',
      learned: bid.learned,
    });
    const refused = await from(opened);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json()).toMatchObject({ type: staleProblem.type });
    expect(await ok<Bid>('GET', at())).toEqual(bid);
  });

  it('is found by its words, its stage, its funder and its owner', async () => {
    const lost = await ok<Bid>(
      'POST',
      '/bids',
      bidBody(funder.id, { title: 'A repair cafe', askedMinor: 500_000 }),
    );
    await move(lost.id, 'sent', { sentOn: day(-20) });
    await move(lost.id, 'lost', { sentOn: day(-20), decidedOn: day(-10) });
    const euros = await ok<Bid>(
      'POST',
      '/bids',
      bidBody(funder.id, { title: 'An exchange', currency: 'EUR', deadlineOn: null }),
    );
    // Not in the workspace's own currency, so the amount cannot be held against the line.
    expect(euros.signOff.required).toBe(true);
    const list = async (query: string) =>
      (await ok<BidList>('GET', `/bids${query}`)).items.map(({ title }) => title);
    expect(await list('')).toEqual(['An exchange']);
    expect(await list('?show=won')).toEqual([bid.title]);
    expect(await list('?show=all&search=repair')).toEqual(['A repair cafe']);
    expect(await list(`?show=all&funder=${funder.id}&sort=asked`)).toHaveLength(3);
    expect(await list(`?show=all&owner=${admin.id}`)).toEqual([]);
    const board = await ok<Board>('GET', '/board');
    const planning = ({ columns }: Board) => columns.filter(({ total }) => total > 0);
    expect(planning(board)).toMatchObject([
      { stage: { name: 'Planning' }, total: 1, askedMinor: 0 },
    ]);
    // With no rate to turn it into pounds the money is left out, and the page is told.
    expect(board.missingRates).toEqual(['EUR']);
    expect((await overview()).missingRates).toEqual(['EUR']);
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.exchange_rate', {
        tenant_id: tenant.id,
        currency: 'EUR',
        base_currency: 'GBP',
        rate: '0.5',
        effective_on: day(-1),
        created_by: admin.id,
      }),
    );
    const rated = await ok<Board>('GET', '/board');
    expect(planning(rated)).toMatchObject([{ askedMinor: (euros.askedMinor ?? 0) / 2 }]);
    expect(rated.missingRates).toEqual([]);
    expect((await overview()).stages.find(({ bids }) => bids > 0)?.askedMinor).toBe(
      (euros.askedMinor ?? 0) / 2,
    );
    const dropped = await move(euros.id, 'dropped');
    expect(dropped.decidedOn).toBe(day(0));
    expect((await move(euros.id, 'preparing')).decidedOn).toBeNull();
    expect(await ok<Funder>('GET', `/funders/${funder.id}`)).toMatchObject({
      openBids: 1,
      won: 1,
      lost: 1,
      wonMinor: 1_700_000,
    });
  });

  it('counts towards the win rate, the money won and how long a funder takes', async () => {
    const figures = await ok<Figures>('GET', '/figures?by=reason');
    expect(figures).toMatchObject({
      currency: 'GBP',
      daysToHear: 19,
      missingRates: [],
    });
    const sum = (key: 'sent' | 'won' | 'lost' | 'wonMinor') =>
      figures.years.reduce((total, year) => total + year[key], 0);
    expect([sum('sent'), sum('won'), sum('lost'), sum('wonMinor')]).toEqual([2, 1, 1, 1_700_000]);
    expect(figures.total.winRate).toBe(50);
    expect(figures.rows.map(({ name }) => name)).toEqual([bid.reason?.name, '']);
    const byOwner = await ok<Figures>('GET', '/figures?by=owner');
    expect(byOwner.rows).toMatchObject([{ id: writer.id, sent: 2 }]);
    expect((await refused('GET', '/figures?from=2026&to=2025'))[0]).toBe(400);
  });

  it('adds money won in another currency to its funder and its year', async () => {
    const other = await ok<Funder>('POST', '/funders', funderBody({ name: 'A fund in euros' }));
    const euros = await ok<Bid>(
      'POST',
      '/bids',
      bidBody(other.id, { title: 'A twinning visit', currency: 'EUR', askedMinor: 90_000 }),
    );
    const rules = Object.fromEntries(
      Object.entries(await ok<FinderSettings>('GET', '/settings')).filter(
        ([key]) => key !== 'currency' && key !== 'updatedAt',
      ),
    );
    await ok('PUT', '/settings', { ...rules, signOff: 'never', signOffOverMinor: null }, admin);
    const { total: before } = await ok<Figures>('GET', '/figures');
    await move(euros.id, 'sent', { sentOn: day(0) });
    await move(euros.id, 'won', { sentOn: day(0), decidedOn: day(0), awardedMinor: 80_000 });
    const { total: after, missingRates } = await ok<Figures>('GET', '/figures');
    expect([after.askedMinor - before.askedMinor, after.wonMinor - before.wonMinor]).toEqual([
      45_000, 40_000,
    ]);
    expect(missingRates).toEqual([]);
    const { items } = await ok<FunderList>('GET', '/funders');
    expect(items.find(({ id }) => id === other.id)?.wonMinor).toBe(40_000);
    await ok('PUT', '/settings', rules, admin);
  });

  it('takes its deadline from the fund, and says when it asks for more or comes too late (#1214)', async () => {
    const small = await ok<Fund>(
      'POST',
      '/funds',
      fundBody(funder.id, {
        name: 'Small Steps',
        smallestMinor: null,
        largestMinor: 100_000,
        closesOn: day(5),
      }),
    );
    const change = (part: object) => bidBody(funder.id, { fundId: small.id, ...part });
    const made = await ok<Bid>('POST', '/bids', change({ askedMinor: 450_000, deadlineOn: null }));
    expect(made.deadlineOn).toBe(day(5));
    expect(made.gaps).toContain('over_fund_limit');
    expect((await overview()).todo.items).toContainEqual(
      expect.objectContaining({ kind: 'bid_due', id: made.id, on: day(5) }),
    );
    const late = await ok<Bid>(
      'PUT',
      `/bids/${made.id}`,
      change({ askedMinor: 100_000, deadlineOn: day(45) }),
    );
    expect(late.gaps).toContain('after_fund_closes');
    expect(late.gaps).not.toContain('over_fund_limit');
    // Another currency is not held against the fund's own, and an emptied date is the fund's again.
    const euros = await ok<Bid>(
      'PUT',
      `/bids/${made.id}`,
      change({ askedMinor: 450_000, currency: 'EUR', deadlineOn: null }),
    );
    expect(euros.deadlineOn).toBe(day(5));
    expect(euros.gaps.filter((gap) => gap.includes('fund'))).toEqual([]);
    await move(made.id, 'dropped');
  });

  it('says who changed what, and never what a bid says', async () => {
    const { events: seen } = await ok<{ events: { action: string }[] }>('GET', at('/history'));
    expect(seen.map(({ action }) => action)).toEqual(
      expect.arrayContaining(['finder.bid.added', 'finder.bid.moved', 'finder.bid.signed_off']),
    );
    const recorded = JSON.stringify(await events(tenant, 'finder.bid.result_changed'));
    expect(recorded).toContain('1700000');
    expect(recorded).not.toContain('Name the street');
    for (const path of [`/funders/${funder.id}/history`, `/funds/${fund.id}/history`]) {
      expect((await ok<{ events: object[] }>('GET', path)).events.length, path).toBeGreaterThan(0);
    }
  });

  it('keeps each answer and budget as it was before somebody changed it', async () => {
    type Seen = { changes: Record<string, { before?: unknown; after?: unknown }> };
    const { events: seen } = await ok<{ events: Seen[] }>('GET', at('/history'));
    const said = (field: string) => seen.flatMap(({ changes }) => changes[field]?.before ?? []);
    const { answers } = await ok<Material>('GET', '/material');
    expect(said('finder.bid_question.answer')).toContain(answers[0]?.body);
    expect(said('finder.bid_question.question')).toContain('Why?');
    expect(said('finder.budget_line.what')).toContain(
      [
        'A youth worker, year 1, paid by this funder, £15,000',
        'The hall, year 1, paid by us, £3,000',
      ].join('\n'),
    );
  });

  it('is the same bid when a request is sent twice', async () => {
    const key = randomUUID();
    const body = bidBody(funder.id, { title: 'Sent twice' });
    const [first, second] = [
      await send(writer, 'POST', '/bids', body, key),
      await send(writer, 'POST', '/bids', body, key),
    ];
    expect([first.statusCode, second.statusCode]).toEqual([201, 201]);
    expect(second.json<Bid>().id).toBe(first.json<Bid>().id);
  });
});

describe('a save made from a copy that is out of date', () => {
  /** What a record says now, and when that last changed. */
  type Now = () => Promise<{ readonly at: string; readonly says: unknown }>;

  /** Two saves from one copy: the second is refused and changes nothing, then goes through from the new one. */
  const refusesStale = async (path: string, [first, second]: [object, object], now: Now) => {
    const save = (body: object, openedAt: string) =>
      send(admin, 'PUT', path, body, undefined, openedAt);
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
  const said = async (path: string, field: string) => {
    type Seen = { changes: Record<string, { before?: unknown }> };
    const { events: seen } = await ok<{ events: Seen[] }>('GET', `${path}/history`);
    return seen.flatMap(({ changes }) => changes[field]?.before ?? []);
  };
  const row = <T extends { id: string; updatedAt: string }>(rows: readonly T[], id: string) => {
    const found = rows.find((each) => each.id === id);
    return { at: found?.updatedAt ?? '', says: found };
  };

  it('is refused for a stage, a list, a fit question and the order of either', async () => {
    const stage = await ok<Stage>('POST', '/stages', { name: 'Parked', kind: 'dropped' }, admin);
    const stageAs = (name: string) => ({ name, kind: 'dropped', archived: true });
    await refusesStale(`/stages/${stage.id}`, [stageAs('Resting'), stageAs('Asleep')], async () =>
      row(await stages(), stage.id),
    );
    const choice = await ok<Choice>(
      'POST',
      '/choices',
      { list: 'budget_heading', name: 'Boats' },
      admin,
    );
    await refusesStale(
      `/choices/${choice.id}`,
      [
        { name: 'Canoes', archived: false },
        { name: 'Rafts', archived: true },
      ],
      async () => row((await ok<{ choices: Choice[] }>('GET', '/choices')).choices, choice.id),
    );
    const asks = (question: string, guidance: string) => ({
      question,
      guidance,
      weight: 1,
      must: false,
    });
    const listed = () =>
      ok<{ questions: FitQuestion[]; updatedAt: string | null }>('GET', '/fit-questions');
    const asked = await ok<FitQuestion>(
      'POST',
      '/fit-questions',
      asks('Is it near?', 'Within an hour.'),
      admin,
    );
    await refusesStale(
      `/fit-questions/${asked.id}`,
      [
        { ...asks('Is it close?', ''), archived: false },
        { ...asks('Is it far?', ''), archived: true },
      ],
      async () => row((await listed()).questions, asked.id),
    );
    const recorded = JSON.stringify([
      ...(await events(tenant, 'finder.stage.changed')),
      ...(await events(tenant, 'finder.choice.changed')),
      ...(await events(tenant, 'finder.fit_question.changed')),
    ]);
    for (const words of ['Parked', 'Boats', 'Is it near?', 'Within an hour.']) {
      expect(recorded).toContain(words);
    }

    const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
    const stageIds = ids(await stages());
    await refusesStale(
      '/stage-order',
      [{ ids: [...stageIds].reverse() }, { ids: stageIds }],
      async () => {
        const { stages: says, updatedAt } = await ok<{ stages: Stage[]; updatedAt: string }>(
          'GET',
          '/stages',
        );
        return { at: updatedAt, says };
      },
    );
    const questionIds = ids((await listed()).questions);
    await refusesStale(
      '/fit-question-order',
      [{ ids: [...questionIds].reverse() }, { ids: questionIds }],
      async () => {
        const { questions: says, updatedAt } = await listed();
        return { at: updatedAt ?? '', says };
      },
    );
  });

  it('is refused for a fund and somebody at a funder', async () => {
    const other = await ok<Funder>('POST', '/funders', funderBody({ name: 'Tidewater Fund' }));
    const { id } = await ok<Fund>('POST', '/funds', fundBody(other.id, { about: 'For boats.' }));
    const as = (change: object) => ({ ...fundFields(), archived: false, ...change });
    await refusesStale(
      `/funds/${id}`,
      [as({ name: 'Small boats' }), as({ name: 'Big boats' })],
      async () => {
        const says = await ok<Fund>('GET', `/funds/${id}`);
        return { at: says.updatedAt, says };
      },
    );
    expect(await said(`/funds/${id}`, 'finder.fund.about')).toEqual(['For boats.']);
    expect(await said(`/funds/${id}`, 'finder.fund.name')).toContain('Small boats');

    const { contacts } = await ok<Funder>('POST', `/funders/${other.id}/contacts`, {
      personId: null,
      newPerson: { givenName: 'Perla', familyName: 'Quill', email: 'perla.quill@example.org' },
      role: 'Officer',
      isMain: false,
    });
    const contact = contacts[0]?.id ?? '';
    await refusesStale(
      `/funders/${other.id}/contacts/${contact}`,
      [
        { role: 'Manager', isMain: true },
        { role: 'Director', isMain: false },
      ],
      async () => row((await ok<Funder>('GET', `/funders/${other.id}`)).contacts, contact),
    );
    expect(JSON.stringify(await events(tenant, 'finder.funder_contact.changed'))).toContain(
      'Officer',
    );
  });

  it('is refused for a bid’s budget, the order of its questions and how it went', async () => {
    const made = await ok<Bid>('POST', '/bids', bidBody(funder.id, { title: 'A boathouse' }));
    const path = `/bids/${made.id}`;
    const now = (at: 'updatedAt' | 'questionsUpdatedAt' | 'budgetUpdatedAt') => async () => {
      const says = await ok<Bid>('GET', path);
      return { at: says[at], says };
    };
    const lines = (...what: string[]) => ({
      lines: what.map((each) => ({
        headingId: null,
        what: each,
        year: 1,
        paidBy: 'us',
        amountMinor: 100,
      })),
    });
    // Two people can write the first budget at once, and one can clear what the other has read.
    expect(made.budgetUpdatedAt).toBe(new Date(0).toISOString());
    await refusesStale(`${path}/budget`, [lines('Oars'), lines()], now('budgetUpdatedAt'));
    const { budgetUpdatedAt } = await ok<Bid>('PUT', `${path}/budget`, lines('Sails'));
    await ok('PUT', `${path}/budget`, lines());
    const cleared = await send(
      writer,
      'PUT',
      `${path}/budget`,
      lines('Sails', 'Rope'),
      undefined,
      budgetUpdatedAt,
    );
    expect(cleared.statusCode).toBe(409);

    const asks = (...questions: string[]) => ({
      questions: questions.map((question) => ({ question, limit: null })),
    });
    const { questions } = await ok<Bid>('POST', `${path}/questions`, asks('Who?', 'Why?'));
    const [who = '', why = ''] = questions.map(({ id }) => id);
    await refusesStale(
      `${path}/question-order`,
      [{ ids: [why, who] }, { ids: [who, why] }],
      now('questionsUpdatedAt'),
    );
    // An answer is not a change to the order, nor is the order one to what the bid itself says.
    const before = await ok<Bid>('GET', path);
    expect(before.updatedAt).toBe(made.updatedAt);
    await ok('PUT', `${path}/questions/${who}`, {
      question: 'Who?',
      limit: null,
      answer: 'Us.',
      ready: false,
      fromVersionId: null,
    });
    expect((await ok<Bid>('GET', path)).questionsUpdatedAt).toBe(before.questionsUpdatedAt);
    await ok('DELETE', `${path}/questions/${who}`);
    expect((await ok<Bid>('GET', path)).questionsUpdatedAt).not.toBe(before.questionsUpdatedAt);

    await move(made.id, 'dropped', { learned: 'Too far from the water.' });
    const result = (learned: string) => ({
      decidedOn: null,
      awardedMinor: null,
      reasonId: null,
      feedback: '',
      learned,
    });
    await refusesStale(
      `${path}/result`,
      [result('Too wet.'), result('Too dry.')],
      now('updatedAt'),
    );
    expect(await said(path, 'finder.bid.learned')).toEqual(
      expect.arrayContaining(['Too far from the water.', 'Too wet.']),
    );
    expect(JSON.stringify(await events(tenant, 'finder.bid.result_changed'))).not.toContain(
      'Too wet.',
    );
  });
});

describe('who may use it', () => {
  it('answers another workspace as if there were nothing there', async () => {
    const [bidAt, funderAt, fundAt] = [
      `/bids/${bid.id}`,
      `/funders/${funder.id}`,
      `/funds/${fund.id}`,
    ];
    const fields = fundFields();
    const tries: [Method, string, object?][] = [
      ['GET', bidAt],
      ['PUT', bidAt, bidBody(funder.id)],
      ['POST', `${bidAt}/move`, { ...nothingYet, stageId: randomUUID() }],
      ['PUT', `${bidAt}/budget`, { lines: [] }],
      ['POST', `${bidAt}/notes`, { body: 'Hello' }],
      ['POST', `${bidAt}/sign-off`],
      ['GET', `${bidAt}/tasks`],
      ['GET', funderAt],
      ['PUT', funderAt, { ...funderBody({ ownerId: null }), archived: true }],
      ['GET', fundAt],
      ['PUT', fundAt, { ...fields, archived: true }],
    ];
    for (const [method, path, body] of tries) {
      expect((await send(outsider, method, path, body)).statusCode, `${method} ${path}`).toBe(404);
    }
    expect((await ok<BidList>('GET', '/bids?show=all', undefined, outsider)).total).toBe(0);
  });

  it('lets a signatory read and sign, a manager write, and nobody else see any of it', async () => {
    const analyst = await addActor(tenant, ['analyst']);
    for (const definition of Object.values(finderRoutes)) {
      // A raw upload is refused for having no file before anybody asks who sent it.
      if (definition === finderRoutes.uploadBidFile) continue;
      const path = definition.path
        .slice(AT.length)
        .replace(/:[a-zA-Z]+/g, '00000000-0000-4000-8000-000000000000');
      const response = await send(analyst, definition.method, path);
      expect(response.statusCode, `${definition.method} ${path}`).toBe(403);
    }
    await ok('GET', `/bids/${bid.id}`, undefined, signatory);
    expect((await send(signatory, 'POST', '/bids', bidBody(funder.id))).statusCode).toBe(403);
  });
});
