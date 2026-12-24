// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An API client's changes through the whole API against the test database
// (ADR 0066), as app_api: what a client may create and change, that a retry
// never makes a second record, who the record and the audit log name, and
// everything it is refused. The guard on where a change comes from is
// tested in ../auth/plugin.test.ts. Every value is invented.

import { randomUUID } from 'node:crypto';

import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startApplicationsApi, type ApplicationsApi } from '../../test/applications-api.ts';
import { switchModule } from '../../test/modules-on.ts';
import { rowsOf } from '../../test/programme-api.ts';
import { addMember, type Member } from '../../test/settings-api.ts';
import { Secret, type ModuleSettings } from '../config.ts';

vi.setConfig({ testTimeout: 30_000 });

const moduleSettings: ModuleSettings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
  connect: {
    secret: {
      current: 1,
      versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
    },
  },
};

type Tenant = ApplicationsApi['tenantA'];
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

let t: ApplicationsApi;
let a: Tenant;
let b: Tenant;
let adminA: Member;
let adminB: Member;

beforeAll(async () => {
  t = await startApplicationsApi('41144', undefined, undefined, (database) => ({
    database,
    settings: moduleSettings,
  }));
  a = t.tenantA;
  b = t.tenantB;
  adminA = t.adminA;
  adminB = await addMember(b, 'console', 'tenant_admin');
  for (const tenant of [a, b]) {
    for (const module of ['connect', 'crm', 'engage', 'impact']) await switchModule(tenant, module);
  }
}, 120_000);

afterAll(async () => {
  await t.close();
});

const asMember = (member: Member, method: Method, url: string, payload?: object) =>
  t.send(member, method, url, payload, 'console', new Date());

interface ClientApi {
  readonly id: string;
  readonly name: string;
  readonly token: string;
  /** A request with the client's token and, for a change, the key given or a new one. */
  send(method: Method, url: string, payload?: object, key?: string | null): Answer;
}
type Answer = Promise<LightMyRequestResponse>;

const crmPermissions = ['crm.records.read', 'crm.records.manage', 'crm.lists.manage'];

/** A client made and given a secret by an administrator, with a token of its own. */
async function client(
  member: Member,
  permissions: readonly string[] = crmPermissions,
  ceiling = 'personal',
): Promise<ClientApi> {
  const name = `Synthetic system ${randomUUID()}`;
  const made = await asMember(member, 'POST', '/console/api-clients', {
    name,
    permissions,
    ceiling,
  });
  expect(made.statusCode, made.body).toBe(201);
  const { id } = made.json<{ id: string }>();
  const secret = await asMember(member, 'POST', `/console/api-clients/${id}/secrets`);
  const answered = await t.api.inject({
    method: 'POST',
    url: '/api/public/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id,
      client_secret: secret.json<{ secret: string }>().secret,
    }).toString(),
  });
  expect(answered.statusCode, answered.body).toBe(200);
  const token = answered.json<{ access_token: string }>().access_token;
  return {
    id,
    name,
    token,
    send: (method, url, payload, key = method === 'GET' ? null : randomUUID()) =>
      t.api.inject({
        method,
        url: `/api${url}`,
        headers: {
          authorization: `Bearer ${token}`,
          ...(key === null ? {} : { 'idempotency-key': key }),
        },
        ...(payload === undefined ? {} : { payload }),
      }),
  };
}

const organisation = (name = `Synthetic Trust ${randomUUID()}`) => ({
  kind: 'organisation',
  input: {
    name,
    legalForm: 'unincorporated_group',
    registeredAddress: {
      line1: '1 Example Street',
      town: 'Exampleton',
      postcode: 'EX1 1AA',
      countryCode: 'GB',
    },
    identifiers: [],
  },
});

/** What a change to an organisation's details takes: everything but its identifiers. */
const detailsOf = ({
  name,
  legalForm,
  registeredAddress,
}: ReturnType<typeof organisation>['input']) => ({
  name,
  legalForm,
  registeredAddress,
});

