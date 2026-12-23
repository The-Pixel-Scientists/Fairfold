// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes an agent proposes (migration 0439, ADR 0082). The database keeps
// what was proposed as it was, names who settles it from the transaction's
// own member, settles it once and in time, asks for a second person where
// the tenant does, and lets nothing about an erased party come back.

import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { addPerson } from '../party/fixtures.ts';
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
import {
  addAgentParts,
  agentSettingsRow,
  insertOutcome,
  proposalRow,
  withTriggerOff,
  type AgentParts,
} from './fixtures.ts';

const TABLE = 'connect.agent_proposal';

let tenant: TestTenant;
let parts: AgentParts;
let colleague: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  [parts, colleague] = await asMigratorIn(tenant.id, async (client) => [
    await addAgentParts(client, tenant),
    await addMember(client, tenant),
  ]);
}, 60_000);

const add = (more: Row = {}, of = tenant, by = parts) =>
  asMigratorIn(of.id, (client) => insertRow(client, TABLE, proposalRow(of, by, more)));

const stored = (id: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT * FROM ${TABLE} WHERE id = $1`,
      [id],
    );
    return rows[0];
  });

const become = (client: pg.ClientBase, member: string | null) =>
  client.query("SELECT pg_catalog.set_config('app.membership_id', $1, true)", [member ?? '']);

/** Settles a proposal as a member, or as nobody, and undoes it. */
const settle = (id: string, state: string, member: string | null, of = tenant) =>
  asRoleIn('app_api', of.id, async (client) => {
    await become(client, member);
    return outcome(client, `UPDATE ${TABLE} SET state = $2 WHERE id = $1`, [id, state]);
  });

/** Moves a proposal's end into the past, which only a test may do. */
const runOut = (id: string) =>
  withTriggerOff('agent_proposal', 'check_agent_proposal', () =>
    asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE ${TABLE} SET created_at = now() - interval '2 days',
                             expires_at = now() - interval '1 day' WHERE id = $1`,
        [id],
      ),
    ),
  );

describe('proposing a change', () => {
  it('waits, for the days the tenant sets, whatever the caller sends', async () => {
    const plain = await stored(
      await add({
        state: 'made',
        settled_by: parts.member,
        settled_at: new Date(),
        expires_at: new Date('2099-01-01T00:00:00Z'),
      }),
    );
    expect(plain).toMatchObject({ state: 'waiting', settled_by: null, settled_at: null });
    const days = (row: Record<string, unknown> | undefined) =>
      ((row?.['expires_at'] as Date).getTime() - (row?.['created_at'] as Date).getTime()) /
      86_400_000;
    expect(days(plain)).toBeCloseTo(14, 1);

    const other = await createTestTenant();
    const [kept] = await asMigratorIn(other.id, async (client) => {
      const own = await addAgentParts(client, other);
      await insertRow(
        client,
        'connect.agent_settings',
        agentSettingsRow(other, own.member, { proposal_days: 3 }),
      );
      const id = await insertRow(client, TABLE, proposalRow(other, own));
      return (
        await client.query<Record<string, unknown>>(`SELECT * FROM ${TABLE} WHERE id = $1`, [id])
      ).rows;
    });
    expect(days(kept)).toBeCloseTo(3, 1);
  });

  it('needs a live connection, for its own member', async () => {
    const send = (row: Row) => insertOutcome('app_api', tenant, TABLE, row);
    const base = proposalRow(tenant, parts);
    expect(await send(base)).toBe('ok');
    expect(await send({ ...base, membership_id: colleague })).toBe('23514');
    const ended = await asMigratorIn(tenant.id, async (client) => {
      const own = await addAgentParts(client, tenant);
      await client.query(
        `UPDATE connect.agent_connection SET revoked_at = now(), revoke_reason = 'by_member'
          WHERE id = $1`,
        [own.connection],
      );
      return own;
    });
    expect(await send(proposalRow(tenant, ended))).toBe('23514');
  });

  it('is refused with a page outside the console, or a size no change needs', async () => {
    const send = (more: Row) =>
      insertOutcome('app_api', tenant, TABLE, proposalRow(tenant, parts, more));
    expect(await send({ path: 'https://example.org/' })).toBe('23514');
    expect(await send({ path: '//example.org' })).toBe('23514');
    expect(await send({ agent_reason: 'x'.repeat(1001) })).toBe('23514');
    expect(await send({ becomes: JSON.stringify({ note: 'x'.repeat(100_001) }) })).toBe('23514');
  });
});

