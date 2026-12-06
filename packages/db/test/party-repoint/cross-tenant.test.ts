// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A merge's re-point stays in its tenant (migrations 0116, 0117 and 0125,
// architecture rule 2). As app_api with tenant A set, a re-point of every
// grants, forms, privacy and assure party key moves A's row to A's
// survivor, finds none of tenant B's rows by party or by id, and cannot
// point A's row at B's party; with no tenant set it moves nothing;
// app_worker may move none. Tenant B's rows keep their parties.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { asMigratorIn, asRoleIn, createTestTenant, type TestTenant } from '../tenants.ts';
import { addRepointRows, REPOINT_COLUMNS, type PartyKey, type RepointRows } from './fixtures.ts';

/** Rows changed by one statement in a savepoint that is always undone, or its SQLSTATE. */
async function moved(client: pg.ClientBase, text: string, values: readonly unknown[]) {
  await client.query('SAVEPOINT moved');
  try {
    return (await client.query(text, [...values])).rowCount;
  } catch (error) {
    const { code } = error as pg.DatabaseError;
    if (!code) throw error;
    return code;
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT moved');
  }
}

const update = ({ table, column }: PartyKey, where: 'id' | 'party') =>
  `UPDATE ${table} SET ${column} = $1 WHERE ${where === 'id' ? 'id' : column} = $2`;

let a: TestTenant;
let b: TestTenant;
let rowsA: RepointRows;
let rowsB: RepointRows;

beforeAll(async () => {
  [a, b] = [await createTestTenant(), await createTestTenant()];
  rowsA = await addRepointRows(a);
  rowsB = await addRepointRows(b);
}, 120_000);

describe('a re-point across tenants', { timeout: 60_000 }, () => {
  it.each(REPOINT_COLUMNS.map((name, index) => [name, index] as const))(
    '%s',
    async (name, index) => {
      const mine = rowsA.keys[index] as PartyKey;
      const theirs = rowsB.keys[index] as PartyKey;
      expect(`${mine.table}.${mine.column}`).toBe(name);
      const survivorA = rowsA.survivor[mine.kind];
      const survivorB = rowsB.survivor[theirs.kind];

      await asRoleIn('app_api', a.id, async (client) => {
        expect(await moved(client, update(mine, 'id'), [survivorA, mine.id]), 'own row').toBe(1);
        expect(await moved(client, update(mine, 'party'), [survivorA, theirs.loser])).toBe(0);
        expect(await moved(client, update(mine, 'id'), [survivorA, theirs.id])).toBe(0);
        expect(await moved(client, update(mine, 'id'), [survivorB, mine.id]), "to B's party").toBe(
          '23503',
        );
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', '', true)");
        expect(await moved(client, update(theirs, 'party'), [survivorB, theirs.loser])).toBe(0);
      });
      await asRoleIn('app_worker', b.id, async (client) => {
        expect(await moved(client, update(theirs, 'id'), [survivorB, theirs.id])).toBe('42501');
      });
      const kept = await asMigratorIn(b.id, (client) =>
        client.query(`SELECT ${theirs.column} AS party FROM ${theirs.table} WHERE id = $1`, [
          theirs.id,
        ]),
      );
      expect(kept.rows).toEqual([{ party: theirs.loser }]);
    },
  );
});
