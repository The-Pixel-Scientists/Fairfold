// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The tenant context (ADR 0003, "Tenant context and queries"). Every tenant
// policy compares a row's tenant_id with app.current_tenant_id(), which reads
// the setting app.tenant_id. withTenant() is the one place that sets it, for
// one transaction at a time, and the one place that sets app.membership_id,
// the member whose reach restricted records' policies check (ADR 0037).
// nameSessionToken() sets app.session_token_hash, the signed-in session
// app.session_actor() proves an approver by (ADR 0038). nameApiClient() sets
// app.api_client_id, which a changed value's history names (ADR 0066), and
// markPartyImport() app.party_import, by which it tells an import's changes.

import { sql, type Kysely, type Transaction } from 'kysely';

import { internalsOf, kyselyOn } from './database.ts';

declare const trusted: unique symbol;

/**
 * A tenant id from a trusted source: the active tenant of a verified
 * session, the tenant of a job that the database checked when it was sent,
 * an entry from the app.tenant_ids() fan-out, or the tenant an API client's
 * secret or token names (ADR 0055), which opens a transaction only to look
 * that credential's own hash up there, or the tenant whose logging address
 * crm.receive_logged_email() found for the mail relay (ADR 0062). Never a
 * bare uuid from a request body, a URL or a caller's argument.
 */
export type TenantId = string & { readonly [trusted]: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function uuid(value: string, what: string): string {
  if (!UUID.test(value)) throw new Error(`${what} must be a uuid in lower case.`);
  return value;
}

/**
 * Mark a tenant id as coming from a trusted source. Only the code that reads
 * one of the sources above may call this, so the package's entry point does
 * not export it.
 */
export function trustedTenantId(value: string): TenantId {
  return uuid(value, 'A tenant id') as TenantId;
}

/**
 * Whose membership a transaction acts as (ADR 0037): the account of a
 * verified session, or the member who asked for a job request. Like a
 * TenantId, only the code that reads one of these may make one, so the
 * package's entry point does not export the makers. withTenant() looks the
 * membership up itself, never taking a membership id from a caller.
 */
export type MemberSource = { readonly [trusted]: true } & (
  | { readonly kind: 'session'; readonly userId: string }
  | { readonly kind: 'job_request'; readonly jobRequestId: string }
);

/** The account of a session that auth.session_context() returned. */
export function trustedSessionUser(userId: string): MemberSource {
  return { kind: 'session', userId: uuid(userId, 'A user id') } as MemberSource;
}

/** A job request that the job's payload names, checked by withTenant() in the job's tenant. */
export function trustedJobRequest(jobRequestId: string): MemberSource {
  return {
    kind: 'job_request',
    jobRequestId: uuid(jobRequestId, 'A job request id'),
  } as MemberSource;
}

/**
 * withTenant() found a tenant or member already set on a pooled connection:
 * something set it for the whole session outside withTenant(). withTenant()
 * reports it through the client's `log` as a security event before throwing
 * it.
 */
export class TenantLeakError extends Error {
  override name = 'TenantLeakError';

  constructor() {
    super('The database connection already has a tenant or member set. Refusing to use it.');
  }
}

/**
 * Run `work` in a transaction whose tenant is `tenant`, and return its
 * result. The transaction commits if `work` resolves and rolls back if it
 * throws.
 *
 * - With `member`, it then reads that account's or job requester's
 *   membership in the tenant, under row-level security, and sets it as the
 *   member only if it is active. `work` gets the membership id it set, or
 *   null. With no active membership, as with no `member`, the transaction
 *   reaches no restricted record.
 * - Both settings are transaction-local (`set_config(..., true)`), so they
 *   end with the transaction.
 * - If the connection already has a tenant or member, it logs and throws
 *   TenantLeakError, and runs nothing.
 * - Afterwards it runs DISCARD ALL, which clears every setting, cursor
 *   (WITH HOLD ones outlive a transaction), LISTEN, session advisory lock,
 *   prepared statement and temporary table. Only then does the connection
 *   go back to the pool. If that fails, the connection is closed instead,
 *   and the transaction's outcome stands: the result of `work`, or the
 *   error the transaction ended with. That is the error from `work`, unless
 *   COMMIT or ROLLBACK failed too, in which case it is that failure. The
 *   reset error is added as its `cause` where it has none and can take one.
 *
 * `db` must come from createDatabase(), so a transaction cannot nest. Inside
 * `work`, run every query through `trx`. A query through `db` would run on
 * another connection, outside this transaction and with no tenant.
 */
export async function withTenant<DB, T>(
  db: Kysely<DB>,
  tenant: TenantId,
  work: (trx: Transaction<DB>, membershipId: string | null) => Promise<T>,
  member?: MemberSource,
): Promise<T> {
  const { pool, log } = internalsOf(db);
  const client = await pool.connect();

  let outcome: { failed: false; value: T } | { failed: true; error: unknown };
  try {
    const value = await kyselyOn<DB>(client)
      .transaction()
      .execute(async (trx) => {
        const { rows } = await sql<{ tenant: string | null; member: string | null }>`
          SELECT pg_catalog.current_setting('app.tenant_id', true) AS tenant,
                 pg_catalog.current_setting('app.membership_id', true) AS member
        `.execute(trx);
        if (rows[0]?.tenant || rows[0]?.member) {
          const leak = new TenantLeakError();
          log('A tenant or member was already set on a pooled database connection.', leak);
          throw leak;
        }
        await sql`SELECT pg_catalog.set_config('app.tenant_id', ${tenant}, true)`.execute(trx);
        const membershipId = member === undefined ? null : await activeMembership(trx, member);
        if (membershipId !== null) {
          await sql`SELECT pg_catalog.set_config('app.membership_id', ${membershipId}, true)`.execute(
            trx,
          );
        }
        return await work(trx, membershipId);
      });
    outcome = { failed: false, value };
  } catch (error) {
    outcome = { failed: true, error };
  }

  let resetFailed = false;
  try {
    await client.query('DISCARD ALL');
  } catch (resetError) {
    resetFailed = true;
    const reported = resetError instanceof Error ? resetError : new Error('DISCARD ALL failed.');
    log(
      'A database connection could not be reset after a transaction, so it was closed.',
      reported,
    );
    if (outcome.failed) addCause(outcome.error, reported);
  } finally {
    // true closes the connection: one that could not be reset is never reused.
    client.release(resetFailed);
  }

  if (outcome.failed) throw outcome.error;
  return outcome.value;
}

/**
 * The active membership in the transaction's tenant that `member` names, or
 * null. Row-level security limits it to the tenant too.
 */
async function activeMembership<DB>(
  trx: Transaction<DB>,
  member: MemberSource,
): Promise<string | null> {
  const { rows } = await (
    member.kind === 'session'
      ? sql<{ id: string }>`
          SELECT m.id FROM app.membership m
           WHERE m.tenant_id = app.current_tenant_id() AND m.user_id = ${member.userId}
             AND m.status = 'active'`
      : sql<{ id: string }>`
          SELECT m.id FROM app.job_request r
            JOIN app.membership m ON m.tenant_id = r.tenant_id AND m.id = r.requested_by
           WHERE r.tenant_id = app.current_tenant_id() AND r.id = ${member.jobRequestId}
             AND m.status = 'active'`
  ).execute(trx);
  return rows[0]?.id ?? null;
}

/** Add `cause` to `error` if it has none. A frozen error is left as it is. */
function addCause(error: unknown, cause: Error): void {
  try {
    if (error instanceof Error && error.cause === undefined) error.cause = cause;
  } catch {
    // The error is frozen or otherwise refuses the property.
  }
}

/**
 * Names the caller's verified session to the database for the rest of the
 * transaction, as the hex SHA-256 of its token, so app.session_actor() can
 * prove which member acts (ADR 0038). The setting is transaction-local.
 * Pass only the hash of the request's own session, which the auth module has
 * verified: never a value from a body, a URL or a header.
 */
export async function nameSessionToken<DB>(
  trx: Transaction<DB>,
  tokenHashHex: string,
): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(tokenHashHex))
    throw new Error('A session token hash is 64 hex digits.');
  await sql`SELECT pg_catalog.set_config('app.session_token_hash', ${tokenHashHex}, true)`.execute(
    trx,
  );
}

