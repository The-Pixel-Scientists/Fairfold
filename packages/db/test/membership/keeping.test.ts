// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long what a former member wrote is kept (migration 0466):
// app.apply_retention('member_writing') takes away their words, files,
// directory entry and contacts once the organisation's years have passed
// since they stopped. The register stays, and so does anyone the
// organisation has not finished with.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import { holdRow } from '../privacy/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addMemberParts,
  evidenceRow,
  paymentRow,
  rows,
  settingRow,
  type MemberParts,
} from './fixtures.ts';

interface Held extends MemberParts {
  readonly tenant: TestTenant;
  readonly file: string;
  readonly charge: string;
}

const NOTHING = {
  'membership.member': 0,
  'membership.application': 0,
  'membership.contact': 0,
  'membership.plan': 0,
  'membership.goal': 0,
  'membership.activity': 0,
  'membership.evidence': 0,
  'membership.review_member': 0,
  'membership.directory_entry': 0,
};
const ALL = Object.fromEntries(Object.keys(NOTHING).map((table) => [table, 1]));

/** Somebody with one of everything, who stopped on a day, if they did. */
async function addRecord(
  tenant: TestTenant,
  {
    ended,
    refused,
    owes = false,
    applying = false,
  }: { ended?: string; refused?: string; owes?: boolean; applying?: boolean },
): Promise<Held> {
  return asMigratorIn(tenant.id, async (client) => {
    const add = (table: string, row: Row) => insertRow(client, `membership.${table}`, row);
    const parts = await addMemberParts(client, tenant, {
      joined_on: '2015-01-05',
      note: 'Prefers synthetic post',
    });
    await add(
      'application',
      rows.application(tenant, parts, {
        message: 'I like synthetic learning',
        ...(!applying && {
          status: refused === undefined ? 'accepted' : 'refused',
          decided_at: `${refused ?? '2015-01-05'}T12:00:00Z`,
          decided_by: parts.staff,
        }),
      }),
    );
    await add(
      'contact',
      rows.contact(tenant, parts, { person_id: await addPerson(client, tenant) }),
    );
    await add('goal', rows.goal(tenant, parts));
    await client.query(`UPDATE membership.plan SET aims = 'To learn' WHERE id = $1`, [parts.plan]);
    const file = await addFile(client, tenant, parts.staff);
    await add('evidence', evidenceRow(tenant, parts, file));
    await add('review_member', rows.review_member(tenant, parts, { answer: 'Here it is' }));
    await add(
      'directory_entry',
      rows.directory_entry(tenant, parts, { shown: true, about: 'I teach' }),
    );
    const charge = await add('charge', rows.charge(tenant, parts));
    if (!owes) {
      await add('payment', paymentRow(tenant, parts, charge, { reference: 'SYN 1' }));
      await client.query(
        `UPDATE membership.charge SET status = 'paid', settled_on = '2026-02-03' WHERE id = $1`,
        [charge],
      );
    }
    if (ended !== undefined) {
      await client.query(
        `UPDATE membership.member SET status = 'left', ended_on = $2 WHERE id = $1`,
        [parts.member, ended],
      );
    } else if (refused !== undefined) {
      await client.query(
        `UPDATE membership.member SET status = 'refused', joined_on = NULL, number = NULL WHERE id = $1`,
        [parts.member],
      );
    }
    return { ...parts, tenant, file, charge };
  });
}

const keepFor = (tenant: TestTenant, staff: string, years: number | null) =>
  asMigratorIn(tenant.id, async (client) => {
    await insertRow(client, 'membership.setting', settingRow(tenant, staff, { keep_years: years }));
  });

async function apply(tenant: TestTenant): Promise<Record<string, number>> {
  return withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows: found } = await client.query<{
      target: string;
      deleted: number;
      anonymised: number;
    }>("SELECT * FROM app.apply_retention('member_writing')");
    await client.query('COMMIT');
    return Object.fromEntries(found.map((row) => [row.target, row.deleted + row.anonymised]));
  });
}

const all = (tenant: TestTenant, text: string, values: unknown[]) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<Row>(text, values)).rows);

const noteOf = async ({ tenant, member }: Held) =>
  (await all(tenant, 'SELECT note FROM membership.member WHERE id = $1', [member]))[0]?.['note'];

/** So many years and days ago, as the database counts them. */
async function ago(years: number, days = 0): Promise<string> {
  const { rows: found } = await withClient('migrator', (client) =>
    client.query<{ day: string }>(
      `SELECT ((now() - make_interval(years => $1))::date - $2::integer)::text AS day`,
      [years, days],
    ),
  );
  return found[0]?.day ?? '';
}

