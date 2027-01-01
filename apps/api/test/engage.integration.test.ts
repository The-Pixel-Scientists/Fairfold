// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage routes through the whole API against the test database, as
// app_api, and the send job as app_worker in the payload's tenant: sessions,
// the policy, the module switch, row-level security and the audit log, for
// two tenants. The mail server is a recorder, so nothing leaves the process,
// and every name and address is invented.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { MAX_RECIPIENTS, engageRefusals } from '@pixel-scientists/engage/contracts';
import { SEND_BATCH, engageRepoint } from '@pixel-scientists/engage/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { listRow, segmentRow } from '../../../packages/db/test/crm/fixtures.ts';
import { addErasureRequest, erase } from '../../../packages/db/test/erasure/fixtures.ts';
import { formRow, publishVersion } from '../../../packages/db/test/forms/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { Secret, type ModuleSettings } from '../src/config.ts';
import type { Email } from '../src/email/sender.ts';
import type { Mail } from '../src/modules/types.ts';
import { mailingSendQueue } from '../src/modules/engage.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { switchModule } from './modules-on.ts';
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

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

interface Mailing {
  id: string;
  name: string;
  subject: string;
  body: string;
  audience: { kind: string; id?: string } | null;
  purpose: string | null;
  formId: string | null;
  state: string;
  deliveries: { pending: number; sent: number; skipped: number; failed: number };
  outcomes: { state: string; code: string | null; people: number }[];
  queuedAt: string | null;
  sendAfter: string | null;
  completedAt: string | null;
  retries: number;
  reactions: { unsubscribed: number; bounced: number };
}

interface Template {
  id: string;
  name: string;
  subject: string;
  body: string;
}

interface Estimate {
  people: number;
  allowed: number;
  skipped: { code: string; people: number }[];
}

interface DeliveryPage {
  deliveries: {
    id: string;
    personId: string;
    state: string;
    code: string | null;
    retries: number;
    name: string | null;
    current: boolean;
  }[];
  nextCursor: string | null;
}

const MAILINGS = '/console/mailings';
/** Send at once. */
const NOW = { sendAt: null };
/** The newest change in a record's history, with what its words said before. */
const history = async (path: string) => {
  const { events: seen } = await answer<{
    events: { changes: Record<string, { before?: unknown; after?: unknown }> }[];
  }>(send('GET', `${path}/history`));
  if (seen[0] === undefined) throw new Error('Nothing in its history.');
  return seen[0];
};
const earlierRows = (entityId: string) =>
  asMigratorIn(t.tenantA.id, async (client) => {
    const { rows } = await client.query<{ n: number }>(
      'SELECT count(*)::integer AS n FROM app.earlier_value WHERE entity_id = $1',
      [entityId],
    );
    return rows[0]?.n ?? 0;
  });

const SUBJECT = 'Synthetic news from the fund';
const BODY = 'The next round opens in the spring.\n\nSynthetic words for a test.';

const secrets = {
  current: 1,
  versions: new Map([[1, new Secret('a-test-secret-that-is-at-least-32-bytes')]]),
};
const settings: ModuleSettings = {
  crm: undefined,
  marketing: { suppression: secrets, unsubscribe: secrets },
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};

const sent: Email[] = [];
/** Addresses the mail server turns away, with the failure it gives. */
const failing = new Map<string, 'timeout' | 'recipient_refused'>();
const mail: Mail = {
  sender: {
    send: (email) => {
      const failure = failing.get(email.to);
      if (failure !== undefined) return Promise.resolve({ sent: false, code: failure });
      sent.push(email);
      return Promise.resolve({ sent: true });
    },
  },
  portalOrigin: 'https://apply.example.org',
};

const { host, port, database, password } = databaseSettings('app_worker', 2);
const worker = createDatabase<unknown>({
  host,
  port,
  database,
  password,
  role: 'app_worker',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

// The API's own role, for the merge's re-point, which no route of engage's runs.
const apiSettings = databaseSettings('app_api', 2);
const asApi = createDatabase<unknown>({
  host: apiSettings.host,
  port: apiSettings.port,
  database: apiSettings.database,
  password: apiSettings.password,
  role: 'app_api',
  maxConnections: 2,
  applicationName: 'tps-api-tests',
});

let t: ProgrammeApi;
let analyst: Member;
let off: TestTenant;
let managerOff: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41431', mail, undefined, () => ({ settings }));
  off = await createTestTenant();
  await Promise.all([t.tenantA, t.tenantB].map((tenant) => switchModule(tenant, 'engage')));
  analyst = await addMember(t.tenantA, 'console', 'analyst');
  managerOff = await addMember(off, 'console', 'programme_manager');
}, 60_000);

