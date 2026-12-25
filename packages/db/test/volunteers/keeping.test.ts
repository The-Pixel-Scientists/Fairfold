// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long a volunteer's record is kept (migration 0465):
// app.apply_retention('volunteer_records') takes away who somebody was and
// what was written about them, once the organisation's years have passed
// since they stopped. It leaves the days, hours and amounts, and anyone the
// organisation has not finished with.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { holdRow } from '../privacy/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  outcome,
  asRoleIn,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import { addFile } from '../grants/application-fixtures.ts';
import {
  addVolunteerParts,
  bookingRow,
  claimItemRow,
  claimRow,
  evidenceRow,
  hoursRow,
  involvementRow,
  moveRow,
  receiptRow,
  settingRow,
  shiftRow,
  thanksRow,
  type VolunteerParts,
} from './fixtures.ts';

interface Held extends VolunteerParts {
  readonly tenant: TestTenant;
  readonly involvement: string;
  readonly claim: string;
  readonly file: string;
}

const NOTHING = {
  'volunteers.volunteer': 0,
  'volunteers.involvement': 0,
  'volunteers.stage_move': 0,
  'volunteers.evidence': 0,
  'volunteers.thanks': 0,
  'volunteers.booking': 0,
  'volunteers.hours': 0,
  'volunteers.expense_item': 0,
  'volunteers.receipt': 0,
  'volunteers.expense_claim': 0,
};
/** No place on a shift: staff made every row here, so none holds the volunteer's own account. */
const ALL = {
  ...Object.fromEntries(Object.keys(NOTHING).map((table) => [table, 1])),
  'volunteers.booking': 0,
};

/** Somebody with one of everything, who left so many days before today, if they did. */
async function addRecord(
  tenant: TestTenant,
  {
    left,
    ended,
    claimStatus = 'withdrawn',
    hoursStatus = 'confirmed',
  }: { left?: string; ended?: string; claimStatus?: string; hoursStatus?: string },
): Promise<Held> {
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addVolunteerParts(client, tenant);
    await client.query('UPDATE volunteers.volunteer SET since_on = $2, note = $3 WHERE id = $1', [
      parts.volunteer,
      '2015-01-05',
      'Free on synthetic Tuesdays',
    ]);
    const involvement = await insertRow(
      client,
      'volunteers.involvement',
      involvementRow(tenant, parts, { message: 'I like synthetic gardens' }),
    );
    if (ended !== undefined) {
      await client.query('UPDATE volunteers.involvement SET ended_on = $2 WHERE id = $1', [
        involvement,
        ended,
      ]);
    }
    await insertRow(
      client,
      'volunteers.stage_move',
      moveRow(tenant, parts, involvement, { note: 'Met them' }),
    );
    await insertRow(client, 'volunteers.evidence', evidenceRow(tenant, parts));
    await insertRow(client, 'volunteers.thanks', thanksRow(tenant, parts));
    await insertRow(
      client,
      'volunteers.hours',
      hoursRow(tenant, parts, {
        note: 'Pruned',
        ...(hoursStatus === 'confirmed' && {
          status: hoursStatus,
          decided_at: '2020-11-02T09:00:00Z',
          decided_by: parts.member,
        }),
      }),
    );
    const claim = await insertRow(
      client,
      'volunteers.expense_claim',
      claimRow(tenant, parts, { note: 'The bus' }),
    );
    await insertRow(
      client,
      'volunteers.expense_item',
      claimItemRow(tenant, parts, claim, { detail: 'Return ticket' }),
    );
    const file = await addFile(client, tenant, parts.member);
    await insertRow(client, 'volunteers.receipt', receiptRow(tenant, parts, claim, file));
    if (claimStatus !== 'claimed') {
      await client.query('UPDATE volunteers.expense_claim SET status = $2 WHERE id = $1', [
        claim,
        claimStatus,
      ]);
    }
    if (left !== undefined) {
      await client.query('UPDATE volunteers.volunteer SET left_on = $2 WHERE id = $1', [
        parts.volunteer,
        left,
      ]);
    }
    return { ...parts, tenant, involvement, claim, file };
  });
}

