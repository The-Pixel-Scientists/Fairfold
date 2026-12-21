// SPDX-License-Identifier: AGPL-3.0-or-later
//
// pnpm tenant:invite-admin --slug <slug> --admin-email <address> (#152):
// the operator invites a first administrator again, into an organisation
// that has no active administrator. tenant:create makes the organisation
// before it sends the first invitation, so a relay that refuses that email,
// or an invitation that runs out unanswered, leaves nobody able to invite
// anyone, and tenant:create stops at the taken slug.
//
// In one transaction of the tenant, as app_worker: it checks that no active
// member is an administrator, revokes every invitation the operator sent
// that is still pending, and sends a new one. If the email cannot be sent,
// nothing is written. Like tenant:create, it never prints a token or a link.

import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';

import { createDatabase, withTenantAt, type Transaction } from '@pixel-scientists/db';
import { slugSchema } from '@pixel-scientists/domain/platform';
import { inviteSchema } from '@pixel-scientists/domain/platform/team';

import { createOperatorInvitation, revokeOperatorInvitations } from '../auth/index.ts';
import { ConfigError } from '../config.ts';
import { createSender, type Sender } from '../email/sender.ts';
import { createSmtpTransport } from '../email/transport.ts';
import { createLogger } from '../logger.ts';
import { check, type Output } from './command.ts';
import { loadOperatorSettings } from './settings.ts';

const USAGE =
  'Usage: pnpm tenant:invite-admin --slug <slug> --admin-email <address>\n' +
  'For an organisation with no administrator, such as one whose first invitation was never received.';

type Outcome = 'invited' | 'has_admin' | 'not_sent';

type Tables = {
  'app.tenant': { name: string };
  'app.membership': { status: string; roles: string[] };
};

/**
 * Run the command. Returns the exit code: 0 when the invitation is sent. A
 * `sender` replaces the configured mail server.
 */
export async function runInviteAdmin(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  output: Output,
  sender?: Sender,
): Promise<number> {
  let values: { slug?: string; 'admin-email'?: string };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: { slug: { type: 'string' }, 'admin-email': { type: 'string' } },
      strict: true,
    }));
  } catch {
    output.err(USAGE);
    return 2;
  }
  if (values.slug === undefined || values['admin-email'] === undefined) {
    output.err(USAGE);
    return 2;
  }
  const slug = check(slugSchema, values.slug, 'Slug');
  const email = check(inviteSchema.shape.email, values['admin-email'], 'Admin email');
  if (typeof slug !== 'string' || typeof email !== 'string') {
    for (const problems of [slug, email]) {
      if (typeof problems === 'string') continue;
      for (const problem of problems) output.err(problem);
    }
    return 2;
  }

  let settings;
  try {
    settings = loadOperatorSettings(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    for (const problem of error.problems) output.err(problem);
    return 2;
  }
  const { database, smtp, consoleBase } = settings;
  const logger = createLogger({ level: 'warn' });
  const mail = sender ?? createSender(smtp, logger, createSmtpTransport(smtp));
  const worker = createDatabase<unknown>({
    host: database.host,
    port: database.port,
    database: database.database,
    role: 'app_worker',
    password: database.password.reveal(),
    applicationName: 'tps-operator',
    tls: database.tls,
  });

  const requestId = randomUUID();
  let revoked = 0;
  const invite = async (trx: Transaction<unknown>): Promise<Outcome> => {
    const db = trx.$extendTables<Tables>();
    const admin = await db
      .selectFrom('app.membership')
      .select('status')
      .where('status', '=', 'active')
      .where((eb) => eb(eb.val('tenant_admin'), '=', eb.fn.any('roles')))
      .executeTakeFirst();
    if (admin !== undefined) return 'has_admin';
    const { name } = await db.selectFrom('app.tenant').select('name').executeTakeFirstOrThrow();
    const actor = { kind: 'operator', requestId, tenant: { slug, name } } as const;
    revoked = await revokeOperatorInvitations(trx, actor);
    try {
      await createOperatorInvitation({ consoleBase, sender: mail }, trx, actor, {
        email,
        roles: ['tenant_admin'],
      });
    } catch {
      // Thrown, so the revocations above roll back with the invitation.
      throw new NotSent();
    }
    return 'invited';
  };

  try {
    let found;
    try {
      found = await withTenantAt(worker, slug, invite);
    } catch (error) {
      if (!(error instanceof NotSent)) throw error;
      found = { result: 'not_sent' as const };
    }
    if (found === undefined) {
      output.err(`No active organisation has the slug ${slug}.`);
      return 1;
    }
    switch (found.result) {
      case 'has_admin':
        output.err(
          'This organisation already has an administrator, who can invite people under Settings, then Team.',
        );
        return 1;
      case 'not_sent':
        output.err(
          'The invitation could not be sent, and nothing was changed. Check the mail settings, then try again.',
        );
        return 1;
      case 'invited':
        if (revoked > 0) {
          output.out(
            `Revoked ${String(revoked)} earlier ${revoked === 1 ? 'invitation' : 'invitations'} that had not been accepted.`,
          );
        }
        output.out(`Invited a first administrator to ${slug} by email.`);
        return 0;
    }
  } finally {
    await worker.destroy();
  }
}

class NotSent extends Error {}