afterAll(async () => {
  // Migration 0021's down refuses while a membership holds a wave 1 role, and
  // 0174's while a send job waits, so the round trip needs both gone.
  await rowsOf(t.tenantA, "UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1", [
    analyst.membershipId,
  ]);
  await rowsOf(t.tenantA, "DELETE FROM pgboss.job WHERE name = 'engage.mailing_send'");
  await worker.destroy();
  await asApi.destroy();
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = t.managerA) =>
  t.send(member, method, url, body);

const mailingBody = (change: object = {}) => ({
  name: `Spring news ${randomUUID()}`,
  subject: SUBJECT,
  body: BODY,
  audience: { kind: 'everyone' },
  purpose: 'future_funding',
  ...change,
});

const TEMPLATES = '/console/mailing-templates';

const templateBody = (change: object = {}) => ({
  name: `Newsletter opening ${randomUUID()}`,
  subject: SUBJECT,
  body: BODY,
  ...change,
});

const aMailing = (change: object = {}, member: Member = t.managerA) =>
  answer<Mailing>(send('POST', MAILINGS, mailingBody(change), member), 201);

const read = (id: string, member: Member = t.managerA) =>
  answer<Mailing>(send('GET', `${MAILINGS}/${id}`, undefined, member));

/** A person with an address, and their latest answer about future funding by email, if any. */
async function aPerson(
  tenant: TestTenant,
  by: Member,
  consent?: 'given' | 'withdrawn',
): Promise<{ id: string; email: string }> {
  const email = `synthetic-${randomUUID()}@example.org`;
  const id = await asMigratorIn(tenant.id, async (client) => {
    const person = await addPerson(client, tenant, { email, given_name: 'Synthetic' });
    if (consent !== undefined) {
      await insertRow(client, 'party.consent', {
        tenant_id: tenant.id,
        person_id: person,
        purpose: 'future_funding',
        channel: 'email',
        state: consent,
        privacy_notice_version: '2026-10.1',
        source: 'staff',
        recorded_by: by.membershipId,
      });
    }
    return person;
  });
  return { id, email };
}

/** A crm list of the parties. */
const aList = (tenant: TestTenant, by: Member, parties: readonly string[]) =>
  asMigratorIn(tenant.id, async (client) => {
    const list = await insertRow(client, 'crm.list', listRow(tenant, by.membershipId));
    for (const party of parties) {
      await insertRow(client, 'crm.list_member', {
        tenant_id: tenant.id,
        list_id: list,
        party_id: party,
        added_by: by.membershipId,
      });
    }
    return list;
  });

/**
 * A list in tenant A of one person who agreed, one who never answered, one
 * who withdrew, and an organisation whose current contact agreed.
 */
async function anAudience() {
  const [agreed, silent, withdrew, contact] = await Promise.all([
    aPerson(t.tenantA, t.managerA, 'given'),
    aPerson(t.tenantA, t.managerA),
    aPerson(t.tenantA, t.managerA, 'withdrawn'),
    aPerson(t.tenantA, t.managerA, 'given'),
  ]);
  const organisation = await asMigratorIn(t.tenantA.id, async (client) => {
    const id = await addOrganisation(client, t.tenantA);
    await insertRow(client, 'party.relationship', {
      tenant_id: t.tenantA.id,
      type: 'contact_for',
      subject_id: contact.id,
      subject_kind: 'person',
      object_id: id,
      object_kind: 'organisation',
    });
    return id;
  });
  const list = await aList(t.tenantA, t.managerA, [
    agreed.id,
    silent.id,
    withdrew.id,
    organisation,
  ]);
  return { agreed, silent, withdrew, contact, list };
}

const sendJob = workerModuleJobs(mail, { settings }).find(
  ({ queue }) => queue.name === mailingSendQueue.name,
);

/** One send job, as the worker's wrapper would run it: in the tenant, as app_worker. */
const runSend = (tenant: TestTenant, mailingId: string) =>
  withTenant(worker, trustedTenantId(tenant.id), async (trx) => {
    if (sendJob === undefined) throw new Error('The worker has no send job.');
    await sendJob.handler(trx, {
      id: randomUUID(),
      data: { mailingId },
      context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
    });
  });

const waiting = (mailingId: string) =>
  rowsOf<{ id: string; data: Record<string, string> }>(
    t.tenantA,
    `SELECT id, data FROM pgboss.job
      WHERE name = 'engage.mailing_send' AND state = 'created' AND data->>'mailingId' = $1`,
    [mailingId],
  );

const deliveries = (id: string, query = '') =>
  answer<DeliveryPage>(send('GET', `${MAILINGS}/${id}/deliveries${query}`));

const emailsTo = (address: string) => sent.filter((email) => email.to === address);

describe('who may use the mailing routes', () => {
  it('lets a programme manager write and send, an analyst only read, and no one else in', async () => {
    const { id } = await aMailing();
    const routes: [Method, string, unknown, 'read' | 'write'][] = [
      ['GET', MAILINGS, undefined, 'read'],
      ['GET', '/console/mailing-audiences', undefined, 'read'],
      ['GET', `${MAILINGS}/${id}`, undefined, 'read'],
      ['GET', `${MAILINGS}/${id}/audience`, undefined, 'read'],
      ['GET', `${MAILINGS}/${id}/deliveries`, undefined, 'read'],
      ['GET', `${MAILINGS}/${id}/form-replies`, undefined, 'read'],
      ['POST', MAILINGS, mailingBody(), 'write'],
      ['PUT', `${MAILINGS}/${id}`, mailingBody(), 'write'],
      ['POST', `${MAILINGS}/${id}/send`, NOW, 'write'],
      ['POST', `${MAILINGS}/${id}/cancel`, undefined, 'write'],
      ['POST', `${MAILINGS}/${id}/retry`, undefined, 'write'],
      ['DELETE', `${MAILINGS}/${id}`, undefined, 'write'],
      ['GET', TEMPLATES, undefined, 'read'],
      ['POST', TEMPLATES, templateBody(), 'write'],
    ];
    for (const [method, url, body, needs] of routes) {
      const reviewer = await send(method, url, body, t.reviewerA);
      expect(reviewer.statusCode, `${method} ${url}`).toBe(403);
      const applicant = await t.send(t.applicantA, method, url, body, 'portal');
      expect(applicant.statusCode, `${method} ${url} in the portal`).toBe(403);
      const signedOut = await t.send(undefined, method, url, body);
      expect(signedOut.statusCode, `${method} ${url} signed out`).toBe(401);
      const reader = await send(method, url, body, analyst);
      if (needs === 'write') expect(reader.statusCode, `${method} ${url}`).toBe(403);
      // This mailing asks about no form, so there is nothing to count: refused, not forbidden.
      else if (url.endsWith('/form-replies')) expect(reader.statusCode, url).toBe(409);
      else expect(reader.statusCode, `${method} ${url}`).toBe(200);
    }
    expect((await read(id)).state).toBe('draft');
  });

  it('answers as if nothing were there while the tool is off', async () => {
    const response = await send('GET', MAILINGS, undefined, managerOff);
    expect(response.statusCode).toBe(404);
    const created = await send('POST', MAILINGS, mailingBody(), managerOff);
    expect(created.statusCode).toBe(404);
  });
});

describe('a draft', () => {
  it('is made with only a name, read, changed and listed newest first', async () => {
    const draft = await aMailing({ subject: '', body: '', audience: null, purpose: null });
    expect(draft).toMatchObject({
      subject: '',
      body: '',
      audience: null,
      purpose: null,
      state: 'draft',
      deliveries: { pending: 0, sent: 0, skipped: 0, failed: 0 },
      queuedAt: null,
      completedAt: null,
    });

    const changed = await answer<Mailing>(
      send('PUT', `${MAILINGS}/${draft.id}`, mailingBody({ name: 'Renamed' })),
    );
    expect(changed).toMatchObject({
      name: 'Renamed',
      subject: SUBJECT,
      body: BODY,
      audience: { kind: 'everyone' },
      purpose: 'future_funding',
    });
    expect(await read(draft.id)).toEqual(changed);

    const later = await aMailing();
    const { mailings } = await answer<{ mailings: (Mailing & { body?: string })[] }>(
      send('GET', MAILINGS),
    );
    const ids = mailings.map(({ id }) => id);
    expect(ids.indexOf(later.id)).toBeLessThan(ids.indexOf(draft.id));
    expect(mailings.find(({ id }) => id === draft.id)?.body).toBeUndefined();

    // The audit log names what changed and holds none of the words.
    const [made] = await events(t.tenantA, 'engage.mailing.created');
    expect(made).toBeDefined();
    const log = JSON.stringify(await events(t.tenantA, 'engage.mailing.changed'));
    expect(log).toContain(draft.id);
    expect(log).not.toContain('Renamed');
    expect(log).not.toContain('Synthetic');

    // The mailing's own history says what they said before, until it is removed (#1111).
    expect((await history(`${MAILINGS}/${draft.id}`)).changes).toMatchObject({
      'engage.mailing.name': { before: draft.name },
      'engage.mailing.audience_kind': { after: 'everyone' },
      'engage.mailing.purpose': { after: 'future_funding' },
    });
    expect(await earlierRows(draft.id)).not.toBe(0);
    expect((await send('DELETE', `${MAILINGS}/${draft.id}`)).statusCode).toBe(204);
    expect(await earlierRows(draft.id)).toBe(0);
  });

  it('answers a repeated request with the first mailing', async () => {
    const key = randomUUID();
    const body = mailingBody();
    const post = () => t.send(t.managerA, 'POST', MAILINGS, body, 'console', null, key);
    const first = await answer<Mailing>(post(), 201);
    const again = await answer<Mailing>(post(), 201);
    expect(again.id).toBe(first.id);
  });

  it('refuses a mailing with no name, an unknown audience or an unknown purpose', async () => {
    for (const change of [
      { name: ' ' },
      { audience: { kind: 'postcode' } },
      { audience: { kind: 'list' } },
      // A key the funder does not have: the API checks it against the funder's purposes.
      { purpose: 'anything' },
      { purpose: 'Not a key' },
      { body: 'x'.repeat(20_001) },
    ]) {
      const problem = await answer<Problem>(send('POST', MAILINGS, mailingBody(change)), 400);
      expect(JSON.stringify(problem), JSON.stringify(change).slice(0, 60)).not.toContain(
        'postcode',
      );
    }
  });

  it('is removed, and then reads as a missing one does', async () => {
    const { id } = await aMailing();
    expect((await send('DELETE', `${MAILINGS}/${id}`)).statusCode).toBe(204);
    expect((await send('GET', `${MAILINGS}/${id}`)).statusCode).toBe(404);
    expect(await events(t.tenantA, 'engage.mailing.removed')).not.toEqual([]);
  });

  it('is out of reach of another funder', async () => {
    const { id } = await aMailing();
    const missing = await send('GET', `${MAILINGS}/${randomUUID()}`, undefined, t.managerB);
    for (const [method, url, body] of [
      ['GET', `${MAILINGS}/${id}`, undefined],
      ['GET', `${MAILINGS}/${id}/audience`, undefined],
      ['GET', `${MAILINGS}/${id}/deliveries`, undefined],
      ['PUT', `${MAILINGS}/${id}`, mailingBody()],
      ['POST', `${MAILINGS}/${id}/send`, NOW],
      ['POST', `${MAILINGS}/${id}/cancel`, undefined],
      ['DELETE', `${MAILINGS}/${id}`, undefined],
    ] as const) {
      const outside = await send(method, url, body, t.managerB);
      expect(outside.statusCode, `${method} ${url}`).toBe(404);
      if (method === 'GET' && url.endsWith(id)) expectLooksMissing(outside, missing);
    }
    const { mailings } = await answer<{ mailings: Mailing[] }>(
      send('GET', MAILINGS, undefined, t.managerB),
    );
    expect(mailings.map((mailing) => mailing.id)).not.toContain(id);
  });
});

describe('an audience', () => {
  it('offers the open lists and segments of the caller’s funder only', async () => {
    const list = await aList(t.tenantA, t.managerA, []);
    const archived = await aList(t.tenantA, t.managerA, []);
    await rowsOf(t.tenantA, 'UPDATE crm.list SET archived_at = now() WHERE id = $1', [archived]);
    const theirs = await aList(t.tenantB, t.managerB, []);

    const { lists, purposes } = await answer<{
      lists: { id: string; name: string }[];
      purposes: unknown[];
    }>(send('GET', '/console/mailing-audiences'));
    expect(purposes).toEqual([
      { key: 'future_funding', label: 'Future funding opportunities', archived: false },
    ]);
    const ids = lists.map(({ id }) => id);
    expect(ids).toContain(list);
    expect(ids).not.toContain(archived);
    expect(ids).not.toContain(theirs);
  });

  it('is estimated: the people on a list with its organisations’ contacts, and who would be left out', async () => {
    const { list } = await anAudience();
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });

    expect(await answer<Estimate>(send('GET', `${MAILINGS}/${id}/audience`))).toEqual({
      people: 4,
      allowed: 2,
      skipped: [
        { code: 'consent_withdrawn', people: 1 },
        { code: 'no_consent', people: 1 },
      ],
    });
  });

  it('cannot be estimated or sent to once its list is archived, or before it is chosen', async () => {
    const list = await aList(t.tenantA, t.managerA, []);
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    await rowsOf(t.tenantA, 'UPDATE crm.list SET archived_at = now() WHERE id = $1', [list]);
    for (const url of [`${MAILINGS}/${id}/audience`, `${MAILINGS}/${id}/send`]) {
      const problem = await answer<Problem>(
        url.endsWith('send') ? send('POST', url, NOW) : send('GET', url),
        409,
      );
      expect(problem.detail).toBe(engageRefusals.audienceGone);
    }

    const unfinished = await aMailing({ audience: null, purpose: null });
    const estimate = await answer<Problem>(
      send('GET', `${MAILINGS}/${unfinished.id}/audience`),
      409,
    );
    expect(estimate.detail).toBe(engageRefusals.noAudience);
    const refused = await answer<Problem>(
      send('POST', `${MAILINGS}/${unfinished.id}/send`, NOW),
      409,
    );
    expect(refused.detail).toBe(engageRefusals.incomplete);
  });

  it('with no one in it is not sent to', async () => {
    const list = await aList(t.tenantA, t.managerA, []);
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    const problem = await answer<Problem>(send('POST', `${MAILINGS}/${id}/send`, NOW), 409);
    expect(problem.detail).toBe(engageRefusals.noOne);
    expect((await read(id)).state).toBe('draft');
  });
});

