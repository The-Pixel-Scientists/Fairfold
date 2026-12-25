// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers tables' own rules (migrations 0410 and 0411): one open part
// in a role at a time, evidence with its day and who saw it, a move that
// never changes, a claim fixed once approval is asked for, and an erased
// person's rows, which only lose words and end.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { addErasureRequest, callAs, erase, rowsOf } from '../erasure/fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addVolunteerParts,
  claimItemRow,
  claimRow,
  evidenceRow,
  hoursRow,
  insertOutcome,
  involvementRow,
  listItemRow,
  moveRow,
  receiptRow,
  shiftRow,
  stageRow,
  type VolunteerParts,
} from './fixtures.ts';

const CHECK = '23514';
const UNIQUE = '23505';
const REFUSED = '42501';
const ERASED = '55000';

let tenant: TestTenant;
let parts: VolunteerParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addVolunteerParts(client, tenant));
}, 60_000);

/** The SQLSTATE of a statement run by a role in the tenant, always undone, or ok. */
const run = (role: 'app_api' | 'app_worker', text: string, values: unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const add = (table: string, row: Record<string, unknown>) =>
  asMigratorIn(tenant.id, (client) => insertRow(client, table, row));

describe('set-up', { timeout: 60_000 }, () => {
  it('holds one name in use for a stage, whatever its case, and only a rate with its unit', async () => {
    await add('volunteers.stage', stageRow(tenant, parts.member, { name: 'Saying hello' }));
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'volunteers.stage',
        stageRow(tenant, parts.member, { name: 'SAYING HELLO' }),
      ),
    ).toBe(UNIQUE);
    const item = (change: object) =>
      insertOutcome(
        'app_api',
        tenant,
        'volunteers.list_item',
        listItemRow(tenant, parts.member, { ...change }),
      );
    expect(await item({ unit: 'mile', rate_minor: 45, currency: 'GBP' })).toBe('ok');
    expect(await item({ rate_minor: 45, currency: 'GBP' })).toBe(CHECK);
    expect(await item({ unit: 'mile', rate_minor: 45 })).toBe(CHECK);
    expect(await item({ list: 'thanks_kind', unit: 'mile', rate_minor: 45, currency: 'GBP' })).toBe(
      CHECK,
    );
  });
});

describe('a part in a role', { timeout: 60_000 }, () => {
  it('is open once at a time, never deleted, and its moves never change', async () => {
    const part = await add('volunteers.involvement', involvementRow(tenant, parts));
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'volunteers.involvement',
        involvementRow(tenant, parts),
      ),
    ).toBe(UNIQUE);
    expect(await run('app_api', 'DELETE FROM volunteers.involvement WHERE id = $1', [part])).toBe(
      REFUSED,
    );
    const move = await add('volunteers.stage_move', moveRow(tenant, parts, part));
    expect(
      await run('app_api', 'UPDATE volunteers.stage_move SET missing = 1 WHERE id = $1', [move]),
    ).toBe(REFUSED);
    await asMigratorIn(tenant.id, (client) =>
      client.query("UPDATE volunteers.involvement SET ended_on = '2026-11-01' WHERE id = $1", [
        part,
      ]),
    );
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'volunteers.involvement',
        involvementRow(tenant, parts),
      ),
    ).toBe('ok');
  });
});

