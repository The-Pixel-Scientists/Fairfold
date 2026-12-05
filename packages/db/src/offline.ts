// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A database handle for a process or test with no database: it compiles
// PostgreSQL, and any query it is asked to run fails with the given message.

import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type DatabaseConnection,
  type Transaction,
} from 'kysely';

export function offlineDatabase<DB = unknown>(message = 'There is no database.'): Kysely<DB> {
  const connection: DatabaseConnection = {
    executeQuery: () => Promise.reject(new Error(message)),
    streamQuery: () => {
      throw new Error(message);
    },
  };
  class Offline extends DummyDriver {
    override acquireConnection(): Promise<DatabaseConnection> {
      return Promise.resolve(connection);
    }
  }
  return new Kysely<DB>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new Offline(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
}

/** A transaction on {@link offlineDatabase}: it can be passed around, and any query in it fails. */
export function offlineTransaction<DB = unknown>(message?: string): Promise<Transaction<DB>> {
  return offlineDatabase<DB>(message).startTransaction().execute();
}
