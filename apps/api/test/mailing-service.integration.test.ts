// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the mailing service (issue 879, ADR 0131) through the whole
// API and the worker's jobs, against the test database and a stand-in for
// Mailchimp. It holds the rules that matter to the people on the lists:
// nobody goes without consent, an unsubscribe on either side counts on both,
// nobody who left is ever signed up again, and an erasure reaches the
// service. Every name and address is invented, and no test calls Mailchimp.

import { createHash, randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import {
  engageRefusals,
  type ServiceEstimate,
  type ServiceOverview,
  type ServicePeoplePage,
} from '@pixel-scientists/engage/contracts';
import { engageRepoint } from '@pixel-scientists/engage/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MailchimpStandIn,
  standInAudience,
  standInKey,
} from '../../../modules/engage/src/server/mailing-service/mailchimp-stand-in.ts';
import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { listRow, segmentRow } from '../../../packages/db/test/crm/fixtures.ts';
import { addErasureRequest, erase } from '../../../packages/db/test/erasure/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { Secret, type ModuleSettings } from '../src/config.ts';
import { serviceScanQueue, serviceWorkQueue } from '../src/modules/engage-service.ts';
import { mailingSendQueue } from '../src/modules/engage.ts';
import type { Mail } from '../src/modules/types.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused, sending } from './older-copy.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

const md5 = (words: string) => createHash('md5').update(words, 'utf8').digest('hex');

const SERVICE = '/console/mailing-service';
const PURPOSE = 'future_funding';

const secretsOf = (words: string) => ({ current: 1, versions: new Map([[1, new Secret(words)]]) });
const settings = {
  crm: undefined,
  marketing: {
    suppression: secretsOf('a-test-suppression-secret-of-32-bytes'),
    unsubscribe: secretsOf('a-test-unsubscribe-secret-of-32-bytes'),
  },
  connect: { secret: secretsOf('synthetic-connect-secret-0123456789') },
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
} as unknown as ModuleSettings;

/** Everybody a mailing from Fairfold went to. */
const emailed: string[] = [];

const mail: Mail = {
  sender: {
    send: ({ to }) => {
      emailed.push(to);
      return Promise.resolve({ sent: true });
    },
  },
  portalOrigin: 'https://apply.example.org',
};

const connect = (role: 'app_worker' | 'app_api') => {
  const { host, port, database, password } = databaseSettings(role, 2);
  return role === 'app_api'
    ? createDatabase<unknown>({
        host,
        port,
        database,
        password,
        role: 'app_api',
        maxConnections: 2,
        applicationName: 'tps-api-tests',
      })
    : createDatabase<unknown>({
        host,
        port,
        database,
        password,
        role: 'app_worker',
        maxConnections: 2,
        applicationName: 'tps-api-tests',
      });
};
const worker = connect('app_worker');
const asApi = connect('app_api');

const jobs = workerModuleJobs(mail, { settings });
const jobOf = (name: string) => jobs.find(({ queue }) => queue.name === name);

let t: ProgrammeApi;
let analyst: Member;
let mailchimp: MailchimpStandIn;
let tenant: TestTenant;
let manager: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41533', mail, undefined, () => ({ settings }));
}, 60_000);

/** Each test has a tenant of its own, because a tenant has one link. */
beforeEach(async () => {
  mailchimp = new MailchimpStandIn(md5);
  vi.stubGlobal('fetch', mailchimp.fetch);
  tenant = await createTestTenant();
  await switchModule(tenant, 'engage');
  manager = await addMember(tenant, 'console', 'programme_manager');
  analyst = await addMember(tenant, 'console', 'analyst');
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await rowsOf(
    t.tenantA,
    "DELETE FROM pgboss.job WHERE name IN ('engage.service_work', 'engage.service_scan')",
  );
  await worker.destroy();
  await asApi.destroy();
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member = manager, recent = true) =>
  t.send(member, method, url, body, 'console', recent ? new Date() : null);

const overview = () => answer<ServiceOverview>(send('GET', SERVICE));

const people = async () =>
  (await answer<ServicePeoplePage>(send('GET', `${SERVICE}/people`))).people;

async function refused(method: Method, url: string, body: unknown, detail: string, status = 409) {
  const response = await send(method, url, body);
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json<Problem>().detail).toBe(detail);
}

/** What every queued job carries beside its own data. */
const ENVELOPE = ['tenantId', 'requestId', 'causingUserId'];

/**
 * Runs what the API and the worker have queued for the tenant, as the worker
 * would, until nothing is left that is due now. Answers the jobs put off.
 */
async function runQueued(): Promise<number> {
  const names = [serviceScanQueue.name, serviceWorkQueue.name];
  for (let runs = 0; runs < 60; runs += 1) {
    const [job] = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ id: string; name: string; data: object }>(
        `UPDATE pgboss.job SET state = 'completed'
          WHERE id = (SELECT id FROM pgboss.job
                       WHERE name = ANY($1) AND state = 'created' AND start_after <= now()
                         AND data ->> 'tenantId' = $2
                       ORDER BY created_on LIMIT 1)
          RETURNING id, name, data`,
        [names, tenant.id],
      );
      return rows;
    });
    if (job === undefined) {
      const [left] = await rowsOf<{ count: string }>(
        tenant,
        `SELECT count(*) FROM pgboss.job
          WHERE name = ANY($1) AND state = 'created' AND data ->> 'tenantId' = $2`,
        [names, tenant.id],
      );
      return Number(left?.count);
    }
    await withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
      await jobOf(job.name)?.handler(trx, {
        id: job.id,
        data: Object.fromEntries(
          Object.entries(job.data).filter(([key]) => !ENVELOPE.includes(key)),
        ),
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
      });
    });
  }
  throw new Error('The jobs never finished.');
}

/** The hourly look, as the fan-out asks for it, and everything that follows from it. */
async function hourly(): Promise<number> {
  await withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
    await jobOf(serviceScanQueue.name)?.handler(trx, {
      id: randomUUID(),
      data: { slot: randomUUID() },
      context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
    });
  });
  return runQueued();
}

interface Synthetic {
  readonly id: string;
  readonly email: string;
}

