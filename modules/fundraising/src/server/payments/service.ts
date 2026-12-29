// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Fairfold asks of a payment service (ADR 0103). Each service has a
// client that answers this and nothing else. A client only reads: there is
// no request here that takes, moves or refunds money.

import type { PaymentKind, PaymentProblem } from '../../contracts/index.ts';

/**
 * `busy` is an answer to wait for, and `gone` one to do without. Neither
 * stops a connection. `too_much` is an answer to ask for less of.
 */
export type ServiceProblem = PaymentProblem | 'busy' | 'gone' | 'too_much';

/**
 * The service said no, or could not be asked. `stops` says nothing else
 * will get through until somebody puts the connection right.
 */
export class ServiceFailure extends Error {
  readonly problem: ServiceProblem;
  readonly then: 'stops' | 'later';
  readonly waitSeconds: number;

  constructor(problem: ServiceProblem, then: 'stops' | 'later', waitSeconds = 0) {
    super(`The payment service answered ${problem}.`);
    this.name = 'ServiceFailure';
    this.problem = problem;
    this.then = then;
    this.waitSeconds = waitSeconds;
  }
}

/** One thing the service says happened to the money. */
export interface ServiceEntry {
  readonly externalId: string;
  readonly kind: PaymentKind;
  /** The payment it is, or is about. */
  readonly paymentRef: string | null;
  /** What the service calls whoever paid, or the mandate they pay under. */
  readonly payerRef: string | null;
  readonly takenAt: Date;
  /** Before the fee. Below zero for money that went out. */
  readonly amountMinor: number;
  readonly feeMinor: number;
  readonly currency: string;
  readonly payerName: string;
  readonly payerEmail: string;
  readonly detail: string;
}

export interface ServicePayout {
  readonly externalId: string;
  readonly madeAt: Date;
  /** `YYYY-MM-DD`; null where the service only says when it was sent. */
  readonly arrivesOn: string | null;
  readonly amountMinor: number;
  readonly currency: string;
  readonly reference: string;
  readonly status: 'coming' | 'arrived' | 'failed';
}

/** What a payout is made of. */
export interface PayoutContents {
  /** Every entry in it, by the service's own ids. */
  readonly ids: readonly string[];
  /** Those Fairfold has not read before. */
  readonly entries: readonly ServiceEntry[];
  /** Whether there is more in it, to ask for in another job. */
  readonly more?: boolean;
}

/** What one question to a service came to. */
export interface ServiceRead {
  readonly entries: readonly ServiceEntry[];
  readonly payouts: readonly ServicePayout[];
  /** Where it stopped, if that was before the end of what was asked for. */
  readonly reached?: Date;
  /** When the oldest payment still to clear was sent, where the service has one. */
  readonly pendingSince?: Date;
}

/** Which of these entries Fairfold has not read before. */
export type Missing = (externalIds: readonly string[]) => Promise<ReadonlySet<string>>;

export interface ServiceClient {
  /** How far back to look again, for what the service adds or finishes late. */
  readonly overlapDays: number;
  /** What happened from one moment up to another. */
  read(from: Date, to: Date, missing: Missing): Promise<ServiceRead>;
  /** Payouts that reach the bank from this day on. */
  payouts(since: string): Promise<readonly ServicePayout[]>;
  /**
   * What is in a payout. `not_said` where the service never says, so what
   * came in before it is taken to be in it. Null where it cannot say yet.
   */
  contents(payoutId: string, missing: Missing): Promise<PayoutContents | 'not_said' | null>;
}

export interface ServiceKey {
  readonly accountName: string;
  readonly secret: string;
  readonly practice: boolean;
}

export interface ServiceOptions {
  readonly key: ServiceKey;
  /** The outbound dispatcher's fetch. */
  readonly fetch: typeof fetch;
}

const TIMEOUT_MS = 30_000;
/** How long to wait where the service says to and not for how long. */
const WAIT_SECONDS = 60;

/** A schema for an answer, as much of one as is needed here. */
export interface Answer<T> {
  safeParse(
    value: unknown,
  ): { readonly success: true; readonly data: T } | { readonly success: false };
}

/** The outbound dispatcher stops reading an answer at its largest size, and says so. */
const isTooLarge = (error: unknown): boolean =>
  error instanceof Error &&
  ((error as { code?: unknown }).code === 'body_too_large' || isTooLarge(error.cause));

/** Asks for `most` rows a page, and for half as many each time the answer is too large to take. */
export async function halving<T>(most: number, ask: (size: number) => Promise<T>): Promise<T> {
  for (let size = most; ; size = Math.floor(size / 2)) {
    try {
      return await ask(size);
    } catch (error) {
      const less = error instanceof ServiceFailure && error.problem === 'too_much' && size > 1;
      if (!less) throw error;
    }
  }
}

/** Asks a service one thing and reads its answer, or says in one way why it could not. */
export async function askService<T>(
  send: typeof fetch,
  answer: Answer<T>,
  url: URL,
  init: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await send(url.href, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new ServiceFailure(isTooLarge(error) ? 'too_much' : 'unreachable', 'later');
  }
  if (response.status === 401) throw new ServiceFailure('key_refused', 'stops');
  if (response.status === 403) throw new ServiceFailure('not_allowed', 'stops');
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after'));
    throw new ServiceFailure(
      'busy',
      'later',
      Number.isFinite(seconds) && seconds > 0 ? seconds : WAIT_SECONDS,
    );
  }
  if (response.status === 404 || response.status === 410) throw new ServiceFailure('gone', 'later');
  if (response.status >= 500) throw new ServiceFailure('unreachable', 'later');
  const body: unknown = await response.json().catch((error: unknown) => {
    if (isTooLarge(error)) throw new ServiceFailure('too_much', 'later');
    return null;
  });
  const read = answer.safeParse(body);
  if (!response.ok || !read.success) throw new ServiceFailure('unreadable', 'later');
  return read.data;
}

const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9 ._:/#-]{0,99}$/;

/** A service's own id, in the shape the database keeps; null for any other. */
export const refOf = (value: string | null | undefined): string | null =>
  typeof value === 'string' && REFERENCE.test(value) ? value : null;

/** Somebody's words on one line, without what hides or reorders text, cut to a length. */
export const wordsOf = (value: string | null | undefined, most: number): string =>
  Array.from((value ?? '').replaceAll(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Zs}]+/gu, ' ').trim())
    .slice(0, most)
    .join('')
    .trim();

export const emailOf = (value: string | null | undefined): string => {
  const email = wordsOf(value, 254);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '';
};
