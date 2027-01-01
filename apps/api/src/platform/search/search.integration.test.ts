// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The search route through the whole API against the test database, as
// app_api: sessions, the policy, row-level security, the provider and the
// audit log, for two tenants holding the same names. Names and emails are
// invented. The term must come back nowhere: not in a log line, a problem
// body or an audit row.

import type { SearchResponse } from '@pixel-scientists/domain/platform/search';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { projectRow } from '../../../../../packages/db/test/dca/fixtures.ts';
import { addBidParts } from '../../../../../packages/db/test/finder/fixtures.ts';
import { campaignRow } from '../../../../../packages/db/test/fundraising/fixtures.ts';
import { addFund } from '../../../../../packages/db/test/funds/fixtures.ts';
import { vacancyRow } from '../../../../../packages/db/test/people/fixtures.ts';
import { roleRow } from '../../../../../packages/db/test/volunteers/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../../test/modules-on.ts';
import { captureLogs, smtpTestSettings, testAuth, testSession } from '../../../test/support.ts';
import { buildApp } from '../../app.ts';
import { loadConfig, Secret } from '../../config.ts';
import { openDatabase, type ApiDatabase } from '../../database.ts';
import { keyHash } from '../../limits/client-key.ts';
import { LIMITS } from '../../limits/definitions.ts';
import { createLogger } from '../../logger.ts';
import { composeModules } from '../../modules.ts';

interface Member {
  readonly userId: string;
  readonly tenant: TestTenant;
  readonly app: 'console' | 'portal';
}

const logs = captureLogs();
const auth = testAuth();
let api: FastifyInstance;
let database: ApiDatabase;

let tenantA: TestTenant;
let tenantB: TestTenant;
let managerA: Member;
let reviewerA: Member;
let leadA: Member;
let applicantA: Member;
let managerB: Member;

const TERM = 'Quillfeather';
const personEmail = 'zelda.quillfeather@example.test';
const same = { given_name: 'Zelda', family_name: 'Quillfeather', email: personEmail };
const ids = {} as Record<'orgA' | 'orgB' | 'personA' | 'personB', string>;

async function addMember(
  tenant: TestTenant,
  app: 'console' | 'portal',
  role: string,
): Promise<Member> {
  const userId = await createTestUser();
  await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'app.membership', { tenant_id: tenant.id, user_id: userId, roles: [role] }),
  );
  return { userId, tenant, app };
}

beforeAll(async () => {
  const { database: settings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41031',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'info', destination: logs.stream });
  database = openDatabase(settings, logger);

  [tenantA, tenantB] = await Promise.all([createTestTenant(), createTestTenant()]);
  managerA = await addMember(tenantA, 'console', 'programme_manager');
  reviewerA = await addMember(tenantA, 'console', 'reviewer');
  leadA = await addMember(tenantA, 'console', 'data_protection_lead');
  applicantA = await addMember(tenantA, 'portal', 'applicant');
  managerB = await addMember(tenantB, 'console', 'programme_manager');

  const seed = (tenant: TestTenant) =>
    asMigratorIn(tenant.id, async (client) => ({
      org: await addOrganisation(client, tenant, { name: 'Quillfeather Trust' }),
      person: await addPerson(client, tenant, same),
    }));
  const [a, b] = [await seed(tenantA), await seed(tenantB)];
  Object.assign(ids, { orgA: a.org, personA: a.person, orgB: b.org, personB: b.person });

  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants }),
  });
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

const search = (member: Member | undefined, payload: unknown, url = '/api/console/search') =>
  api.inject({
    method: 'POST',
    url,
    payload: payload as object,
    headers:
      member === undefined
        ? {}
        : auth.as({
            app: member.app,
            session: testSession({
              app: member.app,
              userId: member.userId,
              tenant: member.tenant.id,
            }),
          }),
  });

async function found(member: Member, payload: unknown): Promise<SearchResponse> {
  const response = await search(member, payload);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SearchResponse>();
}

const resultIds = (answer: SearchResponse): string[] =>
  answer.groups.flatMap((group) => group.results.map((result) => result.id));

const rows = <T extends object>(tenant: TestTenant, text: string) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<T>(text)).rows);