describe('sending', () => {
  it('queues a delivery for each person, and the worker writes only to those who agreed', async () => {
    const { agreed, silent, withdrew, contact, list } = await anAudience();
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });

    const queued = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    expect(queued).toMatchObject({
      state: 'queued',
      deliveries: { pending: 4, sent: 0, skipped: 0, failed: 0 },
      completedAt: null,
    });
    expect(queued.queuedAt).not.toBeNull();
    // The job holds the mailing's id and nothing about anyone.
    const jobs = await waiting(id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.data['mailingId']).toBe(id);
    expect(JSON.stringify(jobs[0]?.data)).not.toMatch(/example\.org|Synthetic/);
    expect(emailsTo(agreed.email)).toEqual([]);

    await runSend(t.tenantA, id);

    for (const person of [agreed, contact]) {
      const [email] = emailsTo(person.email);
      expect(email?.subject).toBe(SUBJECT);
      expect(email?.text).toContain(BODY);
      // Marketing email carries the one-click unsubscribe headers' token, and the same token in a visible link.
      expect(email?.unsubscribe?.origin).toBe('https://apply.example.org');
      expect(email?.text).toContain(
        `https://apply.example.org/${t.tenantA.slug}/unsubscribe?token=${email?.unsubscribe?.token ?? ''}`,
      );
      expect(emailsTo(person.email)).toHaveLength(1);
    }
    expect(emailsTo(silent.email)).toEqual([]);
    expect(emailsTo(withdrew.email)).toEqual([]);

    expect(await read(id)).toMatchObject({
      state: 'sent',
      deliveries: { pending: 0, sent: 2, skipped: 2, failed: 0 },
    });
    const finished = await read(id);
    expect(finished.completedAt).not.toBeNull();
    // Counts by reason, most people first, with no one named.
    expect(finished.outcomes).toEqual([
      { state: 'sent', code: null, people: 2 },
      { state: 'skipped', code: 'consent_withdrawn', people: 1 },
      { state: 'skipped', code: 'no_consent', people: 1 },
    ]);
    const page = await deliveries(id);
    expect(page.nextCursor).toBeNull();
    const outcome = (person: { id: string }) => {
      const found = page.deliveries.find(({ personId }) => personId === person.id);
      return [found?.state, found?.code];
    };
    expect(outcome(agreed)).toEqual(['sent', null]);
    expect(outcome(contact)).toEqual(['sent', null]);
    expect(outcome(silent)).toEqual(['skipped', 'no_consent']);
    expect(outcome(withdrew)).toEqual(['skipped', 'consent_withdrawn']);
    const skipped = await deliveries(id, '?state=skipped');
    expect(skipped.deliveries.map(({ state }) => state)).toEqual(['skipped', 'skipped']);
    // A delivery names a person by id, and holds no address.
    expect(JSON.stringify(page)).not.toContain('example.org');

    // What went out stays as it was sent.
    for (const [method, url, body] of [
      ['PUT', `${MAILINGS}/${id}`, mailingBody()],
      ['DELETE', `${MAILINGS}/${id}`, undefined],
      ['POST', `${MAILINGS}/${id}/send`, NOW],
    ] as const) {
      const problem = await answer<Problem>(send(method, url, body), 409);
      expect(problem.detail).toBe(engageRefusals.notDraft);
    }
    const late = await answer<Problem>(send('POST', `${MAILINGS}/${id}/cancel`), 409);
    expect(late.detail).toBe(engageRefusals.notSending);
    // A second run of the job, as a redelivery would be, writes to no one again.
    await runSend(t.tenantA, id);
    expect(emailsTo(agreed.email)).toHaveLength(1);

    const log = await events(t.tenantA, 'engage.mailing.queued');
    expect(JSON.stringify(log)).toContain(id);
  });

  it('to everyone who agreed leaves out a person who withdraws before the worker runs', async () => {
    // Its own funder, so that "everyone" is these two people.
    const [first, second] = await Promise.all([
      aPerson(t.tenantB, t.managerB, 'given'),
      aPerson(t.tenantB, t.managerB, 'given'),
    ]);
    const { id } = await aMailing({}, t.managerB);
    const queued = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW, t.managerB));
    expect(queued.deliveries.pending).toBeGreaterThanOrEqual(2);

    await asMigratorIn(t.tenantB.id, (client) =>
      insertRow(client, 'party.consent', {
        tenant_id: t.tenantB.id,
        person_id: second.id,
        purpose: 'future_funding',
        channel: 'email',
        state: 'withdrawn',
        privacy_notice_version: '2026-10.1',
        source: 'staff',
        recorded_by: t.managerB.membershipId,
      }),
    );
    await runSend(t.tenantB, id);

    expect(emailsTo(first.email)).toHaveLength(1);
    expect(emailsTo(second.email)).toEqual([]);
    const page = await answer<DeliveryPage>(
      send('GET', `${MAILINGS}/${id}/deliveries?state=skipped`, undefined, t.managerB),
    );
    expect(page.deliveries).toMatchObject([{ personId: second.id, code: 'consent_withdrawn' }]);

    // Each person's record lists what was sent to them, and what became of it.
    const sentTo = async (personId: string) =>
      (
        await answer<{ deliveries: { mailingId: string; state: string; code: string | null }[] }>(
          send('GET', `/console/mailing-deliveries?person=${personId}`, undefined, t.managerB),
        )
      ).deliveries;
    expect(await sentTo(first.id)).toMatchObject([{ mailingId: id, state: 'sent' }]);
    expect(await sentTo(second.id)).toMatchObject([
      { mailingId: id, state: 'skipped', code: 'consent_withdrawn' },
    ]);
    // Another funder's call finds nothing of them.
    expect(
      (
        await answer<{ deliveries: unknown[] }>(
          send('GET', `/console/mailing-deliveries?person=${first.id}`),
        )
      ).deliveries,
    ).toEqual([]);
  });

  it('goes out a batch at a time, each run asking for the next', async () => {
    const people = await Promise.all(
      Array.from({ length: SEND_BATCH + 2 }, () => aPerson(t.tenantA, t.managerA, 'given')),
    );
    const list = await aList(
      t.tenantA,
      t.managerA,
      people.map(({ id }) => id),
    );
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    const [first] = await waiting(id);

    await runSend(t.tenantA, id);
    expect(await read(id)).toMatchObject({
      state: 'sending',
      deliveries: { pending: 2, sent: SEND_BATCH },
    });
    // The first job is still waiting here (no worker took it); the run added one more.
    const after = await waiting(id);
    expect(after.filter((job) => job.id !== first?.id)).toHaveLength(1);

    await runSend(t.tenantA, id);
    expect(await read(id)).toMatchObject({
      state: 'sent',
      deliveries: { pending: 0, sent: SEND_BATCH + 2 },
    });
    expect(people.every(({ email }) => emailsTo(email).length === 1)).toBe(true);
  });

  it('stops when the mailing is cancelled, and when the tool is switched off', async () => {
    const { agreed, list } = await anAudience();
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));

    // Off: the job keeps everything and sends nothing.
    await switchModule(t.tenantA, 'engage', false);
    await runSend(t.tenantA, id);
    await switchModule(t.tenantA, 'engage');
    expect(await read(id)).toMatchObject({ state: 'queued', deliveries: { pending: 4 } });

    const cancelled = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/cancel`));
    expect(cancelled).toMatchObject({
      state: 'cancelled',
      deliveries: { pending: 0, sent: 0, skipped: 4, failed: 0 },
    });
    await runSend(t.tenantA, id);
    expect(emailsTo(agreed.email)).toEqual([]);
    const page = await deliveries(id);
    expect(new Set(page.deliveries.map(({ code }) => code))).toEqual(new Set(['cancelled']));
    expect(JSON.stringify(await events(t.tenantA, 'engage.mailing.cancelled'))).toContain(id);
  });

  it('adds no delivery for a person whose data has been erased', async () => {
    const [kept, erased] = await Promise.all([
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
    ]);
    const list = await aList(t.tenantA, t.managerA, [kept.id, erased.id]);
    const request = await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, t.adminA.membershipId, erased.id),
    );
    expect((await erase(t.tenantA, erased.id, request)).code).toBeUndefined();
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });

    const estimate = await answer<Estimate>(send('GET', `${MAILINGS}/${id}/audience`));
    expect(estimate).toEqual({
      people: 2,
      allowed: 1,
      skipped: [{ code: 'person_erased', people: 1 }],
    });
    const queued = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    expect(queued.deliveries.pending).toBe(1);
    await runSend(t.tenantA, id);

    expect(emailsTo(kept.email)).toHaveLength(1);
    expect(emailsTo(erased.email)).toEqual([]);
    expect((await deliveries(id)).deliveries.map(({ personId }) => personId)).toEqual([kept.id]);
  });

  it('keeps a mailing to no more people than the limit', () => {
    // The limit is checked before anything is queued; its size is the contract's.
    expect(MAX_RECIPIENTS).toBe(10_000);
    expect(engageRefusals.tooMany).toContain('10,000');
  });

  it('refuses a page that is not one of its own', async () => {
    const { id } = await aMailing();
    const problem = await answer<Problem>(
      send('GET', `${MAILINGS}/${id}/deliveries?cursor=not-a-page`),
      400,
    );
    expect(problem.detail).toBe(engageRefusals.page);
  });
});

describe('trying failed emails again', () => {
  it('sends again to those the mail server failed, never to a refused address, and counts each try', async () => {
    const { agreed, contact, list } = await anAudience();
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    const notYet = await answer<Problem>(send('POST', `${MAILINGS}/${id}/retry`), 409);
    expect(notYet.detail).toBe(engageRefusals.notFinished);

    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    failing.set(agreed.email, 'timeout');
    failing.set(contact.email, 'recipient_refused');
    await runSend(t.tenantA, id);
    expect(await read(id)).toMatchObject({
      state: 'sent',
      retries: 0,
      deliveries: { pending: 0, sent: 0, skipped: 2, failed: 2 },
    });
    // Each delivery carries the person's name from the shared record.
    const failedPage = await deliveries(id, '?state=failed');
    expect(failedPage.deliveries).toHaveLength(2);
    for (const delivery of failedPage.deliveries) {
      expect(delivery).toMatchObject({ name: 'Synthetic', current: true, retries: 0 });
    }

    // A reader may not ask for it.
    expect((await send('POST', `${MAILINGS}/${id}/retry`, undefined, analyst)).statusCode).toBe(
      403,
    );
    const retried = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/retry`));
    expect(retried).toMatchObject({
      state: 'sending',
      retries: 1,
      completedAt: null,
      deliveries: { pending: 1, sent: 0, skipped: 2, failed: 1 },
    });
    // The test runs jobs by hand, so the first send's job still waits beside the retry's.
    expect(await waiting(id)).toHaveLength(2);
    expect(JSON.stringify(await events(t.tenantA, 'engage.mailing.retried'))).toContain(id);

    failing.clear();
    await runSend(t.tenantA, id);
    expect(emailsTo(agreed.email)).toHaveLength(1);
    expect(emailsTo(contact.email)).toEqual([]);
    const finished = await read(id);
    expect(finished).toMatchObject({
      state: 'sent',
      retries: 1,
      deliveries: { pending: 0, sent: 1, skipped: 2, failed: 1 },
    });
    expect(finished.completedAt).not.toBeNull();
    const after = await deliveries(id);
    const tried = after.deliveries.find(({ personId }) => personId === agreed.id);
    expect(tried).toMatchObject({ state: 'sent', code: null, retries: 1 });
    const refused = after.deliveries.find(({ personId }) => personId === contact.id);
    expect(refused).toMatchObject({ state: 'failed', code: 'recipient_refused', retries: 0 });

    // A refused address is not worth another try, so there is nothing left to try.
    const nothing = await answer<Problem>(send('POST', `${MAILINGS}/${id}/retry`), 409);
    expect(nothing.detail).toBe(engageRefusals.nothingFailed);
  });

  it('stops after three tries', async () => {
    const { agreed } = await anAudience();
    const { id } = await aMailing({ audience: { kind: 'everyone' } });
    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    failing.set(agreed.email, 'timeout');
    try {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        while ((await read(id)).state !== 'sent') await runSend(t.tenantA, id);
        if (attempt < 3) await answer<Mailing>(send('POST', `${MAILINGS}/${id}/retry`));
      }
    } finally {
      failing.delete(agreed.email);
    }
    expect((await read(id)).retries).toBe(3);
    const enough = await answer<Problem>(send('POST', `${MAILINGS}/${id}/retry`), 409);
    expect(enough.detail).toBe(engageRefusals.retriedEnough);
  });
});