const consent = (
  person: string,
  state: 'given' | 'withdrawn',
  at?: Date,
  source: 'staff' | 'portal' = 'staff',
) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'party.consent', {
      tenant_id: tenant.id,
      person_id: person,
      purpose: PURPOSE,
      channel: 'email',
      state,
      privacy_notice_version: '2026-10.1',
      source,
      recorded_by: manager.membershipId,
      ...(at === undefined ? {} : { recorded_at: at }),
    }),
  );

async function aPerson(
  state?: 'given' | 'withdrawn',
  email: string | null = `synthetic-${randomUUID()}@example.org`,
): Promise<Synthetic> {
  const id = await asMigratorIn(tenant.id, (client) =>
    addPerson(client, tenant, { email, given_name: 'Ada', family_name: 'Synthetic' }),
  );
  if (state !== undefined) await consent(id, state);
  return { id, email: email ?? '' };
}

const aList = (parties: readonly Synthetic[]) =>
  asMigratorIn(tenant.id, async (client) => {
    const list = await insertRow(client, 'crm.list', listRow(tenant, manager.membershipId));
    for (const { id } of parties) {
      await insertRow(client, 'crm.list_member', {
        tenant_id: tenant.id,
        list_id: list,
        party_id: id,
        added_by: manager.membershipId,
      });
    }
    return list;
  });

const latestConsent = async (person: string) =>
  (
    await rowsOf<{ state: string; source: string }>(
      tenant,
      'SELECT state, source FROM party.consent WHERE person_id = $1 ORDER BY recorded_at DESC LIMIT 1',
      [person],
    )
  )[0];

const consentStands = async (person: string) => {
  expect(await latestConsent(person)).toMatchObject({ state: 'given' });
};

/** Linked to the stand-in, with its audience and purpose chosen. */
async function linked() {
  await answer(send('POST', SERVICE, { service: 'mailchimp', apiKey: standInKey }));
  await runQueued();
  return answer<ServiceOverview>(
    send('PUT', `${SERVICE}/audience`, { audienceId: standInAudience, purpose: PURPOSE }),
  );
}

const share = async (audience: object, tag: string) => {
  await answer(send('POST', `${SERVICE}/shares`, { audience, tag }));
  return runQueued();
};

const stateOf = async (person: Synthetic) => {
  const row = (await people()).find(({ personId }) => personId === person.id);
  return row === undefined ? null : { state: row.state, code: row.code };
};

/** What went to Mailchimp that would put somebody back who had left. */
const resubscribed = () =>
  mailchimp.calls.filter(({ body }) => body?.['status'] === 'subscribed').length;

describe('linking', () => {
  it('is for members who may send, and asks them to confirm it is them', async () => {
    const body = { service: 'mailchimp', apiKey: standInKey };
    expect((await send('POST', SERVICE, body, analyst)).statusCode).toBe(403);
    expect((await send('POST', SERVICE, body, manager, false)).statusCode).toBe(403);
    expect((await send('GET', SERVICE, undefined, analyst)).statusCode).toBe(200);
    expect((await overview()).link).toBeNull();
  });

  it('keeps the key sealed, reads the account, and never gives the key back', async () => {
    const made = await send('POST', SERVICE, { service: 'mailchimp', apiKey: standInKey });
    expect(made.body).not.toContain(standInKey);
    await runQueued();
    const { link, audiences } = await overview();
    expect(link).toMatchObject({ status: 'working', accountName: 'Northfield Trust' });
    expect(audiences).toEqual([{ id: standInAudience, name: 'Newsletter', people: 0 }]);
    const [row] = await rowsOf<{ sealed: Buffer }>(
      tenant,
      'SELECT sealed_secret AS sealed FROM engage.service_link',
    );
    expect(row?.sealed.toString('latin1')).not.toContain(standInKey.slice(0, 32));
    await refused('POST', SERVICE, { service: 'practice' }, engageRefusals.serviceLinked);
    const [event, ...more] = await events(tenant, 'engage.service_link.created');
    expect(more).toEqual([]);
    expect(event).toMatchObject({ entity_id: link?.id, actor_id: manager.membershipId });
    expect(JSON.stringify(event)).not.toContain(standInKey.slice(0, 32));
  });

  it('refuses a key of any other shape before it is kept', async () => {
    const response = await send('POST', SERVICE, {
      service: 'mailchimp',
      apiKey: `${standInKey}.example.org`,
    });
    expect(response.statusCode).toBe(400);
    expect((await overview()).link).toBeNull();
  });

  it('takes no key to a real account on a demo anyone can sign in to', async () => {
    const demo = await startProgrammeApi('41534', mail, undefined, () => ({
      settings,
      demo: true,
    }));
    try {
      const ask = (method: Method, body?: unknown) =>
        demo.send(manager, method, SERVICE, body, 'console', new Date());
      const refusal = await ask('POST', { service: 'mailchimp', apiKey: standInKey });
      expect(refusal.statusCode).toBe(409);
      expect(refusal.json<Problem>().detail).toBe(engageRefusals.serviceDemo);
      expect((await answer<ServiceOverview>(ask('GET'))).cannotLink).toBe('demo');
      expect((await ask('POST', { service: 'practice' })).statusCode).toBe(200);
    } finally {
      await demo.close();
    }
  });

  it('takes no new key from a page somebody has given one since, and no second audience (ADR 0089)', async () => {
    const { link } = await linked();
    // What the worker does to the link is no new key.
    await hourly();
    expect((await overview()).link?.keyChangedAt).toBe(link?.keyChangedAt);
    await expectOlderCopyRefused<ServiceOverview>(
      sending(t, manager, { recentAuthAt: new Date() }),
      {
        url: `${SERVICE}/key`,
        read: SERVICE,
        bodies: [{ apiKey: standInKey }, { apiKey: standInKey }],
        timeOf: (read) => read.link?.keyChangedAt,
      },
    );
    await runQueued();
    await refused(
      'PUT',
      `${SERVICE}/audience`,
      { audienceId: standInAudience, purpose: PURPOSE },
      engageRefusals.serviceAudienceFixed,
    );
  });

  it('stops when the key is refused, and starts again with a new one', async () => {
    await linked();
    mailchimp.keyWorks = false;
    await hourly();
    expect((await overview()).link).toMatchObject({ status: 'stopped', problem: 'key_refused' });
    mailchimp.keyWorks = true;
    await answer(send('PUT', `${SERVICE}/key`, { apiKey: standInKey }));
    await runQueued();
    expect((await overview()).link).toMatchObject({ status: 'working', problem: null });
  });
});

