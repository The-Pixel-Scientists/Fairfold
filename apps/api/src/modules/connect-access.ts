// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an API client's request is recognised (ADR 0044, ADR 0055). A request
// that carries `Authorization: Bearer fct_...` is a client's and nothing
// else: its cookies are never read. The token names its tenant, so it is
// looked up by its SHA-256 hash in that tenant's own transaction, under
// row-level security. A token that is unknown, run out, or of a revoked
// client is a 401, the same for each.
//
// What comes back stands where a session does, marked as a client. The
// policy lets it reach console reads marked `outside` and nothing else, and
// the request limits count it per client as they count a member.

import type { Kysely } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/connect';
import { outsideCeilings, type OutsideCeiling } from '@pixel-scientists/domain/api';
import { clientGrantable, type Permission } from '@pixel-scientists/domain/platform';
import type { FastifyRequest } from 'fastify';

import { trustedTenantId } from '../../../../packages/db/src/tenant-context.ts';
import type { AuthModule, SessionRead } from '../context.ts';
import type { InTenant } from '../database.ts';
import { ApiError } from '../problems.ts';
import { credentialKinds, readCredential } from './connect-secrets.ts';

type ReadSession = AuthModule['readSession'];

const BEARER = `Bearer ${credentialKinds.token}`;

const refused = (): ApiError => new ApiError(401, undefined, { reason: 'bad_client_token' });

const isPermission = (name: string): name is Permission => clientGrantable(name as Permission);
const isCeiling = (value: string): value is OutsideCeiling =>
  (outsideCeilings as readonly string[]).includes(value);

/** The client a request's bearer token belongs to, as the session read; null when it carries none. */
export function clientReader(
  inTenant: InTenant,
  now: () => Date = () => new Date(),
): (request: FastifyRequest) => Promise<SessionRead | null> {
  return async (request) => {
    const header = request.headers.authorization;
    if (header === undefined || !header.startsWith(BEARER)) return null;
    const named = readCredential('token', header.slice('Bearer '.length));
    if (named === null) throw refused();

    const tenant = trustedTenantId(named.tenantId);
    // The transaction only looks the token's own hash up in the tenant it names.
    const found = await inTenant(tenant, (tx) =>
      (tx as unknown as Kysely<DB>)
        .selectFrom('connect.api_token as t')
        .innerJoin('connect.api_client as c', (join) =>
          join.onRef('c.tenant_id', '=', 't.tenant_id').onRef('c.id', '=', 't.client_id'),
        )
        .select(['c.id', 'c.permissions', 'c.ceiling', 'c.requests_per_minute'])
        .where('t.token_hash', '=', named.hash)
        .where('t.expires_at', '>', now())
        .where('c.revoked_at', 'is', null)
        .executeTakeFirst(),
    );
    if (found === undefined || !isCeiling(found.ceiling)) throw refused();

    return {
      app: 'console',
      session: {
        userId: found.id,
        app: 'console',
        tenant,
        mfa: 'complete',
        recentAuthAt: null,
        email: () => Promise.reject(new Error('An API client has no email address.')),
        client: {
          id: found.id,
          permissions: found.permissions.filter(isPermission),
          ceiling: found.ceiling,
          requestsPerMinute: found.requests_per_minute,
        },
      },
    };
  };
}

/** `read`, with a client's bearer token read first; without one, the session as before. */
export function withClients(
  readClient: ((request: FastifyRequest) => Promise<SessionRead | null>) | undefined,
  read: ReadSession,
): ReadSession {
  if (readClient === undefined) return read;
  return async (request) => (await readClient(request)) ?? read(request);
}
