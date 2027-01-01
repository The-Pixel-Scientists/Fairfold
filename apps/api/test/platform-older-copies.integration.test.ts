// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two administrators working from the same page (ADR 0089), through the whole
// API as app_api: each thing the platform's own pages save is refused when a
// colleague has changed it since, with the colleague's change left as it was.
// The same for Integrations and the Field App. The settings, look and tools on
// settings-api.ts are in settings.integration.test.ts, and single sign-on is in
// sso.integration.test.ts.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { loadModuleSettings } from '../src/config.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused } from './older-copy-steps.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

const EVENT = 'grants.application_submitted.v1';

let t: ProgrammeApi;
let admin: Member & Actor;
let colleague: Member;

beforeAll(async () => {
  t = await startProgrammeApi('41591', undefined, undefined, () => ({
    settings: loadModuleSettings({ TPS_WAREHOUSE_SECRET: 'feed-secret-for-tests-only-0123456789' }),
    // Sessions are stand-ins here, so there are none to end.
    auth: {
      revokeSessionsForMembership: () => Promise.resolve(0),
      createInvitation: () => Promise.reject(new Error('Not used here.')),
    },
  }));
  const actor = await addActor(t.tenantB, ['tenant_admin', 'programme_manager']);
  admin = { ...actor, app: 'console', membershipId: actor.id };
  colleague = await addMember(t.tenantB, 'console', 'reviewer');
  for (const module of ['finance', 'crm', 'connect', 'field'] as const) {
    await switchModule(t.tenantB, module);
  }
}, 120_000);

afterAll(async () => {
  await t.close();
});

const get = <T>(path: string) => answer<T>(t.send(admin, 'GET', path));

/** A save just after signing in again, made from the copy last changed at `openedAt`. */
const save = (method: Method, path: string, body: unknown, openedAt?: string) =>
  t.send(
    admin,
    method,
    path,
    body,
    'console',
    new Date(),
    randomUUID(),
    openedAt === undefined ? {} : { 'opened-at': openedAt },
  );

interface Changed {
  updatedAt: string;
}

const made = <T>(path: string, body: unknown) => answer<T>(save('POST', path, body), 201);

/** What a record's fields said before each change, oldest first. */
const earlierOf = async (id: string) =>
  (
    await rowsOf<{ field_id: string; value: string }>(
      t.tenantB,
      `SELECT v.field_id, v.value FROM app.earlier_value v
         JOIN app.audit_event e ON e.tenant_id = v.tenant_id AND e.id = v.audit_event_id
        WHERE v.entity_id = $1 ORDER BY e.occurred_at, e.id`,
      [id],
    )
  ).map(({ field_id, value }) => [field_id, value]);