async function added(from: ClientApi, party = organisation()): Promise<string> {
  const answered = await from.send('POST', '/console/crm/new-records', party);
  expect(answered.statusCode, answered.body).toBe(201);
  return answered.json<{ id: string }>().id;
}

describe('what a client creates and changes', () => {
  it('names the member who approved it on the record, and the client and that member in the audit log', async () => {
    const system = await client(adminA);
    const party = await added(system);
    const list = await system.send('POST', '/console/crm/lists', {
      name: `Synthetic list ${randomUUID()}`,
      description: '',
    });
    expect(list.statusCode, list.body).toBe(201);

    const [row] = await rowsOf<{ created_by: string }>(
      a,
      'SELECT created_by FROM crm.list WHERE id = $1',
      [list.json<{ id: string }>().id],
    );
    expect(row?.created_by).toBe(adminA.membershipId);

    const audited = await rowsOf<Record<string, unknown>>(
      a,
      `SELECT actor_kind, actor_id, client_id, origin_membership_id
         FROM app.audit_event WHERE entity_id = $1 AND client_id IS NOT NULL`,
      [party],
    );
    expect(audited.length).toBeGreaterThan(0);
    for (const event of audited) {
      expect(event).toEqual({
        actor_kind: 'system',
        actor_id: null,
        client_id: system.id,
        origin_membership_id: adminA.membershipId,
      });
    }

    const log = await asMember(adminA, 'GET', '/console/audit-events');
    const actors = log.json<{ events: { actor: Record<string, unknown> }[] }>().events;
    expect(actors.map(({ actor }) => actor)).toContainEqual(
      expect.objectContaining({ kind: 'client', clientId: system.id, name: system.name }),
    );
  });

  it('changes a shared record, and its value history says a client did', async () => {
    const system = await client(adminA, [
      ...crmPermissions,
      'party.records.read',
      'party.records.manage',
    ]);
    const { input } = organisation();
    const party = await added(system);
    const details = detailsOf(input);
    const url = `/console/organisations/${party}`;
    const changed = await system.send('PUT', url, { ...details, name: 'Synthetic New Name' });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<{ name: string }>().name).toBe('Synthetic New Name');

    const manager = await addMember(a, 'console', 'programme_manager');
    const byHand = await asMember(manager, 'PUT', url, {
      ...details,
      name: 'Synthetic Newer Name',
    });
    expect(byHand.statusCode, byHand.body).toBe(200);
    const history = await asMember(manager, 'GET', `${url}/history`);
    const entries = history.json<{
      entries: { newValue: string; changedBy: string; clientId: string | null }[];
    }>().entries;
    const by = (name: string) => entries.find(({ newValue }) => newValue === name);
    expect(by('Synthetic New Name')).toMatchObject({
      changedBy: adminA.membershipId,
      clientId: system.id,
    });
    expect(by('Synthetic Newer Name')).toMatchObject({
      changedBy: manager.membershipId,
      clientId: null,
    });
  });

  it('makes and changes an event', async () => {
    const system = await client(adminA, ['engage.mailings.read', 'engage.events.manage']);
    const event = {
      title: 'Synthetic convening',
      kind: 'workshop',
      startsOn: '2027-02-03',
      endsOn: null,
      place: '',
      description: '',
      capacity: 20,
      programmeId: null,
      registrationFormId: null,
    };
    const made = await system.send('POST', '/console/events', event);
    expect(made.statusCode, made.body).toBe(201);
    const { id } = made.json<{ id: string }>();
    const changed = await system.send('PUT', `/console/events/${id}`, { ...event, capacity: 30 });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json<{ capacity: number }>().capacity).toBe(30);
  });

  it("finds a record by another system's own id, which it sends in the body", async () => {
    const system = await client(adminA);
    const party = await added(system);
    const externalId = `synthetic-${randomUUID()}`;
    const reference = { system: 'other', externalId };
    const named = await system.send(
      'POST',
      `/console/crm/parties/${party}/external-references`,
      reference,
    );
    expect(named.statusCode, named.body).toBe(201);
    // A search changes nothing, so it takes no key.
    const find = (from: ClientApi) =>
      from.send('POST', '/console/crm/external-references/match', reference, null);
    const found = await find(system);
    expect(found.statusCode, found.body).toBe(200);
    expect(JSON.stringify(found.json())).toContain(party);
    expect(JSON.stringify((await find(await client(adminB))).json())).not.toContain(party);
  });
});