/**
 * Name the API client the transaction runs for, for the rest of the
 * transaction (ADR 0066). A row that says which program changed it takes
 * the id from here by its column's default, so no handler passes it and no
 * request can. It gives the client nothing: what a client may do is the
 * policy's to check, before this is called with the id from its verified
 * token.
 */
export async function nameApiClient<DB>(trx: Transaction<DB>, clientId: string): Promise<void> {
  await sql`SELECT pg_catalog.set_config('app.api_client_id', ${uuid(clientId, 'An API client id')}, true)`.execute(
    trx,
  );
}

/**
 * Says that the changes this transaction makes from here on are an import's,
 * or no longer. A row of party's value history takes it from here by its
 * column's default (migration 0644), so no handler can claim it for a row.
 */
export async function markPartyImport<DB>(trx: Transaction<DB>, on: boolean): Promise<void> {
  await sql`SELECT pg_catalog.set_config('app.party_import', ${on ? 'on' : ''}, true)`.execute(trx);
}

/**
 * The tenant withTenant() set for this transaction, for code that is given
 * the transaction alone.
 */
export async function currentTenant<DB>(trx: Transaction<DB>): Promise<TenantId> {
  const { rows } = await sql<{ tenant: string | null }>`
    SELECT app.current_tenant_id() AS tenant
  `.execute(trx);
  return trustedTenantId(rows[0]?.tenant ?? '');
}

/**
 * Lets this transaction, and no other, sit idle for up to `millis` before the
 * database ends it: for work that waits on another service, such as the scan
 * of a large file (ADR 0065), with no query in between.
 */
export async function allowLongWaits<DB>(trx: Transaction<DB>, millis: number): Promise<void> {
  if (!Number.isSafeInteger(millis) || millis <= 0)
    throw new Error('A longest wait is a whole number of milliseconds above 0.');
  await sql`SELECT pg_catalog.set_config('idle_in_transaction_session_timeout', ${String(millis)}, true)`.execute(
    trx,
  );
}
