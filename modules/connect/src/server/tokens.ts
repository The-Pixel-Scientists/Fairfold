// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The token route (ADR 0044, ADR 0055): an API client's id and secret for
// an access token that works for 15 minutes. It needs no session. The
// secret names its tenant, so the check runs in that tenant's own
// transaction, under row-level security, and reads no other tenant.
//
// An agent's two grants come through the same route and are answered by
// agent-grants.ts.
//
// Every refusal is the same 401: an unknown client, a wrong, revoked or
// run-out secret, a revoked client and a tenant with connect off cannot be
// told apart. The token is stored as its SHA-256 hash and never read back.

import type { ClientToken, ClientTokenBody } from '@pixel-scientists/domain/api';

import { TOKEN_SECONDS } from '../contracts/index.ts';
import type { GrantHandlers } from './agent-grants.ts';
import { connectDb, type Tx } from './context.ts';

export interface TokenDependencies {
  /** The tenant and hash a client secret names, or null if it is not in a secret's form. */
  readonly readClientSecret: (value: string) => {
    readonly tenantId: string;
    readonly hash: Buffer;
  } | null;
  /** A new access token for the tenant: its value, sent once, and the hash to keep. */
  readonly newToken: (tenantId: string) => { readonly value: string; readonly hash: Buffer };
  /** Runs `work` in one transaction for the tenant the secret names. */
  readonly inTenant: <T>(tenantId: string, work: (tx: Tx) => Promise<T>) => Promise<T>;
  /** The one refusal: 401, with nothing about why. */
  readonly refuse: () => Error;
  readonly now: () => Date;
  /** An agent's grants (ADR 0048): a member's code, and a refresh token. */
  readonly agents: Pick<GrantHandlers, 'exchangeCode' | 'refresh'>;
}

interface TokenInput {
  readonly body: ClientTokenBody;
}

export function tokenHandlers(deps: TokenDependencies) {
  async function issueClientToken({ input }: { input: TokenInput }): Promise<ClientToken> {
    const { body } = input;
    if (body.grant_type === 'authorization_code') return deps.agents.exchangeCode(body);
    if (body.grant_type === 'refresh_token') return deps.agents.refresh(body);
    const { client_id: clientId, client_secret: secret } = body;
    const named = deps.readClientSecret(secret);
    if (named === null) throw deps.refuse();

    const value = await deps.inTenant(named.tenantId, async (tx) => {
      const db = connectDb(tx);
      const now = deps.now();
      const found = await db
        .selectFrom('connect.api_client_secret as s')
        .innerJoin('connect.api_client as c', (join) =>
          join.onRef('c.tenant_id', '=', 's.tenant_id').onRef('c.id', '=', 's.client_id'),
        )
        .select(['c.id', 'c.tenant_id'])
        .where('s.secret_hash', '=', named.hash)
        .where('s.client_id', '=', clientId)
        .where('s.revoked_at', 'is', null)
        .where('s.expires_at', '>', now)
        .where('c.revoked_at', 'is', null)
        .executeTakeFirst();
      if (found === undefined) return null;
      const switched = await db
        .selectFrom('app.tenant_module')
        .select('enabled')
        .where('module', '=', 'connect')
        .executeTakeFirst();
      if (switched?.enabled !== true) return null;

      const token = deps.newToken(found.tenant_id);
      await db
        .insertInto('connect.api_token')
        .values({ tenant_id: found.tenant_id, client_id: found.id, token_hash: token.hash })
        .execute();
      await db
        .updateTable('connect.api_client')
        .set({ last_used_at: now })
        .where('id', '=', found.id)
        .execute();
      return token.value;
    });
    if (value === null) throw deps.refuse();
    return { access_token: value, token_type: 'Bearer', expires_in: TOKEN_SECONDS };
  }

  return { issueClientToken };
}
