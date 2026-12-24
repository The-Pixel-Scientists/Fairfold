// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The TypeScript client (packages/sdk) against the API itself, listening on
// a port, with the test database behind it: a token, a read, every page of a
// list, a change that is sent twice and made once, and a refusal. Then the
// webhook check against a message this server signs. Every value is invented.

import { randomUUID } from 'node:crypto';

import { ApiError, createClient, readWebhook } from '@pixel-scientists/sdk';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startApplicationsApi, type ApplicationsApi } from '../../test/applications-api.ts';
import { switchModule } from '../../test/modules-on.ts';
import { Secret, type ModuleSettings } from '../config.ts';
import {
  makeSigningSecret,
  openSigningSecret,
  signingKeys,
  signMessage,
} from './connect-secrets.ts';

vi.setConfig({ testTimeout: 30_000 });

const connectSecret = {
  current: 1,
  versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
};
const moduleSettings: ModuleSettings = {
  crm: undefined,
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
  connect: { secret: connectSecret },
};

let t: ApplicationsApi;
let origin: string;

beforeAll(async () => {
  t = await startApplicationsApi('41147', undefined, undefined, (database) => ({
    database,
    settings: moduleSettings,
  }));
  for (const module of ['connect', 'crm']) await switchModule(t.tenantA, module);
  await t.api.listen({ host: '127.0.0.1', port: 0 });
  const address = t.api.server.address();
  if (address === null || typeof address === 'string') throw new Error('The API has no port.');
  origin = `http://127.0.0.1:${String(address.port)}`;
}, 120_000);

afterAll(async () => {
  await t.close();
});

const asAdmin = (method: 'POST', url: string, payload?: object) =>
  t.send(t.adminA, method, url, payload, 'console', new Date());

/** An API client an administrator makes, with the permissions given, and its secret. */
async function credentials(permissions: readonly string[]) {
  const made = await asAdmin('POST', '/console/api-clients', {
    name: `Synthetic system ${randomUUID()}`,
    permissions,
    ceiling: 'personal',
  });
  expect(made.statusCode, made.body).toBe(201);
  const { id } = made.json<{ id: string }>();
  const secret = await asAdmin('POST', `/console/api-clients/${id}/secrets`);
  return { clientId: id, clientSecret: secret.json<{ secret: string }>().secret };
}

const isToken = (url: string | URL | Request): boolean =>
  (url instanceof Request ? url.url : url.toString()).endsWith('/token');

describe('the client', () => {
  it('makes a change once when its answer is lost, and reads it back', async () => {
    let lost = 0;
    const fairfold = createClient({
      origin,
      ...(await credentials(['crm.records.read', 'crm.lists.manage'])),
      // The first change reaches the API, and its answer never comes back.
      fetch: async (url, init) => {
        const response = await fetch(url, init);
        if (init?.method === 'POST' && !isToken(url) && lost++ === 0) {
          throw new TypeError('The connection was lost.');
        }
        return response;
      },
    });
    const name = `Synthetic list ${randomUUID()}`;
    const { id } = await fairfold.post('/console/crm/lists', { body: { name } });
    expect(lost).toBe(2);
    const list = await fairfold.get('/console/crm/lists/{listId}', { params: { listId: id } });
    expect(list.name).toBe(name);

    const found: string[] = [];
    for await (const page of fairfold.pages('/console/crm/lists')) {
      found.push(...page.lists.filter((each) => each.name === name).map((each) => each.id));
    }
    expect(found).toEqual([id]);
  });

  it('reads every page of a list once', async () => {
    const fairfold = createClient({
      origin,
      ...(await credentials(['crm.records.read', 'crm.lists.manage'])),
    });
    const names = Array.from({ length: 60 }, () => `Synthetic page ${randomUUID()}`);
    for (const name of names) await fairfold.post('/console/crm/lists', { body: { name } });
    const found: string[] = [];
    let pages = 0;
    for await (const page of fairfold.pages('/console/crm/lists')) {
      pages += 1;
      found.push(...page.lists.map(({ name }) => name));
    }
    expect(pages).toBeGreaterThan(1);
    expect(new Set(found).size).toBe(found.length);
    expect(found).toEqual(expect.arrayContaining(names));
  });

  it('says why it was refused, in the words of the API', async () => {
    const details = await credentials(['crm.records.read']);
    const fairfold = createClient({ origin, ...details });
    const refused = await fairfold
      .post('/console/crm/lists', { body: { name: 'Not allowed' } })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({
      status: 403,
      problem: { requestId: expect.any(String) as string },
    });

    const wrong = createClient({ origin, ...details, clientSecret: `${details.clientSecret}x` });
    await expect(wrong.get('/console/crm/lists')).rejects.toMatchObject({ status: 401 });
  });

  it('names each field that is wrong', async () => {
    const fairfold = createClient({
      origin,
      ...(await credentials(['crm.records.read', 'crm.lists.manage'])),
    });
    const refused = await fairfold
      .post('/console/crm/lists', { body: { name: '' } })
      .catch((error: unknown) => error);
    expect(refused).toMatchObject({ status: 400 });
    const { errors = [] } = (refused as ApiError).problem;
    expect(errors.map(({ field }) => field)).toEqual([expect.stringContaining('name')]);
  });
});

describe('the webhook check', () => {
  const keys = signingKeys(connectSecret);
  const place = { tenantId: randomUUID(), webhookId: randomUUID() };
  const id = randomUUID();
  const body = JSON.stringify({ id, type: 'grants.decision_released.v1', sequence: 1, data: {} });
  const at = () => Math.floor(Date.now() / 1000);

  it('accepts what this server signs, with the old secret, the new one or both', async () => {
    const [old, current] = [makeSigningSecret(keys, place), makeSigningSecret(keys, place)];
    const time = at();
    const signatures = [current, old].map(({ sealed, keyVersion }) =>
      signMessage(openSigningSecret(keys, place, sealed, keyVersion), id, time, body),
    );
    const headers = {
      'webhook-id': id,
      'webhook-timestamp': String(time),
      'webhook-signature': signatures.join(' '),
    };
    for (const secrets of [old.value, current.value, [current.value, old.value]]) {
      expect(await readWebhook({ body, headers, secrets })).toEqual(JSON.parse(body));
    }
    const other = makeSigningSecret(keys, place).value;
    await expect(readWebhook({ body, headers, secrets: other })).rejects.toMatchObject({
      fault: 'signature',
    });
  });
});