describe('sending', () => {
  it('sends only those who agreed, with their address, names and tag and nothing else', async () => {
    const [agreed, silent, withdrew] = [
      await aPerson('given'),
      await aPerson(),
      await aPerson('withdrawn'),
    ];
    const noAddress = await aPerson('given', null);
    const list = await aList([agreed, silent, withdrew, noAddress]);
    await linked();
    const estimate = await answer<ServiceEstimate>(
      send('POST', `${SERVICE}/estimate`, { audience: { kind: 'list', id: list } }),
    );
    expect(estimate).toEqual({ people: 4, allowed: 1, notAgreed: 2, noAddress: 1 });
    expect(mailchimp.changes()).toEqual([]);

    await share({ kind: 'list', id: list }, 'Spring news');
    expect([...mailchimp.members.values()]).toMatchObject([
      { email: agreed.email, status: 'subscribed', merge: { FNAME: 'Ada', LNAME: 'Synthetic' } },
    ]);
    expect([...(mailchimp.member(agreed.email)?.tags ?? [])]).toEqual(['Spring news']);
    // Nothing about the others left Fairfold, in an address or in a body.
    const everything = JSON.stringify(mailchimp.calls);
    for (const person of [silent, withdrew, noAddress]) {
      expect(everything).not.toContain(person.id);
      if (person.email !== '') expect(everything).not.toContain(person.email);
    }
    expect(everything).not.toContain(agreed.id);
    const now = await overview();
    expect(now.counts).toMatchObject({ sent: 1, toDo: 0 });
    expect(now.shares).toMatchObject([{ tag: 'Spring news', people: 1, problem: null }]);
    expect(now.link?.syncedAt).not.toBeNull();
  });

  it('follows a list as it changes, and changes nothing when nothing has', async () => {
    const [first, second] = [await aPerson('given'), await aPerson('given')];
    const list = await aList([first]);
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await share({ kind: 'list', id: list }, 'Trustees');
    expect([...(mailchimp.member(first.email)?.tags ?? [])].sort()).toEqual(['All', 'Trustees']);
    expect([...(mailchimp.member(second.email)?.tags ?? [])]).toEqual(['All']);
    const before = mailchimp.changes().length;
    await hourly();
    expect(mailchimp.changes()).toHaveLength(before);

    await rowsOf(tenant, 'DELETE FROM crm.list_member WHERE party_id = $1', [first.id]);
    await rowsOf(tenant, "UPDATE party.person SET given_name = 'Grace' WHERE id = $1", [second.id]);
    await hourly();
    expect([...(mailchimp.member(first.email)?.tags ?? [])]).toEqual(['All']);
    expect(mailchimp.member(second.email)?.merge).toMatchObject({ FNAME: 'Grace' });
    expect(resubscribed()).toBe(0);
  });

  it('sends a segment, whatever it filters by, and an organisation on a list by its contacts', async () => {
    const person = await aPerson('given');
    const list = await aList([person]);
    await linked();
    const today = new Date().toISOString().slice(0, 10);
    const filters = [
      { field: 'kind', operator: 'eq', value: 'person' },
      { field: 'status', operator: 'eq', value: 'active' },
      { field: 'created', operator: 'after', value: '2020-01-01' },
      { field: 'list', operator: 'eq', value: list },
      { field: 'interaction_kind', operator: 'lacks', value: 'meeting' },
      { field: 'relationship', operator: 'lacks', value: 'trustee' },
      { field: 'last_interaction', operator: 'before', value: today },
      { field: 'legal_form', operator: 'eq', value: 'community_interest_company' },
      { field: 'identifier_scheme', operator: 'has', value: 'GB-CHC' },
      { field: 'contact_for', operator: 'eq', value: randomUUID() },
      { field: 'own_field', operator: 'eq', value: 'theme=arts' },
    ];
    for (const [number, filter] of filters.entries()) {
      const segment = await asMigratorIn(tenant.id, (client) =>
        insertRow(client, 'crm.segment', {
          ...segmentRow(tenant, manager.membershipId),
          definition: JSON.stringify({ [randomUUID()]: filter }),
        }),
      );
      await share({ kind: 'segment', id: segment }, `Segment ${String(number)}`);
    }
    expect((await overview()).shares.map(({ problem }) => problem)).toEqual(
      filters.map(() => null),
    );
    expect([...(mailchimp.member(person.email)?.tags ?? [])].sort()).toEqual(
      [0, 1, 2, 3, 4, 5].map((number) => `Segment ${String(number)}`),
    );

    const organisation = await asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant));
    const contact = await aPerson('given');
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'party.relationship', {
        tenant_id: tenant.id,
        type: 'contact_for',
        subject_id: contact.id,
        subject_kind: 'person',
        object_id: organisation,
        object_kind: 'organisation',
      }),
    );
    await share({ kind: 'list', id: await aList([{ id: organisation, email: '' }]) }, 'Contacts');
    expect([...(mailchimp.member(contact.email)?.tags ?? [])]).toContain('Contacts');
  });

  it('takes a tag off when a list stops, and leaves people subscribed', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    const [only] = (await overview()).shares;
    await answer(send('DELETE', `${SERVICE}/shares/${only?.id ?? ''}`));
    await runQueued();
    expect(mailchimp.member(person.email)).toMatchObject({ status: 'subscribed' });
    expect(mailchimp.member(person.email)?.tags.size).toBe(0);
    // The page says how many are there with no tag.
    expect((await overview()).counts).toMatchObject({ sent: 1, untagged: 1 });
    await answer(send('DELETE', `${SERVICE}/shares/${only?.id ?? ''}`), 404);
  });

  it('asks again as each person goes, so a consent that ends in between counts', async () => {
    const [stays, leaves] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await answer(send('POST', `${SERVICE}/shares`, { audience: { kind: 'everyone' }, tag: 'All' }));
    // The plan is made, and nobody has gone yet.
    const { link } = await overview();
    await withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
      await jobOf(serviceWorkQueue.name)?.handler(trx, {
        id: randomUUID(),
        data: { linkId: link?.id, task: 'sync', tries: 0 },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
      });
    });
    expect((await overview()).counts).toMatchObject({ waiting: 2, sent: 0 });
    await consent(leaves.id, 'withdrawn');
    await runQueued();
    expect(mailchimp.member(stays.email)).toBeDefined();
    expect(mailchimp.member(leaves.email)).toBeUndefined();
    expect(JSON.stringify(mailchimp.calls)).not.toContain(leaves.email);
  });

  it('sends somebody once for each address, under whoever comes first', async () => {
    const email = `shared-${randomUUID()}@example.org`;
    await aPerson('given', email);
    await aPerson('given', email);
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect(mailchimp.members.size).toBe(1);
    expect((await overview()).counts.sent).toBe(1);
  });

  it('archives an old address and sends the new one', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    const email = `new-${randomUUID()}@example.org`;
    await rowsOf(tenant, 'UPDATE party.person SET email = $2 WHERE id = $1', [person.id, email]);
    await hourly();
    expect(mailchimp.member(person.email)?.status).toBe('archived');
    expect(mailchimp.member(email)?.status).toBe('subscribed');
    expect((await overview()).counts).toMatchObject({ sent: 1, replaced: 1 });
  });

  it('sends nobody new while Communications is switched off, and still counts who left', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await aPerson('given');
    await switchModule(tenant, 'engage', false);
    mailchimp.become(person.email, 'unsubscribed');
    await hourly();
    expect(mailchimp.members.size).toBe(1);
    expect(await latestConsent(person.id)).toMatchObject({ state: 'withdrawn' });
  });
});