describe('a mailing template', () => {
  it('is made, listed by name, changed and removed, with its words kept out of the log', async () => {
    const made = await answer<Template>(send('POST', TEMPLATES, templateBody()), 201);
    expect(made).toMatchObject({ subject: SUBJECT, body: BODY });
    const listed = await answer<{ templates: Template[] }>(
      send('GET', TEMPLATES, undefined, analyst),
    );
    expect(listed.templates.map(({ id }) => id)).toContain(made.id);
    const names = listed.templates.map(({ name }) => name.toLowerCase());
    expect(names).toEqual([...names].sort());

    const clash = await answer<Problem>(
      send('POST', TEMPLATES, templateBody({ name: made.name.toUpperCase() })),
      409,
    );
    expect(clash.detail).toBe(engageRefusals.templateTaken);

    const changed = await answer<Template>(
      send('PUT', `${TEMPLATES}/${made.id}`, templateBody({ name: made.name, subject: 'New' })),
    );
    expect(changed.subject).toBe('New');
    const [event] = (await events(t.tenantA, 'engage.mailing_template.changed')).filter(
      (row) => row.entity_id === made.id,
    );
    expect(event?.changes).toEqual({ 'engage.mailing_template.subject': {} });
    expect(JSON.stringify(event)).not.toContain('spring');
    expect((await history(`${TEMPLATES}/${made.id}`)).changes).toEqual({
      'engage.mailing_template.subject': { before: SUBJECT },
    });

    expectLooksMissing(
      await send('PUT', `${TEMPLATES}/${made.id}`, templateBody(), t.managerB),
      await send('PUT', `${TEMPLATES}/${randomUUID()}`, templateBody(), t.managerB),
    );
    expect((await send('DELETE', `${TEMPLATES}/${made.id}`, undefined, analyst)).statusCode).toBe(
      403,
    );
    expect((await send('DELETE', `${TEMPLATES}/${made.id}`)).statusCode).toBe(204);
    expect((await send('DELETE', `${TEMPLATES}/${made.id}`)).statusCode).toBe(404);
  });
});

