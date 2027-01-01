// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management through the whole API against the test database as app_api
// (ADR 0081), with the emergency access it is the first tool to need
// (ADR 0037): a case from referral to its close, who may open it, what a
// member who may not is told, and what is left when it is erased. Files go
// through the development SeaweedFS and clamd. Every name is invented.

import { randomUUID } from 'node:crypto';

import {
  caseMessages,
  caseRefusals,
  caseRoutes,
  defaultCaseLists,
  noFormFields,
  type Assessment,
  type AssessmentDesign,
  type AssessmentForm,
  type Case,
  type CaseFigures,
  type CaseNote,
  type CaseOptions,
  type CaseOverview,
  type CasePage,
  type CaseService,
  type LookUp,
  type NotePage,
  type WaitingResponses,
} from '@pixel-scientists/cases/contracts';
import { createDatabase, withTenant } from '@pixel-scientists/db';
import { staleProblem } from '@pixel-scientists/domain/api';
import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import { tokenHash } from '../../../../packages/db/test/auth/fixtures.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addFormsParts, anonymousRow } from '../../../../packages/db/test/forms/fixtures.ts';
import { frameworkRow, outcomeRow } from '../../../../packages/db/test/impact/fixtures.ts';
import { teamMemberRow, teamRow } from '../../../../packages/db/test/teams/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { expectChecksItsCopy } from '../../test/opened-at.ts';
import { addMember, events, png, type Member } from '../../test/settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig, Secret } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { createFileService, loadFileSettings } from '../platform/files/index.ts';
import { workerModuleJobs } from '../worker/module-jobs.ts';
import { caseEraseDueQueue, eraseDueJob } from './cases.ts';

vi.setConfig({ testTimeout: 60_000 });

const config = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41499',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const auth = testAuth();
const workerSettings = databaseSettings('app_worker', 2);
const worker = createDatabase<unknown>({
  host: workerSettings.host,
  port: workerSettings.port,
  database: workerSettings.database,
  password: workerSettings.password,
  role: 'app_worker',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

let api: FastifyInstance;
let database: ApiDatabase;
let jobs: Awaited<ReturnType<ApiDatabase['startJobs']>>;
let tenant: TestTenant;
let other: TestTenant;
/** Takes referrals in, and is in the intake team. */
let intake: Member;
/** Works on cases, on none of them unless a test says so. */
let colleague: Member;
let manager: Member;
let lead: Member;
let secondLead: Member;
let admin: Member;
let stranger: Member;
let team: string;
let framework: string;
let outcome: string;
/** Its cases open only to the people on them. */
let closedService: CaseService;
/** Its cases open to everyone who works on cases. */
let openService: CaseService;

const serviceInput = {
  description: '',
  waitDays: 28,
  contactDays: 21,
  reviewDays: 90,
  keepMonths: 72,
  reminderDays: null,
  frameworkId: null,
  formId: null,
  formFields: noFormFields,
  inUse: true,
};

beforeAll(async () => {
  const logger = createLogger({ level: 'error' });
  database = openDatabase(config.database, logger);
  jobs = await database.startJobs(() => undefined);
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(loadFileSettings(process.env)),
    auth: auth.module,
    ...composeModules({
      publicTenants: database.publicTenants,
      jobs,
      settings: {
        crm: undefined,
        marketing: undefined,
        forms: undefined,
        assure: { registryKeys: {}, sanctionsListUrl: undefined },
        connect: { secret: { current: 1, versions: new Map([[1, new Secret('a'.repeat(64))]]) } },
      },
    }),
  });
  tenant = await createTestTenant();
  other = await createTestTenant();
  intake = await addMember(tenant, 'console', 'case_worker');
  colleague = await addMember(tenant, 'console', 'case_worker');
  manager = await addMember(tenant, 'console', 'case_manager');
  lead = await addMember(tenant, 'console', 'safeguarding_lead');
  secondLead = await addMember(tenant, 'console', 'safeguarding_lead');
  admin = await addMember(tenant, 'console', 'tenant_admin');
  stranger = await addMember(other, 'console', 'case_manager');
  for (const each of [tenant, other]) {
    await switchModule(each, 'cases');
    await switchModule(each, 'impact');
  }
  await asMigratorIn(tenant.id, async (client) => {
    const by = intake.membershipId;
    team = await insertRow(client, 'app.team', teamRow(tenant, by));
    for (const member of [intake, manager]) {
      await insertRow(
        client,
        'app.team_member',
        teamMemberRow(tenant, team, member.membershipId, by),
      );
    }
    framework = await insertRow(client, 'impact.framework', frameworkRow(tenant, by));
    outcome = await insertRow(client, 'impact.outcome', outcomeRow(tenant, framework));
  });
  closedService = await ok(
    send(admin, 'POST', '/console/case-services', {
      ...serviceInput,
      name: 'Family support',
      opensTo: 'people_on_it',
      intakeTeamId: team,
      frameworkId: framework,
    }),
  );
  openService = await ok(
    send(admin, 'POST', '/console/case-services', {
      ...serviceInput,
      name: 'Drop-in advice',
      opensTo: 'everyone',
      intakeTeamId: null,
    }),
  );
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
  await worker.destroy();
});