describe('somebody who leaves', () => {
  it('there, loses their consent here, with a record of it, and is never put back', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(person.email, 'unsubscribed');
    await hourly();
    expect(await latestConsent(person.id)).toEqual({ state: 'withdrawn', source: 'unsubscribe' });
    expect(
      await rowsOf(tenant, 'SELECT reason FROM party.suppression WHERE person_id = $1', [
        person.id,
      ]),
    ).toEqual([{ reason: 'unsubscribed' }]);
    expect(await stateOf(person)).toEqual({ state: 'left', code: null });
    const before = mailchimp.changes().length;
    await hourly();
    expect(mailchimp.changes()).toHaveLength(before);
    expect(mailchimp.member(person.email)?.status).toBe('unsubscribed');
  });

  it('there, after their address was removed here, loses their consent all the same (#980)', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE party.person SET email = NULL WHERE id = $1', [person.id]),
    );
    mailchimp.become(person.email, 'unsubscribed');
    await hourly();
    expect(await latestConsent(person.id)).toEqual({ state: 'withdrawn', source: 'unsubscribe' });
    expect(
      await rowsOf(tenant, 'SELECT reason FROM party.suppression WHERE person_id = $1', [
        person.id,
      ]),
    ).toEqual([]);
  });

  it('there, just after they were erased here, is passed over until Communications forgets them (#1023)', async () => {
    const [erased, other] = [await aPerson(), await aPerson()];
    // They agreed long enough ago that nobody need ask whether they did so after leaving.
    const agreed = new Date(Date.now() - 10 * 86_400_000);
    await consent(erased.id, 'given', agreed);
    await consent(other.id, 'given', agreed);
    await linked();
    await share({ kind: 'everyone' }, 'All');
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, manager.membershipId, erased.id),
    );
    expect((await erase(tenant, erased.id, request)).code).toBeUndefined();
    mailchimp.become(erased.email, 'unsubscribed');
    mailchimp.become(other.email, 'unsubscribed');
    await hourly();
    expect(await stateOf(erased)).toEqual({ state: 'left', code: null });
    // Whoever left on the same day is still dealt with.
    expect(await latestConsent(other.id)).toEqual({ state: 'withdrawn', source: 'unsubscribe' });
  });

  it('here, is unsubscribed there', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await consent(person.id, 'withdrawn');
    await hourly();
    expect(mailchimp.member(person.email)?.status).toBe('unsubscribed');
    expect(await stateOf(person)).toEqual({ state: 'stopped', code: null });
  });

  it('there before Fairfold sent them, after agreeing here, is not signed up and loses consent', async () => {
    const person = await aPerson();
    await consent(person.id, 'given');
    mailchimp.add(person.email, 'unsubscribed', new Date(Date.now() + 60_000));
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect(mailchimp.changes()).toEqual([]);
    expect(await latestConsent(person.id)).toMatchObject({ state: 'withdrawn' });
    expect(await stateOf(person)).toEqual({ state: 'left', code: 'left_before' });
  });

  it('there and then agrees here again keeps the new consent, and still is not signed up', async () => {
    const person = await aPerson();
    mailchimp.add(person.email, 'unsubscribed', new Date(Date.now() - 86_400_000));
    // The funder changed something about them there since, which is not them leaving again.
    const there = mailchimp.member(person.email);
    if (there !== undefined) there.changed = new Date(Date.now() + 60_000);
    await consent(person.id, 'given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect(await latestConsent(person.id)).toMatchObject({ state: 'given' });
    expect(await stateOf(person)).toEqual({ state: 'left', code: 'agreed_since' });
    expect(mailchimp.member(person.email)?.status).toBe('unsubscribed');

    // They sign up there themselves, which a later look finds.
    mailchimp.become(person.email, 'subscribed');
    await rowsOf(tenant, "UPDATE engage.service_person SET checked_at = now() - interval '2 days'");
    await hourly();
    expect(await stateOf(person)).toEqual({ state: 'sent', code: null });
    expect([...(mailchimp.member(person.email)?.tags ?? [])]).toEqual(['All']);
  });

  it('is not put back when the funder archived or deleted them, or their email bounced', async () => {
    const [archived, bounced] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(archived.email, 'archived');
    mailchimp.become(bounced.email, 'cleaned');
    await hourly();
    expect(await stateOf(archived)).toEqual({ state: 'away', code: 'archived' });
    expect(await stateOf(bounced)).toEqual({ state: 'bounced', code: null });
    // Neither says that they want to hear no more, so their consent here stands.
    expect(await latestConsent(archived.id)).toMatchObject({ state: 'given' });
    await rowsOf(tenant, "UPDATE engage.service_person SET checked_at = now() - interval '2 days'");
    const before = mailchimp.changes().length;
    await hourly();
    expect(mailchimp.changes()).toHaveLength(before);
  });
});