describe('settling a proposed change', () => {
  it('names the member of the transaction, and is done once', async () => {
    const id = await add();
    await asMigratorIn(tenant.id, async (client) => {
      await become(client, colleague);
      await client.query(`UPDATE ${TABLE} SET state = 'made', note = 'Checked.' WHERE id = $1`, [
        id,
      ]);
    });
    expect(await stored(id)).toMatchObject({
      state: 'made',
      settled_by: colleague,
      note: 'Checked.',
      settled_at: expect.any(Date) as Date,
    });
    for (const state of ['declined', 'waiting', 'withdrawn', 'expired']) {
      expect(await settle(id, state, parts.member), state).toBe('23514');
    }
  });

  it('is refused with no member, and withdrawn only by the member whose agent asked', async () => {
    const id = await add();
    expect(await settle(id, 'made', null)).toBe('23514');
    expect(await settle(id, 'declined', null)).toBe('23514');
    expect(await settle(id, 'withdrawn', colleague)).toBe('23514');
    expect(await settle(id, 'withdrawn', parts.member)).toBe('ok');
    expect(await settle(id, 'declined', colleague)).toBe('ok');
  });

  it('is never made once it has run out, and runs out only then', async () => {
    const id = await add();
    expect(await settle(id, 'expired', null)).toBe('23514');
    await runOut(id);
    expect(await settle(id, 'made', colleague)).toBe('23514');
    expect(await settle(id, 'expired', null)).toBe('ok');
  });

  it('needs someone else where the tenant asks for a second person', async () => {
    const other = await createTestTenant();
    const [own, second, id] = await asMigratorIn(other.id, async (client) => {
      const made = await addAgentParts(client, other);
      await insertRow(
        client,
        'connect.agent_settings',
        agentSettingsRow(other, made.member, { second_person: true }),
      );
      return [
        made,
        await addMember(client, other),
        await insertRow(client, TABLE, proposalRow(other, made)),
      ] as const;
    });
    expect(await settle(id, 'made', own.member, other)).toBe('23514');
    expect(await settle(id, 'declined', own.member, other)).toBe('ok');
    expect(await settle(id, 'made', second, other)).toBe('ok');
  });
});

describe('what was proposed', () => {
  it('is never reworded, and app_api cannot try', async () => {
    const id = await add();
    for (const change of [
      "change = '{}'",
      "was = '{}'",
      "becomes = '{}'",
      "agent_reason = 'Other.'",
    ]) {
      const text = `UPDATE ${TABLE} SET ${change} WHERE id = $1`;
      expect(await asRoleIn('app_api', tenant.id, (client) => outcome(client, text, [id]))).toBe(
        '42501',
      );
      expect(
        await asRoleIn('app_worker', tenant.id, (client) => outcome(client, text, [id])),
        change,
      ).toBe('23514');
    }
    expect(
      await asRoleIn('app_api', tenant.id, (client) =>
        outcome(client, `UPDATE ${TABLE} SET note = 'Later.' WHERE id = $1`, [id]),
      ),
    ).toBe('23514');
    expect(
      await asRoleIn('app_api', tenant.id, (client) =>
        outcome(client, `DELETE FROM ${TABLE} WHERE id = $1`, [id]),
      ),
    ).toBe('42501');
  });

  it('names a party of the same tenant', async () => {
    const own = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    const other = await createTestTenant();
    const theirs = await asMigratorIn(other.id, (client) => addPerson(client, other));
    const send = (party: string) =>
      insertOutcome(
        'app_api',
        tenant,
        TABLE,
        proposalRow(tenant, parts, { subject_party_id: party }),
      );
    expect(await send(own)).toBe('ok');
    expect(await send(theirs)).toBe('23503');
    expect(await send(randomUUID())).toBe('23503');
  });
});
