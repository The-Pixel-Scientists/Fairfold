// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One GET of a published list (ADR 0031, ADR 0010): the sanctions list, or a
// charity register's file (../registries/register-download.ts). The `fetcher` is the
// client apps/api pins to the list's configured host: it checks addresses at
// connect time, speaks HTTPS only and follows at most 3 redirects, each to a
// configured host. This module makes no client of its own and reads no proxy
// settings. It adds the download's own limits, 160 MB and 5 minutes, and
// hashes the bytes it kept. Every outcome is a code; nothing from the
// request, the response or an error (which can carry the address) is kept,
// and the file itself is never stored.

import { readSetting, type Env } from '@pixel-scientists/db';

/**
 * The list was 50.6 MB on 11 December 2026 and only grows, so the cap leaves
 * it room for years. The whole file is held while it is read, so the
 * worker needs about three times this in memory at most.
 */
export const MAX_BODY_BYTES = 160 * 1024 * 1024;
export const TIMEOUT_MS = 5 * 60 * 1000;
export const LIST_URL = 'TPS_SANCTIONS_LIST_URL';

export type Downloaded =
  | { readonly ok: true; readonly body: string; readonly sha256: Buffer }
  | { readonly ok: false; readonly failure: 'list_unavailable' | 'list_refused' };

export type Fetcher = typeof fetch;

/**
 * The content types a list may come as: the FCDO's CSV, which some servers
 * label as plain text or bytes, or JSON. Anything else, a web page above
 * all, is refused before it is read.
 */
const LIST_TYPES =
  /^\s*(text\/csv|text\/plain|application\/(json|csv|octet-stream|vnd\.ms-excel))\b/i;

/** The address set as `name`, or undefined when this deployment has none. Anything but plain HTTPS stops start-up. */
export function readListUrl(env: Env, name: string = LIST_URL): URL | undefined {
  if (!env[name]) return undefined;
  let url: URL;
  try {
    url = new URL(readSetting(env, name));
  } catch {
    throw new Error(`${name} must be an https:// address.`);
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new Error(`${name} must be an https:// address with no user name.`);
  }
  return url;
}

interface Limits {
  readonly bytes: number;
  readonly ms: number;
}

/** The response's bytes when it is one of the `accepts` types, or why there are none. */
export async function readBytes(
  fetcher: Fetcher,
  url: URL,
  limits: Limits = { bytes: MAX_BODY_BYTES, ms: TIMEOUT_MS },
  accepts: { readonly header: string; readonly types: RegExp } = {
    header: 'text/csv, application/json;q=0.9',
    types: LIST_TYPES,
  },
): Promise<Buffer | 'list_unavailable' | 'list_refused'> {
  try {
    const response = await fetcher(url, {
      method: 'GET',
      headers: { Accept: accepts.header },
      signal: AbortSignal.timeout(limits.ms),
    });
    if (!response.ok) return 'list_unavailable';
    if (!accepts.types.test(response.headers.get('content-type') ?? '')) return 'list_refused';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > limits.bytes) return 'list_refused';
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch {
    return 'list_unavailable';
  }
}

export async function downloadList(
  fetcher: Fetcher,
  url: URL,
  limits?: Limits,
): Promise<Downloaded> {
  const bytes = await readBytes(fetcher, url, limits);
  if (typeof bytes === 'string') return { ok: false, failure: bytes };
  try {
    const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
    return { ok: true, body, sha256: Buffer.from(digest) };
  } catch {
    return { ok: false, failure: 'list_refused' };
  }
}