const keepFor = (tenant: TestTenant, member: string, years: number | null) =>
  asMigratorIn(tenant.id, async (client) => {
    await insertRow(
      client,
      'volunteers.setting',
      settingRow(tenant, member, { keep_years: years }),
    );
  });

async function apply(tenant: TestTenant): Promise<Record<string, number>> {
  return withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows } = await client.query<{ target: string; deleted: number; anonymised: number }>(
      "SELECT * FROM app.apply_retention('volunteer_records')",
    );
    await client.query('COMMIT');
    return Object.fromEntries(rows.map((row) => [row.target, row.deleted + row.anonymised]));
  });
}

const all = (tenant: TestTenant, text: string, values: unknown[]) =>
  asMigratorIn(tenant.id, async (client) => (await client.query<Row>(text, values)).rows);

const named = async ({ tenant, volunteer }: Held) =>
  (await all(tenant, 'SELECT person_id FROM volunteers.volunteer WHERE id = $1', [volunteer]))[0]?.[
    'person_id'
  ];

/** So many years and days ago, as the database counts them. */
async function ago(years: number, days = 0): Promise<string> {
  const { rows } = await withClient('migrator', (client) =>
    client.query<{ day: string }>(
      `SELECT ((now() - make_interval(years => $1))::date - $2::integer)::text AS day`,
      [years, days],
    ),
  );
  return rows[0]?.day ?? '';
}