describe('who may search', () => {
  it('lets every console role in, as each holds platform.search.use, and refuses the rest', async () => {
    expect((await search(managerA, { term: TERM })).statusCode).toBe(200);
    expect((await search(reviewerA, { term: TERM })).statusCode).toBe(200);
    expect((await search(leadA, { term: TERM })).statusCode).toBe(200);
    expect((await search(applicantA, { term: TERM })).statusCode).toBe(403);
    expect((await search(undefined, { term: TERM })).statusCode).toBe(401);
  });

  it('gives a reviewer no party results, as they do not hold party.records.read', async () => {
    expect(await found(reviewerA, { term: TERM })).toEqual({ audience: 'staff', groups: [] });
  });

  it('reads no query string: a term sent in one is refused, and not echoed', async () => {
    const answer = await search(managerA, { term: 'Marrowby' }, `/api/console/search?term=${TERM}`);
    expect(answer.statusCode).toBe(400);
    expect(answer.body.toLowerCase()).not.toContain(TERM.toLowerCase());
  });
});

describe('what a search finds', () => {
  it('returns the tenant’s organisation and person as ids and labels, grouped by module', async () => {
    const answer = await found(managerA, { term: TERM });
    expect(answer).toEqual({
      audience: 'staff',
      groups: [
        {
          module: 'party',
          results: [
            { kind: 'party.organisation', id: ids.orgA, label: 'Quillfeather Trust' },
            { kind: 'party.person', id: ids.personA, label: 'Zelda Quillfeather' },
          ],
          more: false,
        },
      ],
    });
  });

  it('never returns the other tenant’s rows, which hold the same names and email', async () => {
    const mine = resultIds(await found(managerA, { term: TERM }));
    const theirs = resultIds(await found(managerB, { term: TERM }));
    expect(mine).toEqual([ids.orgA, ids.personA]);
    expect(theirs).toEqual([ids.orgB, ids.personB]);
    const byEmail = resultIds(await found(managerB, { term: 'zelda.quillfeather@' }));
    expect(byEmail).toContain(ids.personB);
    expect(byEmail).not.toContain(ids.personA);
    expect(byEmail).not.toContain(ids.orgA);
  });

  it('narrows to the modules named, and answers nothing for one that is not available', async () => {
    expect(resultIds(await found(managerA, { term: TERM, modules: ['party'] }))).toHaveLength(2);
    expect(await found(managerA, { term: TERM, modules: ['grants'] })).toEqual({
      audience: 'staff',
      groups: [],
    });
  });

  it('answers 200 with a person whose name or email is longer than a label may be', async () => {
    const [named, mailed] = await asMigratorIn(tenantA.id, async (client) => [
      await addPerson(client, tenantA, {
        given_name: `Ottery${'a'.repeat(94)}`,
        family_name: `Longlabel${'b'.repeat(91)}`,
      }),
      await addPerson(client, tenantA, { email: `longlabel${'c'.repeat(200)}@example.test` }),
    ]);
    const answer = await found(managerA, { term: 'longlabel' });
    expect(resultIds(answer)).toEqual(expect.arrayContaining([named, mailed]));
    const labels = answer.groups.flatMap((group) =>
      group.results.flatMap((result) => ('label' in result ? [result.label] : [])),
    );
    expect(labels.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...labels.map((label) => label.length))).toBeLessThanOrEqual(200);
  });

  it('changes no party row', async () => {
    const count = () =>
      rows<{ n: string }>(
        tenantA,
        `SELECT (SELECT count(*) FROM party.party) + (SELECT count(*) FROM party.person)
              + (SELECT count(*) FROM party.organisation) AS n`,
      );
    const before = await count();
    await found(managerA, { term: TERM });
    expect(await count()).toEqual(before);
  });
});

