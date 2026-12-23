// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One webhook request (ADR 0010, ADR 0044): a POST through the outbound
// dispatcher, which refuses any address that is not on the public internet
// at the moment it connects. A redirect is never followed, and the answer's
// body is never read. What went wrong becomes one of four codes; nothing of
// the address, the answer or the error's own words is kept.

import type { PostFailure, PostResult } from '@pixel-scientists/connect/server';

import { OutboundError } from '../outbound/errors.ts';

/** How deep a failure's causes are read: fetch wraps the dispatcher's error once or twice. */
const MAX_CAUSES = 5;

const TLS = /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/;

/** The code for a request that got no answer. */
export function failureOf(error: unknown): PostFailure {
  let cause = error;
  for (let depth = 0; depth < MAX_CAUSES && cause instanceof Error; depth++) {
    if (cause instanceof OutboundError) {
      if (cause.code === 'timeout') return 'timeout';
      return cause.code === 'address_refused' ||
        cause.code === 'host_not_allowed' ||
        cause.code === 'unresolvable' ||
        cause.code === 'scheme_refused'
        ? 'address_refused'
        : 'connection_failed';
    }
    if (cause.name === 'TimeoutError' || cause.name === 'AbortError') return 'timeout';
    const code: unknown = (cause as { code?: unknown }).code;
    if (typeof code === 'string') {
      if (code.startsWith('UND_ERR_') && code.endsWith('_TIMEOUT')) return 'timeout';
      if (TLS.test(code)) return 'tls_failed';
    }
    cause = cause.cause;
  }
  return 'connection_failed';
}

export async function postWebhook(
  fetcher: typeof fetch,
  request: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
  },
  timeoutMs: number,
): Promise<PostResult> {
  const started = performance.now();
  try {
    const response = await fetcher(request.url, {
      method: 'POST',
      headers: request.headers,
      body: request.body,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    // The status is all that is kept of an answer.
    await response.body?.cancel().catch(() => undefined);
    return { status: response.status, failure: null, durationMs: performance.now() - started };
  } catch (error) {
    return { status: null, failure: failureOf(error), durationMs: performance.now() - started };
  }
}