const headersOf = (member: Member, recent = true) =>
  auth.as({
    app: 'console',
    session: testSession({
      app: 'console',
      userId: member.userId,
      tenant: member.tenant.id,
      recentAuthAt: recent ? new Date() : new Date(Date.now() - 86_400_000),
    }),
  });

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function send(
  member: Member,
  method: Method,
  path: string,
  body?: object,
  key: string = randomUUID(),
  openedAt?: string,
) {
  return api.inject({
    method,
    url: `/api${path}`,
    headers: {
      ...headersOf(member),
      ...(method === 'POST' ? { 'idempotency-key': key } : {}),
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
    },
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

const someone = {
  givenName: 'Synthetic',
  familyName: 'Person',
  knownAs: '',
  pronouns: '',
  bornOn: '1990-04-12',
  email: '',
  emailReminders: false,
  phone: '01632 960 001',
  address: '',
  language: '',
  contactAdvice: 'Do not leave a voicemail.',
  emergencyContact: '',
};

const today = () => new Date().toISOString().slice(0, 10);

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const referral = (service: CaseService, change: object = {}) => ({
  clientId: null,
  client: someone,
  serviceId: service.id,
  referredOn: daysAgo(10),
  priority: 'normal',
  source: 'self',
  reason: 'Needs help with an invented housing problem.',
  referrer: '',
  referrerContact: '',
  formResponseId: null,
  ...change,
});

const refer = (service: CaseService, change: object = {}, member: Member = intake) =>
  ok<Case>(send(member, 'POST', '/console/cases', referral(service, change)));

const at = (of: { id: string }, rest = '') => `/console/cases/${of.id}${rest}`;

const read = (of: { id: string }, member: Member = intake) => ok<Case>(send(member, 'GET', at(of)));

const list = (member: Member, query = '') =>
  ok<CasePage>(send(member, 'GET', `/console/cases${query}`));

const assign = (of: { id: string }, member: Member, kind = 'assigned') =>
  ok<Case>(
    send(manager, 'POST', at(of, '/people'), {
      kind,
      memberId: member.membershipId,
      teamId: null,
    }),
  );

const move = (of: { id: string }, to: string, on: string, reason: string | null = null) =>
  send(manager, 'POST', at(of, '/move'), { to, on, reason });

/** A case in the closed service, open and in the intake worker's caseload. */
async function opened(on = daysAgo(5)): Promise<Case> {
  const made = await refer(closedService);
  await assign(made, intake);
  return ok(move(made, 'open', on));
}

const aboutCase = async (action: string, id: string) =>
  (await events(tenant, action)).filter((event) => event.entity_id === id);

describe('taking a referral in', () => {
  it('puts the intake team and whoever took it in on the case, and keeps it to them', async () => {
    const made = await refer(closedService);
    expect(made).toMatchObject({
      reference: expect.stringMatching(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/) as string,
      clientName: 'Synthetic Person',
      state: 'referred',
      restricted: true,
      late: false,
      can: { work: true, allocate: false, restrict: false },
    });
    expect(made.on.map(({ team: named, member }) => named?.id ?? member?.id)).toEqual([
      team,
      intake.membershipId,
    ]);
    // The manager is in the team; the colleague is not.
    expect((await read(made, manager)).id).toBe(made.id);
    await refused(send(colleague, 'GET', at(made)), 404);
    await refused(send(stranger, 'GET', at(made)), 404);
    const [created] = await aboutCase('cases.case.created', made.id);
    expect(JSON.stringify(created)).not.toContain('Synthetic');
  });

  it('answers the same request again with the same case', async () => {
    const key = randomUUID();
    const body = referral(closedService);
    const first = await ok<Case>(send(intake, 'POST', '/console/cases', body, key));
    const again = await ok<Case>(send(intake, 'POST', '/console/cases', body, key));
    expect(again.id).toBe(first.id);
  });

  it('tells the second of two people who change one person’s details, and lets both save again', async () => {
    const made = await refer(openService);
    const save = (member: Member, address: string, openedAt?: string) =>
      send(member, 'PUT', at(made, '/client'), { ...someone, address }, randomUUID(), openedAt);
    const { client } = await ok<Case>(save(intake, '1 First Street', made.client?.updatedAt));
    expect(client?.address).toBe('1 First Street');
    await refused(
      save(colleague, '2 Second Street', made.client?.updatedAt),
      409,
      staleProblem.detail,
    );
    // Both locks are taken in one order, so one save that was checked waits for one that was not.
    await Promise.all([
      ok(save(colleague, '2 Second Street')),
      save(intake, '3 Third Street', client?.updatedAt),
      ok(save(colleague, '2 Second Street')),
    ]);
  });

  it('starts another case for someone the member can already open, and for nobody else', async () => {
    const first = await refer(closedService);
    const client = first.client?.id ?? '';
    const second = await refer(openService, { client: null, clientId: client });
    expect(second.restricted).toBe(false);
    expect(second.client?.otherCases.map(({ id }) => id)).toEqual([first.id]);
    // Someone who can open only the second is not told that there is a first.
    expect((await read(second, colleague)).client?.otherCases).toEqual([]);
    const hidden = (await refer(closedService)).client?.id ?? '';
    await refused(
      send(
        colleague,
        'POST',
        '/console/cases',
        referral(openService, { client: null, clientId: hidden }),
      ),
      404,
    );
  });

  it('refuses a day in the future, a choice put away, and a member who only sees figures', async () => {
    await refused(
      send(intake, 'POST', '/console/cases', referral(openService, { referredOn: '2099-01-01' })),
      400,
      caseRefusals.tooLate,
    );
    await refused(
      send(intake, 'POST', '/console/cases', referral(openService, { priority: 'nonesuch' })),
      409,
      caseRefusals.listGone,
    );
    await refused(send(admin, 'POST', '/console/cases', referral(openService)), 403);
    await refused(send(admin, 'GET', '/console/cases'), 403);
  });

  it('shows what a form brought in to the team that would have the case, until one of them takes it in', async () => {
    await switchModule(tenant, 'forms');
    const { form, response } = await asMigratorIn(tenant.id, async (client) => {
      const parts = await addFormsParts(client, tenant);
      return {
        form: parts.form,
        response: await insertRow(client, 'forms.response', anonymousRow(tenant, parts)),
      };
    });
    const service = await ok<CaseService>(
      send(admin, 'POST', '/console/case-services', {
        ...serviceInput,
        name: 'Referred by form',
        opensTo: 'people_on_it',
        intakeTeamId: team,
        formId: form,
        formFields: { ...noFormFields, givenName: 'f_name' },
      }),
    );
    const waiting = (member: Member) =>
      ok<WaitingResponses>(send(member, 'GET', '/console/case-referrals'));

    const mine = await waiting(intake);
    expect(mine.takesAny).toBe(true);
    expect(mine.responses).toMatchObject([
      { id: response, service: { id: service.id }, boxes: { givenName: 'Synthetic Person' } },
    ]);
    // A case worker outside the intake team is not told that anything waits.
    expect(await waiting(colleague)).toEqual({ responses: [], more: false, takesAny: false });
    expect(
      (await ok<CaseOverview>(send(colleague, 'GET', '/console/case-overview'))).formCount,
    ).toBe(0);
    const body = referral(service, { source: 'website', formResponseId: response });
    await refused(send(colleague, 'POST', '/console/cases', body), 409, caseRefusals.formNoAccess);
    await refused(send(admin, 'GET', '/console/case-referrals'), 403);

    const made = await ok<Case>(send(intake, 'POST', '/console/cases', body));
    expect(made).toMatchObject({ fromForm: true, restricted: true, state: 'referred' });
    expect((await waiting(intake)).responses).toEqual([]);
    await refused(send(manager, 'POST', '/console/cases', body), 409);

    // Once the service opens its cases to everyone, so do the referrals of its form.
    await ok(
      send(admin, 'PUT', `/console/case-services/${service.id}`, {
        ...serviceInput,
        name: 'Referred by form',
        opensTo: 'everyone',
        intakeTeamId: null,
        formId: form,
        formFields: { ...noFormFields, givenName: 'f_name' },
      }),
    );
    expect((await waiting(colleague)).takesAny).toBe(true);
  });
});

describe('who can open a case', () => {
  it('lists, counts and finds only the cases a member can open', async () => {
    const hidden = await refer(closedService, {
      client: { ...someone, familyName: 'Hiddenname' },
    });
    const shown = await refer(openService, { client: { ...someone, familyName: 'Hiddenname' } });
    const theirs = await list(colleague, '?view=all&q=Hiddenname');
    expect(theirs.cases.map(({ id }) => id)).toEqual([shown.id]);
    expect(theirs.total).toBe(1);
    const all = await list(intake, '?view=all&q=Hiddenname');
    expect(all.cases.map(({ id }) => id).sort()).toEqual([hidden.id, shown.id].sort());
    expect((await list(colleague, `?view=all&q=${hidden.reference}`)).total).toBe(0);
    const clients = await ok<{ clients: { reference: string }[] }>(
      send(colleague, 'GET', '/console/case-clients?q=Hiddenname'),
    );
    expect(clients.clients.map(({ reference }) => reference)).toEqual([shown.reference]);
    // Being shown on a list is a reading of the case, by name.
    expect(await aboutCase('cases.case.listed', shown.id)).toContainEqual(
      expect.objectContaining({ actor_id: colleague.membershipId }),
    );
  });

  it('says the same of a hidden case and a missing one, on every route that names one', async () => {
    const both = await addMemberWith(['case_manager', 'safeguarding_lead']);
    const hidden = await refer(closedService);
    let walked = 0;
    for (const route of Object.values(caseRoutes)) {
      if (!route.path.includes(':caseId')) continue;
      const raw = route.path.endsWith('/files');
      const answers = [];
      for (const id of [hidden.id, randomUUID()]) {
        const path = route.path
          .replace(':caseId', id)
          .replaceAll(/:[a-zA-Z]+/g, '00000000-0000-4000-8000-000000000000');
        const response = await api.inject({
          method: route.method,
          url: `/api${path}`,
          headers: {
            ...headersOf(both),
            ...(route.method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
            ...(raw
              ? {
                  'content-type': 'application/octet-stream',
                  'file-name': encodeFileNameHeader('a.png'),
                }
              : {}),
          },
          ...(route.method === 'GET' || route.method === 'DELETE'
            ? {}
            : { payload: raw ? png() : {} }),
        });
        // The parts that name the request itself differ every time.
        const own = new Set(['requestId', 'traceId', 'instance']);
        const body = Object.entries(response.json<Record<string, unknown>>()).filter(
          ([name]) => !own.has(name),
        );
        answers.push({ status: response.statusCode, body });
      }
      expect(answers[0], `${route.method} ${route.path}`).toEqual(answers[1]);
      // An empty body is refused before the case is looked for, whichever case it names.
      expect(answers[0]?.status, `${route.method} ${route.path}`).toBe(
        route.method === 'GET' || route.method === 'DELETE' || raw ? 404 : 400,
      );
      walked += 1;
    }
    expect(walked).toBeGreaterThan(25);
  });

  it('puts a member on, moves them into a caseload and takes them off again', async () => {
    const made = await refer(closedService);
    await refused(
      send(intake, 'POST', at(made, '/people'), {
        kind: 'named',
        memberId: colleague.membershipId,
        teamId: null,
      }),
      403,
    );
    await assign(made, colleague, 'named');
    expect((await list(colleague, '?view=mine')).cases.map(({ id }) => id)).not.toContain(made.id);
    const changed = await assign(made, colleague);
    expect((await list(colleague, '?view=mine')).cases.map(({ id }) => id)).toContain(made.id);
    await refused(
      send(manager, 'POST', at(made, '/people'), {
        kind: 'assigned',
        memberId: admin.membershipId,
        teamId: null,
      }),
      409,
      caseRefusals.notMember,
    );
    const entry = changed.on.find(({ member }) => member?.id === colleague.membershipId);
    await ok(send(manager, 'DELETE', at(made, `/people/${entry?.id ?? ''}`)));
    await refused(send(colleague, 'GET', at(made)), 404);
  });

  it('never leaves a restricted case with nobody on it', async () => {
    const made = await refer(closedService);
    const [first, second] = made.on;
    await ok(send(manager, 'DELETE', at(made, `/people/${second?.id ?? ''}`)));
    await refused(
      send(manager, 'DELETE', at(made, `/people/${first?.id ?? ''}`)),
      409,
      caseRefusals.lastPerson,
    );
  });

  it('is restricted and opened again by a safeguarding lead who has just signed in', async () => {
    const made = await refer(openService);
    const body = { restricted: true, reason: 'safeguarding' };
    const stale = await api.inject({
      method: 'POST',
      url: `/api${at(made, '/restriction')}`,
      headers: headersOf(lead, false),
      payload: body,
    });
    expect(stale.statusCode).toBe(403);
    await refused(send(manager, 'POST', at(made, '/restriction'), body), 403);
    const kept = await ok<Case>(send(lead, 'POST', at(made, '/restriction'), body));
    expect(kept.restricted).toBe(true);
    expect(kept.on.map(({ member }) => member?.id)).toContain(lead.membershipId);
    await refused(send(colleague, 'GET', at(made)), 404);
    await ok(
      send(lead, 'POST', at(made, '/restriction'), { restricted: false, reason: 'safeguarding' }),
    );
    expect((await read(made, colleague)).restricted).toBe(false);
  });
});

describe('asking whether there is a restricted case', () => {
  const ask = (member: Member, body: object) =>
    send(member, 'POST', '/console/case-look-ups', {
      reference: '',
      name: '',
      bornOn: null,
      ...body,
    });

  it('answers a safeguarding lead with a reference and a service, and says so on the case', async () => {
    const made = await refer(closedService);
    const { cases } = await ok<LookUp>(ask(lead, { reference: made.reference.toLowerCase() }));
    expect(cases).toEqual([
      {
        id: made.id,
        reference: made.reference,
        service: made.service.name,
        state: 'referred',
      },
    ]);
    const named = await ok<LookUp>(ask(lead, { name: ' synthetic  PERSON ' }));
    expect(named.cases.map(({ id }) => id)).toContain(made.id);
    expect(await aboutCase('cases.case.looked_up', made.id)).toHaveLength(2);
    // Asking opens nothing.
    await refused(send(lead, 'GET', at(made)), 404);
  });

  it('finds nothing for part of a name, and leaves out a case that is not restricted', async () => {
    await refer(closedService);
    const open = await refer(openService);
    expect((await ok<LookUp>(ask(lead, { name: 'Synthetic' }))).cases).toEqual([]);
    expect((await ok<LookUp>(ask(lead, { reference: open.reference }))).cases).toEqual([]);
  });

  it('is refused to everyone else, and to a lead who signed in a while ago', async () => {
    const { reference } = await refer(closedService);
    await refused(ask(manager, { reference }), 403);
    await refused(ask(intake, { reference }), 403);
    await refused(ask(lead, { reference, name: 'Synthetic Person' }), 400);
    const stale = await api.inject({
      method: 'POST',
      url: '/api/console/case-look-ups',
      headers: headersOf(lead, false),
      payload: { reference, name: '', bornOn: null },
    });
    expect(stale.statusCode).toBe(403);
  });
});

/** A member of the tenant with several roles. */
async function addMemberWith(roles: string[]): Promise<Member> {
  const member = await addMember(tenant, 'console', roles[0] ?? '');
  await asMigratorIn(tenant.id, (client) =>
    client.query('UPDATE app.membership SET roles = $1 WHERE id = $2', [
      roles,
      member.membershipId,
    ]),
  );
  return member;
}

describe('the steps of a case', () => {
  it('waits, opens once someone has it, closes against the outcomes and opens again', async () => {
    const made = await refer(closedService);
    await ok(move(made, 'waiting', daysAgo(8)));
    await refused(move(made, 'open', daysAgo(6)), 409, caseRefusals.needsPerson);
    await assign(made, intake);
    await refused(move(made, 'open', daysAgo(9)), 400, caseRefusals.tooEarly);
    await refused(move(made, 'open', '2099-01-01'), 400, caseRefusals.tooLate);
    const going = await ok<Case>(move(made, 'open', daysAgo(6)));
    expect(going).toMatchObject({ state: 'open', openedOn: daysAgo(6) });
    expect(going.reviewOn).not.toBeNull();

    const close = { on: today(), reason: 'done', summary: 'It went well enough.', outcomes: [] };
    await refused(send(intake, 'POST', at(made, '/close'), close), 400, caseRefusals.allOutcomes);
    const result = { outcomeId: outcome, result: 'partly', note: 'Halfway there.' };
    await refused(
      send(intake, 'POST', at(made, '/close'), {
        ...close,
        outcomes: [{ ...result, outcomeId: randomUUID() }],
      }),
      409,
      caseRefusals.outcomeGone,
    );
    const ended = await ok<Case>(
      send(intake, 'POST', at(made, '/close'), { ...close, outcomes: [result] }),
    );
    expect(ended).toMatchObject({
      state: 'closed',
      closedOn: today(),
      outcomes: [{ outcomeId: outcome, result: 'partly', note: 'Halfway there.' }],
    });
    await refused(note(made, 'Too late.'), 409, caseRefusals.notOpen);
    const again = await ok<Case>(move(made, 'open', today()));
    expect(again).toMatchObject({ state: 'open', openedOn: daysAgo(6), closedOn: null });
  });

  it('counts the wait to the start that stood, when one before it was undone', async () => {
    const made = await refer(closedService);
    await assign(made, intake);
    await ok(move(made, 'open', daysAgo(8)));
    const back = await ok<Case>(move(made, 'waiting', daysAgo(7)));
    expect(back).toMatchObject({ state: 'waiting', openedOn: null });
    const going = await ok<Case>(move(made, 'open', daysAgo(1)));
    expect(going).toMatchObject({ state: 'open', openedOn: daysAgo(1) });
  });

  it('keeps how a case ended when it is opened again, and counts one closing for it', async () => {
    const figures = async () => {
      const service = `serviceId=${closedService.id}`;
      const read = await ok<CaseFigures>(
        send(manager, 'GET', `/console/case-figures?months=12&${service}`),
      );
      const reasons = read.endReasons.reduce((total, { count }) => total + count, 0);
      const outcomes = read.outcomes.flatMap(({ results }) => Object.values(results));
      return {
        opened: read.months.reduce((total, month) => total + month.opened, 0),
        closed: read.months.reduce((total, { closed }) => total + closed, 0),
        reasons,
        outcomes: outcomes.reduce((total, count) => total + count, 0),
      };
    };
    const before = await figures();
    const made = await opened();
    // Opened again below, and started once all the same (#1224).
    before.opened += 1;
    const close = (reason: string, summary: string, result: string) =>
      ok<Case>(
        send(intake, 'POST', at(made, '/close'), {
          on: today(),
          reason,
          summary,
          outcomes: [{ outcomeId: outcome, result, note: `Noted: ${result}.` }],
        }),
      );
    await close('done', 'Everything they came for.', 'reached');
    const again = await ok<Case>(move(made, 'open', today()));
    const first = {
      closedOn: today(),
      reason: 'done',
      summary: 'Everything they came for.',
      outcomes: [{ outcomeId: outcome, result: 'reached', note: 'Noted: reached.' }],
    };
    expect(again.earlierClosings).toMatchObject([first]);
    expect(await figures()).toEqual(before);
    const ended = await close('lost_touch', 'They stopped answering.', 'not_reached');
    expect(ended).toMatchObject({ endReason: 'lost_touch', endSummary: 'They stopped answering.' });
    expect(ended.earlierClosings).toMatchObject([first]);
    expect(await figures()).toEqual({
      opened: before.opened,
      closed: before.closed + 1,
      reasons: before.reasons + 1,
      outcomes: before.outcomes + 1,
    });

    await ok(send(manager, 'POST', at(made, '/erase'), { confirm: true }));
    expect((await read(made, manager)).earlierClosings).toMatchObject([
      { closedOn: today(), reason: 'done', summary: '', outcomes: [] },
    ]);
  });

  it('turns a referral down only with a reason, which stands until it is looked at again', async () => {
    const made = await refer(closedService);
    await refused(move(made, 'declined', today()), 400, caseRefusals.reasonNeeded);
    const down = await ok<Case>(move(made, 'declined', today(), 'no_room'));
    expect(down).toMatchObject({ state: 'declined', endReason: 'no_room' });
    const back = await ok<Case>(move(made, 'referred', today()));
    expect(back).toMatchObject({ state: 'referred', endReason: null, closedOn: null });
    await refused(move(made, 'closed', today()), 400);
  });

  it('is late once it has waited longer than its service allows', async () => {
    const made = await refer(closedService, { referredOn: daysAgo(40) });
    expect(made.late).toBe(true);
    await assign(made, manager);
    const late = await list(manager, '?view=all&only=late');
    expect(late.cases.map(({ id }) => id)).toContain(made.id);
    const overview = await ok<CaseOverview>(send(manager, 'GET', '/console/case-overview'));
    expect(overview.toDecide.map(({ id }) => id)).toContain(made.id);
    expect(overview.lateCount).toBeGreaterThan(0);
  });

  it('moves to another service, whose rule about who may open it then holds', async () => {
    const made = await refer(openService);
    const moved = await ok<Case>(
      send(manager, 'POST', at(made, '/service'), { serviceId: closedService.id }),
    );
    expect(moved).toMatchObject({ restricted: true, service: { id: closedService.id } });
    await refused(send(colleague, 'GET', at(made)), 404);
  });
});

const note = (of: { id: string }, body: string, change: object = {}) =>
  send(intake, 'POST', at(of, '/notes'), {
    kind: 'phone',
    happenedAt: new Date(Date.now() - 60_000).toISOString(),
    minutes: 15,
    body,
    withClient: true,
    namesOthers: false,
    correctsId: null,
    ...change,
  });

describe('work on a case', () => {
  it('keeps every note as it was written, and shows a correction beside it', async () => {
    const made = await opened();
    const first = await ok<CaseNote>(note(made, 'We spoke for a while.'));
    const second = await ok<CaseNote>(
      note(made, 'It was their sister who rang.', { correctsId: first.id, namesOthers: true }),
    );
    const page = await ok<NotePage>(send(intake, 'GET', at(made, '/notes')));
    expect(page.notes.find(({ id }) => id === first.id)?.correctedById).toBe(second.id);
    const now = await read(made);
    expect(now.noteCount).toBe(2);
    expect(now.lastContactAt).not.toBeNull();
    await refused(
      note(made, 'Tomorrow.', { happenedAt: new Date(Date.now() + 86_400_000).toISOString() }),
      400,
      caseRefusals.tooLate,
    );
    await refused(note(made, 'Whose?', { correctsId: randomUUID() }), 404);
    expect(await aboutCase('cases.case.notes_viewed', made.id)).toHaveLength(1);
  });

  it('stops counting a note as contact once a correction says it was none', async () => {
    const made = await opened();
    const earlier = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await ok(note(made, 'They came in.', { happenedAt: earlier }));
    const wrong = await ok<CaseNote>(note(made, 'We spoke.'));
    expect((await read(made)).lastContactAt).toBe(wrong.happenedAt);
    const right = await ok<CaseNote>(
      note(made, 'Wrong case. I have not spoken to them.', {
        correctsId: wrong.id,
        withClient: false,
      }),
    );
    expect((await read(made)).lastContactAt).toBe(earlier);
    // And counts it again if that was the mistake.
    await ok(note(made, 'We did speak.', { correctsId: right.id }));
    expect((await read(made)).lastContactAt).not.toBe(earlier);

    const only = await opened();
    const mistake = await ok<CaseNote>(note(only, 'We spoke.'));
    await ok(note(only, 'Wrong case.', { correctsId: mistake.id, withClient: false }));
    expect((await read(only)).lastContactAt).toBeNull();
  });

  it('plans goals and actions, and books and settles an appointment', async () => {
    const made = await opened();
    const goal = { title: 'Somewhere safe to live', detail: '', state: 'active', dueOn: null };
    const planned = await ok<Case>(send(intake, 'POST', at(made, '/goals'), goal));
    const goalId = planned.goals[0]?.id ?? '';
    const action = {
      title: 'Ring the housing office',
      doneBy: 'staff',
      memberId: intake.membershipId,
      otherName: '',
      dueOn: today(),
      doneOn: null,
    };
    const listed = await ok<Case>(
      send(intake, 'POST', at(made, `/goals/${goalId}/actions`), action),
    );
    const actionId = listed.goals[0]?.actions[0]?.id ?? '';
    const mine = await ok<CaseOverview>(send(intake, 'GET', '/console/case-overview'));
    expect(mine.actions.map(({ id }) => id)).toContain(actionId);
    await ok(send(intake, 'PUT', at(made, `/actions/${actionId}`), { ...action, doneOn: today() }));
    const met = await ok<Case>(
      send(intake, 'PUT', at(made, `/goals/${goalId}`), { ...goal, state: 'met' }),
    );
    expect(met.goals[0]).toMatchObject({
      state: 'met',
      endedOn: today(),
      actions: [{ doneOn: today() }],
    });

    const appointment = {
      kind: 'support',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      minutes: 60,
      place: 'Room 2',
      memberId: intake.membershipId,
      note: '',
      state: 'booked',
    };
    const booked = await ok<Case>(send(intake, 'POST', at(made, '/appointments'), appointment));
    expect(booked.nextAppointmentAt).toBe(appointment.startsAt);
    const booking = at(made, `/appointments/${booked.appointments[0]?.id ?? ''}`);
    await refused(
      send(intake, 'PUT', booking, { ...appointment, state: 'attended' }),
      400,
      caseRefusals.notYet,
    );
    const past = { ...appointment, startsAt: new Date(Date.now() - 3_600_000).toISOString() };
    const settled = await ok<Case>(send(intake, 'PUT', booking, { ...past, state: 'attended' }));
    expect(settled.appointments[0]?.state).toBe('attended');
  });

  it('keeps whether someone agreed to reminders, and says when one was sent', async () => {
    const reminding = await ok<CaseService>(
      send(admin, 'POST', '/console/case-services', {
        ...serviceInput,
        name: 'Reminding service',
        opensTo: 'everyone',
        intakeTeamId: null,
        reminderDays: 3,
      }),
    );
    expect(reminding.reminderDays).toBe(3);
    const agreed = { ...someone, email: 'synthetic@example.org', emailReminders: true };
    await refused(
      send(
        intake,
        'POST',
        '/console/cases',
        referral(reminding, { client: { ...agreed, email: '' } }),
      ),
      400,
    );
    const made = await refer(reminding, { client: agreed });
    expect(made).toMatchObject({ reminderDays: 3, client: { emailReminders: true } });
    const startsAt = new Date(Date.now() + 86_400_000).toISOString();
    const booked = await ok<Case>(
      send(intake, 'POST', at(made, '/appointments'), {
        kind: 'visit',
        startsAt,
        minutes: 60,
        place: '',
        memberId: intake.membershipId,
        note: '',
        state: 'booked',
      }),
    );
    expect(booked.appointments[0]?.reminder).toBeNull();
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO cases.appointment_reminder (tenant_id, case_id, appointment_id, starts_at, status)
         SELECT tenant_id, case_id, id, starts_at, 'sent' FROM cases.appointment WHERE case_id = $1`,
        [made.id],
      ),
    );
    expect((await read(made)).appointments[0]?.reminder).toMatchObject({
      state: 'sent',
      startsAt: booked.appointments[0]?.startsAt,
    });
  });

  it('tells the second of two people who change one goal, action, appointment or concern', async () => {
    const made = await refer(openService);
    const goal = { title: 'Somewhere safe to live', detail: '', state: 'active', dueOn: null };
    const planned = await ok<Case>(send(intake, 'POST', at(made, '/goals'), goal));
    const goalId = planned.goals[0]?.id ?? '';
    const action = {
      title: 'Ring the housing office',
      doneBy: 'client',
      memberId: null,
      otherName: '',
      dueOn: null,
      doneOn: null,
    };
    await ok(send(intake, 'POST', at(made, `/goals/${goalId}/actions`), action));
    const appointment = {
      kind: 'support',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      minutes: 60,
      place: 'Room 2',
      memberId: intake.membershipId,
      note: '',
      state: 'booked',
    };
    await ok(send(intake, 'POST', at(made, '/appointments'), appointment));
    const concern = { kind: 'safeguarding_child', level: 'serious', detail: '', reviewOn: null };
    const before = await ok<Case>(
      send(intake, 'POST', at(made, '/flags'), { ...concern, detail: 'An invented worry.' }),
    );

    const parts: [string, { id: string; updatedAt: string } | undefined, (by: string) => object][] =
      [
        ['goals', before.goals[0], (detail) => ({ ...goal, detail })],
        ['actions', before.goals[0]?.actions[0], (title) => ({ ...action, title })],
        ['appointments', before.appointments[0], (note) => ({ ...appointment, note })],
        ['flags', before.flags[0], (detail) => ({ ...concern, detail })],
      ];
    for (const [name, part, change] of parts) {
      const save = (member: Member, openedAt?: string) =>
        send(
          member,
          'PUT',
          at(made, `/${name}/${part?.id ?? ''}`),
          change(`Written by ${member.userId}`),
          randomUUID(),
          openedAt,
        );
      await ok(save(intake, part?.updatedAt));
      await refused(save(colleague, part?.updatedAt), 409, staleProblem.detail);
      await ok(save(colleague));
    }
  });

  it('shows the most serious concern on a list, until someone ends it and says why', async () => {
    const made = await opened();
    const concern = {
      kind: 'safeguarding_child',
      level: 'serious',
      detail: 'An invented worry.',
      reviewOn: null,
    };
    const raised = await ok<Case>(send(intake, 'POST', at(made, '/flags'), concern));
    expect(raised.flag).toBe('serious');
    const flagged = await list(intake, '?view=all&only=flagged');
    expect(flagged.cases.map(({ id }) => id)).toContain(made.id);
    const end = at(made, `/flags/${raised.flags[0]?.id ?? ''}/end`);
    await refused(send(intake, 'POST', end, { note: '' }), 400);
    const ended = await ok<Case>(send(intake, 'POST', end, { note: 'Looked into and settled.' }));
    expect(ended.flag).toBeNull();
    await refused(send(intake, 'POST', end, { note: 'Twice.' }), 409, caseRefusals.changed);
  });

  it('keeps what a concern said before it was changed, and who changed it, for the people on the case', async () => {
    const made = await opened();
    await assign(made, colleague);
    const concern = {
      kind: 'safeguarding_child',
      level: 'serious',
      detail: 'An invented worry about a relative.',
      reviewOn: null,
    };
    const raised = await ok<Case>(send(intake, 'POST', at(made, '/flags'), concern));
    const path = at(made, `/flags/${raised.flags[0]?.id ?? ''}`);
    // Saved again as it is: nothing changed, so there is nothing to keep.
    expect((await ok<Case>(send(intake, 'PUT', path, concern))).flags[0]?.earlier).toEqual([]);
    const softer = { ...concern, level: 'note', detail: 'Nothing to follow up.' };
    const changed = await ok<Case>(send(colleague, 'PUT', path, softer));
    expect(changed.flags).toMatchObject([
      {
        level: 'note',
        detail: 'Nothing to follow up.',
        raisedBy: { id: intake.membershipId },
        earlier: [{ ...concern, changedBy: { id: colleague.membershipId } }],
      },
    ]);
    // The words are on the case and nowhere else.
    const told = await aboutCase('cases.case.flag_updated', made.id);
    expect(told).toHaveLength(1);
    expect(JSON.stringify(told)).not.toContain('invented worry');
    await refused(send(lead, 'GET', at(made)), 404);

    await ok(send(manager, 'POST', at(made, '/erase'), { confirm: true }));
    const [flag] = (await read(made, manager)).flags;
    expect(flag).toMatchObject({ detail: 'erased', earlier: [{ detail: 'erased' }] });
  });

  it('refuses a change to a service or an assessment made from a copy that is out of date', async () => {
    const save = (path: string, body: object, openedAt?: string) =>
      send(admin, 'PUT', path, body, undefined, openedAt);
    const services = '/console/case-services';
    const body = { ...serviceInput, opensTo: 'everyone', intakeTeamId: null };
    const name = `Checked ${randomUUID().slice(0, 8)}`;
    const service = await ok<CaseService>(send(admin, 'POST', services, { ...body, name }));
    await expectChecksItsCopy<CaseService | undefined>({
      read: async () =>
        (await ok<{ services: CaseService[] }>(send(admin, 'GET', services))).services.find(
          ({ id }) => id === service.id,
        ),
      at: (read) => read?.updatedAt,
      save: (openedAt, turn) =>
        save(`${services}/${service.id}`, { ...body, name, waitDays: turn }, openedAt),
    });

    const named = { name, purpose: '', inUse: true };
    const form = await ok<AssessmentDesign>(
      send(admin, 'POST', '/console/case-assessment-forms', named),
    );
    const path = `/console/case-assessment-forms/${form.id}`;
    const read = () => ok<AssessmentDesign>(send(admin, 'GET', path));
    await expectChecksItsCopy<AssessmentDesign>({
      read,
      at: ({ updatedAt }) => updatedAt,
      save: (openedAt, turn) => save(path, { ...named, purpose: String(turn) }, openedAt),
    });
    const definition = (label: string) => ({
      sections: [
        { id: 's_now', title: 'Now', fields: [{ id: 'f_now', type: 'long_text', label }] },
      ],
    });
    const before = await read();
    await expectChecksItsCopy<AssessmentDesign>({
      read,
      at: ({ definitionUpdatedAt }) => definitionUpdatedAt,
      save: (openedAt, turn) =>
        save(`${path}/draft`, { definition: definition(`Question ${String(turn)}`) }, openedAt),
    });
    // Its name was not touched, and publishing is a change to the questions.
    expect((await read()).updatedAt).toBe(before.updatedAt);
    const { definitionUpdatedAt } = await read();
    await ok(send(admin, 'POST', `${path}/publish`));
    await refused(
      save(`${path}/draft`, { definition: definition('Late') }, definitionUpdatedAt),
      409,
    );
    // What each draft said before it was saved over can still be found.
    const { rows } = await asMigratorIn(tenant.id, (client) =>
      client.query<{ label: string }>(
        `SELECT diff #>> '{changes,0,from,sections,0,fields,0,label}' AS label
           FROM app.config_version WHERE entity_id = $1 ORDER BY version`,
        [form.id],
      ),
    );
    expect(rows.map(({ label }) => label)).toEqual(['What did you find?', 'Question 1']);
  });

  it('asks the questions the organisation designed, and keeps a finished assessment as it is', async () => {
    const form = await ok<AssessmentForm>(
      send(admin, 'POST', '/console/case-assessment-forms', {
        name: `First look ${randomUUID().slice(0, 8)}`,
        purpose: '',
        inUse: true,
      }),
    );
    const design = `/console/case-assessment-forms/${form.id}`;
    await ok<AssessmentDesign>(
      send(admin, 'PUT', `${design}/draft`, {
        definition: {
          sections: [
            {
              id: 's_now',
              title: 'How things are now',
              fields: [
                {
                  id: 'f_safe',
                  type: 'yes_no',
                  label: 'Do you feel safe at home?',
                  required: true,
                  classification: 'special_category',
                  audiences: 'aggregate_only',
                },
                { id: 'f_more', type: 'long_text', label: 'Tell us more', maxCharacters: 1000 },
              ],
            },
          ],
        },
      }),
    );
    const made = await opened();
    const start = { formId: form.id, doneOn: today() };
    await refused(
      send(intake, 'POST', at(made, '/assessments'), start),
      409,
      caseRefusals.noVersion,
    );
    await ok(send(admin, 'POST', `${design}/publish`));
    const begun = await ok<Assessment>(send(intake, 'POST', at(made, '/assessments'), start));
    const path = at(made, `/assessments/${begun.id}`);
    const answers = { f_more: 'An invented answer.' };
    await refused(
      send(intake, 'PUT', path, { doneOn: today(), answers, finish: true }),
      400,
      caseRefusals.wrongAnswers,
    );
    await ok(send(intake, 'PUT', path, { doneOn: today(), answers, finish: false }));
    const done = await ok<Assessment>(
      send(intake, 'PUT', path, {
        doneOn: today(),
        answers: { ...answers, f_safe: false },
        finish: true,
      }),
    );
    expect(done.finishedAt).not.toBeNull();
    // Whoever is on the case reads all of it, including what Forms would only count.
    expect((await ok<Assessment>(send(manager, 'GET', path))).answers).toMatchObject({
      f_safe: false,
    });
    await refused(
      send(intake, 'PUT', path, { doneOn: today(), answers, finish: false }),
      409,
      caseRefusals.assessmentFinished,
    );
    const saved = await aboutCase('cases.case.assessment_finished', made.id);
    expect(JSON.stringify(saved)).not.toContain('invented');
  });

  it('keeps documents to the people on the case, and deletes the file with the document', async () => {
    const made = await opened();
    const upload = (member: Member) =>
      api.inject({
        method: 'POST',
        url: `/api${at(made, '/files')}`,
        headers: {
          ...headersOf(member),
          'content-type': 'application/octet-stream',
          'file-name': encodeFileNameHeader('Letter.png'),
          'idempotency-key': randomUUID(),
        },
        payload: png(),
      });
    expect((await upload(colleague)).statusCode).toBe(404);
    const uploaded = await upload(intake);
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const document = {
      fileId: uploaded.json<{ id: string }>().id,
      title: 'A letter',
      kind: 'letter',
    };
    await refused(send(manager, 'POST', at(made, '/documents'), document), 409);
    const held = await ok<Case>(send(intake, 'POST', at(made, '/documents'), document));
    const file = at(made, `/documents/${held.documents[0]?.id ?? ''}`);
    const read = await send(manager, 'GET', `${file}/file`);
    expect(read.statusCode, read.body).toBe(200);
    expect(read.rawPayload).toEqual(png());
    expect(await aboutCase('cases.case.document_opened', made.id)).toHaveLength(1);
    await ok(send(intake, 'DELETE', file));
    await refused(send(manager, 'GET', `${file}/file`), 404);
  });
});

describe('emergency access', () => {
  // The database looks for a recent sign-in of its own, whatever the server says.
  beforeAll(async () => {
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO auth.session (user_id, app, token_hash, active_tenant_id, mfa_state,
                                   expires_at, reauthenticated_at)
         VALUES ($1, 'console', $2, $3, 'complete', now() + interval '1 hour', now())`,
        [lead.userId, tokenHash(), tenant.id],
      ),
    );
  });

  const why = 'A colleague rang about somebody in danger tonight.';
  const open = (member: Member, recordId: string) =>
    send(member, 'POST', '/console/break-glass', {
      recordType: 'cases.case',
      recordId,
      reasonCode: 'safeguarding_concern',
      reasonText: why,
    });

  it('lets a safeguarding lead read a case for an hour, tells people, and is reviewed', async () => {
    const made = await opened();
    await ok(note(made, 'What they need to know.'));
    await refused(send(lead, 'GET', at(made)), 404);
    await refused(open(manager, made.id), 403);
    await refused(open(lead, randomUUID()), 404);
    const grant = await ok<{ id: string; expiresAt: string }>(open(lead, made.id));
    const now = await read(made, lead);
    expect(now).toMatchObject({
      emergencyUntil: grant.expiresAt,
      can: { work: false, allocate: false, restrict: false },
    });
    await ok(send(lead, 'GET', at(made, '/notes')));
    // It opens the one page: no list, no total, and nothing to change.
    expect((await list(lead, `?view=all&q=${made.reference}`)).total).toBe(0);
    await refused(
      send(lead, 'POST', at(made, '/restriction'), { restricted: false, reason: 'safeguarding' }),
      404,
    );

    await refused(
      send(lead, 'POST', `/console/break-glass-reviews/${grant.id}`, { outcome: 'justified' }),
      409,
    );
    const queue = await ok<{ grants: { id: string }[] }>(
      send(secondLead, 'GET', '/console/break-glass-reviews'),
    );
    expect(queue.grants.map(({ id }) => id)).toContain(grant.id);
    const item = await ok<{ reasonText: string; reads: { action: string }[] }>(
      send(secondLead, 'GET', `/console/break-glass-reviews/${grant.id}`),
    );
    expect(item.reasonText).toBe(why);
    expect(item.reads.map(({ action }) => action)).toEqual([
      'cases.case.viewed',
      'cases.case.notes_viewed',
    ]);
    expect(JSON.stringify(item)).not.toContain(made.reference);
    await ok(
      send(secondLead, 'POST', `/console/break-glass-reviews/${grant.id}`, {
        outcome: 'justified',
      }),
    );
    await refused(
      send(admin, 'POST', `/console/break-glass-reviews/${grant.id}`, { outcome: 'justified' }),
      409,
    );
    const alerts = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ id: string; recipient_membership_id: string }>(
        'SELECT id, recipient_membership_id FROM app.access_alert WHERE break_glass_id = $1',
        [grant.id],
      );
      return rows;
    });
    const told = alerts.map((row) => row.recipient_membership_id);
    expect(told).toContain(secondLead.membershipId);
    expect(told).not.toContain(lead.membershipId);

    // The worker's own job settles each: these members have no address, so none is sent.
    const sendAlert = workerModuleJobs({
      sender: { send: () => Promise.reject(new Error('Nobody here has an address.')) },
      portalOrigin: 'https://apply.example.org',
      consoleAddress: 'https://console.example.org',
    }).find(({ queue: { name } }) => name === 'platform.access_alert_send');
    if (sendAlert === undefined) throw new Error('The worker has no such job.');
    for (const { id } of alerts) {
      await withTenant(worker, trustedTenantId(tenant.id), (trx) =>
        sendAlert.handler(trx, {
          id: randomUUID(),
          data: { alertId: id },
          context: { sender: jobs, requestId: randomUUID(), causingUserId: null },
        }),
      );
    }
    const settled = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ status: string }>(
        'SELECT DISTINCT status FROM app.access_alert WHERE break_glass_id = $1',
        [grant.id],
      );
      return rows;
    });
    expect(settled).toEqual([{ status: 'skipped' }]);
  });

  it('hands a case nobody can open to a colleague the reviewer chooses', async () => {
    const leaver = await addMember(tenant, 'console', 'case_worker');
    const made = await refer(openService, {}, leaver);
    await assign(made, leaver, 'assigned');
    await asMigratorIn(tenant.id, async (client) => {
      await client.query(
        'DELETE FROM cases.case_access WHERE case_id = $1 AND membership_id IS DISTINCT FROM $2',
        [made.id, leaver.membershipId],
      );
      await client.query('UPDATE cases."case" SET restricted = true WHERE id = $1', [made.id]);
      await client.query("UPDATE app.membership SET status = 'removed' WHERE id = $1", [
        leaver.membershipId,
      ]);
    });
    const found = await ok<{
      records: { recordId: string; reference: string }[];
      members: { membershipId: string }[];
    }>(send(lead, 'GET', '/console/unreached-records'));
    expect(found.records).toContainEqual({
      recordType: 'cases.case',
      recordId: made.id,
      reference: made.reference,
    });
    const handOn = (toMemberId: string) =>
      send(lead, 'POST', '/console/unreached-records/hand-on', {
        recordType: 'cases.case',
        recordId: made.id,
        toMemberId,
      });
    await refused(handOn(lead.membershipId), 409);
    await ok(handOn(colleague.membershipId));
    expect((await read(made, colleague)).id).toBe(made.id);
    expect(await aboutCase('cases.case.handed_on', made.id)).toHaveLength(1);
  });
});