describe('the tools that have a record of their own to find', () => {
  const NAME = 'Pumpkinseed';
  const tools = ['finder', 'funds', 'dca', 'fundraising', 'volunteers', 'people'] as const;
  const made = {} as Record<'a' | 'b', Record<string, string>>;
  let admin: Member;

  const seed = (tenant: TestTenant, name: string) =>
    asMigratorIn(tenant.id, async (client) => {
      const { funder, bid, member } = await addBidParts(client, tenant);
      await client.query('UPDATE finder.funder SET name = $2 WHERE id = $1', [funder, name]);
      await client.query('UPDATE finder.bid SET title = $2 WHERE id = $1', [bid, `${name} garden`]);
      return {
        'finder.bid': bid,
        'finder.funder': funder,
        'funds.fund': await addFund(client, tenant, member, { name: `${name} fund` }),
        'dca.project': await insertRow(
          client,
          'dca.project',
          projectRow(tenant, member, { name: `${name} shed`, reference: 'PUMP-1' }),
        ),
        'fundraising.campaign': await insertRow(
          client,
          'fundraising.campaign',
          campaignRow(tenant, member, { name: `${name} appeal` }),
        ),
        'volunteers.role': await insertRow(
          client,
          'volunteers.role',
          roleRow(tenant, member, { title: `${name} picker` }),
        ),
        'people.vacancy': await insertRow(
          client,
          'people.vacancy',
          vacancyRow(tenant, member, { title: `Head of ${name}`, reference: 'HR-7' }),
        ),
      };
    });

  beforeAll(async () => {
    admin = await addMember(tenantA, 'console', 'tenant_admin');
    for (const tenant of [tenantA, tenantB]) {
      for (const module of tools) await switchModule(tenant, module);
    }
    made.a = await seed(tenantA, NAME);
    made.b = await seed(tenantB, NAME);
  });

  it('finds each by its name, with where it stands, and never another tenant’s', async () => {
    const answer = await found(admin, { term: NAME.toLowerCase() });
    const results = answer.groups.flatMap((group): { kind: string; id: string }[] => [
      ...group.results,
    ]);
    expect(Object.fromEntries(results.map(({ kind, id }) => [kind, id]))).toEqual(made.a);
    expect(results).toHaveLength(7);
    expect(results).toContainEqual({
      kind: 'people.vacancy',
      id: made.a['people.vacancy'],
      label: `Head of ${NAME}`,
      detail: 'HR-7',
    });
  });

  it('finds a name spelled nearly the same', async () => {
    const answer = await found(admin, { term: 'Pumkinseed', modules: ['finder'] });
    expect(resultIds(answer)).toContain(made.a['finder.funder']);
  });

  it('finds a project by its reference', async () => {
    expect(resultIds(await found(admin, { term: 'pump-1' }))).toEqual([made.a['dca.project']]);
  });

  it('gives a member only what their roles let them read', async () => {
    const kinds = async (role: string) =>
      (await found(await addMember(tenantA, 'console', role), { term: NAME })).groups.map(
        ({ module }) => module,
      );
    expect(await kinds('bid_manager')).toEqual(['finder']);
    expect(await kinds('volunteer_coordinator')).toEqual(['volunteers']);
    expect(await kinds('recruiter')).toEqual(['people']);
    expect(await kinds('case_worker')).toEqual([]);
  });

  it('finds people and organisations alone for a form, with no permission to search (#1192)', async () => {
    const url = '/api/console/party-search';
    // Reads funds as well, so only the route can be what leaves them out.
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
         SELECT $1, 'custom_gifts', 'Gifts', $2, id, id FROM app.membership
          WHERE user_id = $3`,
        [tenantA.id, ['party.records.read', 'funds.records.read'], managerA.userId],
      ),
    );
    const member = await addMember(tenantA, 'console', 'custom_gifts');
    const seen = async (term: string, body = {}) => {
      const answer = await search(member, { term, ...body }, url);
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json<SearchResponse>();
    };
    const viewed = () =>
      rows(tenantA, `SELECT id FROM app.audit_event WHERE action = 'party.person.viewed'`);
    const before = (await viewed()).length;

    const { groups } = await seen(TERM);
    expect(groups.map(({ module }) => module)).toEqual(['party']);
    expect(resultIds(await seen(TERM)).sort()).toEqual([ids.orgA, ids.personA].sort());
    expect(await viewed()).toHaveLength(before + 2);
    // A page that lists them says how many it has room for.
    expect((await seen(TERM, { limit: 1 })).groups).toMatchObject([{ results: [{}], more: true }]);
    // A fund by this name is there to find, and theirs to read.
    expect((await found(admin, { term: NAME })).groups.map(({ module }) => module)).toContain(
      'funds',
    );
    expect(await seen(NAME)).toEqual({ audience: 'staff', groups: [] });

    expect((await search(member, { term: TERM })).statusCode).toBe(403);
    expect((await search(member, { term: TERM, modules: ['funds'] }, url)).statusCode).toBe(400);
    expect((await search(reviewerA, { term: TERM }, url)).statusCode).toBe(403);
    expect((await search(applicantA, { term: TERM }, url)).statusCode).toBe(403);
    expect((await search(undefined, { term: TERM }, url)).statusCode).toBe(401);
  });

  it('finds nothing of a tool that is switched off', async () => {
    // Tenant B's, as the switch names any one of its members and tenant A deletes one at the end.
    const other = await addMember(tenantB, 'console', 'tenant_admin');
    const answering = async () =>
      (await found(other, { term: NAME })).groups.map(({ module }) => module);
    expect(await answering()).toContain('funds');
    await switchModule(tenantB, 'funds', false);
    expect(await answering()).not.toContain('funds');
    await switchModule(tenantB, 'funds');
  });
});

describe('what a search writes', () => {
  it('records one person viewed event for each person returned, with ids and no term', async () => {
    const viewed = () =>
      rows<{ action: string; entity_id: string; subject_party_id: string | null }>(
        tenantA,
        `SELECT action, entity_id, subject_party_id FROM app.audit_event
          WHERE action = 'party.person.viewed' ORDER BY occurred_at, id`,
      );
    const before = (await viewed()).length;
    await found(managerA, { term: TERM });
    expect((await viewed()).slice(before)).toEqual([
      { action: 'party.person.viewed', entity_id: ids.personA, subject_party_id: ids.personA },
    ]);
  });

  it('writes no event for a search that finds nobody', async () => {
    const count = async () =>
      (await rows<{ n: string }>(tenantA, 'SELECT count(*) AS n FROM app.audit_event'))[0]?.n;
    const before = await count();
    await found(managerA, { term: 'Nobody Atall' });
    expect(await count()).toBe(before);
  });
});

describe('the term', () => {
  const tooShort = { term: 'Q' };
  const hidden = { term: `Zelda\u0000${TERM}` };

  it('is refused when too short, hidden or sent with other keys, without being echoed', async () => {
    for (const payload of [tooShort, hidden, { term: TERM, extra: TERM }, { modules: ['party'] }]) {
      const response = await search(managerA, payload);
      expect(response.statusCode).toBe(400);
      expect(response.body.toLowerCase()).not.toContain(TERM.toLowerCase());
    }
  });

  it('appears in no log line, problem body or audit row, whether it succeeds or is refused', async () => {
    const bodies = [
      (await search(managerA, { term: TERM })).body,
      (await search(managerA, tooShort)).body,
      (await search(managerA, hidden)).body,
      (await search(applicantA, { term: TERM })).body,
      (await search(undefined, { term: TERM })).body,
    ];
    // The success body names the party, by design; every refusal must not.
    for (const body of bodies.slice(1)) expect(body.toLowerCase()).not.toContain('quillfeather');

    const text = logs.text().toLowerCase();
    expect(logs.lines().length).toBeGreaterThan(0);
    for (const secret of [TERM, 'zelda', personEmail]) {
      expect(text).not.toContain(secret.toLowerCase());
    }

    const events = await rows(tenantA, 'SELECT * FROM app.audit_event');
    expect(JSON.stringify(events).toLowerCase()).not.toContain(TERM.toLowerCase());
  });
});

describe('the search limit', () => {
  it('refuses a user past their limit with 429 before any provider call or audit row', async () => {
    const key = new Secret('a-key-of-at-least-thirty-two-bytes!');
    const full = keyHash(key, 'search', `console:${managerA.userId}`).toString('hex');
    const limited = await buildApp({
      logger: createLogger({ level: 'silent' }),
      checkDatabase: () => database.check(),
      inTenant: database.inTenant,
      auth: auth.module,
      limits: {
        key,
        store: {
          count: (_bucket, hash) =>
            Promise.resolve({
              count: hash.toString('hex') === full ? LIMITS.search.max + 1 : 1,
              retryAfter: 9,
            }),
        },
      },
      ...composeModules({ publicTenants: database.publicTenants }),
    });
    const as = (member: Member) =>
      limited.inject({
        method: 'POST',
        url: '/api/console/search',
        payload: { term: TERM },
        headers: auth.as({
          app: member.app,
          session: testSession({
            app: member.app,
            userId: member.userId,
            tenant: member.tenant.id,
          }),
        }),
      });
    const events = async () =>
      (await rows<{ n: string }>(tenantA, 'SELECT count(*) AS n FROM app.audit_event'))[0]?.n;
    try {
      const before = await events();

      const refused = await as(managerA);
      expect(refused.statusCode).toBe(429);
      expect(refused.headers['retry-after']).toBe('9');
      expect(refused.body.toLowerCase()).not.toContain(TERM.toLowerCase());
      expect(await events()).toBe(before);

      expect((await as(reviewerA)).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});