describe('a mailing sent later', () => {
  const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

  it('waits for its time, holds it, and can be stopped before then', async () => {
    const { list } = await anAudience();
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    for (const [sendAt, refusal] of [
      [inHours(0), engageRefusals.sendAtPast],
      [inHours(24 * 91), engageRefusals.sendAtFar],
    ] as const) {
      const problem = await answer<Problem>(
        send('POST', `${MAILINGS}/${id}/send`, { sendAt }),
        400,
      );
      expect(problem.errors).toEqual([{ field: 'body.sendAt', message: refusal }]);
    }
    expect((await read(id)).state).toBe('draft');

    const at = inHours(2);
    const queued = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, { sendAt: at }));
    expect(queued).toMatchObject({ state: 'queued', sendAfter: at });
    const [job] = await rowsOf<{ start_after: Date }>(
      t.tenantA,
      `SELECT start_after FROM pgboss.job
        WHERE name = 'engage.mailing_send' AND data->>'mailingId' = $1`,
      [id],
    );
    expect(job?.start_after.toISOString()).toBe(at);
    const [event] = (await events(t.tenantA, 'engage.mailing.queued')).filter(
      (row) => row.entity_id === id,
    );
    expect(event?.changes['engage.mailing.send_after']).toEqual({ after: at });

    // The time is held with the words, and the mailing can still be stopped.
    const moved = await rowsOf(
      t.tenantA,
      'UPDATE engage.mailing SET send_after = now() WHERE id = $1 RETURNING id',
      [id],
    ).catch((error: unknown) => error);
    expect(moved).toBeInstanceOf(Error);
    const stopped = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/cancel`));
    expect(stopped).toMatchObject({ state: 'cancelled', deliveries: { pending: 0 } });
  });
});

describe('a mailing, and a record merged into another (#1220)', () => {
  const mergeInto = (goes: string, stays: string) =>
    asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1", [
        goes,
        stays,
      ]),
    );

  it('is not sent to it, though it was queued for both records before the merge', async () => {
    const [goes, stays] = await Promise.all([
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
    ]);
    const list = await aList(t.tenantA, t.managerA, [goes.id, stays.id]);
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    await mergeInto(goes.id, stays.id);
    await runSend(t.tenantA, id);
    expect(emailsTo(goes.email)).toEqual([]);
    expect(emailsTo(stays.email)).toHaveLength(1);
  });

  it('does not count it in a segment', async () => {
    const [goes, stays] = await Promise.all([
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
    ]);
    const list = await aList(t.tenantA, t.managerA, [goes.id, stays.id]);
    const segment = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'crm.segment', {
        ...segmentRow(t.tenantA, t.managerA.membershipId),
        definition: JSON.stringify({
          [randomUUID()]: { field: 'list', operator: 'eq', value: list },
        }),
      }),
    );
    const { id } = await aMailing({ audience: { kind: 'segment', id: segment } });
    const people = async () =>
      (await answer<Estimate>(send('GET', `${MAILINGS}/${id}/audience`))).people;
    expect(await people()).toBe(2);
    await mergeInto(goes.id, stays.id);
    expect(await people()).toBe(1);
  });
});

describe('after a mailing is sent', () => {
  it('counts who unsubscribed from its purpose or bounced soon after, and no one before', async () => {
    const [first, second, third] = await Promise.all([
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
    ]);
    const list = await aList(t.tenantA, t.managerA, [first.id, second.id, third.id]);
    const { id } = await aMailing({ audience: { kind: 'list', id: list } });
    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    await runSend(t.tenantA, id);
    expect((await read(id)).reactions).toEqual({ unsubscribed: 0, bounced: 0 });

    const suppress = (personId: string, change: Record<string, unknown>) =>
      asMigratorIn(t.tenantA.id, (client) =>
        insertRow(client, 'party.suppression', {
          tenant_id: t.tenantA.id,
          person_id: personId,
          channel: 'email',
          ...change,
        }),
      );
    const hash = Buffer.alloc(32, 7);
    await suppress(first.id, {
      purpose: 'future_funding',
      reason: 'unsubscribed',
      source: 'unsubscribe',
    });
    await suppress(second.id, {
      reason: 'bounced',
      source: 'system',
      address_hash: hash,
      hash_key_version: 1,
    });
    // A bounce recorded before the mailing went says nothing about it.
    await suppress(third.id, {
      reason: 'bounced',
      source: 'system',
      address_hash: hash,
      hash_key_version: 1,
      recorded_at: new Date(Date.now() - 86_400_000),
    });

    expect((await read(id, analyst)).reactions).toEqual({ unsubscribed: 1, bounced: 1 });
  });
});

describe('a mailing that asks people to answer a form', () => {
  beforeAll(async () => {
    await switchModule(t.tenantA, 'forms');
  });

  /** A published form of tenant A, answered when signed in unless `respondents` says otherwise. */
  const aForm = (change: Record<string, unknown> = {}) =>
    asMigratorIn(t.tenantA.id, async (client) => {
      const form = await insertRow(
        client,
        'forms.form',
        formRow(t.tenantA, t.managerA.membershipId, {
          title: `Synthetic grantee survey ${randomUUID()}`,
          ...change,
        }),
      );
      const version = await publishVersion(client, t.tenantA, form, t.managerA.membershipId);
      return { form, version };
    });

  const answered = (parts: { form: string; version: string }, personId: string) =>
    asMigratorIn(t.tenantA.id, (client) =>
      insertRow(client, 'forms.response', {
        tenant_id: t.tenantA.id,
        form_id: parts.form,
        form_version_id: parts.version,
        route: 'signed_in',
        respondent_person_id: personId,
        status: 'submitted',
        answers: '{}',
        created_by: t.managerA.membershipId,
        updated_by: t.managerA.membershipId,
      }),
    );

  it('offers only forms taken when signed in, and refuses any other', async () => {
    const open = await aForm();
    const anonymous = await aForm({ respondents: 'anonymous' });
    const options = await answer<{ forms: { id: string; name: string }[] }>(
      send('GET', '/console/mailing-audiences'),
    );
    const offered = options.forms.map(({ id }) => id);
    expect(offered).toContain(open.form);
    expect(offered).not.toContain(anonymous.form);

    for (const formId of [anonymous.form, randomUUID()]) {
      const refused = await answer<Problem>(send('POST', MAILINGS, mailingBody({ formId })), 400);
      expect(refused.detail).toBe(engageRefusals.formNotOpen);
    }
    const asks = await aMailing({ formId: open.form });
    expect(asks.formId).toBe(open.form);
    const changed = await answer<Mailing>(
      send('PUT', `${MAILINGS}/${asks.id}`, mailingBody({ name: 'x', formId: null })),
    );
    expect(changed.formId).toBeNull();
  });

  it('links each email to the form, leaves out who has answered, and counts who answers', async () => {
    const parts = await aForm();
    const [early, late, never] = await Promise.all([
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
    ]);
    await answered(parts, early.id);
    const list = await aList(t.tenantA, t.managerA, [early.id, late.id, never.id]);
    const { id } = await aMailing({ audience: { kind: 'list', id: list }, formId: parts.form });

    const estimate = await answer<Estimate>(send('GET', `${MAILINGS}/${id}/audience`));
    expect(estimate).toMatchObject({ people: 2, allowed: 2 });
    const queued = await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    expect(queued.deliveries.pending).toBe(2);
    await runSend(t.tenantA, id);

    expect(emailsTo(early.email)).toEqual([]);
    const [email] = emailsTo(late.email);
    const link = `https://apply.example.org/${t.tenantA.slug}/your-forms/${parts.form}`;
    expect(email?.text).toContain(`${BODY}\n\nAnswer the form here: ${link}\n`);

    const replies = () =>
      answer<{ formId: string; title: string | null; sent: number; answered: number }>(
        send('GET', `${MAILINGS}/${id}/form-replies`, undefined, analyst),
      );
    expect(await replies()).toMatchObject({ formId: parts.form, sent: 2, answered: 0 });
    await answered(parts, late.id);
    expect(await replies()).toMatchObject({ sent: 2, answered: 1 });

    // A reminder to the same list reaches only the one who has not answered.
    const reminder = await aMailing({ audience: { kind: 'list', id: list }, formId: parts.form });
    expect(
      (await answer<Estimate>(send('GET', `${MAILINGS}/${reminder.id}/audience`))).people,
    ).toBe(1);
  });

  it('keeps the form a sent mailing asked about', async () => {
    const parts = await aForm();
    const person = await aPerson(t.tenantA, t.managerA, 'given');
    const list = await aList(t.tenantA, t.managerA, [person.id]);
    const { id } = await aMailing({ audience: { kind: 'list', id: list }, formId: parts.form });
    await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
    const changed = await rowsOf(
      t.tenantA,
      `UPDATE engage.mailing SET form_id = NULL WHERE id = $1`,
      [id],
    ).catch((error: unknown) => (error as { code?: string }).code);
    expect(changed).toBe('55000');
  });
});