describe('a retry', () => {
  it('with the same key answers with the first record and makes no second one', async () => {
    const system = await client(adminA);
    const party = organisation();
    const key = randomUUID();
    const send = (body = party) => system.send('POST', '/console/crm/new-records', body, key);
    const first = await send();
    const again = await send();
    expect([first.statusCode, again.statusCode], again.body).toEqual([201, 201]);
    expect(again.json()).toEqual(first.json());
    const made = await rowsOf(a, 'SELECT id FROM party.organisation WHERE name = $1', [
      party.input.name,
    ]);
    expect(made).toHaveLength(1);
    // The key stands for that request, and not for another one.
    expect((await send(organisation())).statusCode).toBe(409);
  });

  it('of a PUT is answered and not made twice, and another client may use the same key', async () => {
    const system = await client(adminA, [
      ...crmPermissions,
      'party.records.read',
      'party.records.manage',
    ]);
    const other = await client(adminA, ['party.records.read', 'party.records.manage']);
    const party = await added(system);
    const details = detailsOf(organisation().input);
    const key = randomUUID();
    const send = (from: ClientApi, name: string) =>
      from.send('PUT', `/console/organisations/${party}`, { ...details, name }, key);
    expect((await send(system, 'Synthetic One')).statusCode).toBe(200);
    expect((await send(other, 'Synthetic Two')).statusCode).toBe(200);
    // The first client's retry leaves the second's change alone, and answers with the record as it is.
    const again = await send(system, 'Synthetic One');
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<{ name: string }>().name).toBe('Synthetic Two');
  });

  it('is asked for on every change: one without a key is refused, and nothing is made', async () => {
    const system = await client(adminA);
    const party = organisation();
    const refused = await system.send('POST', '/console/crm/new-records', party, null);
    expect(refused.statusCode, refused.body).toBe(400);
    const list = await system.send(
      'PATCH',
      `/console/crm/lists/${randomUUID()}`,
      { name: 'Synthetic' },
      null,
    );
    expect(list.statusCode, list.body).toBe(400);
    expect(
      await rowsOf(a, 'SELECT id FROM party.organisation WHERE name = $1', [party.input.name]),
    ).toEqual([]);
  });
});

