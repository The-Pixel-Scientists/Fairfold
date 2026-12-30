// SPDX-License-Identifier: AGPL-3.0-or-later

import { apiBasePath } from '@pixel-scientists/domain/api';
import { confirmUnsubscribe } from '@pixel-scientists/party/contracts';
import fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import { captureLogs } from '../../test/support.ts';
import { createLogger } from '../logger.ts';
import {
  createSender,
  EMAIL_FAILURE_CODES,
  failureCode,
  isTestDomain,
  type EmailFailureCode,
  type MailMessage,
  type MailTransport,
} from './sender.ts';

const settings = { from: 'grants@example.org' };

function setup(deliver: MailTransport['deliver'] = () => Promise.resolve()) {
  const logs = captureLogs();
  const logger = createLogger({ level: 'info', destination: logs.stream });
  const transport = { deliver: vi.fn(deliver) };
  return { sender: createSender(settings, logger, transport), transport, logs };
}

const email = { to: 'ada@example.com', subject: 'Your sign-in link', text: 'Hello, Ada.' };

function clientError(code: string, command = 'RCPT TO'): Error {
  return Object.assign(new Error('550 5.1.1 <ada@example.com> User unknown, secret text'), {
    code,
    command,
  });
}

describe('test domains', () => {
  it('knows the names reserved for tests and examples', () => {
    for (const address of [
      'ada@applicants.hollinsea.example',
      'ada@EXAMPLE.ORG',
      'ada@mail.example.com',
      'ada@example.net.',
      'ada@funder.test',
      'ada@nowhere.invalid',
      'ada@host.localhost',
    ]) {
      expect(isTestDomain(address), address).toBe(true);
    }
    for (const address of [
      'ada@fairfold.org.uk',
      'ada@example.co.uk',
      'ada@notexample.com',
      'ada@tests.org',
    ]) {
      expect(isTestDomain(address), address).toBe(false);
    }
  });

  it('hands mail for a test domain to the mail server unless told to skip it', async () => {
    const logs = captureLogs();
    const logger = createLogger({ level: 'info', destination: logs.stream });
    const transport = { deliver: vi.fn(() => Promise.resolve()) };
    const keeping = createSender(settings, logger, transport);
    const skipping = createSender({ ...settings, skipTestDomains: true }, logger, transport);

    await expect(keeping.send(email)).resolves.toEqual({ sent: true });
    expect(transport.deliver).toHaveBeenCalledOnce();

    const to = 'ada@applicants.hollinsea.example';
    await expect(skipping.send({ ...email, to, requestId: 'req-9' })).resolves.toEqual({
      sent: true,
    });
    await expect(skipping.send({ ...email, to: 'ada@fairfold.org.uk' })).resolves.toEqual({
      sent: true,
    });
    expect(transport.deliver).toHaveBeenCalledTimes(2);
    expect(transport.deliver).toHaveBeenLastCalledWith(
      expect.objectContaining({ to: 'ada@fairfold.org.uk' }),
    );
    expect(logs.text()).toContain('req-9');
    expect(logs.text()).not.toContain(to);
  });

  it('still refuses a message that could not be sent anyway', async () => {
    const { transport } = setup();
    const logger = createLogger({ level: 'silent' });
    const skipping = createSender({ ...settings, skipTestDomains: true }, logger, transport);

    await expect(skipping.send({ ...email, to: 'ada@funder.test', subject: '' })).resolves.toEqual({
      sent: false,
      code: 'invalid_message',
    });
  });
});

