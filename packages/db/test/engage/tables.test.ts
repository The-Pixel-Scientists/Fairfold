// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Mailings and deliveries (migration 0173): app_api writes only what its
// grants allow, a mailing leaves draft only when it is complete and then
// moves one way and keeps its words, only a draft is removed, deliveries
// are added only to a queued mailing, an outcome is recorded once, and the
// worker reads and moves on, and nothing else. A sent mailing's failed
// deliveries go back to waiting only when the mailing is tried again
// (migration 0360).

import { beforeAll, describe, expect, it } from 'vitest';

import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addEngageParts,
  complete,
  deliveryRow,
  insertOutcome,
  mailingRow,
  queuedRow,
  type EngageParts,
} from './fixtures.ts';

const STAYS = '55000';
const CHECK = '23514';
const DENIED = '42501';

let tenant: TestTenant;
let parts: EngageParts;
let draft: string;
beforeAll(async () => {
  tenant = await createTestTenant();
  [parts, draft] = await asMigratorIn(tenant.id, async (client) => {
    const added = await addEngageParts(client, tenant);
    return [
      added,
      await insertRow(client, 'engage.mailing', mailingRow(tenant, added.member, complete)),
    ] as const;
  });
}, 60_000);

const as = (role: 'app_api' | 'app_worker', text: string, values: readonly unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

describe('a mailing', () => {
  it('is always a draft when app_api adds it', async () => {
    const row = mailingRow(tenant, parts.member);
    expect(await insertOutcome('app_api', tenant, 'engage.mailing', row)).toBe('ok');
    expect(
      await insertOutcome('app_api', tenant, 'engage.mailing', { ...row, state: 'sent' }),
    ).toBe(DENIED);
  });

  it('leaves draft only with a subject, a message, an audience, a purpose and its sender', async () => {
    const bare = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'engage.mailing', mailingRow(tenant, parts.member)),
    );
    const queue = `UPDATE engage.mailing SET state = 'queued', queued_by = $2 WHERE id = $1`;
    expect(await as('app_api', queue, [bare, parts.member])).toBe(CHECK);
    expect(await as('app_api', queue, [draft, null])).toBe(CHECK);
    expect(await as('app_api', queue, [draft, parts.member])).toBe('ok');
  });

  it('names a list or a segment by id, and everyone by none', async () => {
    const audience = (kind: string | null, id: string | null) =>
      insertOutcome(
        'app_api',
        tenant,
        'engage.mailing',
        mailingRow(tenant, parts.member, { audience_kind: kind, audience_id: id }),
      );
    expect(await audience('list', null)).toBe(CHECK);
    expect(await audience('everyone', parts.person)).toBe(CHECK);
    expect(await audience(null, parts.person)).toBe(CHECK);
    expect(await audience('segment', parts.person)).toBe('ok');
  });

  it('moves one way, keeps its words once it has left draft, and takes the time from the database', async () => {
    const set = (column: string, value: string) =>
      as('app_api', `UPDATE engage.mailing SET ${column} = $2 WHERE id = $1`, [
        parts.mailing,
        value,
      ]);
    expect(await set('subject', 'Changed')).toBe(STAYS);
    expect(await set('body', 'Changed')).toBe(STAYS);
    expect(await set('purpose', 'other')).toBe(STAYS);
    expect(await set('state', 'draft')).toBe(STAYS);
    expect(await set('state', 'sending')).toBe('ok');
    const done = await asRoleIn('app_worker', tenant.id, async (client) => {
      await client.query(`UPDATE engage.mailing SET state = 'sending' WHERE id = $1`, [
        parts.mailing,
      ]);
      const { rows } = await client.query<{ completed: boolean; back: string }>(
        `UPDATE engage.mailing SET state = 'sent' WHERE id = $1
         RETURNING completed_at = now() AS completed, state AS back`,
        [parts.mailing],
      );
      return [rows[0], await outcome(client, `UPDATE engage.mailing SET state = 'sending'`)];
    });
    expect(done).toEqual([{ completed: true, back: 'sent' }, STAYS]);
  });

  it('is removed only as a draft', async () => {
    const remove = `DELETE FROM engage.mailing WHERE id = $1`;
    expect(await as('app_api', remove, [draft])).toBe('ok');
    expect(await as('app_api', remove, [parts.mailing])).toBe(STAYS);
    expect(await as('app_worker', remove, [draft])).toBe(DENIED);
  });

  it('lets the worker move it on and change nothing else', async () => {
    expect(
      await as('app_worker', `UPDATE engage.mailing SET name = 'Changed' WHERE id = $1`, [draft]),
    ).toBe(DENIED);
    expect(
      await insertOutcome('app_worker', tenant, 'engage.mailing', mailingRow(tenant, parts.member)),
    ).toBe(DENIED);
  });
});

