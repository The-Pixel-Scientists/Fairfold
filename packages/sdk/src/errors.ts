// SPDX-License-Identifier: AGPL-3.0-or-later

/** Why the API refused a request, as it says it (RFC 9457). */
export interface Problem {
  readonly type?: string;
  readonly title?: string;
  readonly status?: number;
  /** What went wrong, in plain words. */
  readonly detail?: string;
  /** Quote this to whoever runs the Fairfold you are calling. */
  readonly requestId?: string;
  /** For a 400, each field that is wrong. */
  readonly errors?: readonly { readonly field: string; readonly message: string }[];
}

/** The API answered, and refused. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly problem: Problem;
  /** The seconds the API asked to be left alone for, where it said. */
  readonly retryAfter: number | undefined;

  constructor(route: string, status: number, problem: Problem, retryAfter?: number) {
    const reason = problem.detail ?? problem.title;
    super(`${route} was answered ${String(status)}${reason === undefined ? '' : `: ${reason}`}`);
    this.status = status;
    this.problem = problem;
    this.retryAfter = retryAfter;
  }
}

/** No answer came, after every retry. `cause` says what stopped the last one. */
export class ConnectionError extends Error {
  override readonly name = 'ConnectionError';

  constructor(route: string, cause: unknown) {
    super(`${route} was not answered`, { cause });
  }
}

export type WebhookFault =
  /** A header is missing or not in the right form. */
  | 'headers'
  /** The message is older, or further ahead of this clock, than is allowed. */
  | 'time'
  /** No signature was made with a secret given here. */
  | 'signature'
  /** The signature is right and the body is not a message this package knows how to read. */
  | 'body';

/** A webhook that must not be acted on. Answer it 400. */
export class WebhookError extends Error {
  override readonly name = 'WebhookError';
  readonly fault: WebhookFault;

  constructor(fault: WebhookFault, message: string) {
    super(message);
    this.fault = fault;
  }
}