describe('evidence', { timeout: 60_000 }, () => {
  it('has a day and who saw it once it is seen, and lapses only after that day', async () => {
    const evidence = (change: object) =>
      insertOutcome(
        'app_api',
        tenant,
        'volunteers.evidence',
        evidenceRow(tenant, parts, { ...change }),
      );
    const seen = { status: 'seen', seen_on: '2026-11-01', seen_by: parts.member };
    expect(await evidence({})).toBe('ok');
    expect(await evidence(seen)).toBe('ok');
    expect(await evidence({ ...seen, expires_on: '2029-11-01' })).toBe('ok');
    expect(await evidence({ ...seen, expires_on: '2026-11-01' })).toBe(CHECK);
    expect(await evidence({ status: 'seen' })).toBe(CHECK);
    expect(await evidence({ ...seen, seen_by: null })).toBe(CHECK);
    expect(await evidence({ seen_on: '2026-11-01', seen_by: parts.member })).toBe(CHECK);
  });

  it('has nowhere to put a certificate or what it says', async () => {
    const columns = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ name: string }>(
        `SELECT attname AS name FROM pg_catalog.pg_attribute
          WHERE attrelid = 'volunteers.evidence'::regclass AND attnum > 0 AND NOT attisdropped`,
      );
      return rows.map(({ name }) => name);
    });
    // A new column here is a decision about someone's record: read ADR 0076 first.
    expect(columns.sort()).toEqual([
      'created_at',
      'created_by',
      'detail',
      'expires_on',
      'id',
      'lapsed_told_at',
      'level',
      'requirement_id',
      'seen_by',
      'seen_on',
      'soon_told_at',
      'status',
      'tenant_id',
      'updated_at',
      'updated_by',
      'volunteer_id',
    ]);
  });
});

describe('work', { timeout: 60_000 }, () => {
  it('has a shift that ends after it starts and within 72 hours, and hours up to a day', async () => {
    const shift = (ends_at: string) =>
      insertOutcome('app_api', tenant, 'volunteers.shift', shiftRow(tenant, parts, { ends_at }));
    expect(await shift('2026-11-28T10:00:00Z')).toBe('ok');
    expect(await shift('2026-11-28T10:00:01Z')).toBe(CHECK);
    expect(await shift('2026-11-25T10:00:00Z')).toBe(CHECK);
    const hours = (change: object) =>
      insertOutcome('app_api', tenant, 'volunteers.hours', hoursRow(tenant, parts, { ...change }));
    expect(await hours({ minutes: 1440 })).toBe('ok');
    expect(await hours({ minutes: 1441 })).toBe(CHECK);
    // Confirmed hours always say who confirmed them.
    expect(await hours({ status: 'confirmed' })).toBe(CHECK);
  });

  it('keeps a claim’s amount and lines from the moment it is finished', async () => {
    const claim = await add('volunteers.expense_claim', claimRow(tenant, parts));
    await add('volunteers.expense_item', claimItemRow(tenant, parts, claim));
    const change = 'UPDATE volunteers.expense_claim SET total_minor = 1 WHERE id = $1';
    expect(await run('app_api', change, [claim])).toBe('ok');
    // Nobody can call a claim approved without an approval request behind it.
    expect(
      await run(
        'app_api',
        "UPDATE volunteers.expense_claim SET status = 'approved' WHERE id = $1",
        [claim],
      ),
    ).toBe(CHECK);
    await asMigratorIn(tenant.id, (client) =>
      client.query("UPDATE volunteers.expense_claim SET status = 'withdrawn' WHERE id = $1", [
        claim,
      ]),
    );
    expect(await run('app_api', change, [claim])).toBe(CHECK);
    expect(
      await run('app_api', "UPDATE volunteers.expense_claim SET status = 'claimed' WHERE id = $1", [
        claim,
      ]),
    ).toBe(CHECK);
    expect(
      await run('app_api', 'DELETE FROM volunteers.expense_item WHERE claim_id = $1', [claim]),
    ).toBe(CHECK);
    expect(
      await run(
        'app_worker',
        "UPDATE volunteers.expense_item SET detail = '' WHERE claim_id = $1",
        [claim],
      ),
    ).toBe('ok');
  });
});

