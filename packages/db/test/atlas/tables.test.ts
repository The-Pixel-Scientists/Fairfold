// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the workspace's atlas tables refuse (migration 0440), and what its
// four reading functions answer: a gap is about a place or a theme and what
// it is about is fixed, a note never changes, and a theme's words find a
// grant in any of their endings but a phrase only word for word.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addGapParts,
  choiceRow,
  gapRow,
  matchRow,
  stageRow,
  themeRow,
  type GapParts,
} from './fixtures.ts';

const CHECK = '23514';
const DENIED = '42501';
const TAKEN = '23505';

let tenant: TestTenant;
let parts: GapParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addGapParts(client, tenant));
}, 60_000);

const as = (role: 'app_api' | 'app_worker', text: string, values: readonly unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const insert = (table: string, row: Row) =>
  asRoleIn('app_api', tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });

describe('the atlas tables', { timeout: 30_000 }, () => {
  it('keep a gap to a place, a theme or both, and fix what it is about', async () => {
    const gap = (change: Row) =>
      insert('atlas.gap', gapRow(tenant, parts.member, parts.stage, change));
    expect(await gap({ region_code: null })).toBe(CHECK);
    expect(await gap({ region_code: 'E99999999' })).toBe(CHECK);
    expect(await gap({ region_code: null, theme_id: parts.theme })).toBe('ok');
    expect(await gap({ last_year_on: '2020-01-01' })).toBe(CHECK);
    for (const column of ['region_code', 'theme_id', 'grants_then', 'amount_then_minor']) {
      expect(await as('app_api', `UPDATE atlas.gap SET ${column} = ${column}`), column).toBe(
        DENIED,
      );
    }
    expect(await as('app_api', 'DELETE FROM atlas.gap')).toBe(DENIED);
  });

  it('never change a note', async () => {
    const note = { tenant_id: tenant.id, gap_id: parts.gap, created_by: parts.member };
    expect(await insert('atlas.gap_note', { ...note, body: 'Rang round.\nNobody.' })).toBe('ok');
    expect(await insert('atlas.gap_note', { ...note, body: ' ' })).toBe(CHECK);
    expect(await as('app_api', 'UPDATE atlas.gap_note SET body = body')).toBe(DENIED);
  });

  it('use a name once while it is in use, and again once it is archived', async () => {
    const taken = async (table: string, row: Row, archived: string) => {
      const name = `Synthetic ${archived}`;
      await asMigratorIn(tenant.id, (client) => insertRow(client, table, { ...row, name }));
      expect(await insert(table, { ...row, name: name.toUpperCase() })).toBe(TAKEN);
      await asRoleIn('app_api', tenant.id, async (client) => {
        await client.query(`UPDATE ${table} SET archived_at = now() WHERE name = $1`, [name]);
        const { text, values } = insertStatement(client, table, { ...row, name });
        expect(await outcome(client, text, values)).toBe('ok');
      });
    };
    await taken('atlas.theme', themeRow(tenant, parts.member), 'theme');
    await taken('atlas.gap_stage', stageRow(tenant, parts.member), 'stage');
  });

  it('take one settings row, and sizes and words within their caps', async () => {
    const row = { tenant_id: tenant.id, created_by: parts.member, updated_by: parts.member };
    expect(await insert('atlas.setting', { ...row, size_edges: [] })).toBe(CHECK);
    expect(await insert('atlas.setting', { ...row, size_edges: [0, 5] })).toBe(CHECK);
    expect(await insert('atlas.setting', { ...row, years: 21 })).toBe(CHECK);
    expect(await insert('atlas.setting', { ...row, size_edges: [100, 500] })).toBe('ok');
    expect(await insert('atlas.theme', themeRow(tenant, parts.member, { words: [] }))).toBe(CHECK);
    expect(
      await insert('atlas.place_choice', choiceRow(tenant, parts.member, { region_code: 'X' })),
    ).toBe(CHECK);
  });

  it('keep one answer about a recipient, who has an id, a name or both', async () => {
    const organisation = await asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant));
    const row = (change: Row) => matchRow(tenant, parts.member, organisation, change);
    const none = { recipient_ref: null };
    expect(await insert('atlas.recipient_match', row(none))).toBe(CHECK);
    expect(await insert('atlas.recipient_match', row({ recipient_name: '' }))).toBe(CHECK);
    const byName = row({ ...none, recipient_key: 'synthetic community trust' });
    await asMigratorIn(tenant.id, (client) => insertRow(client, 'atlas.recipient_match', byName));
    // A missing id counts as the same missing id.
    expect(await insert('atlas.recipient_match', { ...byName, same: false })).toBe(TAKEN);
    expect(await insert('atlas.recipient_match', { ...byName, recipient_ref: 'made-up-1' })).toBe(
      'ok',
    );
    expect(await as('app_api', 'UPDATE atlas.recipient_match SET same = false')).toBe('ok');
    for (const column of ['recipient_ref', 'recipient_key', 'recipient_name']) {
      expect(
        await as('app_api', `UPDATE atlas.recipient_match SET ${column} = ${column}`),
        column,
      ).toBe(DENIED);
    }
  });

  it('are only read by the worker, and answers about recipients not at all', async () => {
    expect(await as('app_worker', 'SELECT id FROM atlas.recipient_match')).toBe(DENIED);
    for (const table of ['setting', 'theme', 'place_choice', 'gap_stage', 'gap', 'saved_view']) {
      expect(await as('app_worker', `SELECT id FROM atlas.${table}`), table).toBe('ok');
      expect(await as('app_worker', `UPDATE atlas.${table} SET id = id`), table).toBe(DENIED);
    }
  });
});

