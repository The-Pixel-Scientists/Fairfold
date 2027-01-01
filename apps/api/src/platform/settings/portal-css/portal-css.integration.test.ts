// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own CSS for its portal through the whole API, as app_api: who
// may change it, a draft and its preview link, publishing, what the version
// and audit event hold, two tenants, and the operator's switch.

import { createHash, randomUUID } from 'node:crypto';

import type { PortalCssSettings } from '@pixel-scientists/domain/platform/settings';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../../../../packages/db/test/tenants.ts';
import { addMember, events, versions, type Member } from '../../../../test/settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from '../../../../test/support.ts';
import { buildApp } from '../../../app.ts';
import { loadConfig } from '../../../config.ts';
import { openDatabase, type ApiDatabase } from '../../../database.ts';
import { createLogger } from '../../../logger.ts';
import { composeModules } from '../../../modules.ts';

vi.setConfig({ testTimeout: 30_000 });

let api: FastifyInstance;
/** The same API with the operator's switch off. */
let off: FastifyInstance;
let database: ApiDatabase;
let as: (member: Member) => Record<string, string>;
let tenant: TestTenant;
let other: TestTenant;
let admin: Member;
let manager: Member;
let applicant: Member;
let otherAdmin: Member;

beforeAll(async () => {
  const { database: settings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41551',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  database = openDatabase(settings, createLogger({ level: 'silent' }));
  const auth = testAuth();
  as = (member) =>
    auth.as({
      app: member.app,
      session: testSession({ app: member.app, userId: member.userId, tenant: member.tenant.id }),
    });
  const build = (portalCss: boolean) =>
    buildApp({
      logger: createLogger({ level: 'silent' }),
      checkDatabase: () => database.check(),
      inTenant: database.inTenant,
      auth: auth.module,
      ...composeModules({ database, publicTenants: database.publicTenants, portalCss }),
    });
  [api, off] = await Promise.all([build(true), build(false)]);
  [tenant, other] = await Promise.all([createTestTenant(), createTestTenant()]);
  admin = await addMember(tenant, 'console', 'tenant_admin');
  manager = await addMember(tenant, 'console', 'programme_manager');
  applicant = await addMember(tenant, 'portal', 'applicant');
  otherAdmin = await addMember(other, 'console', 'tenant_admin');
}, 90_000);

afterAll(async () => {
  await Promise.all([api.close(), off.close()]);
  await database.close();
});

const PATH = '/api/console/settings/portal-css';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

type Method = 'GET' | 'PUT' | 'DELETE';
const send = (
  member: Member | undefined,
  method: Method,
  suffix = '',
  payload?: object,
  to = api,
) =>
  to.inject({
    method,
    url: `${PATH}${suffix}`,
    ...(member && { headers: as(member) }),
    ...(payload && { payload }),
  });
const settingsOf = async (member: Member, to = api) =>
  (await send(member, 'GET', '', undefined, to)).json<PortalCssSettings>();
const draft = async (member: Member, css: string) => {
  const answer = await send(member, 'PUT', '/draft', { css });
  expect(answer.statusCode, answer.body).toBe(200);
  const { draft: saved } = answer.json<PortalCssSettings>();
  if (saved === null) throw new Error('No draft was saved.');
  return saved;
};
const publish = (member: Member, id: string) =>
  send(member, 'PUT', '', { draft: id, accessibility: true });
const read = (slug: string, file = 'portal.css', to = api) =>
  to.inject({ url: `/api/public/tenants/${slug}/${file}` });
const look = async (slug: string, to = api) =>
  (await to.inject({ url: `/api/public/tenants/${slug}` })).json<{ portalCss: boolean }>();

describe('who may change it', () => {
  it('refuses any other role, a portal session and a signed-out caller', async () => {
    for (const [member, status] of [
      [manager, 403],
      [applicant, 403],
      [undefined, 401],
    ] as const) {
      for (const [method, suffix, body] of [
        ['GET', '', undefined],
        ['PUT', '/draft', { css: 'p{color:red}' }],
        ['DELETE', '/draft', undefined],
        ['PUT', '', { draft: randomUUID(), accessibility: true }],
        ['DELETE', '', undefined],
      ] as const) {
        expect((await send(member, method, suffix, body)).statusCode).toBe(status);
      }
    }
    expect(await settingsOf(admin)).toMatchObject({ allowed: true, live: null, draft: null });
  });
});

describe('a draft, then the portal', () => {
  const css = '/* Ours */\nh1 { color: teal; background: url(https://example.org/x.png) }\n';

  it('shows a draft by its link alone, says what it left out, and publishes it', async () => {
    const saved = await draft(admin, css);
    expect(saved.css).toBe(css);
    expect(saved.report).toMatchObject({
      removedCount: 1,
      removed: [{ line: 2, reason: 'address' }],
    });
    expect(saved.by).toBeNull();
    expect((await look(tenant.slug)).portalCss).toBe(false);
    expect((await read(tenant.slug)).statusCode).toBe(404);

    const preview = await read(tenant.slug, `portal-css-drafts/${saved.id}`);
    expect(preview.statusCode).toBe(200);
    expect(preview.body).toBe('h1{color:teal}');
    expect(preview.headers['cache-control']).toBe('no-store');
    for (const [slug, id] of [
      [tenant.slug, randomUUID()],
      [other.slug, saved.id],
    ] as const) {
      expect((await read(slug, `portal-css-drafts/${id}`)).statusCode).toBe(404);
    }

    // Without the funder's word, and with a draft it has not seen, nothing changes.
    expect((await send(admin, 'PUT', '', { draft: saved.id })).statusCode).toBe(400);
    const unseen = await publish(admin, randomUUID());
    expect(unseen.statusCode).toBe(409);
    expect((await look(tenant.slug)).portalCss).toBe(false);

    const published = await publish(admin, saved.id);
    expect(published.statusCode).toBe(200);
    expect(published.json()).toMatchObject({ draft: null, live: { css } });
    expect((await look(tenant.slug)).portalCss).toBe(true);
    const live = await read(tenant.slug);
    expect(live.body).toBe('h1{color:teal}');
    expect(live.headers['content-type']).toMatch(/^text\/css/);
    expect(live.headers['x-content-type-options']).toBe('nosniff');
    expect(live.headers['cache-control']).toBe('public, max-age=300');
    expect(live.headers['set-cookie']).toBeUndefined();
    expect((await read(tenant.slug, `portal-css-drafts/${saved.id}`)).statusCode).toBe(404);

    expect((await versions(tenant, 'platform.portal_css'))[0]).toMatchObject({
      author_id: admin.membershipId,
      diff: { changes: [{ field: 'css', from: null, to: sha256(css) }] },
    });
    const [event] = await events(tenant, 'platform.portal_css.published');
    expect(event).toMatchObject({
      actor_id: admin.membershipId,
      changes: { 'app.portal_css.css': { after: sha256(css) } },
    });
    expect(JSON.stringify(event)).not.toContain('teal');
    expect((await events(tenant, 'platform.portal_css.drafted'))[0]).toMatchObject({
      changes: { 'app.portal_css.draft': { after: sha256(css) } },
    });
  });

  it('keeps the portal as it is while a new draft is tried and thrown away', async () => {
    const saved = await draft(admin, 'h1{color:navy}');
    const newer = await draft(admin, 'h1{color:maroon}');
    expect(newer.id).not.toBe(saved.id);
    expect((await publish(admin, saved.id)).statusCode).toBe(409);
    expect((await read(tenant.slug)).body).toBe('h1{color:teal}');

    const gone = await send(admin, 'DELETE', '/draft');
    expect(gone.json()).toMatchObject({ draft: null, live: { css } });
    expect((await read(tenant.slug, `portal-css-drafts/${newer.id}`)).statusCode).toBe(404);
    expect(await events(tenant, 'platform.portal_css.draft_removed')).toHaveLength(1);
    // A second removal has nothing to do, and records nothing.
    expect((await send(admin, 'DELETE', '/draft')).statusCode).toBe(200);
    expect(await events(tenant, 'platform.portal_css.draft_removed')).toHaveLength(1);
  });

  it('refuses to publish a stylesheet with nothing left in it', async () => {
    const empty = await draft(admin, '@import "https://example.org/a.css";');
    const refused = await publish(admin, empty.id);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({
      detail: 'Nothing in this stylesheet can be used, so there is nothing to publish.',
    });
    expect((await read(tenant.slug)).body).toBe('h1{color:teal}');
    await send(admin, 'DELETE', '/draft');
  });

  it('cleans what is stored each time, whatever was let in when it was saved', async () => {
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE app.portal_css SET css = $1', [
        'h1{color:teal}p{background:url(https://example.org/y.png)}',
      ]),
    );
    expect((await read(tenant.slug)).body).toBe('h1{color:teal}');
  });

  it("changes nothing of another funder's", async () => {
    expect(await settingsOf(otherAdmin)).toMatchObject({ allowed: true, live: null, draft: null });
    const theirs = await draft(otherAdmin, 'h1{color:olive}');
    expect((await publish(admin, theirs.id)).statusCode).toBe(409);
    expect((await publish(otherAdmin, theirs.id)).statusCode).toBe(200);
    expect((await read(other.slug)).body).toBe('h1{color:olive}');
    expect((await read(tenant.slug)).body).toBe('h1{color:teal}');
  });

  it('is not shown for a suspended or unknown funder', async () => {
    await asMigratorIn(other.id, (client) =>
      client.query("UPDATE app.tenant SET status = 'suspended'"),
    );
    expect((await read(other.slug)).statusCode).toBe(404);
    expect((await read('no-such-funder')).statusCode).toBe(404);
  });

  it('stops at once when the operator switches it off, and the funder can still take its own down', async () => {
    expect((await look(tenant.slug, off)).portalCss).toBe(false);
    expect((await read(tenant.slug, 'portal.css', off)).statusCode).toBe(404);
    const settings = await settingsOf(admin, off);
    expect(settings).toMatchObject({ allowed: false, draft: null });
    expect(settings.live).not.toBeNull();
    const refused = await send(admin, 'PUT', '/draft', { css: 'p{color:red}' }, off);
    expect(refused.statusCode).toBe(409);

    const down = await send(admin, 'DELETE', '', undefined, off);
    expect(down.json()).toMatchObject({ allowed: false, live: null, draft: null });
    expect((await look(tenant.slug)).portalCss).toBe(false);
    expect((await read(tenant.slug)).statusCode).toBe(404);
    expect((await events(tenant, 'platform.portal_css.removed'))[0]).toMatchObject({
      actor_id: admin.membershipId,
    });
    expect((await versions(tenant, 'platform.portal_css')).at(-1)).toMatchObject({
      diff: { changes: [{ field: 'css', to: null }] },
    });
  });
});
