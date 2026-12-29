// SPDX-License-Identifier: AGPL-3.0-or-later
//
// An API client through the whole API against the test database, as
// app_api: the token route, and the reads a client's token reaches, for two
// tenants. Every module is composed, so the policy is the one every route
// runs under. Every value is invented.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addSubmission } from '../../../../packages/db/test/grants/decision-fixtures.ts';
import { asMigratorIn, createTestTenant } from '../../../../packages/db/test/tenants.ts';
import {
  complete,
  startApplicationsApi,
  type ApplicationsApi,
} from '../../test/applications-api.ts';
import { switchModule } from '../../test/modules-on.ts';
import { answer, rowsOf } from '../../test/programme-api.ts';
import { addMember, type Member } from '../../test/settings-api.ts';
import { Secret, type ModuleSettings } from '../config.ts';
import { readCredential } from './connect-secrets.ts';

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

let t: ApplicationsApi;
type Tenant = ApplicationsApi['tenantA'];

let a: Tenant;
let b: Tenant;
let adminA: Member;
let adminB: Member;
let submissionA: string;
let submissionB: string;

beforeAll(async () => {
  t = await startApplicationsApi('41140', undefined, undefined, (database) => ({
    database,
    settings: moduleSettings,
  }));
  a = t.tenantA;
  b = t.tenantB;
  adminA = t.adminA;
  adminB = await addMember(b, 'console', 'tenant_admin');
  await switchModule(a, 'connect');
  await switchModule(b, 'connect');
  // A real submission in tenant A, through the portal; a bare one in tenant B, which is never read.
  const open = await t.openRound();
  const draft = await t.saved(t.ann, await t.aDraft(t.ann, open.round.id), complete);
  await answer(t.submit(t.ann, draft));
  submissionA = draft.id;
  submissionB = (await asMigratorIn(b.id, (client) => addSubmission(client, b))).application;
}, 120_000);

afterAll(async () => {
  await t.close();
});

/** A request as a signed-in administrator with a recent sign-in. */
const asMember = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) => t.send(member, method, url, payload, 'console', new Date());

/** A request with a client's access token and nothing else. */
const asClient = (
  token: string,
  url: string,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
  payload?: object,
) =>
  t.api.inject({
    method,
    url: `/api${url}`,
    headers: { authorization: `Bearer ${token}` },
    ...(payload === undefined ? {} : { payload }),
  });

interface Made {
  readonly id: string;
  readonly name: string;
  readonly secretId: string;
  readonly secret: string;
}

/** A client made by the tenant's administrator through the console routes, with one secret. */
async function client(member: Member, change: Record<string, unknown> = {}): Promise<Made> {
  const body = {
    name: `Synthetic reporting tool ${randomUUID()}`,
    permissions: ['grants.applications.read'],
    ceiling: 'internal',
    ...change,
  };
  const made = await asMember(member, 'POST', '/console/api-clients', body);
  expect(made.statusCode, made.body).toBe(201);
  const { id } = made.json<{ id: string }>();
  const secret = await asMember(member, 'POST', `/console/api-clients/${id}/secrets`);
  expect(secret.statusCode, secret.body).toBe(200);
  const shown = secret.json<{ id: string; secret: string }>();
  return { id, name: body.name, secretId: shown.id, secret: shown.secret };
}

/** The token route, as an OAuth client sends it: a urlencoded form. */
const askForToken = (clientId: string, secret: string, grant = 'client_credentials') =>
  t.api.inject({
    method: 'POST',
    url: '/api/public/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({
      grant_type: grant,
      client_id: clientId,
      client_secret: secret,
    }).toString(),
  });

async function tokenOf(made: Made): Promise<string> {
  const answered = await askForToken(made.id, made.secret);
  expect(answered.statusCode, answered.body).toBe(200);
  return answered.json<{ access_token: string }>().access_token;
}

