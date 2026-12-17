// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Operator commands run as app_operator (ADR 0009; Aaron, 29 October 2026).
// app_worker is a member with SET but not INHERIT, so it holds the
// operator's rights only after SET LOCAL ROLE, which ends with the
// transaction. Run every operator write through these, inside a tenant's
// transaction from withTenant().

import { sql, type Kysely, type Transaction } from 'kysely';

import { withTenant, type TenantId } from './tenant-context.ts';

/** `work`, run as app_operator in the transaction it is given. */
export function asOperator<DB, T>(
  work: (trx: Transaction<DB>) => Promise<T>,
): (trx: Transaction<DB>) => Promise<T> {
  return async (trx) => {
    await sql`SET LOCAL ROLE app_operator`.execute(trx);
    return work(trx);
  };
}

/** Run `work` as app_operator in a transaction whose tenant is `tenant`. */
export function withOperator<DB, T>(
  db: Kysely<DB>,
  tenant: TenantId,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return withTenant(db, tenant, asOperator(work));
}

/** `work` as one of app_worker's SET-only roles; app_worker comes back when it ends, worked or not. */
async function asSetRole<DB, T>(
  role: 'app_warehouse' | 'app_mail_log',
  trx: Transaction<DB>,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  // Each role written out whole: identifiers in SQL are literals here (ADR 0003).
  const setRole =
    role === 'app_warehouse' ? sql`SET LOCAL ROLE app_warehouse` : sql`SET LOCAL ROLE app_mail_log`;
  await setRole.execute(trx);
  let result: T;
  try {
    result = await work(trx);
  } catch (error) {
    // A failed statement aborts the transaction, which then refuses RESET
    // ROLE too; the rollback ends the role anyway, so the first error stands.
    await sql`RESET ROLE`.execute(trx).catch(() => undefined);
    throw error;
  }
  await sql`RESET ROLE`.execute(trx);
  return result;
}

/**
 * `work`, run as app_warehouse (ADR 0061), the role the scheduled warehouse
 * feed reads the shared model's source tables as. The worker's own role
 * comes back when `work` ends, whether or not it worked, so what follows in
 * the transaction runs with app_worker's narrower rights.
 */
export function asWarehouseReader<DB, T>(
  trx: Transaction<DB>,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return asSetRole('app_warehouse', trx, work);
}

/**
 * `work`, run as app_mail_log (ADR 0062), the role the job that logs emails
 * against records runs as: it matches people and grants and stores the
 * email's attachments as uploads are stored. app_worker comes back after.
 */
export function asMailLogger<DB, T>(
  trx: Transaction<DB>,
  work: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return asSetRole('app_mail_log', trx, work);
}