/** Makes the last look at everybody more than a day ago, so that they are due another. */
const aDayLater = () =>
  rowsOf(tenant, "UPDATE engage.service_person SET checked_at = now() - interval '2 days'");

describe('an unsubscribe that could be missed', () => {
  it('counts when they were archived there before Fairfold next looked', async () => {
    const [left, tidied] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(left.email, 'unsubscribed');
    mailchimp.become(left.email, 'archived');
    mailchimp.become(tidied.email, 'archived');
    await hourly();
    expect(await latestConsent(left.id)).toEqual({ state: 'withdrawn', source: 'unsubscribe' });
    expect(await stateOf(left)).toEqual({ state: 'left', code: null });
    expect(await latestConsent(tidied.id)).toMatchObject({ state: 'given' });
    expect(await stateOf(tidied)).toEqual({ state: 'away', code: 'archived' });
  });

  it('counts however many leave at once, and so does the next one after them', async () => {
    const [among, later] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    // The funder unsubscribes six thousand others of its own in one go, with them last.
    const at = new Date();
    for (let one = 0; one < 6000; one += 1) {
      mailchimp.add(`bulk-${String(one)}@example.org`, 'unsubscribed', at);
    }
    const last = mailchimp.member(among.email);
    mailchimp.members.delete(md5(among.email));
    if (last !== undefined) {
      mailchimp.members.set(md5(among.email), {
        ...last,
        status: 'unsubscribed',
        changed: at,
        left: at,
        said: at,
      });
    }
    await hourly();
    expect(await latestConsent(among.id)).toMatchObject({ state: 'withdrawn' });
    mailchimp.become(later.email, 'unsubscribed');
    await hourly();
    expect(await latestConsent(later.id)).toMatchObject({ state: 'withdrawn' });
  });

  it('carries on from where a long read was cut short, and only then says it has read it all', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(person.email, 'cleaned');
    const { link } = await overview();
    const started = new Date();
    const read = () => rowsOf<{ read_to: Date }>(tenant, 'SELECT read_to FROM engage.service_link');
    await withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
      await jobOf(serviceWorkQueue.name)?.handler(trx, {
        id: randomUUID(),
        data: {
          linkId: link?.id,
          task: 'sync',
          tries: 0,
          reading: {
            since: new Date(started.getTime() - 3_600_000).toISOString(),
            started: started.toISOString(),
            page: { left: 'bounced', skip: 0 },
          },
        },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
      });
    });
    expect((await read())[0]?.read_to.toISOString()).toBe(started.toISOString());
    expect(await stateOf(person)).toEqual({ state: 'bounced', code: null });
  });

  it('counts when somebody Fairfold unsubscribed signs up there, agrees here, and leaves there again', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await consent(person.id, 'withdrawn');
    await hourly();
    expect(await stateOf(person)).toEqual({ state: 'stopped', code: null });
    await aDayLater();
    await consent(person.id, 'given');
    mailchimp.become(person.email, 'subscribed');
    mailchimp.become(person.email, 'unsubscribed');
    await hourly();
    expect(await latestConsent(person.id)).toMatchObject({ state: 'withdrawn' });
  });

  it('reaches somebody who was archived there, if they are ever brought back', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(person.email, 'archived');
    await hourly();
    await consent(person.id, 'withdrawn');
    await aDayLater();
    await hourly();
    expect(mailchimp.member(person.email)?.status).toBe('archived');
    mailchimp.become(person.email, 'subscribed');
    await aDayLater();
    await hourly();
    expect(mailchimp.member(person.email)?.status).toBe('unsubscribed');
    expect(await stateOf(person)).toEqual({ state: 'stopped', code: null });
  });
});

/** Sends a mailing from Communications to everybody who agreed, and answers who it left out and why. */
async function mailEverybody(): Promise<readonly { personId: string; code: string | null }[]> {
  const { id } = await answer<{ id: string }>(
    send('POST', '/console/mailings', {
      name: 'News',
      subject: 'Synthetic news',
      body: 'Synthetic words.',
      audience: { kind: 'everyone' },
      purpose: PURPOSE,
    }),
    201,
  );
  const { skipped } = await answer<{ skipped: { code: string; people: number }[] }>(
    send('GET', `/console/mailings/${id}/audience`),
  );
  await answer(send('POST', `/console/mailings/${id}/send`, { sendAt: null }));
  await withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
    await jobOf(mailingSendQueue.name)?.handler(trx, {
      id: randomUUID(),
      data: { mailingId: id },
      context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
    });
  });
  const left = await rowsOf<{ personId: string; code: string | null }>(
    tenant,
    `SELECT person_id AS "personId", code FROM engage.delivery
      WHERE mailing_id = $1 AND state = 'skipped' ORDER BY person_id`,
    [id],
  );
  // What was said before sending is what happened.
  expect(skipped.reduce((sum, one) => sum + one.people, 0)).toBe(left.length);
  return left;
}

