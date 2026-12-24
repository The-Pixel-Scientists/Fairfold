// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A savepoint in the caller's transaction, so one piece of work can be undone
// whole and its failure still recorded in the same commit (ADR 0027). Kysely's
// transaction has no savepoint of its own.

import { sql, type Transaction } from 'kysely';

/**
 * Run `work` and report whether it finished. If it throws, everything it
 * changed is rolled back and the error goes to `dropped`, or nowhere if the
 * caller has no use for it, since it could repeat a value; the transaction
 * stays usable. A broken connection still throws.
 *
 * Each call releases its savepoint, so calls nest: Postgres targets the most
 * recent savepoint of a name, and an inner one is gone before the outer one is
 * rolled back, so an outer rollback also undoes an inner attempt that finished.
 */
export async function attempt(
  trx: Transaction<unknown>,
  work: () => Promise<void>,
  dropped?: (error: unknown) => void,
): Promise<boolean> {
  await sql`SAVEPOINT attempt`.execute(trx);
  try {
    await work();
  } catch (error) {
    await sql`ROLLBACK TO SAVEPOINT attempt`.execute(trx);
    await sql`RELEASE SAVEPOINT attempt`.execute(trx);
    dropped?.(error);
    return false;
  }
  await sql`RELEASE SAVEPOINT attempt`.execute(trx);
  return true;
}
