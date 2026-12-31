// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Test helpers: sessions built from the contracts, and a stand-in for the
// API that answers `fetch` with canned replies. Not part of the app.

import { staleProblem } from '@pixel-scientists/domain/api';
import { sessionSchema } from '@pixel-scientists/domain/auth';
import type { Session } from '@pixel-scientists/domain/auth';
import { permissionsFor } from '@pixel-scientists/domain/platform';
import type { Role, ReadyModuleId } from '@pixel-scientists/domain/platform';
import { vi } from 'vitest';

import { RELEASE_PATH } from '../shell/release.ts';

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
  memberships?: readonly (typeof northfield | typeof eastmere)[];
  roles?: readonly Role[];
  mfa?: 'enrol' | 'verify' | 'complete';
  /** The tools switched on for the funder. Grants by default; ignored without an active funder. */
  modules?: readonly ReadyModuleId[];
  /** Minutes until the session ends. */
  minutes?: number;
}

/** A console session, checked against the contract so a fixture cannot drift from it. */
export function consoleSession(options: SessionOptions = {}): Session {
  const {
    active = northfield,
    memberships = [northfield],
    roles = ['programme_manager'],
    modules = ['grants'],
  } = options;
  const { mfa = 'complete', minutes = 30 } = options;
  const expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
  const user = { id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d', email: 'ada@example.org' };
  if (mfa !== 'complete') {
    return sessionSchema.parse({
      user,
      expiresAt,
      app: 'console',
      mfa,
      recentAuthUntil: null,
      activeMembership: null,
      memberships: [],
      permissions: [],
    });
  }
  const withRoles = (membership: typeof northfield | typeof eastmere) => ({
    ...membership,
    roles,
  });
  return sessionSchema.parse({
    user,
    expiresAt,
    app: 'console',
    mfa,
    recentAuthUntil: null,
    activeMembership: active === null ? null : withRoles(active),
    memberships: memberships.map(withRoles),
    permissions: active === null ? [] : permissionsFor(roles, 'console'),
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

/** Somebody else changed the record while this person had it open (ADR 0089). */
export const stale: Reply = {
  status: staleProblem.status,
  body: { ...staleProblem, requestId: 'req_test' },
};

export const signedOut = problem(401, 'You are not signed in.');

type Handler = Reply | ((body: unknown) => Reply);

/** The reads every page of a funder's console makes: its name and look, and its stylesheet and logo when they change. */
const PUBLIC_TENANT = /^GET \/public\/tenants\/([a-z0-9-]+)(\/theme\.css|\/logo)?$/;

/** A funder with the standard look and no logo, which is what a test about something else gets. */
function standardLook(slug: string): Reply {
  const name = [northfield, eastmere].find(({ tenant }) => tenant.slug === slug)?.tenant.name;
  return {
    status: 200,
    body: {
      name: name ?? slug,
      theme: { brandColour: '#1f4bb8', preset: 'standard', hasLogo: false },
    },
  };
}

/**
 * Answers `fetch` for the keys given, such as `GET /auth/session`, and fails
 * the test on any other request, so nothing is sent that a test did not
 * expect. The reads of the funder's name and look, which every page makes,
 * are answered with the standard look and left out of what was sent, unless
 * the test gives its own answer. Returns what was sent.
 */
export function stubApi(handlers: Record<string, Handler>): SentRequest[] {
  const sent: SentRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit) => {
      const key = `${init.method ?? 'GET'} ${url.replace(/^\/api/, '')}`;
      const body: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      const handler = handlers[key];
      const [, slug, asset] = PUBLIC_TENANT.exec(key) ?? [];
      if (handler === undefined && slug !== undefined) {
        return Promise.resolve(
          replyWith(asset === undefined ? standardLook(slug) : { status: 200 }),
        );
      }
      // The version in the footer is a file beside the app, not the API's, and a build that is no release has none.
      if (handler === undefined && url === RELEASE_PATH) {
        return Promise.resolve(replyWith({ status: 404 }));
      }
      sent.push({ key, body });
      if (handler === undefined) return Promise.reject(new Error(`Unexpected request: ${key}`));
      return Promise.resolve(replyWith(typeof handler === 'function' ? handler(body) : handler));
    }),
  );
  return sent;
}

function replyWith(reply: Reply): Response {
  return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'content-type': 'application/json', ...reply.headers },
  });
}