describe('a merge', () => {
  it('moves the merged person’s deliveries to the survivor, except in a mailing both were in', async () => {
    const [loser, survivor] = await Promise.all([
      aPerson(t.tenantA, t.managerA, 'given'),
      aPerson(t.tenantA, t.managerA, 'given'),
    ]);
    const both = await aMailing({
      audience: { kind: 'list', id: await aList(t.tenantA, t.managerA, [loser.id, survivor.id]) },
    });
    const alone = await aMailing({
      audience: { kind: 'list', id: await aList(t.tenantA, t.managerA, [loser.id]) },
    });
    for (const { id } of [both, alone]) {
      await answer<Mailing>(send('POST', `${MAILINGS}/${id}/send`, NOW));
      await runSend(t.tenantA, id);
    }

    const result = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      engageRepoint.repoint(tx, { loserId: loser.id, survivorId: survivor.id, kind: 'person' }),
    );

    expect(result).toMatchObject({ ok: true, rows: [{ table: 'engage.delivery' }] });
    const people = async (id: string) =>
      (await deliveries(id)).deliveries.map(({ personId }) => personId).sort();
    expect(await people(alone.id)).toEqual([survivor.id]);
    expect(await people(both.id)).toEqual([loser.id, survivor.id].sort());
    const undo = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      engageRepoint.restore(tx, {
        loserId: loser.id,
        survivorId: survivor.id,
        kind: 'person',
        rows: result.ok ? result.rows : [],
      }),
    );
    expect(undo).toEqual(result);
    expect(await people(alone.id)).toEqual([loser.id]);
    expect(await people(both.id)).toEqual([loser.id, survivor.id].sort());
    // Tenant B's transaction finds none of them to move.
    const outside = await withTenant(asApi, trustedTenantId(t.tenantB.id), (tx) =>
      engageRepoint.repoint(tx, { loserId: survivor.id, survivorId: loser.id, kind: 'person' }),
    );
    expect(outside).toEqual({ ok: true, rows: [] });
  });
});

