// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the adapters for the accounts packages share (ADR 0073, ADR 0120):
// calling out and reading a failure the same way, and the shapes the
// database keeps.

import { currencyOf, minorDigitsOf } from '@pixel-scientists/domain/platform';

import { AccountsFailure, cutTo, plainDetail } from './package.ts';

const TIMEOUT_MS = 20_000;
/** How long to wait where a package says to and not for how long. */
const WAIT_SECONDS = 60;

/** An account's code as the database keeps it. */
export const CODE = /^[A-Za-z0-9 ._:/#-]{1,100}$/;
/** The package's own id for a category, an option or a record, as the database keeps it. */
export const ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Calls out, and says only that the package could not be reached where it could not. */
export async function ask(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new AccountsFailure('unreachable', 'later');
  }
}

/** The answer's JSON, or null where it is none. */
export async function bodyOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Throws where the package asks us to wait, or has failed itself. `waits` names the headers that say how long. */
export function checkBusy(response: Response, waits: readonly string[] = ['retry-after']): void {
  if (response.status === 429) {
    const seconds = waits
      .map((name) => Number(response.headers.get(name)))
      .find((value) => Number.isFinite(value) && value > 0);
    throw new AccountsFailure('busy', 'later', { waitSeconds: seconds ?? WAIT_SECONDS });
  }
  if (response.status >= 500) throw new AccountsFailure('package_failed', 'later');
}

/** A name with nothing hidden in it, as long as the database keeps. */
export const nameOf = (name: string, most = 200): string => cutTo(plainDetail(name) ?? '', most);

export function inChunks<T>(values: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    chunks.push(values.slice(start, start + size));
  }
  return chunks;
}

export const majorOf = (amountMinor: number, currency: string): number =>
  amountMinor / 10 ** minorDigitsOf(currencyOf(currency));

/** Basic credentials, as a token is asked for with. */
export const basic = (accountName: string, secret: string): string =>
  `Basic ${Buffer.from(`${accountName}:${secret}`).toString('base64')}`;
