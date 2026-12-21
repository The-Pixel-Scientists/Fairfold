// SPDX-License-Identifier: AGPL-3.0-or-later
//
// `pnpm tenant:invite-admin` against the test database, as app_worker
// (#152): a new first invitation into an organisation with no
// administrator, the old one revoked, and nothing changed when it refuses
// or the email cannot be sent.

import { beforeEach, describe, expect, it } from 'vitest';

import { connectionSettings } from '../../../../packages/db/test/connect.ts';
import { addMember, asMigratorIn, testSlug } from '../../../../packages/db/test/tenants.ts';
import { smtpTestSettings } from '../../test/support.ts';
import type { Email, Sender } from '../email/sender.ts';
import { runCreateTenant } from './command.ts';
import { runInviteAdmin } from './invite-admin-command.ts';

const worker = connectionSettings('app_worker');
const env = {
  ...smtpTestSettings,
  TPS_DEV: '1',
  TPS_DB_HOST: worker.host,
  TPS_DB_PORT: String(worker.port),
  TPS_DB_NAME: worker.database,
  TPS_DB_APP_WORKER_PASSWORD: worker.password,
  TPS_CONSOLE_ORIGIN: 'https://console.example.org',
};

const rowsIn = (tenantId: string, query: string) =>
  asMigratorIn(
    tenantId,
    async (client) => (await client.query(query)).rows as Record<string, unknown>[],
  );

const sent: Email[] = [];
let mailWorks = true;
const sender: Sender = {
  send(email) {
    sent.push(email);
    return Promise.resolve(mailWorks ? { sent: true } : { sent: false, code: 'rejected' });
  },
};
beforeEach(() => {
  sent.length = 0;
  mailWorks = true;
});

const output = () => {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    writer: { out: (text: string) => out.push(text), err: (text: string) => err.push(text) },
  };
};

/** A tenant made by tenant:create, its first invitation sent or refused by the relay. */
async function created(firstSent = true) {
  const slug = testSlug();
  mailWorks = firstSent;
  const { out, writer } = output();
  await runCreateTenant(
    ['--slug', slug, '--name', 'Harbour Trust', '--admin-email', `first-${slug}@example.test`],
    env,
    writer,
    sender,
  );
  mailWorks = true;
  sent.length = 0;
  const id = /\(([0-9a-f-]{36})\)/.exec(out.join('\n'))?.[1] ?? '';
  expect(id).not.toBe('');
  return { id, slug };
}

async function invite(args: string[]) {
  const { out, err, writer } = output();
  const code = await runInviteAdmin(args, env, writer, sender);
  return { code, out: out.join('\n'), err: err.join('\n') };
}

const invitations = (id: string) =>
  rowsIn(
    id,
    'SELECT email, roles, status, created_by FROM app.invitation ORDER BY created_at, email',
  );

describe('tenant:invite-admin', { timeout: 60_000 }, () => {
  it('invites a first administrator where the relay refused the first email', async () => {
    const tenant = await created(false);
    expect(await invitations(tenant.id)).toEqual([]);

    const email = `${testSlug()}@example.test`;
    const result = await invite(['--slug', tenant.slug, '--admin-email', email]);
    expect(result.code, result.err).toBe(0);
    expect(result.out).toBe(`Invited a first administrator to ${tenant.slug} by email.`);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(email);
    expect(sent[0]?.subject).toContain('Join Harbour Trust');
    const link = /(https:\/\/\S+#token=)([A-Za-z0-9_-]+)/.exec(sent[0]?.text ?? '');
    expect(link?.[1]).toBe(`https://console.example.org/${tenant.slug}/invitation#token=`);
    expect(result.out + result.err).not.toContain(link?.[2] ?? 'no token');
    expect(await invitations(tenant.id)).toEqual([
      { email, roles: ['tenant_admin'], status: 'pending', created_by: null },
    ]);
  });

  it('revokes a first invitation nobody accepted, and records it', async () => {
    const tenant = await created();
    const email = `${testSlug()}@example.test`;
    const result = await invite(['--slug', tenant.slug, '--admin-email', email]);
    expect(result.code, result.err).toBe(0);
    expect(result.out).toContain('Revoked 1 earlier invitation that had not been accepted.');
    const rows = await invitations(tenant.id);
    expect(rows.map((row) => [row['email'], row['status']])).toEqual([
      [`first-${tenant.slug}@example.test`, 'revoked'],
      [email, 'pending'],
    ]);
    const events = await rowsIn(
      tenant.id,
      "SELECT action, actor_kind FROM app.audit_event WHERE action LIKE 'platform.invitation.%' ORDER BY action",
    );
    expect(events).toEqual([
      { action: 'platform.invitation.revoked', actor_kind: 'operator' },
      { action: 'platform.invitation.sent', actor_kind: 'operator' },
      { action: 'platform.invitation.sent', actor_kind: 'operator' },
    ]);
  });

  it('may send the same address again', async () => {
    const tenant = await created();
    const email = `first-${tenant.slug}@example.test`;
    const result = await invite(['--slug', tenant.slug, '--admin-email', email]);
    expect(result.code, result.err).toBe(0);
    expect((await invitations(tenant.id)).map((row) => [row['email'], row['status']])).toEqual([
      [email, 'revoked'],
      [email, 'pending'],
    ]);
  });

  it('changes nothing when the email cannot be sent', async () => {
    const tenant = await created();
    mailWorks = false;
    const result = await invite(['--slug', tenant.slug, '--admin-email', 'new@example.test']);
    expect(result.code).toBe(1);
    expect(result.err).toBe(
      'The invitation could not be sent, and nothing was changed. Check the mail settings, then try again.',
    );
    expect((await invitations(tenant.id)).map((row) => row['status'])).toEqual(['pending']);
  });

  it('refuses an organisation that has an administrator', async () => {
    const tenant = await created();
    await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
    const result = await invite(['--slug', tenant.slug, '--admin-email', 'new@example.test']);
    expect(result.code).toBe(1);
    expect(result.err).toContain('already has an administrator');
    expect(sent).toEqual([]);
    expect((await invitations(tenant.id)).map((row) => row['status'])).toEqual(['pending']);
  });

  it('invites one where the only members are not administrators', async () => {
    const tenant = await created();
    await asMigratorIn(tenant.id, (client) => addMember(client, tenant, ['reviewer']));
    const result = await invite(['--slug', tenant.slug, '--admin-email', 'new@example.test']);
    expect(result.code, result.err).toBe(0);
  });

  it('refuses an unknown slug, a bad address and missing options', async () => {
    const unknown = await invite(['--slug', testSlug(), '--admin-email', 'new@example.test']);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('No active organisation has the slug');
    const tenant = await created();
    expect((await invite(['--slug', tenant.slug, '--admin-email', 'not an address'])).code).toBe(2);
    expect((await invite(['--slug', 'Bad Slug', '--admin-email', 'a@example.test'])).code).toBe(2);
    for (const args of [[], ['--slug', tenant.slug], ['--slug', tenant.slug, '--name', 'x']]) {
      const result = await invite(args);
      expect(result.code, args.join(' ')).toBe(2);
      expect(result.err).toContain('Usage: pnpm tenant:invite-admin');
    }
    expect(sent).toEqual([]);
  });
});