describe('an unsubscribe the service gives no time for (#1033)', () => {
  it('ends consent when it is found before the contact is archived', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(person.email, 'unsubscribed', 'staff');
    await hourly();
    expect(await latestConsent(person.id)).toEqual({ state: 'withdrawn', source: 'unsubscribe' });
    mailchimp.become(person.email, 'archived');
    await hourly();
    expect(await latestConsent(person.id)).toMatchObject({ state: 'withdrawn' });
  });

  it('keeps mailings from whoever was archived or deleted before it was found', async () => {
    const [stays, archived, gone] = [
      await aPerson('given'),
      await aPerson('given'),
      await aPerson('given'),
    ];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    for (const { email } of [archived, gone]) mailchimp.become(email, 'unsubscribed', 'staff');
    mailchimp.become(archived.email, 'archived');
    mailchimp.members.delete(md5(gone.email));
    await rowsOf(tenant, "UPDATE engage.service_person SET sent_at = now() - interval '1 day'");
    await consentStands(gone.id);
    await rowsOf(tenant, "UPDATE engage.service_person SET todo = 'look' WHERE person_id = $1", [
      gone.id,
    ]);
    await hourly();
    expect(await stateOf(archived)).toEqual({ state: 'away', code: 'archived' });
    expect(await stateOf(gone)).toEqual({ state: 'away', code: 'gone' });
    // Nobody knows that they unsubscribed, so that is not written down as if somebody did.
    await consentStands(archived.id);

    emailed.length = 0;
    const left = await mailEverybody();
    expect(emailed).toEqual([stays.email]);
    expect(new Map(left.map(({ personId, code }) => [personId, code]))).toEqual(
      new Map([
        [archived.id, 'taken_out_there'],
        [gone.id, 'taken_out_there'],
      ]),
    );

    // The link ending changes nothing about what they may have asked.
    await answer(send('POST', `${SERVICE}/end`));
    await runQueued();
    emailed.length = 0;
    await mailEverybody();
    expect(emailed).toEqual([stays.email]);
  });

  it('lets a mailing through once they agree again, and stays so', async () => {
    const [archived, gone] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(archived.email, 'archived');
    await hourly();
    mailchimp.members.delete(md5(gone.email));
    await rowsOf(tenant, "UPDATE engage.service_person SET todo = 'look' WHERE person_id = $1", [
      gone.id,
    ]);
    await hourly();
    for (const { id } of [archived, gone]) await consent(id, 'given');
    emailed.length = 0;
    expect(await mailEverybody()).toEqual([]);
    expect(emailed.toSorted()).toEqual([archived.email, gone.email].toSorted());

    // Looking at them again after that does not hold them back again.
    for (let day = 0; day < 2; day += 1) {
      await rowsOf(
        tenant,
        "UPDATE engage.service_person SET checked_at = checked_at - interval '2 days'",
      );
      await rowsOf(
        tenant,
        'UPDATE engage.service_person SET checked_at = $1::timestamptz WHERE checked_at > $1',
        [new Date(Date.now() - 2 * 86_400_000)],
      );
      await hourly();
      expect(await stateOf(archived)).toEqual({ state: 'away', code: 'agreed_since' });
      expect(await stateOf(gone)).toEqual({ state: 'away', code: 'agreed_since' });
      expect(await mailEverybody()).toEqual([]);
    }
    expect(mailchimp.member(archived.email)?.status).toBe('archived');
    expect(mailchimp.member(gone.email)).toBeUndefined();
  });

  it('lets a mailing through once they are subscribed there again', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(person.email, 'archived');
    await hourly();
    expect(await mailEverybody()).toEqual([{ personId: person.id, code: 'taken_out_there' }]);
    mailchimp.become(person.email, 'subscribed');
    await aDayLater();
    await hourly();
    expect(await stateOf(person)).toEqual({ state: 'sent', code: null });
    expect(await mailEverybody()).toEqual([]);
  });

  it('does not send a new address for somebody who may have left under the old one', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(person.email, 'archived');
    await hourly();
    const email = `synthetic-${randomUUID()}@example.org`;
    await rowsOf(tenant, 'UPDATE party.person SET email = $1 WHERE id = $2', [email, person.id]);
    await hourly();
    expect(mailchimp.member(email)).toBeUndefined();
  });

  it('lasts when another link is made, to any audience, until they agree again (#1034)', async () => {
    const [person, back] = [await aPerson(), await aPerson()];
    const before = new Date(Date.now() - 30 * 86_400_000);
    for (const { id } of [person, back]) await consent(id, 'given', before);
    await linked();
    await share({ kind: 'everyone' }, 'All');
    for (const { email } of [person, back]) mailchimp.become(email, 'archived');
    await hourly();
    await answer(send('POST', `${SERVICE}/end`));
    await runQueued();

    // Another audience knows neither of them, but for one who signed up to it.
    mailchimp.members.clear();
    mailchimp.add(back.email);
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect(mailchimp.member(person.email)).toBeUndefined();
    expect(await stateOf(person)).toEqual({ state: 'refused', code: 'may_have_left' });
    expect(await stateOf(back)).toEqual({ state: 'sent', code: null });
    expect(await mailEverybody()).toEqual([{ personId: person.id, code: 'taken_out_there' }]);

    // Nor does a day later.
    await aDayLater();
    await hourly();
    expect(mailchimp.member(person.email)).toBeUndefined();

    await consent(person.id, 'given');
    await aDayLater();
    await hourly();
    expect(mailchimp.member(person.email)?.status).toBe('subscribed');
    expect(await mailEverybody()).toEqual([]);
  });

  it.each(['left', 'stopped'] as const)(
    'lets through somebody who had %s, agreed again here, and was then archived (#1035)',
    async (state) => {
      const person = await aPerson('given');
      await linked();
      await share({ kind: 'everyone' }, 'All');
      if (state === 'left') mailchimp.become(person.email, 'unsubscribed', 'staff');
      else await consent(person.id, 'withdrawn');
      await hourly();
      expect(await stateOf(person)).toMatchObject({ state });
      // After an unsubscribe only the person can agree again, on the portal.
      await consent(person.id, 'given', undefined, 'portal');
      mailchimp.become(person.email, 'archived');
      for (let day = 0; day < 2; day += 1) {
        await aDayLater();
        await hourly();
        expect(await stateOf(person)).toEqual({ state: 'away', code: 'agreed_since' });
        expect(await mailEverybody()).toEqual([]);
      }
      expect(mailchimp.member(person.email)?.status).toBe('archived');
    },
  );

  it('remembers that they agreed again when the next look fails (#1035)', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.members.delete(md5(person.email));
    await rowsOf(tenant, "UPDATE engage.service_person SET todo = 'look'");
    await hourly();
    expect(await stateOf(person)).toEqual({ state: 'away', code: 'gone' });
    await rowsOf(tenant, "UPDATE engage.service_person SET checked_at = now() - interval '2 days'");
    await consent(person.id, 'given');
    const { fetch } = mailchimp;
    vi.stubGlobal('fetch', ((input, init) =>
      String(input instanceof Request ? input.url : input).includes(`/members/${md5(person.email)}`)
        ? Promise.reject(new Error('Nothing answered.'))
        : fetch(input, init)) satisfies typeof globalThis.fetch);
    await hourly().catch(() => undefined);
    vi.stubGlobal('fetch', fetch);
    expect(await mailEverybody()).toEqual([]);
    expect(await stateOf(person)).toEqual({ state: 'away', code: 'agreed_since' });
  });

  it('counts when somebody who had left signs up there, agrees here, and staff unsubscribe them again', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await consent(person.id, 'withdrawn');
    await hourly();
    await aDayLater();
    await consent(person.id, 'given');
    mailchimp.become(person.email, 'subscribed');
    mailchimp.become(person.email, 'unsubscribed', 'staff');
    await hourly();
    expect(await latestConsent(person.id)).toMatchObject({ state: 'withdrawn' });
  });

  it('keeps a new consent when the funder only edits the contact there', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await consent(person.id, 'withdrawn');
    await hourly();
    await consent(person.id, 'given');
    const there = mailchimp.member(person.email);
    if (there === undefined) throw new Error('They are not there.');
    there.left = new Date(Date.now() - 5 * 86_400_000);
    there.changed = new Date(Date.now() + 60_000);
    await aDayLater();
    await hourly();
    expect(await latestConsent(person.id)).toMatchObject({ state: 'given' });
    expect(await stateOf(person)).toEqual({ state: 'left', code: 'agreed_since' });
  });
});