describe("app.apply_retention('volunteer_records')", { timeout: 60_000 }, () => {
  let past: string;

  beforeAll(async () => {
    past = await ago(6, 1);
  });

  it('clears somebody a day after their time is up, and keeps what names nobody', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { left: past });
    const later = await addRecord(tenant, { left: await ago(6) });
    const elsewhere = await addRecord(await createTestTenant(), { left: past });
    await keepFor(tenant, gone.member, 6);
    await keepFor(elsewhere.tenant, elsewhere.member, 7);

    expect(await apply(tenant)).toEqual(ALL);
    expect(await apply(tenant)).toEqual(NOTHING);
    expect(await apply(elsewhere.tenant)).toEqual(NOTHING);
    expect(await named(later)).toBe(later.person);
    expect(await named(elsewhere)).toBe(elsewhere.person);

    expect(
      await all(
        tenant,
        `SELECT person_id, note, left_on::text, cleared_at IS NOT NULL AS cleared
           FROM volunteers.volunteer WHERE id = $1`,
        [gone.volunteer],
      ),
    ).toEqual([{ person_id: null, note: '', left_on: past, cleared: true }]);
    expect(
      await all(tenant, 'SELECT minutes, note FROM volunteers.hours WHERE volunteer_id = $1', [
        gone.volunteer,
      ]),
    ).toEqual([{ minutes: 90, note: '' }]);
    expect(
      await all(
        tenant,
        `SELECT c.total_minor::integer, c.note, n.detail, n.amount_minor::integer
           FROM volunteers.expense_claim c JOIN volunteers.expense_item n ON n.claim_id = c.id
          WHERE c.volunteer_id = $1`,
        [gone.volunteer],
      ),
    ).toEqual([{ total_minor: 540, note: '', detail: '', amount_minor: 540 }]);
    expect(
      await all(tenant, 'SELECT released_at IS NOT NULL AS released FROM app.file WHERE id = $1', [
        gone.file,
      ]),
    ).toEqual([{ released: true }]);
    const events = await all(
      tenant,
      `SELECT changes FROM app.audit_event
        WHERE action = 'platform.retention.applied' AND changes ->> 'policy' = 'volunteer_records'`,
      [],
    );
    expect(events).toHaveLength(9);
    expect(JSON.stringify(events)).not.toContain(gone.person);
  });

  it('counts from the last role that ended when nobody marked them as having left', async () => {
    const tenant = await createTestTenant();
    const turnedAway = await addRecord(tenant, { ended: past });
    const still = await addRecord(tenant, {});
    await keepFor(tenant, still.member, 6);
    expect(await apply(tenant)).toMatchObject({ 'volunteers.volunteer': 1 });
    expect(await named(turnedAway)).toBeNull();
    expect(await named(still)).toBe(still.person);
  });

  it('takes their own account off what they did on the portal, and leaves a member of staff there', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { left: past });
    await keepFor(tenant, gone.member, 6);
    const own = await asMigratorIn(tenant.id, async (client) => {
      const account = await addMember(client, tenant, ['applicant']);
      await client.query(
        `UPDATE party.person SET user_id = (SELECT user_id FROM app.membership WHERE id = $2)
          WHERE id = $1`,
        [gone.person, account],
      );
      const shift = await insertRow(client, 'volunteers.shift', shiftRow(tenant, gone));
      await insertRow(client, 'volunteers.booking', bookingRow(tenant, gone, shift));
      for (const [table, column, id, both] of [
        ['volunteer', 'id', gone.volunteer, true],
        ['involvement', 'volunteer_id', gone.volunteer, true],
        ['stage_move', 'involvement_id', gone.involvement, false],
        ['booking', 'volunteer_id', gone.volunteer, true],
        ['expense_claim', 'id', gone.claim, true],
        ['expense_item', 'claim_id', gone.claim, false],
      ] as const) {
        await client.query(`ALTER TABLE volunteers.${table} DISABLE TRIGGER USER`);
        await client.query(
          `UPDATE volunteers.${table} SET created_by = $2${both ? ', updated_by = $2' : ''} WHERE ${column} = $1`,
          [id, account],
        );
        await client.query(`ALTER TABLE volunteers.${table} ENABLE TRIGGER USER`);
      }
      // They logged the hours and a member confirmed them.
      await client.query('UPDATE volunteers.hours SET created_by = $2 WHERE volunteer_id = $1', [
        gone.volunteer,
        account,
      ]);
      return account;
    });
    expect(await apply(tenant)).toEqual({ ...ALL, 'volunteers.booking': 1 });
    const found = await asMigratorIn(tenant.id, async (client) => {
      const tables = ['volunteer', 'involvement', 'stage_move', 'booking', 'hours'];
      const rows: Row[] = [];
      for (const table of [...tables, 'expense_claim', 'expense_item']) {
        const { rows: some } = await client.query<Row>(
          `SELECT to_jsonb(t) AS kept FROM volunteers.${table} AS t`,
        );
        rows.push(...some);
      }
      return rows;
    });
    expect(found).toHaveLength(7);
    expect(JSON.stringify(found)).not.toContain(own);
    expect(JSON.stringify(found)).not.toContain(gone.person);
    expect(await all(tenant, 'SELECT created_by, updated_by FROM volunteers.hours', [])).toEqual([
      { created_by: null, updated_by: gone.member },
    ]);
  });

  it('counts from the day somebody came back who was given no role', async () => {
    const tenant = await createTestTenant();
    const back = await addRecord(tenant, { ended: await ago(8) });
    const long = await addRecord(tenant, { ended: await ago(9) });
    await keepFor(tenant, back.member, 6);
    for (const [held, day] of [
      [back, await ago(0)],
      [long, past],
    ] as const) {
      await asMigratorIn(tenant.id, (client) =>
        client.query('UPDATE volunteers.volunteer SET back_on = $2 WHERE id = $1', [
          held.volunteer,
          day,
        ]),
      );
    }
    expect(await apply(tenant)).toMatchObject({ 'volunteers.volunteer': 1 });
    expect(await named(back)).toBe(back.person);
    expect(await named(long)).toBeNull();
  });

  it('clears nobody while no years are given', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { left: past });
    expect(await apply(tenant)).toEqual(NOTHING);
    await keepFor(tenant, gone.member, null);
    expect(await apply(tenant)).toEqual(NOTHING);
    expect(await named(gone)).toBe(gone.person);
  });

  it('leaves somebody under a legal hold, or with a claim to settle or hours to confirm', async () => {
    const tenant = await createTestTenant();
    const held = await addRecord(tenant, { left: past });
    const owed = await addRecord(tenant, { left: past, claimStatus: 'claimed' });
    const unconfirmed = await addRecord(tenant, { left: past, hoursStatus: 'logged' });
    await keepFor(tenant, held.member, 6);
    const hold = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'privacy.legal_hold', holdRow(tenant, held.person, held.member)),
    );
    expect(await apply(tenant)).toEqual(NOTHING);
    await asMigratorIn(tenant.id, async (client) => {
      await client.query('UPDATE privacy.legal_hold SET lifted_by = $1 WHERE id = $2', [
        held.member,
        hold,
      ]);
      await client.query("UPDATE volunteers.expense_claim SET status = 'withdrawn' WHERE id = $1", [
        owed.claim,
      ]);
      await client.query('DELETE FROM volunteers.hours WHERE volunteer_id = $1', [
        unconfirmed.volunteer,
      ]);
    });
    expect(await apply(tenant)).toMatchObject({ 'volunteers.volunteer': 3 });
  });

  it('closes a cleared record: nothing is added to it or changed', async () => {
    const tenant = await createTestTenant();
    const gone = await addRecord(tenant, { left: past });
    await keepFor(tenant, gone.member, 6);
    await apply(tenant);
    const refused = '55000';
    await asRoleIn('app_api', tenant.id, async (client) => {
      const attempts: [string, unknown[]][] = [
        ['UPDATE volunteers.volunteer SET left_on = NULL WHERE id = $1', [gone.volunteer]],
        [
          'UPDATE volunteers.volunteer SET person_id = $2 WHERE id = $1',
          [gone.volunteer, gone.person],
        ],
        ['UPDATE volunteers.hours SET minutes = 5 WHERE volunteer_id = $1', [gone.volunteer]],
        [
          `INSERT INTO volunteers.thanks (tenant_id, volunteer_id, kind_id, given_on, created_by, updated_by)
           VALUES ($1, $2, $3, '2026-10-01', $4, $4)`,
          [tenant.id, gone.volunteer, gone.kind, gone.member],
        ],
      ];
      for (const [text, values] of attempts) {
        expect(await outcome(client, text, values), text).toBe(refused);
      }
    });
    // They can come back, on a record of their own.
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO volunteers.volunteer (tenant_id, person_id, since_on, created_by, updated_by)
         VALUES ($1, $2, '2026-10-01', $3, $3)`,
        [tenant.id, gone.person, gone.member],
      ),
    );
  });

  it('holds even its owner to people whose time is up, and nobody else may call it', async () => {
    const tenant = await createTestTenant();
    const kept = await addRecord(tenant, { left: await ago(1) });
    await keepFor(tenant, kept.member, 6);
    await withClient('migrator', async (client) => {
      await client.query('BEGIN');
      try {
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        await client.query('SET LOCAL ROLE owner_app_apply_retention');
        for (const text of [
          `UPDATE volunteers.volunteer SET person_id = NULL, note = '', cleared_at = now() WHERE id = $1`,
          `UPDATE volunteers.involvement SET message = '' WHERE volunteer_id = $1`,
          `UPDATE volunteers.hours SET note = '' WHERE volunteer_id = $1`,
          `UPDATE volunteers.expense_claim SET note = '' WHERE volunteer_id = $1`,
          'DELETE FROM volunteers.evidence WHERE volunteer_id = $1',
          'DELETE FROM volunteers.thanks WHERE volunteer_id = $1',
        ]) {
          expect((await client.query(text, [kept.volunteer])).rowCount, text).toBe(0);
        }
        for (const [text, id] of [
          [
            `UPDATE volunteers.stage_move SET note = '' WHERE involvement_id = $1`,
            kept.involvement,
          ],
          [`UPDATE volunteers.expense_item SET detail = '' WHERE claim_id = $1`, kept.claim],
          ['DELETE FROM volunteers.receipt WHERE claim_id = $1', kept.claim],
        ]) {
          expect((await client.query(text ?? '', [id])).rowCount, text).toBe(0);
        }
      } finally {
        await client.query('ROLLBACK');
      }
    });
    for (const role of ['app_api', 'app_worker'] as const) {
      await asRoleIn(role, tenant.id, async (client) => {
        expect(await outcome(client, 'SELECT * FROM volunteers.clear_due_records(1)', [])).toBe(
          '42501',
        );
      });
    }
  });
});
