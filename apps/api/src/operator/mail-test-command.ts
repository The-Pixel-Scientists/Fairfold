// SPDX-License-Identifier: AGPL-3.0-or-later
//
// node apps/api/src/operator/mail-test.ts --to <address>: the operator sends
// one plain message through the configured mail relay, with the same
// settings and client the API and the invitation use, before inviting
// anyone (docs/self-hosting/install.md). It reads the operator's settings,
// so a setting the invitation would refuse is refused here too, and it
// prints only whether the relay took the message and, if not, the failure
// code: never the relay's own words, which can name hosts and accounts.
// With a mailing relay (TPS_SMTP_MAILING_HOST), it checks that one too.

import { parseArgs } from 'node:util';

import { messageForIssue, productName } from '@pixel-scientists/domain/platform';
import { inviteSchema } from '@pixel-scientists/domain/platform/team';

import { ConfigError, type SmtpSettings } from '../config.ts';
import { createSender, type Sender } from '../email/sender.ts';
import { createSmtpTransport } from '../email/transport.ts';
import { createLogger } from '../logger.ts';
import type { Output } from './command.ts';
import { loadOperatorSettings } from './settings.ts';

const USAGE = 'Usage: node apps/api/src/operator/mail-test.ts --to <address>';

/** Run the check. Returns 0 when the relay took the message. A `sender` replaces the relay. */
export async function runMailTest(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  output: Output,
  sender?: Sender,
): Promise<number> {
  let to: string | undefined;
  try {
    ({
      values: { to },
    } = parseArgs({ args: [...argv], options: { to: { type: 'string' } }, strict: true }));
  } catch {
    output.err(USAGE);
    return 2;
  }
  const address = inviteSchema.shape.email.safeParse(to);
  if (to === undefined || !address.success) {
    output.err(
      address.success || to === undefined
        ? USAGE
        : `To: ${address.error.issues.map(messageForIssue).join(' ')}`,
    );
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
  const { mailingRelay, ...smtp } = settings.smtp;
  const relays: { name: string; settings: SmtpSettings; variables: string }[] = [
    {
      name: 'mail relay',
      settings: smtp,
      variables: 'TPS_SMTP_HOST, TPS_SMTP_PORT, TPS_SMTP_TLS, the login and the sender address',
    },
  ];
  if (mailingRelay !== undefined) {
    relays.push({
      name: 'mailing relay',
      settings: {
        ...smtp,
        host: mailingRelay.host,
        ...(mailingRelay.auth === undefined ? {} : { auth: mailingRelay.auth }),
      },
      variables: 'TPS_SMTP_MAILING_HOST, its login and the sender address',
    });
  }
  let code = 0;
  for (const relay of relays) {
    const mail =
      sender ??
      createSender(
        relay.settings,
        createLogger({ level: 'silent' }),
        createSmtpTransport(relay.settings),
      );
    const result = await mail.send({
      to: address.data,
      subject: `${productName}: mail check`,
      text:
        `This message checks that ${productName} can send email through your ${relay.name}.\n\n` +
        'Invitations, sign-in links and decisions will reach people the same way. You need do nothing with it.\n',
    });
    if (result.sent) {
      output.out(
        `The ${relay.name} ${relay.settings.host} took the message for ${address.data}. Check it arrives.`,
      );
    } else {
      output.err(
        `The ${relay.name} ${relay.settings.host} did not take the message (${result.code}). Check ${relay.variables}.`,
      );
      code = 1;
    }
  }
  return code;
}