/** Erases somebody, as a finished erasure request does. */
async function eraseSubject(person: Synthetic) {
  const request = await asMigratorIn(tenant.id, (client) =>
    addErasureRequest(client, tenant, manager.membershipId, person.id),
  );
  expect((await erase(tenant, person.id, request)).code).toBeUndefined();
  await withTenant(worker, trustedTenantId(tenant.id), (trx) =>
    trx
      .selectNoFrom((eb) => eb.fn('engage.erase_subject', [eb.val(person.id)]).as('done'))
      .execute(),
  );
}

describe('erasing somebody', () => {
  it('is asked for again when the service will not do it, and is not called done', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    // Somebody who had left already, whom no later plan would send or stop.
    mailchimp.become(person.email, 'unsubscribed');
    await hourly();
    await eraseSubject(person);
    mailchimp.refusing.set(person.email, { status: 400, title: 'Bad Request' });
    await hourly();
    expect(mailchimp.member(person.email)).toBeDefined();
    expect(await stateOf(person)).toEqual({ state: 'erased', code: 'not_deleted' });
    expect((await overview()).owed).toEqual({ toDelete: 1, toStop: 0 });
    mailchimp.refusing.clear();
    await hourly();
    expect(mailchimp.member(person.email)).toBeUndefined();
    expect(await stateOf(person)).toEqual({ state: 'erased', code: null });
    expect((await overview()).owed).toEqual({ toDelete: 0, toStop: 0 });
  });

  it('deletes them there for good, and forgets the id made from their address', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await eraseSubject(person);
    await hourly();
    expect(mailchimp.member(person.email)).toBeUndefined();
    expect(mailchimp.forgotten.size).toBe(1);
    expect(
      await rowsOf(tenant, 'SELECT state, external_id, todo FROM engage.service_person'),
    ).toEqual([{ state: 'erased', external_id: null, todo: null }]);
  });
});

describe('merging two records', () => {
  it('moves the address to the record that is kept, so an unsubscribe still reaches it', async () => {
    const [kept, merged] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    const result = await withTenant(asApi, trustedTenantId(tenant.id), (trx) =>
      engageRepoint.repoint(trx, {
        loserId: merged.id,
        survivorId: kept.id,
      } as Parameters<typeof engageRepoint.repoint>[1]),
    );
    expect(result).toMatchObject({
      ok: true,
      rows: [{ table: 'engage.service_person', change: 'repointed' }],
    });
    // The other address is not the kept record's, so it is archived there.
    await hourly();
    expect(mailchimp.member(kept.email)?.status).toBe('subscribed');
    expect(mailchimp.member(merged.email)?.status).toBe('archived');
  });
});

describe('ending the link', () => {
  it('brings back the last unsubscribes, then deletes the key and every id', async () => {
    const [left, stays] = [await aPerson('given'), await aPerson('given')];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.become(left.email, 'unsubscribed');
    await answer(send('POST', `${SERVICE}/end`));
    await refused('POST', `${SERVICE}/end`, undefined, engageRefusals.serviceEnding);
    await runQueued();
    const { link, counts } = await overview();
    expect(link).toMatchObject({ status: 'ended', problem: null });
    expect(counts).toMatchObject({ sent: 1, left: 1 });
    expect(await latestConsent(left.id)).toMatchObject({ state: 'withdrawn' });
    expect(await latestConsent(stays.id)).toMatchObject({ state: 'given' });
    expect(mailchimp.member(stays.email)?.status).toBe('subscribed');
    expect(
      await rowsOf(
        tenant,
        `SELECT l.sealed_secret, count(p.external_id)::int AS ids
           FROM engage.service_link l JOIN engage.service_person p ON p.link_id = l.id
          GROUP BY l.sealed_secret`,
      ),
    ).toEqual([{ sealed_secret: null, ids: 0 }]);
    // Another can be linked, and starts afresh.
    await answer(send('POST', SERVICE, { service: 'practice' }));
  });

  it('ends even when the service refuses the key, and says what was not done', async () => {
    await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.keyWorks = false;
    await answer(send('POST', `${SERVICE}/end`));
    await runQueued();
    expect((await overview()).link).toMatchObject({ status: 'ended', problem: 'key_refused' });
  });
});

