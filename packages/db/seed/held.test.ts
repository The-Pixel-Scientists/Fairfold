// SPDX-License-Identifier: AGPL-3.0-or-later

import type pg from 'pg';
import { describe, expect, it } from 'vitest';

import { holdInserts } from './held.ts';

/** A client that keeps each statement, on one line, with its values. */
function recorder() {
  const sent: { text: string; values: unknown[] }[] = [];
  const client = {
    escapeIdentifier: (name: string) => `"${name}"`,
    query: (text: string, values: unknown[] = []) => {
      sent.push({ text: text.replace(/\s+/g, ' '), values });
      return Promise.resolve({ rows: [] });
    },
  } as unknown as pg.ClientBase;
  return { sent, held: holdInserts(client) };
}

describe('holdInserts', () => {
  it('sends a table’s rows together, in order, before the next statement', async () => {
    const { sent, held } = recorder();
    const one = await held.insert('a.party', { name: 'One' });
    await held.insert('a.note', { party_id: one });
    const two = await held.insert('a.party', { name: 'Two', kind: 'person' });
    expect(sent).toEqual([]);
    await held.client.query('SELECT 1');
    expect(sent.map(({ text }) => text)).toEqual([
      'INSERT INTO "a"."party" ("name", "id", "kind") VALUES ($1, $2, DEFAULT), ($3, $4, $5)',
      expect.stringContaining('INSERT INTO "a"."note" ("party_id", "id")'),
      'SELECT 1',
    ]);
    expect(sent[0]?.values).toEqual(['One', one, 'Two', two, 'person']);
  });

  it('sends what it holds first when a row names one that would go after it', async () => {
    const { sent, held } = recorder();
    await held.insert('a.round', { name: 'One' });
    const stage = await held.insert('a.stage', { name: 'Checks' });
    await held.insert('a.round', { name: 'Two', first_stage_id: stage });
    expect(sent).toHaveLength(2);
    await held.client.query('COMMIT');
    expect(sent.map(({ values }) => values[0])).toEqual(['One', 'Checks', 'Two', undefined]);
  });

  it('keeps an id it is given', async () => {
    const { sent, held } = recorder();
    expect(await held.insert('a.party', { id: 'mine' })).toBe('mine');
    await held.client.query('COMMIT');
    expect(sent[0]?.values).toEqual(['mine']);
  });
});