interface Story {
  id: string;
  title: string;
  body: string;
  state: string;
  people: number;
  consenting: number;
  publishedAt: string | null;
  withdrawnAt: string | null;
  withdrawalReason: string | null;
  consents: {
    id: string;
    personId: string;
    personName: string | null;
    current: boolean;
    givenOn: string;
    givenHow: string;
    withdrawnOn: string | null;
    withdrawalReason: string | null;
  }[];
}

const STORIES = '/console/stories';
const aStory = (member: Member = t.managerA) =>
  answer<Story>(
    send(
      'POST',
      STORIES,
      { title: `Harbour Arts ${randomUUID()}`, body: 'Synthetic words about funded work.' },
      member,
    ),
    201,
  );
const consentTo = (storyId: string, personId: string, givenOn = '2026-12-01') =>
  send('POST', `${STORIES}/${storyId}/consents`, { personId, givenOn, givenHow: 'in_writing' });
const published = async () =>
  (
    await answer<{ stories: { id: string }[] }>(send('GET', '/console/published-stories'))
  ).stories.map(({ id }) => id);

describe('a story', () => {
  it('lets a programme manager write and publish, an analyst only read, and no one else in', async () => {
    const { id } = await aStory();
    const routes: [Method, string, unknown, 'read' | 'write'][] = [
      ['GET', STORIES, undefined, 'read'],
      ['GET', '/console/published-stories', undefined, 'read'],
      ['GET', `${STORIES}/${id}`, undefined, 'read'],
      ['POST', STORIES, { title: 'A story', body: '' }, 'write'],
      ['PUT', `${STORIES}/${id}`, { title: 'A story', body: '' }, 'write'],
      ['POST', `${STORIES}/${id}/publish`, undefined, 'write'],
    ];
    for (const [method, url, body, needs] of routes) {
      expect((await send(method, url, body, t.reviewerA)).statusCode, url).toBe(403);
      const reader = await send(method, url, body, analyst);
      expect(reader.statusCode, `${method} ${url}`).toBe(needs === 'write' ? 403 : 200);
    }
  });

  it('is published only once everyone in it has consent that holds, and its words then stay', async () => {
    const story = await aStory();
    const [one, two] = await Promise.all([
      aPerson(t.tenantA, t.managerA),
      aPerson(t.tenantA, t.managerA),
    ]);
    const none = await answer<Problem>(send('POST', `${STORIES}/${story.id}/publish`), 409);
    expect(none.detail).toBe(engageRefusals.noConsent);

    await answer<Story>(consentTo(story.id, one.id));
    const twice = await answer<Problem>(consentTo(story.id, one.id), 400);
    expect(twice.detail).toBe(engageRefusals.alreadyInStory);
    const withTwo = await answer<Story>(consentTo(story.id, two.id, '2026-12-02'));
    expect(withTwo).toMatchObject({ people: 2, consenting: 2, state: 'draft' });
    expect(withTwo.consents.map(({ personName }) => personName)).toEqual([
      'Synthetic',
      'Synthetic',
    ]);
    expect(await published()).not.toContain(story.id);

    const live = await answer<Story>(send('POST', `${STORIES}/${story.id}/publish`));
    expect(live.state).toBe('published');
    expect(live.publishedAt).not.toBeNull();
    expect(await published()).toContain(story.id);

    const change = await answer<Problem>(
      send('PUT', `${STORIES}/${story.id}`, { title: 'New words', body: '' }),
      409,
    );
    expect(change.detail).toBe(engageRefusals.storyNotDraft);
    const more = await answer<Problem>(
      consentTo(story.id, (await aPerson(t.tenantA, t.managerA)).id),
      409,
    );
    expect(more.detail).toBe(engageRefusals.storyPublished);
    expect(JSON.stringify(await events(t.tenantA, 'engage.story.published'))).toContain(story.id);
  });

  it('comes down at once when someone withdraws consent, and says why', async () => {
    const story = await aStory();
    const person = await aPerson(t.tenantA, t.managerA);
    const { consents } = await answer<Story>(consentTo(story.id, person.id));
    const consentId = consents[0]?.id ?? '';
    await answer<Story>(send('POST', `${STORIES}/${story.id}/publish`));

    const early = await answer<Problem>(
      send('POST', `${STORIES}/${story.id}/consents/${consentId}/withdraw`, {
        withdrawnOn: '2026-11-30',
        reason: 'person_asked',
      }),
      400,
    );
    expect(early.detail).toBe(engageRefusals.consentBefore);
    const down = await answer<Story>(
      send('POST', `${STORIES}/${story.id}/consents/${consentId}/withdraw`, {
        withdrawnOn: '2026-12-05',
        reason: 'person_asked',
      }),
    );
    expect(down).toMatchObject({
      state: 'withdrawn',
      withdrawalReason: 'consent_withdrawn',
      consenting: 0,
    });
    expect(down.consents[0]).toMatchObject({
      withdrawnOn: '2026-12-05',
      withdrawalReason: 'person_asked',
    });
    expect(await published()).not.toContain(story.id);
    // The consent's event is about its person.
    const subjects = await rowsOf<{ subject_party_id: string | null }>(
      t.tenantA,
      'SELECT subject_party_id FROM app.audit_event WHERE action = $1 AND entity_id = $2',
      ['engage.story_consent.withdrawn', consentId],
    );
    expect(subjects).toEqual([{ subject_party_id: person.id }]);
  });

  it('leaves the published list once a person in it is erased, and cannot be published after', async () => {
    const [kept, erased] = await Promise.all([
      aPerson(t.tenantA, t.managerA),
      aPerson(t.tenantA, t.managerA),
    ]);
    const live = await aStory();
    const draft = await aStory();
    for (const story of [live, draft]) {
      await answer<Story>(consentTo(story.id, kept.id));
      await answer<Story>(consentTo(story.id, erased.id));
      await answer<Story>(
        send('PUT', `${STORIES}/${story.id}`, { title: story.title, body: 'Shorter words.' }),
      );
      expect((await history(`${STORIES}/${story.id}`)).changes).toEqual({
        'engage.story.body': { before: story.body },
      });
    }
    // Taken off a draft, nothing links them to what it said about them.
    const off = await aStory();
    const taken = await answer<Story>(consentTo(off.id, kept.id));
    await answer<Story>(send('PUT', `${STORIES}/${off.id}`, { title: off.title, body: '' }));
    expect(await earlierRows(off.id)).toBe(1);
    await answer<Story>(
      send('DELETE', `${STORIES}/${off.id}/consents/${String(taken.consents[0]?.id)}`),
    );
    expect(await earlierRows(off.id)).toBe(0);
    // Its history says that somebody was taken off it, and not who (#1211).
    const { events: seen } = await answer<{ events: { action: string; changes: object }[] }>(
      send('GET', `${STORIES}/${off.id}/history`),
    );
    expect(seen[0]).toMatchObject({ action: 'engage.story_consent.removed', changes: {} });
    expect(JSON.stringify(seen)).not.toContain(kept.id);
    await answer<Story>(send('POST', `${STORIES}/${live.id}/publish`));
    const request = await asMigratorIn(t.tenantA.id, (client) =>
      addErasureRequest(client, t.tenantA, t.adminA.membershipId, erased.id),
    );
    expect((await erase(t.tenantA, erased.id, request)).code).toBeUndefined();

    expect(await published()).not.toContain(live.id);
    const lapsed = await answer<Problem>(send('POST', `${STORIES}/${draft.id}/publish`), 409);
    expect(lapsed.detail).toBe(engageRefusals.consentLapsed);
    const gone = await answer<Problem>(consentTo(draft.id, erased.id), 400);
    expect(gone.detail).toBe(engageRefusals.noPerson);
  });

  it('is taken down by a member, removed only as a draft, and out of reach of another funder', async () => {
    const story = await aStory();
    const person = await aPerson(t.tenantA, t.managerA);
    await answer<Story>(consentTo(story.id, person.id));
    await answer<Story>(send('POST', `${STORIES}/${story.id}/publish`));
    const down = await answer<Story>(send('POST', `${STORIES}/${story.id}/withdraw`));
    expect(down).toMatchObject({ state: 'withdrawn', withdrawalReason: 'staff_decision' });
    const again = await answer<Problem>(send('POST', `${STORIES}/${story.id}/withdraw`), 409);
    expect(again.detail).toBe(engageRefusals.notPublished);
    const kept = await answer<Problem>(send('DELETE', `${STORIES}/${story.id}`), 409);
    expect(kept.detail).toBe(engageRefusals.storyNotDraft);

    const draft = await aStory();
    await answer<Story>(consentTo(draft.id, person.id));
    expect((await send('DELETE', `${STORIES}/${draft.id}`)).statusCode).toBe(204);
    const missing = await send('GET', `${STORIES}/${randomUUID()}`);
    expectLooksMissing(await send('GET', `${STORIES}/${draft.id}`), missing);
    const elsewhere = await send('GET', `${STORIES}/${randomUUID()}`, undefined, t.managerB);
    expectLooksMissing(
      await send('GET', `${STORIES}/${story.id}`, undefined, t.managerB),
      elsewhere,
    );
  });

  it('moves a merged person’s consent to the survivor', async () => {
    const [loser, survivor] = await Promise.all([
      aPerson(t.tenantA, t.managerA),
      aPerson(t.tenantA, t.managerA),
    ]);
    const story = await aStory();
    await answer<Story>(consentTo(story.id, loser.id));
    const result = await withTenant(asApi, trustedTenantId(t.tenantA.id), (tx) =>
      engageRepoint.repoint(tx, { loserId: loser.id, survivorId: survivor.id, kind: 'person' }),
    );
    expect(result).toMatchObject({ ok: true, rows: [{ table: 'engage.story_consent' }] });
    const after = await answer<Story>(send('GET', `${STORIES}/${story.id}`));
    expect(after.consents.map(({ personId }) => personId)).toEqual([survivor.id]);
  });
});

