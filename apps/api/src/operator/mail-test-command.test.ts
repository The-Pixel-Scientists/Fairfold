// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { smtpTestSettings } from '../../test/support.ts';
import type { Email, Sender } from '../email/sender.ts';
import { runMailTest } from './mail-test-command.ts';

const env = {
  ...smtpTestSettings,
  TPS_DEV: '1',
  TPS_DB_HOST: '127.0.0.1',
  TPS_DB_PORT: '5432',
  TPS_DB_NAME: 'tps',
  TPS_DB_APP_WORKER_PASSWORD: 'a-worker-password-for-tests',
  TPS_CONSOLE_ORIGIN: 'https://console.example.org',
};

function sender(works: boolean) {
  const sent: Email[] = [];
  const mail: Sender = {
    send(email) {
      sent.push(email);
      return Promise.resolve(works ? { sent: true } : { sent: false, code: 'rejected' });
    },
  };
  return { sent, mail };
}

async function run(args: string[], works = true, settings: Record<string, string> = env) {
  const out: string[] = [];
  const err: string[] = [];
  const { sent, mail } = sender(works);
  const code = await runMailTest(
    args,
    settings,
    { out: (text) => out.push(text), err: (text) => err.push(text) },
    mail,
  );
  return { code, out, err, sent };
}

describe('the mail check', () => {
  it('sends one plain message to the address given', async () => {
    const result = await run(['--to', 'it@example.org']);
    expect(result.code).toBe(0);
    expect(result.sent).toHaveLength(1);
    expect(result.sent[0]).toMatchObject({ to: 'it@example.org' });
    expect(result.sent[0]?.subject).toMatch(/mail check$/);
    expect(result.out.join('\n')).toContain('took the message for it@example.org');
  });

  it('checks the mailing relay as well when there is one', async () => {
    const result = await run(['--to', 'it@example.org'], true, {
      ...env,
      TPS_SMTP_MAILING_HOST: '127.0.0.2',
    });
    expect(result.code).toBe(0);
    expect(result.sent).toHaveLength(2);
    expect(result.out.join('\n')).toContain('The mailing relay 127.0.0.2 took the message');
  });

  it('says the relay refused, with the code alone', async () => {
    const result = await run(['--to', 'it@example.org'], false);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('did not take the message (rejected)');
  });

  it('refuses a missing or bad address before sending', async () => {
    for (const args of [[], ['--to', 'not an address'], ['--cc', 'it@example.org']]) {
      const result = await run(args);
      expect(result.code).toBe(2);
      expect(result.sent).toHaveLength(0);
    }
  });

  it('names a missing mail setting and sends nothing', async () => {
    const settings: Record<string, string> = { ...env };
    delete settings['TPS_SMTP_HOST'];
    const result = await run(['--to', 'it@example.org'], true, settings);
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('TPS_SMTP_HOST');
    expect(result.sent).toHaveLength(0);
  });
});