describe('a change made from an older copy', () => {
  it('is refused for the currencies a funder awards in', async () => {
    const path = '/console/settings/currencies';
    await expectOlderCopyRefused({
      read: () => get<Changed>(path),
      save: (which, openedAt) =>
        save(
          'PUT',
          path,
          { base: 'GBP', awardCurrencies: ['GBP', which === 'first' ? 'EUR' : 'USD'] },
          openedAt,
        ),
    });
  });

  it('is refused for how many must approve, from the first change to it', async () => {
    const path = '/console/settings/approvals';
    interface Settings {
      workflows: (Changed & { key: string })[];
    }
    const timeOf = (settings: unknown) =>
      (settings as Settings).workflows.find(({ key }) => key === 'finance.payment_run')?.updatedAt;
    await expectOlderCopyRefused({
      read: () => get<Settings>(path),
      save: (which, openedAt) =>
        save(
          'PUT',
          path,
          {
            key: 'finance.payment_run',
            stepId: 'approve_run',
            approvers: which === 'first' ? 3 : 4,
          },
          openedAt,
        ),
      timeOf,
      savedTime: timeOf,
    });
  });

  it('is refused for how long data is kept, from the first change to it', async () => {
    const path = '/console/retention-policies';
    await expectOlderCopyRefused({
      read: () => get<{ policies: (Changed & { policyId: string })[] }>(path),
      save: (which, openedAt) =>
        save('PUT', `${path}?policyId=audit`, { days: which === 'first' ? 500 : 600 }, openedAt),
      timeOf: ({ policies }) => policies.find(({ policyId }) => policyId === 'audit')?.updatedAt,
    });
  });

  it("is refused for a member's roles, so that two administrators never undo each other", async () => {
    const path = `/console/team/members/${colleague.membershipId}/roles`;
    await expectOlderCopyRefused({
      read: async () => {
        const { members } = await get<{ members: (Changed & { id: string })[] }>('/console/team');
        return members.find(({ id }) => id === colleague.membershipId);
      },
      save: (which, openedAt) =>
        save(
          'PUT',
          path,
          { roles: which === 'first' ? ['reviewer', 'programme_manager'] : ['reviewer'] },
          openedAt,
        ),
      timeOf: (member) => member?.updatedAt,
    });
  });

  it("is refused for a team's name", async () => {
    const { id } = await made<{ id: string }>('/console/teams', { name: 'Assessors' });
    await expectOlderCopyRefused({
      read: async () =>
        (await get<{ teams: (Changed & { id: string })[] }>('/console/teams')).teams.find(
          (team) => team.id === id,
        ),
      save: (which, openedAt) =>
        save('PATCH', `/console/teams/${id}`, { name: `Assessors, ${which}` }, openedAt),
      timeOf: (team) => team?.updatedAt,
    });
  });

  it('is refused for the name of a system that files come from', async () => {
    const { id } = await made<{ id: string }>('/console/import-sources', { name: 'Old system' });
    await expectOlderCopyRefused({
      read: async () =>
        (
          await get<{ sources: (Changed & { id: string })[] }>(
            '/console/import-setup?kind=organisations',
          )
        ).sources.find((source) => source.id === id),
      save: (which, openedAt) =>
        save('PUT', `/console/import-sources/${id}`, { name: `Old system, ${which}` }, openedAt),
      timeOf: (source) => source?.updatedAt,
    });
  });

  it('is refused for a saved matching, whose earlier columns are kept', async () => {
    const path = '/console/import-matchings';
    interface Matching {
      id: string;
      savedAt: string;
    }
    const send = (heading: string, openedAt?: string) =>
      save(
        'PUT',
        path,
        {
          name: 'Yearly list',
          sourceId: null,
          kind: 'organisations',
          columns: [{ field: 'name', heading }],
          choices: [],
          dates: 'day_first',
        },
        openedAt,
      );
    await answer(send('Group'));
    const savedAt = (matching: unknown) => (matching as Matching | undefined)?.savedAt;
    const read = async () =>
      (await get<{ matchings: Matching[] }>('/console/import-setup?kind=organisations'))
        .matchings[0];
    await expectOlderCopyRefused({
      read,
      save: (which, openedAt) => send(`Group, ${which}`, openedAt),
      timeOf: savedAt,
      savedTime: savedAt,
    });
    // One that nobody had saved when the page was read is not replaced unseen.
    expect((await send('Group, third', new Date(0).toISOString())).statusCode).toBe(409);
    const { id } = (await read()) as Matching;
    expect(await earlierOf(id)).toEqual([
      ['app.import_matching.columns', 'Group: name'],
      ['app.import_matching.columns', 'Group, first: name'],
    ]);
    expect((await save('DELETE', `${path}/${id}`, undefined)).statusCode).toBe(204);
    expect(await earlierOf(id)).toEqual([]);
  });

  it('is refused for a task, whose earlier words are kept', async () => {
    const id = randomUUID();
    await asMigratorIn(t.tenantB.id, (client) =>
      client.query(
        `INSERT INTO app.task (tenant_id, id, title, assignee_id, created_by, updated_by)
         VALUES ($1, $2, 'Ring the hall', $3, $3, $3)`,
        [t.tenantB.id, id, admin.membershipId],
      ),
    );
    await expectOlderCopyRefused({
      read: async () =>
        (await get<{ tasks: (Changed & { id: string })[] }>('/console/tasks/mine')).tasks.find(
          (task) => task.id === id,
        ),
      save: (which, openedAt) =>
        save('PUT', `/console/tasks/${id}`, { title: `Ring the hall, ${which}` }, openedAt),
      timeOf: (task) => task?.updatedAt,
    });
    expect(await earlierOf(id)).toEqual([
      ['app.task.title', 'Ring the hall'],
      ['app.task.title', 'Ring the hall, first'],
    ]);
  });

  it('is refused for a banked question, for its topic alone as well as its wording', async () => {
    const { id } = await made<{ id: string }>('/console/question-bank', {
      question: {
        id: 'f_meet',
        type: 'short_text',
        label: 'Where do you meet?',
        hint: 'The main place.',
        required: true,
      },
      topic: null,
    });
    const path = `/console/question-bank/${id}`;
    const change = (topic: string, hint: string | null, openedAt: string) =>
      save('PUT', path, { label: 'Where do you meet?', hint, topic }, openedAt);
    const read = async () => (await get<{ question: Changed }>(path)).question;
    await expectOlderCopyRefused({
      read,
      save: (which, openedAt) => change(`Places, ${which}`, 'The main place.', openedAt),
    });
    await answer(change('Places', null, (await read()).updatedAt));
    expect(await earlierOf(id)).toEqual([['app.question_bank.question', 'The main place.']]);
  });

  it('is refused for a warehouse feed and a source of figures, whose earlier set-up is kept', async () => {
    const feed = (dataset: string) => ({
      name: 'Finance warehouse',
      kind: 'bigquery',
      target: { project: 'synthetic-project', dataset },
      schedule: 'paused',
    });
    const key = JSON.stringify({
      type: 'service_account',
      project_id: 'synthetic-project',
      client_email: 'feed@synthetic-project.iam.gserviceaccount.com',
      private_key: 'SYNTHETIC PRIVATE KEY',
    });
    const { id: feedId } = await made<{ id: string }>('/console/warehouse/feeds', {
      ...feed('before'),
      credential: { kind: 'key', key },
    });
    await expectOlderCopyRefused({
      read: async () =>
        (await get<{ feeds: (Changed & { id: string })[] }>('/console/warehouse/feeds')).feeds[0],
      save: (which, openedAt) =>
        save(
          'PUT',
          `/console/warehouse/feeds/${feedId}`,
          { ...feed(which), credential: null },
          openedAt,
        ),
      timeOf: (one) => one?.updatedAt,
    });
    expect((await earlierOf(feedId))[0]).toEqual([
      'app.warehouse_feed.target',
      'dataset: before\nproject: synthetic-project',
    ]);

    const source = (label: string) => ({
      name: 'Risk model',
      table: 'risk',
      idColumn: 'organisation_id',
      dateColumn: null,
      schedule: 'daily',
      figures: [{ column: 'decile', label, help: '', type: 'number', options: [] }],
    });
    const { id: sourceId } = await made<{ id: string }>('/console/warehouse/sources', {
      ...source('Decile'),
      feedId,
      record: 'organisation',
    });
    await expectOlderCopyRefused({
      read: async () =>
        (await get<{ sources: (Changed & { id: string })[] }>('/console/warehouse/sources'))
          .sources[0],
      save: (which, openedAt) =>
        save('PUT', `/console/warehouse/sources/${sourceId}`, source(`Decile, ${which}`), openedAt),
      timeOf: (one) => one?.updatedAt,
    });
    const [[field, words] = []] = await earlierOf(sourceId);
    expect(field).toBe('app.warehouse_source.figures');
    expect(words).toContain('"label":"Decile"');
  });

  it('is refused for the choice to send personal data, from the first time it is made', async () => {
    const path = '/console/warehouse/personal-data';
    const opened = (await get<Changed>(path)).updatedAt;
    const on = { allowed: true, understood: true };
    await answer(save('PUT', path, on, opened));
    await answer(save('PUT', path, { allowed: false }));
    // It is off again, as the older page shows it, and a colleague chose that.
    expect((await save('PUT', path, on, opened)).statusCode).toBe(409);
    const now = await get<Changed & { allowed: boolean }>(path);
    expect(now.allowed).toBe(false);
    await answer(save('PUT', path, on, now.updatedAt));
  });

  it('is refused for an API client, and a client at work changes nothing', async () => {
    const client = (name: string) => ({
      name,
      permissions: ['grants.applications.read'],
      ceiling: 'internal',
      requestsPerMinute: 60,
    });
    const { id } = await made<{ id: string }>('/console/api-clients', client('Ledger'));
    const path = `/console/api-clients/${id}`;
    const opened = (await get<Changed>(path)).updatedAt;
    await asMigratorIn(t.tenantB.id, (database) =>
      database.query('UPDATE connect.api_client SET last_used_at = now() WHERE id = $1', [id]),
    );
    expect((await get<Changed>(path)).updatedAt).toBe(opened);
    await expectOlderCopyRefused({
      read: () => get<Changed>(path),
      save: (which, openedAt) => save('PUT', path, client(`Ledger, ${which}`), openedAt),
    });
    expect((await earlierOf(id))[0]).toEqual(['connect.api_client.name', 'Ledger']);

    const webhook = { url: 'https://hooks.example.org/a', eventTypes: [EVENT] };
    const { id: webhookId } = await made<{ id: string }>('/console/webhooks', {
      ...webhook,
      clientId: id,
    });
    const hookPath = `/console/webhooks/${webhookId}`;
    const before = (await get<Changed>(hookPath)).updatedAt;
    await asMigratorIn(t.tenantB.id, (database) =>
      database.query('UPDATE connect.webhook SET failing_since = now() WHERE id = $1', [webhookId]),
    );
    expect((await get<Changed>(hookPath)).updatedAt).toBe(before);
    await expectOlderCopyRefused({
      read: () => get<Changed>(hookPath),
      save: (which, openedAt) =>
        save(
          'PUT',
          hookPath,
          { ...webhook, url: `https://hooks.example.org/${which}`, paused: true },
          openedAt,
        ),
    });
    expect((await earlierOf(webhookId))[0]).toEqual(['connect.webhook.url', webhook.url]);
  });

  it("is refused for an agent's tools, its limit, and the rules for agents", async () => {
    interface Access extends Changed {
      tools: (Changed & { name: string; carries: string })[];
      clients: Changed[];
    }
    const access = () => get<Access>('/console/agent-access');
    const tool = (await access()).tools.find(({ carries }) => carries === 'personal');
    const turned = (personal: boolean, openedAt?: string) =>
      save('PUT', '/console/agent-tools', { tool: tool?.name, enabled: true, personal }, openedAt);
    await expectOlderCopyRefused({
      read: async () => (await access()).tools.find(({ name }) => name === tool?.name),
      save: (which, openedAt) => turned(which === 'first', openedAt),
      timeOf: (one) => one?.updatedAt,
    });

    const { id } = await made<{ id: string }>('/console/agent-clients', {
      name: 'Synthetic assistant',
      redirectUris: ['https://agent.example/callback'],
    });
    await expectOlderCopyRefused({
      read: async () => (await access()).clients[0],
      save: (which, openedAt) =>
        save(
          'PUT',
          `/console/agent-clients/${id}/limit`,
          { callsPerHour: which === 'first' ? 50 : 70 },
          openedAt,
        ),
      timeOf: (one) => one?.updatedAt,
    });

    // The switch and the rules for what agents propose are kept together.
    const rules = '/console/agent-proposal-settings';
    await answer(save('PUT', '/console/agent-access', { enabled: true }));
    await expectOlderCopyRefused({
      read: () => get<Changed>(rules),
      save: (which, openedAt) =>
        save(
          'PUT',
          rules,
          { proposalDays: which === 'first' ? 10 : 20, secondPerson: false, keepDays: 365 },
          openedAt,
        ),
    });
    await expectOlderCopyRefused({
      read: async () => {
        const { updatedAt } = await access();
        return { updatedAt };
      },
      save: (which, openedAt) =>
        save('PUT', '/console/agent-access', { enabled: which === 'second' }, openedAt),
    });
  });

  it('is refused for what phones may hold', async () => {
    const path = '/console/field-settings';
    const rules = (holdDays: number) => ({
      holdDays,
      lockMinutes: 10,
      passcodeTries: 10,
      photos: true,
      kindsOff: [],
    });
    await answer(save('PUT', path, rules(7)));
    await expectOlderCopyRefused({
      read: () => get<Changed>(path),
      save: (which, openedAt) => save('PUT', path, rules(which === 'first' ? 3 : 4), openedAt),
    });
  });
});
