// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending the demo's rows many at a time. Its parts insert one row after
// another, some 15,000 of them, and a small server spends longer answering
// each statement than writing its row. So a row is held, with an id made
// here, and goes with the others of its table before the next statement that
// is not an insert. Rows of one table keep their order, since some tables
// number them, and a table's rows go before those of a table whose first row
// came later.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';

type Row = Readonly<Record<string, unknown>>;

/** Rows held at most: at 30 columns each, still inside PostgreSQL's 65,535 parameters. */
const MOST = 1_000;

export interface HeldInserts {
  /** The client given, sending what is held before each statement. */
  readonly client: pg.ClientBase;
  /** Hold one row, and answer its id. */
  readonly insert: (table: string, row: Row) => Promise<string>;
}

/** One statement for `rows`, in order. A column that a row leaves out gets its default. */
async function sendRows(client: pg.ClientBase, table: string, rows: readonly Row[]): Promise<void> {
  const quote = (name: string) => client.escapeIdentifier(name);
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const values: unknown[] = [];
  const tuples = rows.map((row) => {
    const cells = columns.map((column) =>
      column in row ? `$${String(values.push(row[column]))}` : 'DEFAULT',
    );
    return `(${cells.join(', ')})`;
  });
  await client.query(
    `INSERT INTO ${table.split('.').map(quote).join('.')} (${columns.map(quote).join(', ')})
     VALUES ${tuples.join(', ')}`,
    values,
  );
}

export function holdInserts(client: pg.ClientBase): HeldInserts {
  /** Rows by table, in the order each table's first row came. */
  let held = new Map<string, Row[]>();
  /** Where in that order each held id's row goes. */
  let places = new Map<string, number>();

  const send = async (): Promise<void> => {
    const tables = [...held];
    held = new Map();
    places = new Map();
    for (const [table, rows] of tables) await sendRows(client, table, rows);
  };

  const insert = async (table: string, given: Row): Promise<string> => {
    const id = typeof given['id'] === 'string' ? given['id'] : randomUUID();
    const place = held.has(table) ? [...held.keys()].indexOf(table) : held.size;
    // A row that names one going after it waits for that one to be sent first.
    const late = Object.values(given).some(
      (value) => typeof value === 'string' && (places.get(value) ?? -1) > place,
    );
    if (late || places.size >= MOST) {
      await send();
      return insert(table, given);
    }
    const rows = held.get(table) ?? [];
    rows.push({ ...given, id });
    held.set(table, rows);
    // An organisation's id is its party's too, so the later of the two counts.
    places.set(id, Math.max(places.get(id) ?? 0, place));
    return id;
  };

  const query = client.query.bind(client) as (...args: unknown[]) => unknown;
  const sending = Object.create(client) as pg.ClientBase;
  Object.assign(sending, {
    query: async (...args: unknown[]): Promise<unknown> => {
      await send();
      return query(...args);
    },
  });
  return { client: sending, insert };
}
