// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A client for a PostgreSQL database outside Fairfold: the funder's own
// warehouse, which a warehouse feed writes to (ADR 0061). It is never one of
// Fairfold's roles or databases, and no Kysely client is made over it. The
// caller resolves and checks the host first (apps/api/src/outbound) and
// passes the checked address, with the host name for the certificate check.

import type { Socket } from 'node:net';
import { checkServerIdentity } from 'node:tls';

import pg from 'pg';

export interface OutsideDatabase {
  /** The address checked by the caller, which the client connects to and nothing else. */
  readonly address: string;
  /** A connection the caller has already opened to the server, used in place of `address`. */
  readonly socket?: Socket;
  /** The host name the certificate must be valid for; undefined for plain connections. */
  readonly serverName: string | undefined;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly tls: boolean;
  /** Milliseconds for connecting and for each statement. */
  readonly timeoutMillis: number;
}

export interface OutsideClient {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

/** The driver connects its stream itself. One that is open only says that it has. */
function alreadyOpen(socket: Socket): Socket {
  socket.connect = () => {
    process.nextTick(() => socket.emit('connect'));
    return socket;
  };
  return socket;
}

/** Connects with TLS checked against the host name, unless `tls` is off. */
export async function connectOutside(settings: OutsideDatabase): Promise<OutsideClient> {
  const { socket } = settings;
  const client = new pg.Client({
    ...(socket === undefined ? {} : { stream: () => alreadyOpen(socket) }),
    host: settings.address,
    port: settings.port,
    database: settings.database,
    user: settings.user,
    password: settings.password,
    ssl: settings.tls
      ? {
          rejectUnauthorized: true,
          minVersion: 'TLSv1.2',
          // The address is an IP the caller checked, so name the host for SNI and
          // check the certificate against the host name, never the address.
          ...(settings.serverName === undefined
            ? {}
            : {
                servername: settings.serverName,
                checkServerIdentity: (_: string, cert: Parameters<typeof checkServerIdentity>[1]) =>
                  checkServerIdentity(settings.serverName ?? '', cert),
              }),
        }
      : false,
    connectionTimeoutMillis: settings.timeoutMillis,
    query_timeout: settings.timeoutMillis,
    statement_timeout: settings.timeoutMillis,
    application_name: 'fairfold-warehouse-feed',
  });
  await client.connect();
  return {
    query: async (text, values) => {
      const result = await client.query(text, values as unknown[] | undefined);
      return { rows: result.rows as Record<string, unknown>[] };
    },
    end: () => client.end(),
  };
}