describe('a claim’s receipts', { timeout: 60_000 }, () => {
  const REMOVE = 'DELETE FROM volunteers.receipt WHERE claim_id = $1';
  const add = () =>
    asMigratorIn(tenant.id, async (client) => {
      const own = await addVolunteerParts(client, tenant);
      const claim = await insertRow(client, 'volunteers.expense_claim', claimRow(tenant, own));
      const file = await addFile(client, tenant, own.member);
      await insertRow(client, 'volunteers.receipt', receiptRow(tenant, own, claim, file));
      return { ...own, claim, file, spare: await addFile(client, tenant, own.member) };
    });

  it('come and go until approval is asked for, and are fixed after that', async () => {
    const own = await add();
    const another = () =>
      insertOutcome(
        'app_api',
        tenant,
        'volunteers.receipt',
        receiptRow(tenant, own, own.claim, own.spare),
      );
    expect(await another()).toBe('ok');
    await asMigratorIn(tenant.id, (client) =>
      client.query("UPDATE volunteers.expense_claim SET status = 'withdrawn' WHERE id = $1", [
        own.claim,
      ]),
    );
    expect(await run('app_api', REMOVE, [own.claim])).toBe(CHECK);
    expect(await another()).toBe(CHECK);
  });

  it('lose their files once the person is erased, and nobody else’s do', async () => {
    const own = await add();
    const kept = await add();
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, own.member, own.person),
    );
    expect(await erase(tenant, own.person, request)).toHaveProperty('row');
    expect(await run('app_worker', REMOVE, [kept.claim])).toBe(REFUSED);
    expect(
      await callAs('app_worker', tenant, 'SELECT app.erase_file($1, $2) AS erased', [
        own.file,
        request,
      ]),
    ).toEqual({ row: { erased: true } });
    const erasedAt = async (id: string) =>
      (await rowsOf(tenant, 'app.file', 'id', id))[0]?.['erased_at'];
    expect(await erasedAt(own.file)).not.toBeNull();
    expect(await erasedAt(kept.file)).toBeNull();
    // Neither the link nor what it leads to changes again.
    expect(await run('app_api', REMOVE, [own.claim])).toBe(ERASED);
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'volunteers.receipt',
        receiptRow(tenant, own, own.claim, own.spare),
      ),
    ).toBe(ERASED);
  });
});

describe('once the person is erased', { timeout: 60_000 }, () => {
  it('only loses its words and ends', async () => {
    const own = await asMigratorIn(tenant.id, async (client: pg.ClientBase) => {
      const erased = await addVolunteerParts(client, tenant);
      const part = await insertRow(
        client,
        'volunteers.involvement',
        involvementRow(tenant, erased, { message: 'Synthetic reason' }),
      );
      const hours = await insertRow(
        client,
        'volunteers.hours',
        hoursRow(tenant, erased, { note: 'Synthetic note' }),
      );
      const request = await addErasureRequest(client, tenant, erased.member, erased.person);
      return { ...erased, part, hours, request };
    });
    expect(await erase(tenant, own.person, own.request)).toHaveProperty('row');

    expect(
      await run('app_api', 'UPDATE volunteers.volunteer SET note = $2 WHERE id = $1', [
        own.volunteer,
        'Synthetic new note',
      ]),
    ).toBe(ERASED);
    expect(
      await run('app_api', 'UPDATE volunteers.hours SET minutes = 5 WHERE id = $1', [own.hours]),
    ).toBe(ERASED);
    for (const [text, id] of [
      ["UPDATE volunteers.hours SET note = '' WHERE id = $1", own.hours],
      [
        "UPDATE volunteers.involvement SET message = '', ended_on = '2026-11-18' WHERE id = $1",
        own.part,
      ],
      ["UPDATE volunteers.volunteer SET left_on = '2026-11-18' WHERE id = $1", own.volunteer],
    ] as const) {
      expect(await run('app_worker', text, [id]), text).toBe('ok');
    }
    expect(
      await run('app_worker', 'UPDATE volunteers.volunteer SET note = $2 WHERE id = $1', [
        own.volunteer,
        randomUUID(),
      ]),
    ).toBe(ERASED);
  });
});