describe('the token route', () => {
  it('exchanges a client id and secret for a token that lasts 15 minutes, kept as a hash', async () => {
    const made = await client(adminA);
    const answered = await askForToken(made.id, made.secret);
    expect(answered.statusCode, answered.body).toBe(200);
    const token = answered.json<{ access_token: string; token_type: string; expires_in: number }>();
    expect(token).toEqual({
      access_token: expect.stringMatching(/^fct_[A-Za-z0-9_-]{64}$/) as string,
      token_type: 'Bearer',
      expires_in: 900,
    });
    expect(answered.headers['cache-control']).toBe('no-store');

    const stored = await rowsOf<{ token_hash: Buffer; seconds: string }>(
      a,
      `SELECT token_hash, extract(epoch FROM expires_at - created_at) AS seconds
         FROM connect.api_token WHERE client_id = $1`,
      [made.id],
    );
    expect(stored).toHaveLength(1);
    expect(
      stored[0]?.token_hash.equals(
        readCredential('token', token.access_token)?.hash ?? Buffer.alloc(0),
      ),
    ).toBe(true);
    expect(Number(stored[0]?.seconds)).toBe(900);
    const [used] = await rowsOf<{ last_used_at: Date | null }>(
      a,
      'SELECT last_used_at FROM connect.api_client WHERE id = $1',
      [made.id],
    );
    expect(used?.last_used_at).not.toBeNull();
  });

  it('answers the same 401 for every wrong, revoked or misplaced credential', async () => {
    const made = await client(adminA);
    const other = await client(adminA);
    const theirs = await client(adminB);
    const revokedSecret = await client(adminA);
    const revoked = await client(adminA);
    expect(
      (
        await asMember(
          adminA,
          'DELETE',
          `/console/api-clients/${revokedSecret.id}/secrets/${revokedSecret.secretId}`,
        )
      ).statusCode,
    ).toBe(204);
    expect(
      (await asMember(adminA, 'POST', `/console/api-clients/${revoked.id}/revoke`)).statusCode,
    ).toBe(200);

    const refusals = [
      // Another client's secret, in the same tenant and in another.
      await askForToken(made.id, other.secret),
      await askForToken(made.id, theirs.secret),
      await askForToken(theirs.id, made.secret),
      // The right shape and tenant, with random bytes no secret has.
      await askForToken(made.id, `${made.secret.slice(0, -8)}AAAAAAAA`),
      await askForToken(made.id, 'fcs_not-a-secret'),
      await askForToken(revokedSecret.id, revokedSecret.secret),
      await askForToken(revoked.id, revoked.secret),
    ];
    // Nothing in an answer but its request id tells one refusal from another.
    const shown = (refusal: (typeof refusals)[number]) => ({
      ...refusal.json<Record<string, unknown>>(),
      requestId: null,
    });
    for (const refusal of refusals) {
      expect(refusal.statusCode, refusal.body).toBe(401);
      expect(shown(refusal)).toEqual(refusals[0] === undefined ? null : shown(refusals[0]));
    }
    expect((await askForToken(made.id, made.secret, 'password')).statusCode).toBe(400);
  });

  it('gives nothing to a tenant with the tool switched off', async () => {
    const off = await createTestTenant();
    const admin = await addMember(off, 'console', 'tenant_admin');
    await switchModule(off, 'connect');
    const made = await client(admin);
    await switchModule(off, 'connect', false);
    expect((await askForToken(made.id, made.secret)).statusCode).toBe(401);
  });
});

