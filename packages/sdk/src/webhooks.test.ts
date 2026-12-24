// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signatures here are made by node:crypto, apart from the code under test.
// The API's own signer is checked against this in
// apps/api/src/modules/connect-sdk.integration.test.ts.

import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { WebhookError } from './errors.ts';
import { readWebhook, type WebhookRequest } from './webhooks.ts';

const key = (fill: number) => Buffer.alloc(32, fill);
const secret = (fill: number) => `whsec_${key(fill).toString('base64')}`;
const ID = '01a00000-0000-7000-8000-0000000000e1';
const now = () => Math.floor(Date.now() / 1000);

const body = JSON.stringify({
  id: ID,
  type: 'grants.application_submitted.v1',
  sequence: 7,
  occurredAt: '2026-12-22T09:00:00.000Z',
  data: { applicationId: 'é' },
});

const signature = (fill: number, at: number, text = body) =>
  `v1,${createHmac('sha256', key(fill))
    .update(`${ID}.${String(at)}.${text}`)
    .digest('base64')}`;

const message = (over: Partial<WebhookRequest> = {}, at = now()): WebhookRequest => ({
  body,
  headers: {
    'webhook-id': ID,
    'webhook-timestamp': String(at),
    'webhook-signature': signature(1, at),
  },
  secrets: secret(1),
  ...over,
});

const faultOf = (request: WebhookRequest) =>
  readWebhook(request).then(
    () => 'none',
    (error: unknown) => (error instanceof WebhookError ? error.fault : error),
  );

const signedAs = (text: string, at = now()) => ({
  'webhook-id': ID,
  'webhook-timestamp': String(at),
  'webhook-signature': text,
});

describe('a message signed with the secret', () => {
  it('is read, from text or from bytes, whichever way the headers come', async () => {
    const { headers } = message();
    const upper = Object.fromEntries(
      Object.entries(headers).map(([name, value]) => [name.toUpperCase(), value as string]),
    );
    for (const request of [
      message(),
      message({ body: new TextEncoder().encode(body) }),
      message({ headers: new Headers(headers as Record<string, string>) }),
      message({ headers: upper }),
    ]) {
      expect(await readWebhook(request)).toEqual(JSON.parse(body));
    }
  });

  it('is read under either secret while one replaces the other', async () => {
    const secrets = [secret(2), secret(1)];
    expect(await faultOf(message({ secrets }))).toBe('none');
    const at = now();
    const both = signedAs(`${signature(3, at)} ${signature(2, at)}`, at);
    expect(await faultOf(message({ secrets, headers: both }))).toBe('none');
  });
});

describe('a message that is refused', () => {
  it('was signed with another secret, or changed on the way', async () => {
    expect(await faultOf(message({ secrets: secret(2) }))).toBe('signature');
    expect(await faultOf(message({ body: body.replace('7', '8') }))).toBe('signature');
    expect(await faultOf(message({ body: `${body} ` }))).toBe('signature');
  });

  it('names another id or time than the one that was signed', async () => {
    const at = now();
    const headers = signedAs(signature(1, at), at);
    expect(
      await faultOf(message({ headers: { ...headers, 'webhook-timestamp': String(at - 1) } })),
    ).toBe('signature');
    expect(await faultOf(message({ headers: { ...headers, 'webhook-id': 'other' } }))).toBe(
      'signature',
    );
  });

  it.each([
    ['too old', -302],
    ['too far ahead', 302],
  ])('is %s', async (_name, seconds) => {
    expect(await faultOf(message({}, now() + seconds))).toBe('time');
    expect(await faultOf(message({ tolerance: 400 }, now() + seconds))).toBe('none');
  });

  it.each(['webhook-id', 'webhook-timestamp', 'webhook-signature'])(
    'has no %s header',
    async (name) => {
      expect(
        await faultOf(
          message({ headers: { ...signedAs(signature(1, now())), [name]: undefined } }),
        ),
      ).toBe('headers');
    },
  );

  it.each(['soon', '-5', '1e9', ''])('gives its time as %j', async (time) => {
    const headers = { ...signedAs('v1,AAAA'), 'webhook-timestamp': time };
    expect(await faultOf(message({ headers }))).toBe('headers');
  });

  it.each(['v1,', 'v1,AAAA', 'v1,not base64', 'v1a,AAAA', 'nonsense', ' '])(
    'is signed %j',
    async (text) => {
      expect(await faultOf(message({ headers: signedAs(text) }))).toBe('signature');
    },
  );

  it('is signed, and is not a message', async () => {
    const at = now();
    for (const text of ['{', 'null', '[]', '{"id":"another"}']) {
      const headers = signedAs(signature(1, at, text), at);
      expect(await faultOf(message({ body: text, headers }))).toBe('body');
    }
  });
});

it.each([[[]], ['secret'], ['whsec_'], ['whsec_not base64'], [[secret(1), 'whsec_']]])(
  'does not start with %j for a secret',
  async (secrets) => {
    await expect(readWebhook(message({ secrets }))).rejects.toThrow(TypeError);
  },
);