describe('what an ended link still owed', () => {
  it('is counted and kept, and is done first by the next link to the same audience', async () => {
    const [erased, stopped, stays] = [
      await aPerson('given'),
      await aPerson('given'),
      await aPerson('given'),
    ];
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.keyWorks = false;
    await hourly();
    await eraseSubject(erased);
    await consent(stopped.id, 'withdrawn');
    await answer(send('POST', `${SERVICE}/end`));
    await runQueued();
    const ended = await overview();
    expect(ended.link).toMatchObject({ status: 'ended', problem: 'key_refused' });
    expect(ended.owed).toEqual({ toDelete: 1, toStop: 1 });
    expect(await stateOf(erased)).toEqual({ state: 'erased', code: 'not_deleted' });
    expect(await stateOf(stopped)).toEqual({ state: 'sent', code: 'not_stopped' });
    // The id of somebody it owes nothing about is not kept.
    expect(
      await rowsOf(
        tenant,
        'SELECT person_id FROM engage.service_person WHERE external_id IS NOT NULL AND person_id = $1',
        [stays.id],
      ),
    ).toEqual([]);

    mailchimp.keyWorks = true;
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect(mailchimp.member(erased.email)).toBeUndefined();
    expect(mailchimp.member(stopped.email)?.status).toBe('unsubscribed');
    expect(mailchimp.member(stays.email)?.status).toBe('subscribed');
    expect((await overview()).owed).toEqual({ toDelete: 0, toStop: 0 });
    expect(resubscribed()).toBe(0);
  });
});

describe('an erasure that an ended link and then the service would not do', () => {
  it('stays an erasure until it is done', async () => {
    const person = await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    mailchimp.keyWorks = false;
    await consent(person.id, 'withdrawn');
    await answer(send('POST', `${SERVICE}/end`));
    await runQueued();
    // Owed an unsubscribe when the link ended, and erased since.
    expect((await overview()).owed).toEqual({ toDelete: 0, toStop: 1 });
    await eraseSubject(person);

    mailchimp.keyWorks = true;
    mailchimp.refusing.set(person.email, { status: 400, title: 'Bad Request' });
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect((await overview()).owed).toEqual({ toDelete: 1, toStop: 0 });
    mailchimp.refusing.clear();
    await aDayLater();
    await hourly();
    expect(mailchimp.member(person.email)).toBeUndefined();
    expect((await overview()).owed).toEqual({ toDelete: 0, toStop: 0 });
  });
});

describe('a link that is not working', () => {
  const engageOverview = () =>
    answer<{ mailingService: string | null }>(send('GET', '/console/communications-overview'));

  it('is said on the first page of Communications, and in the audit log once', async () => {
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect((await engageOverview()).mailingService).toBeNull();
    mailchimp.keyWorks = false;
    await hourly();
    await hourly();
    expect((await engageOverview()).mailingService).toBe('stopped');
    expect(await events(tenant, 'engage.service_link.stopped')).toHaveLength(1);
    mailchimp.keyWorks = true;
    await hourly();
    expect((await engageOverview()).mailingService).toBeNull();
    await rowsOf(tenant, "UPDATE engage.service_link SET synced_at = now() - interval '7 hours'");
    expect((await engageOverview()).mailingService).toBe('behind');
  });

  it('stops when nothing answers at the data centre its key names', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('No such host')));
    await answer(send('POST', SERVICE, { service: 'mailchimp', apiKey: standInKey }));
    const { link } = await overview();
    await withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
      await jobOf(serviceWorkQueue.name)?.handler(trx, {
        id: randomUUID(),
        data: { linkId: link?.id, task: 'refresh', tries: 5 },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
      });
    });
    expect((await overview()).link).toMatchObject({ status: 'stopped', problem: 'not_reached' });
  });
});

describe('a service that is busy or down', () => {
  it('fails on one address without holding up everybody else', async () => {
    const stuck = await aPerson('given');
    for (let one = 0; one < 30; one += 1) await aPerson('given');
    await linked();
    mailchimp.refusing.set(stuck.email, { status: 500, title: 'Internal Server Error' });
    await share({ kind: 'everyone' }, 'All');
    // The next hourly look starts again behind the one that failed.
    await hourly();
    await hourly();
    expect((await overview()).counts).toMatchObject({ sent: 30, waiting: 1, refused: 0 });
  });

  it('does not take a shop customer there for somebody who is subscribed', async () => {
    const person = await aPerson('given');
    mailchimp.add(person.email, 'transactional');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    expect(await stateOf(person)).toEqual({ state: 'refused', code: 'not_subscribed' });
    expect(mailchimp.member(person.email)?.status).toBe('transactional');
  });

  it('is tried again later, and what was done before it stopped is kept', async () => {
    for (let one = 0; one < 8; one += 1) await aPerson('given');
    await linked();
    await answer(send('POST', `${SERVICE}/shares`, { audience: { kind: 'everyone' }, tag: 'All' }));
    const real = mailchimp.fetch;
    let changes = 0;
    vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'PUT') changes += 1;
      if (changes === 4 && init?.method === 'PUT') {
        mailchimp.faults.push({ status: 429, title: 'Too Many Requests' });
      }
      return real(input, init);
    });
    expect(await runQueued()).toBe(1);
    const halfway = (await overview()).counts;
    expect(halfway.sent).toBeGreaterThan(0);
    expect(halfway.waiting).toBeGreaterThan(0);
    expect(halfway.refused).toBe(0);
    vi.stubGlobal('fetch', real);
    await hourly();
    expect((await overview()).counts).toMatchObject({ sent: 8, toDo: 0 });
    expect(mailchimp.members.size).toBe(8);
  });
});

describe('another funder', () => {
  it('sees nothing of the link', async () => {
    await aPerson('given');
    await linked();
    await share({ kind: 'everyone' }, 'All');
    await switchModule(t.tenantB, 'engage');
    const theirs = await answer<ServiceOverview>(t.send(t.managerB, 'GET', SERVICE));
    expect(theirs.link).toBeNull();
    const [mine] = (await overview()).shares;
    const response = await t.send(
      t.managerB,
      'DELETE',
      `${SERVICE}/shares/${mine?.id ?? ''}`,
      undefined,
      'console',
      new Date(),
    );
    expect(response.statusCode).toBe(404);
  });
});