describe('the figures', () => {
  it('count every case for a manager and an administrator, and name nobody', async () => {
    const made = await opened();
    for (const member of [manager, admin]) {
      const response = await send(member, 'GET', '/console/case-figures?months=12');
      expect(response.statusCode, response.body).toBe(200);
      const figures = response.json<CaseFigures>();
      expect(figures.months).toHaveLength(12);
      expect(figures.months.at(-1)?.open).toBeGreaterThan(0);
      expect(response.body).not.toContain(made.reference);
      expect(response.body).not.toContain('Synthetic Person');
    }
    await refused(send(colleague, 'GET', '/console/case-figures'), 403);
  });
});

describe('settings', () => {
  it("keep an organisation's own words, and never lose one that a case uses", async () => {
    const lists = {
      ...defaultCaseLists,
      sources: [
        ...defaultCaseLists.sources,
        { code: 'library', label: 'The library', inUse: true },
      ],
    };
    await refused(send(manager, 'PUT', '/console/case-settings', { lists }), 403);
    await ok(send(admin, 'PUT', '/console/case-settings', { lists }));
    const made = await refer(openService, { source: 'library' });
    expect(made.source).toBe('library');
    const [saved] = await events(tenant, 'cases.setting.updated');
    const usual = defaultCaseLists.sources.map(({ label }) => label).join(', ');
    expect(saved?.changes).toEqual({
      'cases.setting.lists': {
        before: [`sources: ${usual}`],
        after: [`sources: ${usual}, The library`],
      },
    });
    await refused(
      send(admin, 'PUT', '/console/case-settings', { lists: defaultCaseLists }),
      409,
      caseRefusals.keepItems,
    );
  });

  it('refuse a service whose cases only its people may open with no team to take them in', async () => {
    const response = await send(admin, 'POST', '/console/case-services', {
      ...serviceInput,
      name: 'Nobody home',
      opensTo: 'people_on_it',
      intakeTeamId: null,
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain(caseMessages.intakeTeam);
  });

  it('offer the forms only what they need', async () => {
    const options = await ok<CaseOptions>(send(intake, 'GET', '/console/case-options'));
    expect(options.services.find(({ id }) => id === closedService.id)?.outcomes).toHaveLength(1);
    const ids = options.members.map(({ id }) => id);
    expect(ids).toContain(colleague.membershipId);
    expect(ids).not.toContain(admin.membershipId);
  });
});

describe('erasing', () => {
  it('clears a person from every case of theirs, for a manager who is on them all', async () => {
    const made = await opened();
    await ok(note(made, 'Words that will go.'));
    const client = made.client?.id ?? '';
    const second = await refer(closedService, { client: null, clientId: client });
    await refused(send(intake, 'POST', at(made, '/erase'), { confirm: true }), 403);
    const gone = await ok<Case>(send(manager, 'POST', at(made, '/erase'), { confirm: true }));
    expect(gone).toMatchObject({ erased: true, client: null, clientName: '', reason: '' });
    for (const each of [made, second]) {
      expect(await aboutCase('cases.case.erased', each.id)).toHaveLength(1);
    }
    await refused(note(made, 'More.'), 409, caseRefusals.erased);
    // The first was being worked on and the second waited for a decision: both end here.
    expect(gone).toMatchObject({ state: 'closed', endReason: 'erased' });
    expect(await read(second, manager)).toMatchObject({ state: 'declined', endReason: 'erased' });
    const overview = await ok<CaseOverview>(send(manager, 'GET', '/console/case-overview'));
    expect(overview.toDecide.map(({ id }) => id)).not.toContain(second.id);
  });

  it('waits for a decision on a copy they asked for', async () => {
    const made = await opened();
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'cases.copy_request', {
        tenant_id: tenant.id,
        case_id: made.id,
        due_on: '2027-01-31',
      }),
    );
    const erase = () => send(manager, 'POST', at(made, '/erase'), { confirm: true });
    await refused(erase(), 409, caseRefusals.copyWaiting);
    expect((await read(made, manager)).erased).toBe(false);
    await ok(
      send(manager, 'POST', at(made, `/copy-requests/${id}`), { release: true, exemption: null }),
    );
    expect(await ok<Case>(erase())).toMatchObject({ erased: true });
  });

  it('clears a closed case by itself once its keeping time is over', async () => {
    const made = await opened();
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE cases."case" SET state = 'closed', referred_on = '2015-01-01',
           opened_on = '2015-01-02', closed_on = '2015-06-01', end_reason = 'done',
           end_summary = 'Long ago.' WHERE id = $1`,
        [made.id],
      ),
    );
    await withTenant(worker, trustedTenantId(tenant.id), (trx) =>
      eraseDueJob.handler(trx, {
        id: randomUUID(),
        data: { slot: randomUUID() },
        context: { sender: jobs, requestId: randomUUID(), causingUserId: null },
      }),
    );
    expect(caseEraseDueQueue.name).toBe('cases.erase_due');
    expect(await read(made)).toMatchObject({ erased: true, state: 'closed', client: null });
    expect(await aboutCase('cases.case.erased', made.id)).toHaveLength(1);
  });
});
