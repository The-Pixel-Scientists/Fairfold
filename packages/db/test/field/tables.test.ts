// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App tables' own rules (migration 0413): a stopped phone stays
// stopped, what was sent is settled once and keeps no answer after, one
// packet comes back once, and nothing about an erased party is kept again.
// Its down.sql refuses while a table holds a row.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addFieldParts, packetRow, submissionRow, type FieldParts } from './fixtures.ts';

let tenant: TestTenant;
let parts: FieldParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addFieldParts(client, tenant));
});

describe('a phone', () => {
  it('takes the time it was stopped from the database, and never changes after', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query<{ stopped: boolean }>(
        `UPDATE field.device SET stopped_by = $1 WHERE id = $2
         RETURNING stopped_at = now() AS stopped`,
        [parts.member, parts.device],
      );
      expect(rows).toEqual([{ stopped: true }]);
      expect(
        await outcome(client, 'UPDATE field.device SET stopped_by = NULL WHERE id = $1', [
          parts.device,
        ]),
      ).toBe('55000');
    });
  });
});

describe('what was sent', () => {
  const waiting = { status: 'waiting', answers: '{"a":"x"}', changed: ['a'], clashed: ['a'] };

  it('is settled once, and keeps no answer afterwards', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const packet = await insertRow(client, 'field.packet', packetRow(tenant, parts));
      const id = await insertRow(
        client,
        'field.submission',
        submissionRow(tenant, parts, packet, waiting),
      );
      const { rows } = await client.query<{ answers: object; settled: boolean }>(
        `UPDATE field.submission SET status = 'applied', kept_phone = '{a}', settled_by = $1
          WHERE id = $2 RETURNING answers, settled_at = now() AS settled`,
        [parts.member, id],
      );
      expect(rows).toEqual([{ answers: {}, settled: true }]);
      expect(
        await outcome(client, "UPDATE field.submission SET status = 'discarded' WHERE id = $1", [
          id,
        ]),
      ).toBe('55000');
    });
  });

  it('comes back once for a packet, and waits only with a clash', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const packet = await insertRow(client, 'field.packet', packetRow(tenant, parts));
      const add = (change: object) =>
        insertRow(client, 'field.submission', submissionRow(tenant, parts, packet, { ...change }));
      const refused = async (change: object): Promise<string> => {
        await client.query('SAVEPOINT before');
        try {
          await add(change);
          return 'ok';
        } catch (error) {
          return (error as { code: string }).code;
        } finally {
          await client.query('ROLLBACK TO SAVEPOINT before');
        }
      };
      expect(await refused({ ...waiting, clashed: [] })).toBe('23514');
      expect(await refused({ ...waiting, status: 'applied' })).toBe('23514');
      expect(await refused({ ...waiting, clashed: ['b'] })).toBe('23514');
      await add({});
      expect(await refused({})).toBe('23505');
    });
  });
});

describe('migration 0413 down', () => {
  it("refuses while the schema holds a row, even another tenant's", async () => {
    const down = await readFile(join(MIGRATIONS_FOLDER, '0413_field_core', 'down.sql'), 'utf8');
    const other = await createTestTenant();
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow('cannot be rolled back');
    });
  });
});
