// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { OutboundError } from '../outbound/errors.ts';
import { failureOf, postWebhook } from './connect-post.ts';

const failed = (cause: unknown) => new TypeError('fetch failed', { cause });
const coded = (code: string) => Object.assign(new Error('synthetic'), { code });

describe('failureOf', () => {
  it.each([
    ['a refused address', failed(new OutboundError('address_refused')), 'address_refused'],
    ['a host that does not resolve', failed(new OutboundError('unresolvable')), 'address_refused'],
    ['a dispatcher timeout', failed(new OutboundError('timeout')), 'timeout'],
    [
      'a response the dispatcher refuses',
      failed(new OutboundError('body_too_large')),
      'connection_failed',
    ],
    ['the request running out of time', new DOMException('late', 'TimeoutError'), 'timeout'],
    ['a connect timeout', failed(coded('UND_ERR_CONNECT_TIMEOUT')), 'timeout'],
    ['an expired certificate', failed(coded('CERT_HAS_EXPIRED')), 'tls_failed'],
    [
      'a self-signed certificate',
      failed(failed(coded('DEPTH_ZERO_SELF_SIGNED_CERT'))),
      'tls_failed',
    ],
    ['a refused connection', failed(coded('ECONNREFUSED')), 'connection_failed'],
    ['something that is not an error', 'synthetic', 'connection_failed'],
  ])('reads %s', (_, error, code) => {
    expect(failureOf(error)).toBe(code);
  });
});

describe('postWebhook', () => {
  const request = {
    url: 'https://hooks.example.org/in',
    headers: { 'webhook-id': 'x' },
    body: '{}',
  };

  it('posts once, follows no redirect and keeps only the status', async () => {
    const calls: [string, RequestInit][] = [];
    const fetcher = ((url: string, init: RequestInit) => {
      calls.push([url, init]);
      return Promise.resolve(new Response('a body nobody reads', { status: 302 }));
    }) as typeof fetch;
    const result = await postWebhook(fetcher, request, 1000);
    expect(result).toMatchObject({ status: 302, failure: null });
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toMatchObject({ method: 'POST', redirect: 'manual', body: '{}' });
  });

  it('answers with a code when the request fails', async () => {
    const fetcher = (() => Promise.reject(failed(coded('ECONNRESET')))) as typeof fetch;
    expect(await postWebhook(fetcher, request, 1000)).toMatchObject({
      status: null,
      failure: 'connection_failed',
    });
  });
});
