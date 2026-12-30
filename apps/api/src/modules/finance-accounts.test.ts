// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from 'node:crypto';

import { expect, it } from 'vitest';

import { Secret } from '../config.ts';
import { credentialKeys } from '../platform/credentials.ts';
import { signInNotes } from './finance-accounts.ts';

const keys = credentialKeys(
  { current: 1, versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]) },
  'tps-finance-accounts-link-sign-in-note',
);

it('opens a note for its own member, link and sign-in alone, for a quarter of an hour', () => {
  let now = Date.parse('2026-12-29T12:00:00Z');
  const notes = signInNotes(keys, () => now);
  const place = { tenantId: randomUUID(), linkId: randomUUID() };
  const by = { memberId: randomUUID(), lastAt: null };
  const note = notes.note(place, by);
  expect(note).toMatch(/^1\.[A-Za-z0-9_-]+$/);
  expect(notes.isNote(place, by, note)).toBe(true);
  expect(notes.isNote(place, { ...by, memberId: randomUUID() }, note)).toBe(false);
  expect(notes.isNote(place, { ...by, lastAt: new Date(now) }, note)).toBe(false);
  expect(notes.isNote({ ...place, linkId: randomUUID() }, by, note)).toBe(false);
  expect(notes.isNote({ ...place, tenantId: randomUUID() }, by, note)).toBe(false);
  for (const other of ['', '1.', `2${note.slice(1)}`, `${note.slice(0, -4)}AAAA`]) {
    expect(notes.isNote(place, by, other)).toBe(false);
  }
  now += 15 * 60_000 + 1;
  expect(notes.isNote(place, by, note)).toBe(false);
});