describe('the reading functions', { timeout: 30_000 }, () => {
  const ask = <T>(expression: string, values: readonly unknown[]) =>
    asRoleIn('app_api', tenant.id, async (client) => {
      const { rows } = await client.query<{ answer: T }>(`SELECT ${expression} AS answer`, [
        ...values,
      ]);
      return rows[0]?.answer;
    });

  it('find a word in any ending and a phrase word for word', async () => {
    const uses = (about: string, words: string[]) =>
      asRoleIn('app_api', tenant.id, async (client) => {
        const row = themeRow(tenant, parts.member, { words });
        const { text, values } = insertStatement(client, 'atlas.theme', row);
        await client.query(text, values);
        const { rows } = await client.query<{ place: number; name: string }>(
          `SELECT f.place, t.name FROM atlas.themes_of($1) f JOIN atlas.theme t ON t.id = f.theme_id`,
          [['Nothing to do with it', about]],
        );
        const places = rows.filter(({ name }) => name === row['name']).map(({ place }) => place);
        expect(places).not.toContain(1);
        return places.includes(2);
      });
    expect(await uses('Two new schools for the harbour', ['school'])).toBe(true);
    expect(await uses('A bank for food', ['food bank'])).toBe(false);
    expect(await uses('Our Food Banks', ['choir', 'food bank'])).toBe(true);
    // Words the search ignores find nothing rather than everything.
    expect(await uses('The harbour', ['the'])).toBe(false);
    expect(await uses('The harbour', ["it's (a) | test & !", 'harbour'])).toBe(true);
  });

  it('put a day in the financial year it falls in, and an amount in its size', async () => {
    const year = (day: string, start: number) => ask<number>('atlas.year_of($1, $2)', [day, start]);
    expect(await year('2026-03-31', 4)).toBe(2025);
    expect(await year('2026-04-01', 4)).toBe(2026);
    expect(await year('2026-01-01', 1)).toBe(2026);
    const size = (amount: number) => ask<number>('atlas.size_of($1, $2)', [amount, [100, 500]]);
    expect([await size(99), await size(100), await size(499), await size(500)]).toEqual([
      0, 1, 1, 2,
    ]);
  });
});
