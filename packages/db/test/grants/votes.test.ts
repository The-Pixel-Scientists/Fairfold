// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0409 and ADR 0068: a key casts one ballot, even twice at once;
// a ballot that breaks its vote's rules is refused and uses nothing up;
// nobody on staff can read a mark or a ballot while voting is open, or open
// it again once it has closed; nothing joins a ballot to who cast it; and
// each tenant's votes stay its own.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addVote,
  ageVote,
  castVote,
  closeVote,
  hours,
  joinVote,
  openVote,
  publicVote,
  setVote,
  voteRow,
  voterRow,
} from './vote-fixtures.ts';
import { addParts, applicationRow } from './application-fixtures.ts';

const REFUSED = '55000';
const DENIED = '42501';

let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  [a, b] = [await createTestTenant(), await createTestTenant()];
}, 60_000);

const countOf = (tenant: TestTenant, table: string, vote: string) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE vote_id = $1`,
      [vote],
    );
    return rows[0]?.n;
  });

describe('one vote for each voter', { timeout: 60_000 }, () => {
  it('takes one ballot from a key, and refuses a second', async () => {
    const vote = await openVote(a, ['first', 'second']);
    const [one, two] = vote.options;
    expect(await publicVote(a.slug, vote.id, 'first')).toMatchObject({
      code: 'ok',
      page: { state: 'open', voter: 'ready' },
    });
    expect(await castVote(a.slug, vote.id, 'first', [one ?? ''])).toBe('ok');
    expect(await castVote(a.slug, vote.id, 'first', [two ?? ''])).toBe('voted');
    expect(await publicVote(a.slug, vote.id, 'first')).toMatchObject({ page: { voter: 'voted' } });
    expect(await publicVote(a.slug, vote.id, 'second')).toMatchObject({ page: { voter: 'ready' } });
    expect(await countOf(a, 'grants.vote_ballot', vote.id)).toBe(1);
  });

  it('keeps one ballot of several cast with the same key at the same moment', async () => {
    const vote = await openVote(a, ['raced']);
    const codes = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        castVote(a.slug, vote.id, 'raced', [vote.options[index % 2] ?? '']),
      ),
    );
    expect(codes.filter((code) => code === 'ok')).toHaveLength(1);
    expect(codes.filter((code) => code === 'voted')).toHaveLength(5);
    expect(await countOf(a, 'grants.vote_ballot', vote.id)).toBe(1);
    expect(await countOf(a, 'grants.vote_mark', vote.id)).toBe(1);
  });

  it('refuses a key it does not know, and one from another vote', async () => {
    const vote = await openVote(a, ['mine']);
    const other = await openVote(a, ['theirs']);
    const [one] = vote.options;
    expect(await castVote(a.slug, vote.id, 'guess', [one ?? ''])).toBe('unknown');
    expect(await castVote(a.slug, vote.id, 'theirs', [one ?? ''])).toBe('unknown');
    expect(await castVote(b.slug, vote.id, 'mine', [one ?? ''])).toBe('not_found');
    expect(await castVote('no-such-funder', vote.id, 'mine', [one ?? ''])).toBe('not_found');
    expect(other.id).not.toBe(vote.id);
  });

  it('takes votes only between the opening and closing times', async () => {
    const early = await openVote(a, ['key'], { opens_at: hours(1) });
    expect(await castVote(a.slug, early.id, 'key', [early.options[0] ?? ''])).toBe('not_open');
    const late = await openVote(a, ['key']);
    await asMigratorIn(a.id, (client) => closeVote(client, late.id));
    expect(await castVote(a.slug, late.id, 'key', [late.options[0] ?? ''])).toBe('closed');
    expect(await publicVote(a.slug, late.id)).toMatchObject({ page: { state: 'closed' } });
  });
});

describe('what a ballot may say', { timeout: 60_000 }, () => {
  it('refuses a ballot that breaks the rules, and leaves the voter their vote', async () => {
    const other = await openVote(a, []);
    const vote = await openVote(a, ['k'], { kind: 'several', max_choices: 2 }, [null, null, null]);
    const [one = '', two = '', three = ''] = vote.options;
    const cast = (choices: readonly (string | null)[]) => castVote(a.slug, vote.id, 'k', choices);
    expect(await cast([])).toBe('invalid');
    expect(await cast([one, one])).toBe('invalid');
    expect(await cast([one, two, three])).toBe('invalid');
    expect(await cast([one, null])).toBe('invalid');
    expect(await cast([one, other.options[0] ?? ''])).toBe('invalid');
    expect(await cast([two, one])).toBe('ok');
  });

  it('holds a shared budget to what there is', async () => {
    const vote = await openVote(
      a,
      ['k'],
      { kind: 'budget', budget_minor: 100_00 },
      [60_00, 50_00, 40_00],
    );
    const [sixty = '', fifty = '', forty = ''] = vote.options;
    expect(await castVote(a.slug, vote.id, 'k', [sixty, fifty])).toBe('invalid');
    expect(await castVote(a.slug, vote.id, 'k', [sixty, forty])).toBe('ok');
  });

  it("keeps a ranked ballot's order, and no other's", async () => {
    const kept = async (kind: string) => {
      const vote = await openVote(a, ['k'], { kind, max_choices: 3 }, [null, null, null]);
      const order = [...vote.options].sort().reverse();
      expect(await castVote(a.slug, vote.id, 'k', order)).toBe('ok');
      const choices = await asMigratorIn(a.id, async (client) => {
        const { rows } = await client.query<{ choices: string[] }>(
          'SELECT choices FROM grants.vote_ballot WHERE vote_id = $1',
          [vote.id],
        );
        return rows[0]?.choices;
      });
      return { choices, order };
    };
    const ranked = await kept('ranked');
    expect(ranked.choices).toEqual(ranked.order);
    const several = await kept('several');
    expect(several.choices).toEqual([...several.order].sort());
  });
});

describe('a secret ballot', { timeout: 60_000 }, () => {
  it('hides marks and ballots from the console until voting closes, for good', async () => {
    const vote = await openVote(a, ['k']);
    await castVote(a.slug, vote.id, 'k', [vote.options[0] ?? '']);
    const seen = () =>
      asRoleIn('app_api', a.id, async (client) => {
        const read = async (table: string) =>
          (await client.query(`SELECT 1 FROM ${table} WHERE vote_id = $1`, [vote.id])).rowCount;
        return {
          marks: await read('grants.vote_mark'),
          ballots: await read('grants.vote_ballot'),
          days: await read('grants.vote_day'),
        };
      });
    expect(await seen()).toEqual({ marks: 0, ballots: 0, days: 1 });

    await asRoleIn('app_api', a.id, async (client) => {
      const change = (sql: string) => outcome(client, sql, [vote.id]);
      expect(
        await change("UPDATE grants.vote SET closes_at = now() - interval '1 day' WHERE id = $1"),
      ).toBe(REFUSED);
      expect(await change('UPDATE grants.vote SET title = title || $$!$$ WHERE id = $1')).toBe(
        REFUSED,
      );
      expect(await change("UPDATE grants.vote SET status = 'counted' WHERE id = $1")).toBe(REFUSED);
    });
    await asMigratorIn(a.id, (client) => closeVote(client, vote.id));
    expect(await seen()).toEqual({ marks: 1, ballots: 1, days: 1 });
    await asRoleIn('app_api', a.id, async (client) => {
      expect(
        await outcome(
          client,
          "UPDATE grants.vote SET closes_at = now() + interval '1 day' WHERE id = $1",
          [vote.id],
        ),
      ).toBe(REFUSED);
    });
  });

  it('gives no app role a way to write or change one', async () => {
    await withClient('migrator', async (client) => {
      const { rows } = await client.query<{ grant: string }>(
        `SELECT g.grantee || ' ' || g.privilege_type || ' ' || g.table_name AS grant
           FROM information_schema.column_privileges g
          WHERE g.table_schema = 'grants' AND g.table_name IN ('vote_mark', 'vote_ballot')
            AND g.privilege_type <> 'SELECT' AND g.grantee LIKE 'app\\_%'`,
      );
      expect(rows).toEqual([]);
    });
  });

  it('writes nothing with a ballot that says who cast it or when', async () => {
    const vote = await openVote(a, ['k']);
    await castVote(a.slug, vote.id, 'k', [vote.options[0] ?? '']);
    await asMigratorIn(a.id, async (client) => {
      const { rows: columns } = await client.query<{ name: string }>(
        `SELECT attname::text AS name FROM pg_catalog.pg_attribute
          WHERE attrelid = 'grants.vote_ballot'::regclass AND attnum > 0 AND NOT attisdropped
          ORDER BY attnum`,
      );
      expect(columns.map(({ name }) => name)).toEqual(['tenant_id', 'id', 'vote_id', 'choices']);
      const { rows: events } = await client.query<Record<string, unknown>>(
        `SELECT actor_kind, actor_id, entity_type, entity_id, changes FROM app.audit_event
          WHERE action = 'grants.vote.ballot_cast' AND entity_id = $1`,
        [vote.id],
      );
      expect(events).toEqual([
        {
          actor_kind: 'system',
          actor_id: null,
          entity_type: 'grants.vote',
          entity_id: vote.id,
          changes: {},
        },
      ]);
    });
  });
});

describe('the register', { timeout: 60_000 }, () => {
  it('lets someone sign up once, and replaces a lost link after a wait', async () => {
    const vote = await openVote(a, [], { sign_up: true });
    const [one = ''] = vote.options;
    const join = (key: string) => joinVote(a.slug, vote.id, 'Sam@voters.example.org', key);
    expect(await join('first')).toBe('ok');
    expect(await join('again')).toBe('wait');
    await asMigratorIn(a.id, (client) =>
      client.query(
        "UPDATE grants.vote_voter SET link_sent_at = now() - interval '3 minutes' WHERE vote_id = $1",
        [vote.id],
      ),
    );
    expect(await join('second')).toBe('ok');
    expect(await castVote(a.slug, vote.id, 'first', [one])).toBe('unknown');
    expect(await castVote(a.slug, vote.id, 'second', [one])).toBe('ok');
    expect(await join('third')).toBe('voted');
    expect(await countOf(a, 'grants.vote_voter', vote.id)).toBe(1);
  });

  it('takes only those on the list where there is no signing up, and only the area asked for', async () => {
    const listed = await openVote(a, []);
    expect(await joinVote(a.slug, listed.id, 'kim@voters.example.org', 'k')).toBe('unknown');
    const area = await openVote(a, [], { sign_up: true, postcode_areas: ['EX4', 'TQ'] });
    const from = (outward: string | null, name: string) =>
      joinVote(a.slug, area.id, `${name}@voters.example.org`, name, outward);
    expect(await from('EX4', 'one')).toBe('ok');
    expect(await from('TQ12', 'two')).toBe('ok');
    expect(await from('EX41', 'three')).toBe('outside');
    expect(await from('T1', 'four')).toBe('outside');
    expect(await from(null, 'five')).toBe('outside');
    await asMigratorIn(a.id, (client) => closeVote(client, area.id));
    expect(await from('EX4', 'six')).toBe('closed');
  });

  it('takes nobody off once voting has opened, but gives up their details', async () => {
    const vote = await openVote(a, ['k']);
    await asRoleIn('app_api', a.id, async (client) => {
      expect(
        await outcome(client, 'DELETE FROM grants.vote_voter WHERE vote_id = $1', [vote.id]),
      ).toBe(DENIED);
      expect(
        await outcome(
          client,
          'UPDATE grants.vote_voter SET removed = true, key_hash = NULL WHERE vote_id = $1',
          [vote.id],
        ),
      ).toBe(REFUSED);
      expect(
        await outcome(
          client,
          `INSERT INTO grants.vote_voter (tenant_id, vote_id, route, email, email_key)
           VALUES ($2, $1, 'sign_up', 'x@voters.example.org', 'x@voters.example.org')`,
          [vote.id, a.id],
        ),
      ).toBe(DENIED);
      await insertRow(client, 'grants.vote_voter', {
        ...voterRow(a, vote, 'listed'),
        route: 'list',
        email: 'lee@voters.example.org',
        email_key: 'lee@voters.example.org',
        name: 'Lee Marsh',
      });
      const change = (set: string) =>
        outcome(
          client,
          `UPDATE grants.vote_voter SET ${set} WHERE vote_id = $1 AND route = 'list'`,
          [vote.id],
        );
      expect(await change("email = 'other@voters.example.org'")).toBe(REFUSED);
      expect(await change("email = NULL, email_key = NULL, name = '', key_hash = NULL")).toBe('ok');
    });
  });

  it('goes when its time is up, marks and all, and the ballots stay', async () => {
    const vote = await openVote(a, ['k'], {});
    await castVote(a.slug, vote.id, 'k', [vote.options[0] ?? '']);
    const sweep = () =>
      withClient('app_worker', async (client) => {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [a.id]);
        const { rowCount } = await client.query(
          'DELETE FROM grants.vote_voter WHERE vote_id = $1',
          [vote.id],
        );
        await client.query('COMMIT');
        return rowCount;
      });
    expect(await sweep()).toBe(0);
    await asMigratorIn(a.id, (client) => ageVote(client, vote.id));
    expect(await sweep()).toBe(1);
    expect(await countOf(a, 'grants.vote_mark', vote.id)).toBe(0);
    expect(await countOf(a, 'grants.vote_ballot', vote.id)).toBe(1);
  });
});

describe('the public page', { timeout: 60_000 }, () => {
  it('says nothing of a draft, and gives results only once published', async () => {
    const draft = await asMigratorIn(a.id, (client) => addVote(client, a));
    expect(await publicVote(a.slug, draft.id)).toEqual({ code: 'not_found', page: null });

    const vote = await openVote(a, ['k']);
    await castVote(a.slug, vote.id, 'k', [vote.options[0] ?? '']);
    await asMigratorIn(a.id, async (client) => {
      await closeVote(client, vote.id);
      await insertRow(client, 'grants.vote_count', {
        tenant_id: a.id,
        vote_id: vote.id,
        number: 1,
        voters: 1,
        marks: 1,
        ballots: 1,
        audited: 1,
        results: JSON.stringify([{ optionId: vote.options[0], votes: 1 }]),
        digest: Buffer.alloc(32),
        counted_by: vote.parts.member,
      });
      await client.query("UPDATE grants.vote SET status = 'counted' WHERE id = $1", [vote.id]);
      await client.query('UPDATE grants.vote_option SET goes_forward = true WHERE vote_id = $1', [
        vote.id,
      ]);
      await client.query("UPDATE grants.vote SET status = 'confirmed' WHERE id = $1", [vote.id]);
    });
    const before = await publicVote(a.slug, vote.id);
    expect(before?.page).toMatchObject({ state: 'closed', results: null });
    expect(before?.page?.options.map((option) => option.goesForward)).toEqual([null, null]);
    await asMigratorIn(a.id, (client) =>
      client.query("UPDATE grants.vote SET status = 'published' WHERE id = $1", [vote.id]),
    );
    expect((await publicVote(a.slug, vote.id))?.page).toMatchObject({
      state: 'published',
      results: { ballots: 1, voters: 1 },
    });
  });
});

describe('the vote tables', { timeout: 120_000 }, () => {
  it("keeps each tenant's votes from every other tenant", async () => {
    await expectCrossTenantDenial('grants.vote', async (client, owner) =>
      voteRow(owner, await addParts(client, owner)),
    );
  });

  it('keeps the ballot paper from every other tenant', async () => {
    await expectCrossTenantDenial('grants.vote_option', async (client, owner) => {
      const vote = await addVote(client, owner, {}, []);
      return {
        tenant_id: owner.id,
        vote_id: vote.id,
        application_id: await insertRow(
          client,
          'grants.application',
          applicationRow(owner, vote.parts),
        ),
        position: 1,
        title: 'A project',
        created_by: vote.parts.member,
        updated_by: vote.parts.member,
      };
    });
  });

  it('keeps the register from every other tenant', async () => {
    await expectCrossTenantDenial(
      'grants.vote_voter',
      async (client, owner) => voterRow(owner, await addVote(client, owner), 'key'),
      // The worker may remove a register whose time is up, so each row's is.
      (owner, row) =>
        asMigratorIn(owner.id, async (client) => {
          const id = await insertRow(client, 'grants.vote_voter', row);
          await ageVote(client, String(row.vote_id));
          return id;
        }),
    );
  });

  it('keeps marks, ballots and turnout from every other tenant', async () => {
    await expectCrossTenantDenial('grants.vote_mark', async (client, owner) => {
      const vote = await addVote(client, owner);
      const voter = await insertRow(client, 'grants.vote_voter', voterRow(owner, vote, 'key'));
      await setVote(client, vote.id);
      await closeVote(client, vote.id);
      return { tenant_id: owner.id, vote_id: vote.id, voter_id: voter };
    });
    await expectCrossTenantDenial('grants.vote_ballot', async (client, owner) => {
      const vote = await addVote(client, owner);
      await setVote(client, vote.id);
      await closeVote(client, vote.id);
      return { tenant_id: owner.id, vote_id: vote.id, choices: [vote.options[0]] };
    });
    await expectCrossTenantDenial('grants.vote_day', async (client, owner) => ({
      tenant_id: owner.id,
      vote_id: (await addVote(client, owner)).id,
      day: '2027-01-01',
      ballots: 1,
    }));
  });

  it('keeps the counts from every other tenant', async () => {
    await expectCrossTenantDenial('grants.vote_count', async (client, owner) => {
      const vote = await addVote(client, owner);
      return {
        tenant_id: owner.id,
        vote_id: vote.id,
        number: 1,
        voters: 0,
        marks: 0,
        ballots: 0,
        audited: 0,
        results: '[]',
        digest: Buffer.alloc(32),
        counted_by: vote.parts.member,
      };
    });
  });
});
