// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a re-point may change in assure (migration 0124, ADR 0025): as
// app_api, a visit's organisation and an attendee's person move; a duplicate
// flag's parties never move, since its id is derived from them, so a merge
// closes a flag naming the loser as merged, once, and the survivor's pair is
// raised anew under its own id. Records keep the party they were written
// with: a lookup, a screening run, a linked officer and a match's subject
// never move.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { addList, addMatch, addSnapshot, addVisit, officerRow } from '../assure/fixtures.ts';
import { addOrganisation, addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';

const FLAG = 'assure.duplicate_flag';

let tenant: TestTenant;
let member: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) =>
    addMember(client, tenant, ['programme_manager']),
  );
}, 60_000);

/** Add rows as migrator, committed. */
const given = <T>(work: (client: pg.ClientBase) => Promise<T>) => asMigratorIn(tenant.id, work);

const asApi = <T>(work: (client: pg.Client) => Promise<T>) => asRoleIn('app_api', tenant.id, work);

async function read(client: pg.ClientBase, table: string, id: string, columns: string) {
  const { rows } = await client.query<Row>(`SELECT ${columns} FROM ${table} WHERE id = $1`, [id]);
  return rows[0];
}

/** A flag between two new organisations, as listed by the member. */
async function addFlag(client: pg.ClientBase) {
  const [party, other] = [
    await addOrganisation(client, tenant),
    await addOrganisation(client, tenant),
  ];
  const id = await insertRow(client, FLAG, {
    tenant_id: tenant.id,
    id: randomUUID(),
    party_id: party,
    other_party_id: other,
    signal: 'similar_name',
    created_by: member,
    updated_by: member,
  });
  return { id, party, other };
}

describe('an assure re-point', { timeout: 60_000 }, () => {
  it("moves a visit's organisation and an attendee's person, but never one person twice", async () => {
    const [visit, attendee, attending, person, organisation] = await given(async (client) => {
      const made = await addVisit(client, tenant);
      const [first, second] = [await addPerson(client, tenant), await addPerson(client, tenant)];
      const row = { tenant_id: tenant.id, visit_id: made.visit };
      const id = await insertRow(client, 'assure.visit_attendee', { ...row, person_id: first });
      await insertRow(client, 'assure.visit_attendee', { ...row, person_id: second });
      return [
        made.visit,
        id,
        second,
        await addPerson(client, tenant),
        await addOrganisation(client, tenant),
      ];
    });
    await asApi(async (client) => {
      const columns = 'findings, follow_ups, recorded_by, updated_by';
      const before = await read(client, 'assure.monitoring_visit', visit, columns);
      await client.query('UPDATE assure.monitoring_visit SET organisation_id = $2 WHERE id = $1', [
        visit,
        organisation,
      ]);
      expect(await read(client, 'assure.monitoring_visit', visit, columns)).toEqual(before);

      const move = 'UPDATE assure.visit_attendee SET person_id = $2 WHERE id = $1';
      expect(await outcome(client, move, [attendee, attending])).toBe('23505');
      expect(await outcome(client, move, [attendee, person])).toBe('ok');
      expect(
        await outcome(
          client,
          'UPDATE assure.visit_attendee SET visit_id = visit_id WHERE id = $1',
          [attendee],
        ),
      ).toBe('42501');
    });
  });

  it("never moves a flag's parties, so a pair's flag keeps the id it derives", async () => {
    const { id, party, other } = await given((client) => addFlag(client));
    const survivor = await given((client) => addOrganisation(client, tenant));
    await asApi(async (client) => {
      for (const [column, value] of [
        ['party_id', survivor],
        ['other_party_id', survivor],
        ['party_id', party],
      ] as const) {
        const move = `UPDATE ${FLAG} SET ${column} = $2 WHERE id = $1`;
        expect(await outcome(client, move, [id, value]), column).toBe('42501');
      }
      expect(await read(client, FLAG, id, 'party_id, other_party_id')).toEqual({
        party_id: party,
        other_party_id: other,
      });
    });
  });

  it("closes a loser's flag as merged, by the member, once, and raises the survivor's anew", async () => {
    const { id, other } = await given((client) => addFlag(client));
    const survivor = await given((client) => addOrganisation(client, tenant));
    await asApi(async (client) => {
      const close = `UPDATE ${FLAG} SET dismiss_reason = $2, dismissed_by = $3, updated_by = $3
                      WHERE id = $1`;
      expect(await outcome(client, close, [id, 'not_a_reason', member])).toBe('23514');
      await client.query(close, [id, 'merged', member]);
      expect(await read(client, FLAG, id, 'dismiss_reason, dismissed_by')).toEqual({
        dismiss_reason: 'merged',
        dismissed_by: member,
      });
      expect(await outcome(client, close, [id, 'duplicate_allowed', member])).toBe('55000');
      const raise = `INSERT INTO ${FLAG}
          (tenant_id, id, party_id, other_party_id, signal, created_by, updated_by)
        VALUES ($1, $2, $3, $4, 'similar_name', $5, $5)`;
      expect(await outcome(client, raise, [tenant.id, randomUUID(), survivor, other, member])).toBe(
        'ok',
      );
    });
  });

  it('never moves the party of a record', async () => {
    const list = await given((client) => addList(client));
    const [snapshot, officer, match, person, organisation] = await given(async (client) => {
      const looked = await addSnapshot(client, tenant);
      const linked = await addPerson(client, tenant);
      const id = await insertRow(
        client,
        'assure.lookup_officer',
        officerRow(tenant, looked.snapshot),
      );
      await client.query(
        'UPDATE assure.lookup_officer SET person_id = $2, linked_by = $3 WHERE id = $1',
        [id, linked, member],
      );
      return [
        looked.snapshot,
        id,
        (await addMatch(client, tenant, list)).match,
        await addPerson(client, tenant),
        await addOrganisation(client, tenant),
      ];
    });
    await asApi(async (client) => {
      const set = (table: string, column: string, id: string, party: string) =>
        outcome(client, `UPDATE ${table} SET ${column} = $2 WHERE id = $1`, [id, party]);
      expect(await set('assure.lookup_snapshot', 'organisation_id', snapshot, organisation)).toBe(
        '42501',
      );
      expect(await set('assure.screening_run', 'party_id', randomUUID(), organisation)).toBe(
        '42501',
      );
      expect(await set('assure.lookup_officer', 'person_id', officer, person)).toBe('55000');
      expect(await set('assure.screening_match', 'subject_party_id', match, organisation)).toBe(
        '55000',
      );
    });
  });
});