describe('send', () => {
  it('sends plain text from the configured address', async () => {
    const { sender, transport } = setup();

    await expect(sender.send({ ...email, to: 'Ada@Example.com' })).resolves.toEqual({ sent: true });
    expect(transport.deliver).toHaveBeenCalledExactlyOnceWith({
      from: 'grants@example.org',
      to: 'Ada@Example.com',
      subject: 'Your sign-in link',
      text: 'Hello, Ada.',
      automatic: true,
    } satisfies MailMessage);
  });

  it('says an email is automatic, unless a person wrote it or it is a mailing (#838)', async () => {
    const { sender, transport } = setup();
    const id = '01941f29-7c00-7000-8000-000000000001';
    const unsubscribe = { origin: 'https://portal.example.org', token: 'A'.repeat(40) };

    await sender.send(email);
    await sender.send({ ...email, conversation: { id, automatic: true } });
    await sender.send({ ...email, conversation: { id, automatic: false } });
    await sender.send({ ...email, unsubscribe });
    expect(transport.deliver.mock.calls.map(([message]) => message.automatic)).toEqual([
      true,
      true,
      undefined,
      undefined,
    ]);
  });

  it('passes a subject and text in UTF-8 unchanged', async () => {
    const { sender, transport } = setup();

    await sender.send({ ...email, subject: 'Résultat: 100 £', text: 'Zoë ✓\nSecond line' });
    expect(transport.deliver).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Résultat: 100 £', text: 'Zoë ✓\nSecond line' }),
    );
  });

  it('keeps line feeds and tabs in the body', async () => {
    const { sender } = setup();

    await expect(sender.send({ ...email, text: 'One\n\tTwo\n' })).resolves.toEqual({ sent: true });
  });

  it.each([
    ['a line break in the subject', { subject: 'Hi\r\nBcc: spy@example.net' }],
    ['a bare line feed in the subject', { subject: 'Hi\nBcc: spy@example.net' }],
    ['a Unicode line separator in the subject', { subject: 'Hi Bcc: spy@example.net' }],
    ['a null in the subject', { subject: 'Hi\0' }],
    ['a line break in the address', { to: 'ada@example.com\r\nBcc: spy@example.net' }],
    ['a trailing line break in the address', { to: 'ada@example.com\n' }],
    ['a leading space in the address', { to: ' ada@example.com' }],
    ['two addresses', { to: 'ada@example.com, spy@example.net' }],
    ['a display name', { to: 'Ada <ada@example.com>' }],
    ['no address', { to: '' }],
    ['an address that is not one', { to: 'ada' }],
    ['an empty subject', { subject: '' }],
    ['a very long subject', { subject: 'x'.repeat(201) }],
    ['an empty body', { text: '' }],
    ['a very long body', { text: 'x'.repeat(100_001) }],
    ['a carriage return in the body', { text: 'a\r.\r\nMAIL FROM:<spy@example.net>' }],
    ['a bare carriage return in the body', { text: 'a\rb' }],
    ['a null in the body', { text: 'a\0b' }],
    ['a Unicode line separator in the body', { text: 'a\u2028b' }],
  ])('refuses %s before it connects', async (_name, change) => {
    const { sender, transport } = setup();

    await expect(sender.send({ ...email, ...change })).resolves.toEqual({
      sent: false,
      code: 'invalid_message',
    });
    expect(transport.deliver).not.toHaveBeenCalled();
  });

  it.each<[string, string, EmailFailureCode]>([
    ['a timeout', 'ETIMEDOUT', 'timeout'],
    ['a refused connection', 'ECONNECTION', 'connection_failed'],
    ['a dropped socket', 'ESOCKET', 'connection_failed'],
    ['a failed login', 'EAUTH', 'auth_failed'],
    ['a refused recipient', 'EENVELOPE', 'recipient_refused'],
    ['a refused message', 'EMESSAGE', 'rejected'],
    ['a TLS failure', 'ETLS', 'tls_failed'],
    ['a certificate that does not verify', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'tls_failed'],
    ['an unknown failure', 'EWHATEVER', 'failed'],
  ])('answers with a code for %s, and does not throw', async (_name, code, expected) => {
    const { sender } = setup(() => Promise.reject(clientError(code)));

    await expect(sender.send(email)).resolves.toEqual({ sent: false, code: expected });
  });

  it('answers with a code when the client throws something that is not an error', async () => {
    const { sender } = setup(() => Promise.reject(new Error('plain')));
    await expect(sender.send(email)).resolves.toEqual({ sent: false, code: 'failed' });
    expect(failureCode('text')).toBe('failed');
    expect(failureCode(null)).toBe('failed');
  });

  it('refuses a rejected sender address or message as rejected, not as a refused recipient', () => {
    expect(failureCode(clientError('EENVELOPE', 'MAIL FROM'))).toBe('rejected');
    expect(failureCode(clientError('EENVELOPE', 'DATA'))).toBe('rejected');
  });

  it('only ever answers with a code from the closed list', () => {
    for (const code of ['ETIMEDOUT', 'EAUTH', 'EENVELOPE', 'EMESSAGE', 'ETLS', 'ESOCKET', 'x']) {
      expect(EMAIL_FAILURE_CODES).toContain(failureCode(clientError(code)));
    }
  });

  it('logs the code and the request id, and nothing about the email or the error', async () => {
    const { sender, logs } = setup(() => Promise.reject(clientError('EENVELOPE')));

    await sender.send({ ...email, requestId: 'req-123' });
    await sender.send({ ...email, subject: 'Bad\nsubject', requestId: 'req-456' });

    expect(logs.lines()).toEqual([
      expect.objectContaining({ level: 'warn', code: 'recipient_refused', requestId: 'req-123' }),
      expect.objectContaining({ level: 'warn', code: 'invalid_message', requestId: 'req-456' }),
    ]);
    const text = logs.text();
    for (const secret of ['ada@example.com', 'sign-in link', 'Hello, Ada', 'User unknown', 'Bad']) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('one-click unsubscribe', () => {
  const token = 'A'.repeat(40);
  const unsubscribe = { origin: 'https://portal.example.org', token };

  it('passes one https link built from the origin and token to the transport', async () => {
    const { sender, transport } = setup();

    await expect(sender.send({ ...email, unsubscribe })).resolves.toEqual({ sent: true });
    expect(transport.deliver).toHaveBeenCalledWith(
      expect.objectContaining({
        unsubscribeUrl: `https://portal.example.org/api/public/unsubscribe?token=${token}`,
      }),
    );
  });

  it('points at the path the API registers for the one-click POST', async () => {
    const { sender, transport } = setup();
    await sender.send({ ...email, unsubscribe });
    const link = new URL(transport.deliver.mock.calls[0]?.[0].unsubscribeUrl ?? '');

    expect(link.pathname).toBe(`${apiBasePath}${confirmUnsubscribe.path}`);
    const app = fastify();
    await app.register(
      (scope, _options, done) => {
        scope.post(confirmUnsubscribe.path, () => ({ reached: true }));
        done();
      },
      { prefix: apiBasePath },
    );
    const response = await app.inject({ method: 'POST', url: `${link.pathname}${link.search}` });
    expect(response.json()).toEqual({ reached: true });
    await app.close();
  });

  it('takes http on a .localhost name, which is where pnpm dev serves the portal', async () => {
    const { sender, transport } = setup();
    const origin = 'http://portal.localhost:41232';

    await expect(sender.send({ ...email, unsubscribe: { origin, token } })).resolves.toEqual({
      sent: true,
    });
    expect(transport.deliver.mock.calls[0]?.[0].unsubscribeUrl).toBe(
      `${origin}/api/public/unsubscribe?token=${token}`,
    );
  });

  it('adds no link to a message without one', async () => {
    const { sender, transport } = setup();

    await sender.send(email);
    expect(transport.deliver.mock.calls[0]?.[0]).not.toHaveProperty('unsubscribeUrl');
  });

  it.each([
    ['a token with a line break', { origin: unsubscribe.origin, token: `${token}\r\nBcc: x@y.z` }],
    ['a token outside the character set', { origin: unsubscribe.origin, token: `${token}.` }],
    ['a short token', { origin: unsubscribe.origin, token: 'abc' }],
    ['an http origin', { origin: 'http://portal.example.org', token }],
    ['an http origin ending in localhost', { origin: 'http://notlocalhost', token }],
    ['an origin with a line break', { origin: 'https://portal.example.org\r\nBcc: x@y.z', token }],
    ['an origin with a tab', { origin: 'https://portal.\texample.org', token }],
    ['an origin with a path', { origin: 'https://portal.example.org/path', token }],
    ['an origin with a trailing slash', { origin: 'https://portal.example.org/', token }],
    ['an origin with credentials', { origin: 'https://user:pass@portal.example.org', token }],
    ['an origin that is not a URL', { origin: 'portal.example.org', token }],
  ])('refuses %s, and sends nothing', async (_name, value) => {
    const { sender, transport, logs } = setup();

    await expect(sender.send({ ...email, unsubscribe: value })).resolves.toEqual({
      sent: false,
      code: 'invalid_message',
    });
    expect(transport.deliver).not.toHaveBeenCalled();
    expect(logs.text()).not.toContain(token);
  });

  it('still refuses a line break in the subject of a marketing message', async () => {
    const { sender, transport } = setup();

    await expect(
      sender.send({ ...email, subject: 'Hi\r\nBcc: x@y.z', unsubscribe }),
    ).resolves.toEqual({ sent: false, code: 'invalid_message' });
    expect(transport.deliver).not.toHaveBeenCalled();
  });
});
