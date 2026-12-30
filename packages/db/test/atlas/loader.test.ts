// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The open grants loader (migration 0439, ADR 0086): a file shows whole or
// not at all, takes the place of the last one, is refused when it has shrunk
// by half, and counts a grant that several sources have only once. Each test
// loads as app_worker in a transaction that is undone.

import { describe, expect, it } from 'vitest';

import { asRoleIn, createTestTenant, outcome, type Row } from '../tenants.ts';
import { RIGHTS_ROLES, withRoleClient } from '../connect.ts';
import {
  addGrants,
  finishLoad,
  grant,
  loadFile,
  setSources,
  shown,
  source,
  startLoad,
} from './fixtures.ts';

type Client = Parameters<Parameters<typeof asRoleIn>[2]>[0];

const asWorker = async (work: (client: Client) => Promise<void>) =>
  asRoleIn('app_worker', (await createTestTenant()).id, work);

describe('the open grants loader', { timeout: 60_000 }, () => {
  it('shows a file only once it is finished, in place of the last', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      const load = await startLoad(client, 'one');
      expect(await addGrants(client, load, [grant('a'), grant('b'), grant('a')])).toBe(2);
      expect(await addGrants(client, load, [grant('b', { title: 'Seen before' })])).toBe(0);
      expect(await shown(client)).toEqual({});
      expect(await finishLoad(client, load, '"v1"')).toBe('loaded');
      expect(await shown(client)).toEqual({ 'one a': true, 'one b': true });
      const { rows: before } = await client.query('SELECT id FROM atlas.open_grant ORDER BY id');
      expect(await loadFile(client, 'one', [grant('b'), grant('c')])).toBe('loaded');
      expect(await shown(client)).toEqual({ 'one b': true, 'one c': true });
      // A grant keeps its id from load to load.
      const { rows: after } = await client.query(
        "SELECT id FROM atlas.open_grant WHERE grant_ref = 'b'",
      );
      expect(before).toContainEqual(after[0]);
      expect(await outcome(client, "SELECT atlas.add_open_grants($1, '[]')", [load])).toBe('55000');
    }));

  it('refuses an empty file, and one with under half the grants of the last', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      expect(await loadFile(client, 'one', [])).toBe('too_few');
      const five = ['a', 'b', 'c', 'd', 'e'].map((ref) => grant(ref));
      expect(await loadFile(client, 'one', five)).toBe('loaded');
      expect(await loadFile(client, 'one', five.slice(0, 2))).toBe('too_few');
      expect(Object.keys(await shown(client))).toHaveLength(5);
      const { rows } = await client.query(
        "SELECT last_failure FROM atlas.source WHERE key = 'one'",
      );
      expect(rows).toEqual([{ last_failure: 'too_few' }]);
      expect(await loadFile(client, 'one', five.slice(0, 3))).toBe('loaded');
    }));

  it('takes a far shorter file when the operator has moved the first day', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      const five = ['a', 'b', 'c', 'd', 'e'].map((ref) => grant(ref));
      await loadFile(client, 'one', five);
      await setSources(client, [source('one', { since: '2024-01-01' })]);
      expect(await loadFile(client, 'one', five.slice(0, 1))).toBe('loaded');
      // From then on the new size is the one to compare with.
      expect(await loadFile(client, 'one', five)).toBe('loaded');
      expect(await loadFile(client, 'one', five.slice(0, 1))).toBe('too_few');
    }));

  it('gives up a load that another has overtaken, so it can never show in part', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      const slow = await startLoad(client, 'one');
      await addGrants(client, slow, [grant('a'), grant('b')]);
      const next = await startLoad(client, 'one');
      const more = [slow, JSON.stringify([grant('c')])];
      expect(await outcome(client, 'SELECT atlas.add_open_grants($1, $2)', more)).toBe('55000');
      expect(
        await outcome(client, "SELECT atlas.finish_open_load($1, sha256('x'), null, '{}')", [slow]),
      ).toBe('55000');
      await addGrants(client, next, [grant('d')]);
      expect(await finishLoad(client, next, null)).toBe('loaded');
      expect(await shown(client)).toEqual({ 'one d': true });
    }));

  it('counts a grant two sources have from the first of them, and again if that one goes', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one'), source('two')]);
      await loadFile(client, 'two', [grant('a'), grant('b')]);
      await loadFile(client, 'one', [grant('a')]);
      expect(await shown(client)).toEqual({ 'one a': true, 'two a': false, 'two b': true });
      // The order is the operator's, and a source off the list goes with its grants.
      await setSources(client, [source('two')]);
      expect(await shown(client)).toEqual({ 'two a': true, 'two b': true });
    }));

  it('drops what a failed check had gathered, and keeps the last good copy', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      await loadFile(client, 'one', [grant('a')]);
      const load = await startLoad(client, 'one');
      await addGrants(client, load, [grant('b')]);
      await client.query("SELECT atlas.record_open_check('one', 'unavailable')");
      expect(await shown(client)).toEqual({ 'one a': true });
      expect(await outcome(client, "SELECT atlas.record_open_check('one', 'a reason')")).toBe(
        '23514',
      );
    }));

  it('asks for the whole file again when the first date to keep moves', () =>
    asWorker(async (client) => {
      const etag = async () =>
        (
          await client.query<{ etag: string | null }>(
            `SELECT l.etag FROM atlas.source_load l JOIN atlas.source s ON s.current_load_id = l.id`,
          )
        ).rows[0]?.etag;
      await setSources(client, [source('one')]);
      await loadFile(client, 'one', [grant('a')], '"v1"');
      await setSources(client, [source('one', { title: 'A new title' })]);
      expect(await etag()).toBe('"v1"');
      await setSources(client, [source('one', { since: '2020-01-01' })]);
      expect(await etag()).toBeNull();
    }));

  it('keeps the numbers a recipient is matched by, and only as a register writes them', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      const load = await startLoad(client, 'one');
      const numbers = {
        recipient_charity: 'GB-CHC-1000001',
        recipient_company: 'GB-COH-00000001',
        recipient_key: 'synthetic community trust',
      };
      const add = (change: Row) =>
        outcome(client, 'SELECT atlas.add_open_grants($1, $2)', [
          load,
          JSON.stringify([grant('n', { ...numbers, ...change })]),
        ]);
      expect(await add({ recipient_charity: '1000001' })).toBe('23514');
      expect(await add({ recipient_charity: 'GB-SC-000001' })).toBe('23514');
      expect(await add({ recipient_company: 'GB-COH-1' })).toBe('23514');
      await addGrants(client, load, [grant('n', numbers)]);
      await finishLoad(client, load);
      const { rows } = await client.query(
        'SELECT recipient_charity, recipient_company, recipient_key FROM atlas.open_grant',
      );
      expect(rows).toEqual([numbers]);
    }));

  it('keeps nothing that says who an individual is', () =>
    asWorker(async (client) => {
      await setSources(client, [source('one')]);
      const load = await startLoad(client, 'one');
      const person: Row = { recipient_kind: 'individual', title: null, recipient_name: null };
      const add = (change: Row) =>
        outcome(client, 'SELECT atlas.add_open_grants($1, $2)', [
          load,
          JSON.stringify([grant('p', { ...person, ...change })]),
        ]);
      const said = {
        title: 'Synthetic',
        description: 'Synthetic',
        recipient_name: 'Synthetic',
        recipient_ref: 'Synthetic',
        recipient_charity: 'GB-CHC-1000001',
        recipient_company: 'GB-COH-00000001',
        recipient_key: 'synthetic',
      };
      for (const [field, value] of Object.entries(said)) {
        expect(await add({ [field]: value }), field).toBe('23514');
      }
      expect(await add({})).toBe('ok');
    }));
});

describe('open grants data', { timeout: 30_000 }, () => {
  it('is read by app_api and app_worker, and written by no role itself', async () => {
    for (const table of ['source', 'source_load', 'open_funder', 'open_grant']) {
      for (const role of RIGHTS_ROLES) {
        await withRoleClient(role, async (client) => {
          await client.query('BEGIN');
          const reads = ['app_api', 'app_worker'].includes(role) ? 'ok' : '42501';
          expect(await outcome(client, `SELECT 1 FROM atlas.${table} LIMIT 1`), role).toBe(reads);
          for (const statement of [
            `INSERT INTO atlas.${table} DEFAULT VALUES`,
            `UPDATE atlas.${table} SET id = id`,
            `DELETE FROM atlas.${table}`,
          ]) {
            expect(await outcome(client, statement), `${role}: ${statement}`).toBe('42501');
          }
          await client.query('ROLLBACK');
        });
      }
    }
  });

  it('is loaded by the worker alone', async () => {
    const { id } = await createTestTenant();
    expect(
      await asRoleIn('app_api', id, (client) =>
        outcome(client, "SELECT atlas.set_open_sources('[]')"),
      ),
    ).toBe('42501');
  });
});