describe("what a client's token reaches", () => {
  it('reads a route marked for clients, in its own tenant only', async () => {
    const made = await client(adminA);
    const token = await tokenOf(made);

    const listed = await asClient(token, '/console/submissions');
    expect(listed.statusCode, listed.body).toBe(200);
    const ids = listed.json<{ submissions: { id: string }[] }>().submissions.map(({ id }) => id);
    expect(ids).toContain(submissionA);
    expect(ids).not.toContain(submissionB);
  });

  it('keeps the requests a minute its administrator set, within the shipped limit', async () => {
    // The request limits count it (limits.test.ts); this test API runs without them.
    const made = await client(adminA, { requestsPerMinute: 2 });
    const listed = await asMember(adminA, 'GET', '/console/api-clients');
    const shown = listed.json<{ clients: { id: string; requestsPerMinute: number }[] }>();
    expect(shown.clients.find(({ id }) => id === made.id)?.requestsPerMinute).toBe(2);
    const changed = await asMember(adminA, 'PUT', `/console/api-clients/${made.id}`, {
      name: made.name,
      permissions: ['grants.applications.read'],
      ceiling: 'internal',
      requestsPerMinute: 30,
    });
    expect(changed.json<{ requestsPerMinute: number }>().requestsPerMinute).toBe(30);
    const [event] = await rowsOf<{ changes: Record<string, unknown> }>(
      a,
      `SELECT changes FROM app.audit_event
        WHERE action = 'connect.api_client.changed' AND entity_id = $1`,
      [made.id],
    );
    expect(event?.changes).toEqual({
      'connect.api_client.requests_per_minute': { before: 2, after: 30 },
    });
    const tooMany = await asMember(adminA, 'POST', '/console/api-clients', {
      name: `Synthetic greedy tool ${randomUUID()}`,
      permissions: ['grants.applications.read'],
      ceiling: 'internal',
      requestsPerMinute: 301,
    });
    expect(tooMany.statusCode).toBe(400);
  });

  it('is refused whatever carries personal data until its administrator allows that, and is audited as the client', async () => {
    const made = await client(adminA);
    const token = await tokenOf(made);
    const one = `/console/submissions/${submissionA}`;
    expect((await asClient(token, one)).statusCode).toBe(403);

    const allowed = await asMember(adminA, 'PUT', `/console/api-clients/${made.id}`, {
      name: made.name,
      permissions: ['grants.applications.read'],
      ceiling: 'personal',
    });
    expect(allowed.statusCode, allowed.body).toBe(200);
    // The same token: what a client may read is looked up at every request.
    const read = await asClient(token, one);
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json<{ id: string }>().id).toBe(submissionA);
    // Another tenant's record reads as missing.
    expect((await asClient(token, `/console/submissions/${submissionB}`)).statusCode).toBe(404);

    const audited = await rowsOf<{ actor_kind: string; actor_id: string | null }>(
      a,
      `SELECT actor_kind, actor_id FROM app.audit_event
        WHERE action = 'grants.application.viewed' AND client_id = $1 AND entity_id = $2`,
      [made.id, submissionA],
    );
    expect(audited).toEqual([{ actor_kind: 'system', actor_id: null }]);
    const log = await asMember(
      adminA,
      'GET',
      `/console/audit-events?action=grants.application.viewed`,
    );
    expect(log.statusCode, log.body).toBe(200);
    expect(
      log
        .json<{ events: { entityId: string; actor: object }[] }>()
        .events.map(({ actor }) => actor),
    ).toContainEqual({ kind: 'client', clientId: made.id, name: made.name, approvedBy: null });
  });

  it('reaches no route that is not marked, no change and nothing its permissions leave out', async () => {
    const token = await tokenOf(await client(adminA));
    for (const [method, url, body] of [
      ['GET', '/console/api-clients'],
      ['GET', '/console/programmes'],
      ['GET', '/console/audit-events'],
      ['GET', '/portal/applications'],
      ['POST', '/console/api-clients', { name: 'x', permissions: [], ceiling: 'internal' }],
      ['DELETE', `/console/webhooks/${randomUUID()}`],
    ] as const) {
      const refused = await asClient(token, url, method, body);
      expect(refused.statusCode, `${method} ${url}`).toBe(403);
    }

    const narrow = await tokenOf(await client(adminA, { permissions: ['crm.records.read'] }));
    expect((await asClient(narrow, '/console/submissions')).statusCode).toBe(403);
  });

  it('is a 401 once forged, run out or revoked, and a 404 where the tool it reads is off', async () => {
    const made = await client(adminA);
    const token = await tokenOf(made);
    expect((await asClient(token, '/console/submissions')).statusCode).toBe(200);

    // Tenant B's id in front of tenant A's random bytes: looked up in B, where no such token is.
    const theirs = await tokenOf(await client(adminB));
    const forged = `fct_${Buffer.concat([
      Buffer.from(theirs.slice(4), 'base64url').subarray(0, 16),
      Buffer.from(token.slice(4), 'base64url').subarray(16),
    ]).toString('base64url')}`;
    for (const bad of [forged, 'fct_not-a-token', `${token.slice(0, -8)}AAAAAAAA`]) {
      expect((await asClient(bad, '/console/submissions')).statusCode, bad).toBe(401);
    }
    // A program is told its token is the trouble, in the header and in words.
    const told = await asClient('fct_not-a-token', '/console/submissions');
    expect(told.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
    expect(told.headers['content-type']).toContain('application/problem+json');
    expect(told.json()).toMatchObject({
      status: 401,
      detail:
        'This access token is not valid or has run out. Get a new one with the client’s ID and secret.',
    });

    const late = await tokenOf(made);
    await rowsOf(
      a,
      `UPDATE connect.api_token SET expires_at = now() - interval '1 second' WHERE token_hash = $1`,
      [readCredential('token', late)?.hash],
    );
    const ranOut = await asClient(late, '/console/submissions');
    expect(ranOut.statusCode).toBe(401);
    expect(ranOut.headers['www-authenticate']).toBe('Bearer error="invalid_token"');

    await switchModule(a, 'grants', false);
    expect((await asClient(token, '/console/submissions')).statusCode).toBe(404);
    await switchModule(a, 'grants');

    expect(
      (await asMember(adminA, 'POST', `/console/api-clients/${made.id}/revoke`)).statusCode,
    ).toBe(200);
    expect((await asClient(token, '/console/submissions')).statusCode).toBe(401);
  });
});