describe("app.apply_retention('member_writing')", { timeout: 60_000 }, () => {
  let past: string;

  beforeAll(async () => {
    past = await ago(6, 1);
  });

  it('clears what somebody wrote a day after their time is up, and keeps the register', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { ended: past });
    const later = await addRecord(tenant, { ended: await ago(6) });
    const still = await addRecord(tenant, {});
    await keepFor(tenant, gone.staff, 6);

    expect(await apply(tenant)).toEqual(ALL);
    expect(await apply(tenant)).toEqual(NOTHING);
    expect(await noteOf(later)).toBe('Prefers synthetic post');
    expect(await noteOf(still)).toBe('Prefers synthetic post');

    expect(
      await all(
        tenant,
        `SELECT m.person_id, m.number IS NOT NULL AS numbered, m.ended_on::text, m.note,
                m.cleared_at IS NOT NULL AS cleared, a.message, a.status AS decided,
                p.aims, g.words AS goal, v.title, v.amount::float, r.answer
           FROM membership.member m
           JOIN membership.application a ON a.member_id = m.id
           JOIN membership.plan p ON p.member_id = m.id
           JOIN membership.goal g ON g.member_id = m.id
           JOIN membership.activity v ON v.member_id = m.id
           JOIN membership.review_member r ON r.member_id = m.id
          WHERE m.id = $1`,
        [gone.member],
      ),
    ).toEqual([
      {
        person_id: gone.person,
        numbered: true,
        ended_on: past,
        note: '',
        cleared: true,
        message: '',
        decided: 'accepted',
        aims: '',
        goal: '',
        title: '',
        amount: 2.5,
        answer: '',
      },
    ]);
    // What was asked for and paid is the accounts' record, words and all.
    expect(
      await all(
        tenant,
        `SELECT c.words, c.amount_minor::integer, p.reference
           FROM membership.charge c JOIN membership.payment p ON p.charge_id = c.id
          WHERE c.id = $1`,
        [gone.charge],
      ),
    ).toEqual([{ words: 'Synthetic certificate', amount_minor: 1500, reference: 'SYN 1' }]);
    expect(
      await all(tenant, 'SELECT released_at IS NOT NULL AS released FROM app.file WHERE id = $1', [
        gone.file,
      ]),
    ).toEqual([{ released: true }]);
    const events = await all(
      tenant,
      `SELECT changes FROM app.audit_event
        WHERE action = 'platform.retention.applied' AND changes ->> 'policy' = 'member_writing'`,
      [],
    );
    expect(events).toHaveLength(9);
    expect(JSON.stringify(events)).not.toContain(gone.person);
  });

  it('counts from the last decision for somebody who was turned away', async () => {
    const tenant = await createTestTenant();
    const longAgo = await addRecord(tenant, { refused: await ago(6, 3) });
    const lately = await addRecord(tenant, { refused: await ago(1) });
    await keepFor(tenant, longAgo.staff, 6);
    expect(await apply(tenant)).toMatchObject({ 'membership.member': 1 });
    expect(await noteOf(longAgo)).toBe('');
    expect(await noteOf(lately)).toBe('Prefers synthetic post');
  });

  it('clears again, in time, somebody who came back and left', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { ended: past });
    await keepFor(tenant, gone.staff, 6);
    await apply(tenant);
    await asMigratorIn(tenant.id, async (client) => {
      // As if they had been cleared years ago, then came back, wrote and left.
      await client.query(
        `UPDATE membership.member SET cleared_at = now() - interval '8 years', note = 'Back again' WHERE id = $1`,
        [gone.member],
      );
    });
    expect(await apply(tenant)).toMatchObject({ 'membership.member': 1 });
    expect(await noteOf(gone)).toBe('');
  });

  it('counts from the day somebody who had gone was turned away on coming back', async () => {
    const tenant = await createTestTenant();
    const turnedAway = (daysAgo: string, held: Held) =>
      asMigratorIn(tenant.id, (client) =>
        insertRow(
          client,
          'membership.application',
          rows.application(tenant, held, {
            message: 'May I come back?',
            status: 'refused',
            decided_at: `${daysAgo}T12:00:00Z`,
            decided_by: held.staff,
          }),
        ),
      );
    const lately = await addRecord(tenant, { ended: await ago(9) });
    await turnedAway(await ago(1), lately);
    const longAgo = await addRecord(tenant, { ended: await ago(9) });
    await turnedAway(await ago(6, 3), longAgo);
    await keepFor(tenant, lately.staff, 6);
    await asMigratorIn(tenant.id, (client) =>
      // Cleared once already, before they asked to come back.
      client.query(
        `UPDATE membership.member SET cleared_at = now() - interval '8 years' WHERE id = $1`,
        [longAgo.member],
      ),
    );
    expect(await apply(tenant)).toMatchObject({ 'membership.member': 1 });
    const messages = async ({ member }: Held) =>
      (
        await all(tenant, 'SELECT message FROM membership.application WHERE member_id = $1', [
          member,
        ])
      ).map((row) => row['message']);
    expect(await messages(longAgo)).toEqual(['', '']);
    expect((await messages(lately)).toSorted()).toEqual([
      'I like synthetic learning',
      'May I come back?',
    ]);
  });

  it('clears nobody while no years are given', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { ended: past });
    expect(await apply(tenant)).toEqual(NOTHING);
    await keepFor(tenant, gone.staff, null);
    expect(await apply(tenant)).toEqual(NOTHING);
  });

  it('leaves somebody under a legal hold, who owes something or has an application open', async () => {
    const tenant = await createTestTenant();
    const held = await addRecord(tenant, { ended: past });
    const owes = await addRecord(tenant, { ended: past, owes: true });
    const applying = await addRecord(tenant, { ended: past, applying: true });
    await keepFor(tenant, held.staff, 6);
    const hold = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'privacy.legal_hold', holdRow(tenant, held.person, held.staff)),
    );
    expect(await apply(tenant)).toEqual(NOTHING);
    await asMigratorIn(tenant.id, async (client) => {
      await client.query('UPDATE privacy.legal_hold SET lifted_by = $1 WHERE id = $2', [
        held.staff,
        hold,
      ]);
      await client.query(
        `UPDATE membership.charge SET status = 'cancelled', settled_on = '2026-02-03' WHERE id = $1`,
        [owes.charge],
      );
      await client.query(
        `UPDATE membership.application SET status = 'withdrawn', decided_at = $2 WHERE member_id = $1`,
        [applying.member, `${past}T12:00:00Z`],
      );
    });
    expect(await apply(tenant)).toMatchObject({ 'membership.member': 3 });
  });

  it('leaves a membership that somebody under a legal hold looks after', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { ended: past });
    await keepFor(tenant, gone.staff, 6);
    const [contact] = await all(
      tenant,
      'SELECT person_id FROM membership.contact WHERE member_id = $1',
      [gone.member],
    );
    const hold = await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'privacy.legal_hold',
        holdRow(tenant, String(contact?.['person_id']), gone.staff),
      ),
    );
    expect(await apply(tenant)).toEqual(NOTHING);
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE privacy.legal_hold SET lifted_by = $1 WHERE id = $2', [
        gone.staff,
        hold,
      ]),
    );
    expect(await apply(tenant)).toEqual(ALL);
  });

  it('holds even its owner to members whose time is up, and nobody else may call it', async () => {
    const tenant = await createTestTenant();
    const kept = await addRecord(tenant, { ended: await ago(1) });
    await keepFor(tenant, kept.staff, 6);
    await withClient('migrator', async (client) => {
      await client.query('BEGIN');
      try {
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        await client.query('SET LOCAL ROLE owner_app_apply_retention');
        for (const text of [
          `UPDATE membership.member SET note = '' WHERE id = $1`,
          `UPDATE membership.application SET message = '' WHERE member_id = $1`,
          `UPDATE membership.plan SET aims = '' WHERE member_id = $1`,
          `UPDATE membership.goal SET words = '' WHERE member_id = $1`,
          `UPDATE membership.activity SET title = '' WHERE member_id = $1`,
          `UPDATE membership.review_member SET answer = '' WHERE member_id = $1`,
          'DELETE FROM membership.contact WHERE member_id = $1',
          'DELETE FROM membership.evidence WHERE member_id = $1',
          'DELETE FROM membership.directory_entry WHERE member_id = $1',
        ]) {
          expect((await client.query(text, [kept.member])).rowCount, text).toBe(0);
        }
      } finally {
        await client.query('ROLLBACK');
      }
    });
    for (const role of ['app_api', 'app_worker'] as const) {
      await asRoleIn(role, tenant.id, async (client) => {
        expect(await outcome(client, 'SELECT * FROM membership.clear_due_writing(1)', [])).toBe(
          '42501',
        );
      });
    }
  });
});