describe('a delivery', () => {
  it('is added once a person, and only to a queued mailing', async () => {
    const row = deliveryRow(tenant, parts.mailing, parts.person);
    expect(await insertOutcome('app_api', tenant, 'engage.delivery', row)).toBe('ok');
    expect(
      await insertOutcome(
        'app_api',
        tenant,
        'engage.delivery',
        deliveryRow(tenant, draft, parts.person),
      ),
    ).toBe(STAYS);
    expect(await insertOutcome('app_worker', tenant, 'engage.delivery', row)).toBe(DENIED);
    const twice = await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query(
        `INSERT INTO engage.delivery (tenant_id, mailing_id, person_id) VALUES ($1, $2, $3)`,
        [tenant.id, parts.mailing, parts.person],
      );
      return outcome(
        client,
        `INSERT INTO engage.delivery (tenant_id, mailing_id, person_id) VALUES ($1, $2, $3)`,
        [tenant.id, parts.mailing, parts.person],
      );
    });
    expect(twice).toBe('23505');
  });

  it('records its outcome once, with a code when it was not sent and the time from the database', async () => {
    const result = await asMigratorIn(tenant.id, async (client) => {
      const mailing = await insertRow(client, 'engage.mailing', queuedRow(tenant, parts.member));
      const people = [await addPerson(client, tenant), await addPerson(client, tenant)];
      const ids = [];
      for (const person of people) {
        ids.push(await insertRow(client, 'engage.delivery', deliveryRow(tenant, mailing, person)));
      }
      return ids;
    });
    const [first, second] = result;
    const answers = await asRoleIn('app_worker', tenant.id, async (client) => {
      const set = (id: string | undefined, state: string, code: string | null) =>
        outcome(client, `UPDATE engage.delivery SET state = $2, code = $3 WHERE id = $1`, [
          id,
          state,
          code,
        ]);
      const found: unknown[] = [
        await set(first, 'skipped', null),
        await set(first, 'sent', 'no_consent'),
        await set(first, 'skipped', 'Not allowed'),
      ];
      await client.query(
        `UPDATE engage.delivery SET state = 'skipped', code = 'no_consent' WHERE id = $1`,
        [first],
      );
      await client.query(`UPDATE engage.delivery SET state = 'sent' WHERE id = $1`, [second]);
      const { rows } = await client.query<{ timed: boolean }>(
        `SELECT attempted_at = now() AS timed FROM engage.delivery WHERE id = ANY($1) ORDER BY id`,
        [[first, second]],
      );
      found.push(rows.map((row) => row.timed));
      found.push(await set(first, 'sent', null));
      found.push(await outcome(client, `DELETE FROM engage.delivery WHERE id = $1`, [first]));
      return found;
    });
    expect(answers).toEqual([CHECK, CHECK, CHECK, [true, true], STAYS, DENIED]);
  });

  it('goes back to waiting only when it failed and its sent mailing is tried again', async () => {
    const [mailing, failed, sent] = await asMigratorIn(tenant.id, async (client) => {
      const queued = await insertRow(client, 'engage.mailing', queuedRow(tenant, parts.member));
      const ids = [];
      for (const person of [await addPerson(client, tenant), await addPerson(client, tenant)]) {
        ids.push(await insertRow(client, 'engage.delivery', deliveryRow(tenant, queued, person)));
      }
      await client.query(
        `UPDATE engage.delivery SET state = 'failed', code = 'timeout' WHERE id = $1`,
        [ids[0]],
      );
      await client.query(`UPDATE engage.delivery SET state = 'sent' WHERE id = $1`, [ids[1]]);
      await client.query(`UPDATE engage.mailing SET state = 'sent' WHERE id = $1`, [queued]);
      return [queued, ...ids];
    });
    const answers = await asRoleIn('app_api', tenant.id, async (client) => {
      const back = `UPDATE engage.delivery SET state = 'pending', code = NULL, retries = retries + 1 WHERE id = $1`;
      const mailingTo = (state: string, retries: string) =>
        outcome(
          client,
          `UPDATE engage.mailing SET state = $2, retries = ${retries} WHERE id = $1`,
          [mailing, state],
        );
      const found: unknown[] = [
        // Not while the mailing is still sent.
        await outcome(client, back, [failed]),
        // Sent again only by counting a try, and one at once.
        await mailingTo('sending', 'retries'),
        await mailingTo('sent', 'retries + 1'),
        await mailingTo('sending', 'retries + 2'),
      ];
      await client.query(
        `UPDATE engage.mailing SET state = 'sending', retries = retries + 1 WHERE id = $1`,
        [mailing],
      );
      // A delivery that was sent never goes back; a failed one does, once at a time.
      found.push(await outcome(client, back, [sent]));
      found.push(
        await outcome(
          client,
          `UPDATE engage.delivery SET state = 'pending', code = NULL, retries = retries + 2 WHERE id = $1`,
          [failed],
        ),
      );
      await client.query(back, [failed]);
      const { rows } = await client.query<{ state: string; waiting: boolean; retries: number }>(
        `SELECT state, attempted_at IS NULL AS waiting, retries FROM engage.delivery WHERE id = $1`,
        [failed],
      );
      found.push(rows[0]);
      const { rows: mailings } = await client.query<{ open: boolean; retries: number }>(
        `SELECT completed_at IS NULL AS open, retries FROM engage.mailing WHERE id = $1`,
        [mailing],
      );
      found.push(mailings[0]);
      return found;
    });
    expect(answers).toEqual([
      STAYS,
      STAYS,
      STAYS,
      CHECK,
      STAYS,
      STAYS,
      { state: 'pending', waiting: true, retries: 1 },
      { open: true, retries: 1 },
    ]);
  });
});