describe('what a client is refused', () => {
  it('is a change it was not given, one over its ceiling, and one in a tool that is off', async () => {
    const reader = await client(adminA, ['crm.records.read']);
    expect((await reader.send('POST', '/console/crm/new-records', organisation())).statusCode).toBe(
      403,
    );
    // A list carries no personal data, and who is on it does.
    const internal = await client(adminA, ['crm.records.read', 'crm.lists.manage'], 'internal');
    const name = `Synthetic list ${randomUUID()}`;
    const list = await internal.send('POST', '/console/crm/lists', { name });
    expect(list.statusCode, list.body).toBe(201);
    const { id } = list.json<{ id: string }>();
    expect((await internal.send('GET', `/console/crm/lists/${id}/members`)).statusCode).toBe(403);
    const system = await client(adminA);
    await switchModule(a, 'crm', false);
    const off = await system.send('POST', '/console/crm/new-records', organisation());
    await switchModule(a, 'crm');
    expect(off.statusCode).toBe(404);
  });

  it('is every permission no client may hold, and a change without the read beside it', async () => {
    const make = (permissions: string[], ceiling = 'personal') =>
      asMember(adminA, 'POST', '/console/api-clients', {
        name: `Synthetic system ${randomUUID()}`,
        permissions,
        ceiling,
      });
    for (const permission of [
      'grants.decisions.record',
      'finance.payment_runs.approve',
      'platform.members.manage',
      'crm.parties.merge',
    ]) {
      expect((await make([permission])).statusCode, permission).toBe(400);
    }
    expect((await make(['crm.records.manage'])).statusCode).toBe(400);
    // It could do nothing with it, so it is not made.
    expect((await make(crmPermissions, 'internal')).statusCode).toBe(400);
  });

  it("is every route no contract opens to one, whatever its method, and another tenant's record", async () => {
    const system = await client(adminA, [
      ...crmPermissions,
      'party.records.read',
      'party.records.manage',
    ]);
    const id = randomUUID();
    for (const [method, url, body] of [
      ['POST', '/console/crm/segments', {}],
      ['POST', `/console/crm/lists/${id}/archive`, undefined],
      ['DELETE', `/console/crm/parties/${id}/external-references/${id}`, undefined],
      ['POST', '/console/api-clients', {}],
      ['POST', `/console/api-clients/${system.id}/approval`, undefined],
      ['PUT', '/console/settings/days-off', {}],
    ] as const) {
      const refused = await system.send(method, url, body);
      expect(refused.statusCode, `${method} ${url} ${refused.body}`).toBe(403);
    }

    const theirs = await added(await client(adminB));
    const details = detailsOf(organisation().input);
    const reached = await system.send('PUT', `/console/organisations/${theirs}`, details);
    expect(reached.statusCode, reached.body).toBe(404);
  });
});

describe('who approved it', () => {
  it('is whoever last chose what it may do, or approved it again, and is shown once they have left', async () => {
    const second = await addMember(a, 'console', 'tenant_admin');
    const system = await client(second);
    const shown = async () => {
      const read = await asMember(adminA, 'GET', `/console/api-clients/${system.id}`);
      return read.json<{ changesApproved: { membershipId: string; active: boolean } | null }>()
        .changesApproved;
    };
    expect(await shown()).toMatchObject({ membershipId: second.membershipId, active: true });

    await rowsOf(a, `UPDATE app.membership SET status = 'suspended' WHERE id = $1`, [
      second.membershipId,
    ]);
    expect(await shown()).toMatchObject({ membershipId: second.membershipId, active: false });
    // The client still works: it is the funder's own system, and stopping it is a person's choice.
    await added(system);

    const approved = await asMember(adminA, 'POST', `/console/api-clients/${system.id}/approval`);
    expect(approved.statusCode, approved.body).toBe(200);
    expect(await shown()).toMatchObject({ membershipId: adminA.membershipId, active: true });
    const party = await added(system);
    const [event] = await rowsOf<{ origin_membership_id: string }>(
      a,
      'SELECT origin_membership_id FROM app.audit_event WHERE entity_id = $1 AND client_id = $2',
      [party, system.id],
    );
    expect(event?.origin_membership_id).toBe(adminA.membershipId);

    // A new name leaves the approver alone. Taking the changes away takes the approval too.
    const put = (member: Member, body: object) =>
      asMember(member, 'PUT', `/console/api-clients/${system.id}`, {
        name: system.name,
        permissions: crmPermissions,
        ceiling: 'personal',
        ...body,
      });
    const third = await addMember(a, 'console', 'tenant_admin');
    expect((await put(third, { name: `${system.name} renamed` })).statusCode).toBe(200);
    expect(await shown()).toMatchObject({ membershipId: adminA.membershipId });
    expect((await put(third, { permissions: ['crm.records.read'] })).statusCode).toBe(200);
    expect(await shown()).toBeNull();
    expect(
      (await asMember(adminA, 'POST', `/console/api-clients/${system.id}/approval`)).statusCode,
    ).toBe(409);
    expect((await system.send('POST', '/console/crm/new-records', organisation())).statusCode).toBe(
      403,
    );
  });
});