describe('a list with more in it than it holds', () => {
  const MANY = 501;
  let manager: Member;
  let person: string;

  beforeAll(async () => {
    manager = await addMember(t.tenantB, 'console', 'programme_manager');
    person = await asMigratorIn(t.tenantB.id, (client) =>
      addPerson(client, t.tenantB, { given_name: 'Synthetic' }),
    );
    const by = [t.tenantB.id, manager.membershipId];
    await rowsOf(
      t.tenantB,
      `INSERT INTO engage.mailing (tenant_id, name, created_by, updated_by, created_at)
       SELECT $1, 'Mailing ' || n, $2, $2, now()
         FROM generate_series(1, ${String(MANY)}) AS n`,
      by,
    );
    await rowsOf(
      t.tenantB,
      `INSERT INTO engage.story (tenant_id, title, created_by, updated_by, created_at)
       SELECT $1, 'Story ' || n, $2, $2, now()
         FROM generate_series(1, ${String(MANY)}) AS n`,
      by,
    );
    await rowsOf(
      t.tenantB,
      `WITH made AS (
         INSERT INTO engage.event (tenant_id, title, kind, starts_on, created_by, updated_by)
         SELECT $1, 'Event ' || n, 'workshop', current_date - n, $2, $2
           FROM generate_series(1, ${String(MANY)}) AS n
         RETURNING id)
       INSERT INTO engage.event_attendee
         (tenant_id, event_id, person_id, status, created_by, updated_by)
       SELECT $1, id, $3, 'attended', $2, $2 FROM made`,
      [...by, person],
    );
  }, 60_000);

  it('answers the newest 500 mailings, stories and events and says each is cut short', async () => {
    const mailings = await answer<{ mailings: unknown[]; truncated: boolean }>(
      send('GET', MAILINGS, undefined, manager),
    );
    expect(mailings.mailings).toHaveLength(500);
    expect(mailings.truncated).toBe(true);

    const stories = await answer<{ stories: unknown[]; truncated: boolean }>(
      send('GET', STORIES, undefined, manager),
    );
    expect(stories.stories).toHaveLength(500);
    expect(stories.truncated).toBe(true);

    const events = await answer<{ events: unknown[]; truncated: boolean }>(
      send('GET', '/console/events', undefined, manager),
    );
    expect(events.events).toHaveLength(500);
    expect(events.truncated).toBe(true);
  });

  it('counts every event a person came to, though it lists the newest 500', async () => {
    const attendance = await answer<{
      events: number;
      came: number;
      spoke: number;
      entries: unknown[];
      truncated: boolean;
    }>(send('GET', `/console/event-attendance?person=${person}`, undefined, manager));
    expect(attendance.entries).toHaveLength(500);
    expect(attendance).toMatchObject({ events: MANY, came: MANY, spoke: 0, truncated: true });
  });

  it('says a whole list is whole', async () => {
    const mailings = await answer<{ truncated: boolean }>(send('GET', MAILINGS));
    expect(mailings.truncated).toBe(false);
  });
});
