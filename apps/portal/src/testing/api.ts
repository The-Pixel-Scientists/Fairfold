// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: sessions built from the contracts, and a stand-in for the
// API that answers `fetch` with canned replies. Not part of the app.

import { staleProblem } from '@pixel-scientists/domain/api';
import { sessionSchema } from '@pixel-scientists/domain/auth';
import type { Session } from '@pixel-scientists/domain/auth';
import { DEFAULT_FORMATS, permissionsFor } from '@pixel-scientists/domain/platform';
import type { ReadyModuleId, Role } from '@pixel-scientists/domain/platform';
import { vi } from 'vitest';

export const northfield = {
  id: '0b8f7c1e-7a3d-4c55-9a52-2f6f1a9d4e10',
  tenant: { slug: 'northfield', name: 'Northfield Foundation' },
} as const;

export const eastmere = {
  id: '5d1c2b9a-3e4f-4a6b-8c7d-9e0f1a2b3c4d',
  tenant: { slug: 'eastmere', name: 'Eastmere Trust' },
} as const;

interface SessionOptions {
  /** The funder the session is working for. Null is a signed-in person with no membership in the address. */
  active?: typeof northfield | typeof eastmere | null;
  email?: string;
  /** The tools switched on for the funder. Defaults to grants. */
  modules?: ReadyModuleId[];
  /** Whether the person has been let into the trustees' pages. */
  trustee?: boolean;
  /** Minutes until the session ends. */
  minutes?: number;
  /** `complete` once the applicant has an authenticator app; `verify` while sign-in waits for its code. */
  mfa?: 'not_required' | 'complete' | 'verify';
}

/** An applicant's session, checked against the contract so a fixture cannot drift from it. */
export function applicantSession(options: SessionOptions = {}): Session {
  const {
    active = northfield,
    email = 'ada@example.org',
    minutes = 60,
    modules = ['grants'],
    mfa = 'not_required',
    trustee = false,
  } = options;
  const roles: Role[] = trustee ? ['applicant', 'trustee'] : ['applicant'];
  const withRoles = (membership: typeof northfield | typeof eastmere) => ({
    ...membership,
    roles,
  });
  const user = { id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', email };
  const expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
  if (mfa === 'verify') {
    return sessionSchema.parse({
      user,
      expiresAt,
      app: 'portal',
      mfa,
      recentAuthUntil: null,
      activeMembership: null,
      memberships: [],
      permissions: [],
    });
  }
  return sessionSchema.parse({
    user,
    expiresAt,
    app: 'portal',
    mfa,
    recentAuthUntil: null,
    activeMembership: active === null ? null : withRoles(active),
    memberships: active === null ? [] : [withRoles(active)],
    permissions: active === null ? [] : permissionsFor(roles, 'portal'),
    modules: active === null ? [] : modules,
  });
}

/** What the code under test sent. */
export interface SentRequest {
  /** `POST /auth/sign-out`, without the `/api` prefix. */
  key: string;
  body: unknown;
}

export interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** The API's problem answer (RFC 9457), as the contracts describe it. */
export function problem(
  status: number,
  detail: string,
  errors?: { field: string; message: string }[],
): Reply {
  return {
    status,
    body: {
      type: 'about:blank',
      title: 'Problem',
      status,
      detail,
      requestId: 'req_test',
      ...(errors ? { errors } : {}),
    },
  };
}

export const signedOut = problem(401, 'You are not signed in.');

/** A reply, or a function that makes one, perhaps later: a promise holds the answer back until a test lets it go. */
type Handler = Reply | ((body: unknown) => Reply | Promise<Reply>);

export const FUNDER = 'GET /public/tenants/northfield';

/** The funder's public name and look, in the shape of the contract. */
export function funderReply(
  options: {
    name?: string;
    hasLogo?: boolean;
    preset?: string;
    formats?: string;
    portalCss?: boolean;
    open?: readonly string[];
    demo?: true;
  } = {},
): Reply {
  const {
    name = 'Northfield Foundation',
    hasLogo = false,
    preset = 'standard',
    formats = DEFAULT_FORMATS,
    portalCss = false,
    open = ['grants'],
    demo,
  } = options;
  return {
    status: 200,
    body: {
      name,
      theme: { brandColour: '#1f4bb8', preset, hasLogo },
      formats,
      portalCss,
      open,
      ...(demo === undefined ? {} : { demo }),
    },
  };
}

/**
 * Answers `fetch` for the keys given, such as `GET /auth/session`, and fails
 * the test on any other request, so nothing is sent that a test did not
 * expect. Every funder page reads the funder's name and look, so that read
 * is answered with the standard look unless a test gives its own answer, and
 * is listed in what was sent only then. Returns what was sent.
 */
export function stubApi(handlers: Record<string, Handler>): SentRequest[] {
  const sent: SentRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const key = `${init.method ?? 'GET'} ${url.replace(/^\/api/, '')}`;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      const handler = handlers[key] ?? (key === FUNDER ? funderReply() : undefined);
      if (handlers[key] !== undefined || key !== FUNDER) sent.push({ key, body });
      if (handler === undefined) return Promise.reject(new Error(`Unexpected request: ${key}`));
      return Promise.resolve(typeof handler === 'function' ? handler(body) : handler).then(
        (reply) =>
          new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
            status: reply.status,
            headers: { 'content-type': 'application/json', ...reply.headers },
          }),
      );
    }),
  );
  return sent;
}

/** A save refused because its record has changed since it was opened (ADR 0089). */
export const changedSince: Reply = {
  status: staleProblem.status,
  body: { ...staleProblem, requestId: 'req_test' },
};

/** The `Opened-At` each request for `key` named, oldest first, or null where it named none. */
export const openedAts = (key: string): (string | null)[] =>
  vi
    .mocked(fetch)
    .mock.calls.filter(
      ([url, init]) => `${init?.method ?? 'GET'} ${(url as string).replace(/^\/api/, '')}` === key,
    )
    .map(([, init]) => new Headers(init?.headers).get('opened-at'));
