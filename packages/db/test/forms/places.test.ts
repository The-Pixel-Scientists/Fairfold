// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A form's places, one response from each person, and following responses up
// (migration 0458), and the waiting list (migration 0464): the last place goes to one of two people who ask at
// once; a response marked as spam gives its place back; an anonymous form
// counts signed-in responses too; a repeat of the request that took the
// last place still gets its answer; the database sets when a response was
// followed up; a note is added and never changed, and has the
// response's end date.

import type pg from 'pg';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { withClient } from '../connect.ts';
import { addPerson } from '../party/fixtures.ts';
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
import {
  addFormsParts,
  formRow,
  hash,
  insertOutcome,
  noteRow,
  responseRow,
  submit,
  SUBMIT,
  submitValues,
  switchFormsOn,
  watcherRow,
  type FormsParts,
  type Submitted,
} from './fixtures.ts';

let tenant: TestTenant;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, (client) => switchFormsOn(client, tenant));
});

const formWith = (change: Row): Promise<FormsParts> =>
  asMigratorIn(tenant.id, (client) => addFormsParts(client, tenant, change));

const person = () => asMigratorIn(tenant.id, (client) => addPerson(client, tenant));

/** Add a response as app_api and commit: ok, or the constraint that refused it. */
async function answer(parts: FormsParts, change: Row = {}): Promise<string> {
  try {
    await withClient('app_api', async (client) => {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
      const row = responseRow(tenant, parts, change);
      const { text, values } = insertStatement(client, 'forms.response', row);
      await client.query(text, values);
      await client.query('COMMIT');
    });
    return 'ok';
  } catch (error) {
    return (error as { constraint?: string }).constraint ?? String(error);
  }
}

const asApi = <T>(run: (client: pg.Client) => Promise<T>) => asRoleIn('app_api', tenant.id, run);

describe("a form's places", { timeout: 60_000 }, () => {
  it('go to one of two people who ask for the last at once', async () => {
    const parts = await formWith({ response_limit: 3 });
    const people = await Promise.all([person(), person(), person(), person(), person(), person()]);
    const outcomes = await Promise.all(people.map((who) => answer({ ...parts, person: who })));
    expect(outcomes.toSorted()).toEqual([
      'ok',
      'ok',
      'ok',
      'response_places',
      'response_places',
      'response_places',
    ]);
  });

  it('are taken by a draft only once it is submitted', async () => {
    const parts = await formWith({ response_limit: 1 });
    expect(await answer(parts, { status: 'draft' })).toBe('ok');
    expect(await answer({ ...parts, person: await person() })).toBe('ok');
    await asApi(async (client) => {
      const submitted = `UPDATE forms.response SET status = 'submitted', updated_by = $2
                          WHERE form_id = $1 AND status = 'draft'`;
      await expect(client.query(submitted, [parts.form, parts.member])).rejects.toMatchObject({
        constraint: 'response_places',
      });
    });
  });

  it('come back when a response is marked as spam', async () => {
    const parts = await formWith({ response_limit: 1 });
    expect(await answer(parts)).toBe('ok');
    const next = { ...parts, person: await person() };
    expect(await answer(next)).toBe('response_places');
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        'UPDATE forms.response SET spam_reason = $1, spam_marked_by = $2 WHERE form_id = $3',
        ['test', parts.member, parts.form],
      ),
    );
    expect(await answer(next)).toBe('ok');
  });

  it('are counted across both ways in, and a repeat still gets its answer', async () => {
    const parts = await formWith({ response_limit: 2 });
    const first = {
      slug: tenant.slug,
      formId: parts.form,
      formVersionId: parts.version,
      keyHash: hash(),
      requestHash: hash(),
    };
    expect(await answer(parts)).toBe('ok');
    const taken = await submit(first);
    expect(taken.code).toBeNull();
    expect(await submit({ ...first, keyHash: hash() })).toEqual({
      response_id: null,
      code: 'full',
    });
    expect(await submit(first)).toEqual({ response_id: taken.response_id, code: null });
    expect(await answer({ ...parts, person: await person() })).toBe('response_places');
  });

  it('give the same receipt when one request for the last place arrives twice at once', async () => {
    const parts = await formWith({ response_limit: 1 });
    const request = {
      slug: tenant.slug,
      formId: parts.form,
      formVersionId: parts.version,
      keyHash: hash(),
      requestHash: hash(),
    };
    await withClient('app_api', async (first) => {
      await first.query('BEGIN');
      const { rows } = await first.query<Submitted>(SUBMIT, submitValues(request));
      const again = submit(request);
      await vi.waitFor(async () => {
        const { rows: waiting } = await first.query<{ count: number }>(
          `SELECT count(*)::int AS count FROM pg_catalog.pg_locks
            WHERE NOT granted AND pg_catalog.pg_backend_pid() = ANY (pg_catalog.pg_blocking_pids(pid))`,
        );
        expect(waiting[0]?.count).toBeGreaterThan(0);
      });
      await first.query('COMMIT');
      expect(rows[0]?.code).toBeNull();
      expect(await again).toEqual({ response_id: rows[0]?.response_id, code: null });
      expect(await submit({ ...request, keyHash: hash() })).toEqual({
        response_id: null,
        code: 'full',
      });
    });
  });

  it('are between 1 and 100,000', async () => {
    const { member } = await formWith({});
    for (const [limit, code] of [
      [0, '23514'],
      [1, 'ok'],
      [100_000, 'ok'],
      [100_001, '23514'],
    ] as const) {
      const row = formRow(tenant, member, { response_limit: limit });
      expect(await insertOutcome('app_api', tenant, 'forms.form', row), String(limit)).toBe(code);
    }
  });
});

describe('a waiting list', { timeout: 60_000 }, () => {
  const LISTED = { response_limit: 1, waiting_list: true, respondents: 'signed_in' };
  const SET = 'UPDATE forms.response SET place = $2 WHERE id = $1';

  /** Sends one response from each of `count` people in turn; answers the form and their ids. */
  async function queue(count: number, change: Row = {}) {
    const parts = await formWith({ ...LISTED, ...change });
    const people = [];
    for (let i = 0; i < count; i += 1) {
      const who = await person();
      expect(await answer({ ...parts, person: who })).toBe('ok');
      people.push(who);
    }
    return { parts, people };
  }

  const placesOf = (client: pg.ClientBase, form: string) =>
    client
      .query<{ id: string; place: string }>(
        'SELECT id, place FROM forms.response WHERE form_id = $1 ORDER BY submitted_at, id',
        [form],
      )
      .then(({ rows }) => rows);

  it('takes whoever comes once the places are taken, and whoever comes while anybody waits', async () => {
    const { parts } = await queue(3);
    await asRoleIn('migrator', tenant.id, async (client) => {
      const [first, second] = await placesOf(client, parts.form);
      await client.query(SET, [first?.id, 'given_up']);
      const late = { ...parts, person: await addPerson(client, tenant) };
      await insertRow(client, 'forms.response', responseRow(tenant, late));
      const places = (await placesOf(client, parts.form)).map(({ place }) => place);
      expect(places.toSorted()).toEqual(['given_up', 'waiting', 'waiting', 'waiting']);
      expect(second?.place).toBe('waiting');
    });
  });

  it('gives a place only while there is one, to one of two who are given the last at once', async () => {
    const { parts } = await queue(3);
    const [first, ...waiting] = await asApi((client) => placesOf(client, parts.form));
    const give = (id: string | undefined, place: string) =>
      withClient('app_api', async (client) => {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenant.id]);
        const said = await client.query(SET, [id, place]).then(
          () => 'ok',
          (error: unknown) => (error as { constraint?: string }).constraint ?? String(error),
        );
        await client.query(said === 'ok' ? 'COMMIT' : 'ROLLBACK');
        return said;
      });
    expect(await give(waiting[0]?.id, 'held')).toBe('response_places');
    expect(await give(first?.id, 'given_up')).toBe('ok');
    const both = await Promise.all(waiting.map(({ id }) => give(id, 'held')));
    expect(both.toSorted()).toEqual(['ok', 'response_places']);
    // Nobody is put back in the queue: they would have lost their turn.
    expect(await give(first?.id, 'waiting')).toBe('response_waits_once');
  });

  it('lets someone who gave up their place answer again, at the end of the list', async () => {
    const { parts, people } = await queue(2, { one_each: true });
    const again = { ...parts, person: people[0] ?? '' };
    expect(await answer(again)).toBe('response_one_each');
    await asMigratorIn(tenant.id, async (client) => {
      const [first] = await placesOf(client, parts.form);
      await client.query(SET, [first?.id, 'given_up']);
    });
    expect(await answer(again)).toBe('ok');
    const places = await asApi((client) => placesOf(client, parts.form));
    expect(places.map(({ place }) => place).toSorted()).toEqual(['given_up', 'waiting', 'waiting']);
    // They have one response that counts, so the one they gave up takes no place beside it.
    const [first] = places;
    await asMigratorIn(tenant.id, async (client) => {
      await client.query('UPDATE forms.form SET response_limit = 9 WHERE id = $1', [parts.form]);
    });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const said = await client.query(SET, [first?.id, 'held']).then(
        () => 'ok',
        (error: unknown) => (error as { constraint?: string }).constraint,
      );
      expect(said).toBe('response_one_each');
    });
  });

  it('is only for a form with places that people sign in to answer', async () => {
    const { member } = await formWith({});
    for (const [change, code] of [
      [LISTED, 'ok'],
      [{ ...LISTED, response_limit: null }, '23514'],
      [{ ...LISTED, respondents: 'both' }, '23514'],
    ] as const) {
      const row = formRow(tenant, member, change);
      expect(await insertOutcome('app_api', tenant, 'forms.form', row)).toBe(code);
    }
  });

  it('is of responses that have been sent: a draft holds and waits for nothing', async () => {
    const parts = await formWith(LISTED);
    const { text, values } = await asApi((client) =>
      Promise.resolve(
        insertStatement(
          client,
          'forms.response',
          responseRow(tenant, parts, { status: 'draft', place: 'given_up' }),
        ),
      ),
    );
    await asRoleIn('migrator', tenant.id, async (client) => {
      expect(await outcome(client, text, values)).toBe('23514');
    });
  });
});

describe('one response from each person', { timeout: 60_000 }, () => {
  it('is kept even when the same person sends two at once', async () => {
    const parts = await formWith({ respondents: 'signed_in', one_each: true });
    const outcomes = await Promise.all([answer(parts), answer(parts)]);
    expect(outcomes.toSorted()).toEqual(['ok', 'response_one_each']);
    expect(await answer({ ...parts, person: await person() })).toBe('ok');
  });

  it('is only for a form people sign in to answer', async () => {
    const { member } = await formWith({});
    for (const [respondents, code] of [
      ['signed_in', 'ok'],
      ['both', '23514'],
      ['anonymous', '23514'],
    ] as const) {
      const row = formRow(tenant, member, { respondents, one_each: true });
      expect(await insertOutcome('app_api', tenant, 'forms.form', row), respondents).toBe(code);
    }
  });
});

describe('following a response up', { timeout: 60_000 }, () => {
  let parts: FormsParts;
  let response: string;
  let draft: string;

  beforeAll(async () => {
    parts = await formWith({});
    await asMigratorIn(tenant.id, async (client) => {
      response = await insertRow(client, 'forms.response', responseRow(tenant, parts));
      draft = await insertRow(
        client,
        'forms.response',
        responseRow(
          tenant,
          { ...parts, person: await addPerson(client, tenant) },
          {
            status: 'draft',
          },
        ),
      );
    });
  });

  const FOLLOW = `UPDATE forms.response SET follow_up = $2, assigned_to = $3, followed_up_by = $4
                   WHERE id = $1 RETURNING follow_up, followed_up_at = now() AS now, followed_up_by`;

  it('records the time and who, and leaves both alone when nothing changes', () =>
    asApi(async (client) => {
      const first = await client.query<Row>(FOLLOW, [
        response,
        'in_hand',
        parts.member,
        parts.member,
      ]);
      expect(first.rows).toEqual([
        { follow_up: 'in_hand', now: true, followed_up_by: parts.member },
      ]);
      const same = await client.query<Row>(FOLLOW, [response, 'in_hand', parts.member, null]);
      expect(same.rows).toEqual(first.rows);
      expect(await outcome(client, FOLLOW, [response, 'done', parts.member, null])).toBe('23514');
      expect(await outcome(client, FOLLOW, [response, 'shelved', null, parts.member])).toBe(
        '23514',
      );
      expect(
        await outcome(client, 'UPDATE forms.response SET followed_up_at = now() WHERE id = $1', [
          response,
        ]),
      ).toBe('42501');
    }));

  it('is only for a submitted response', async () => {
    await asApi(async (client) => {
      expect(await outcome(client, FOLLOW, [draft, 'done', null, parts.member])).toBe('23514');
    });
    const note = noteRow(tenant, draft, parts.member);
    expect(await insertOutcome('app_api', tenant, 'forms.response_note', note)).toBe('23502');
  });

  it('keeps a note as it was written, for as long as the response', () =>
    asApi(async (client) => {
      const id = await insertRow(
        client,
        'forms.response_note',
        noteRow(tenant, response, parts.member),
      );
      const { rows } = await client.query<Row>(
        `SELECT n.retain_until = r.retain_until AS kept
           FROM forms.response_note n JOIN forms.response r ON r.id = n.response_id
          WHERE n.id = $1`,
        [id],
      );
      expect(rows).toEqual([{ kept: true }]);
      for (const statement of [
        "UPDATE forms.response_note SET body = 'Changed' WHERE id = $1",
        'DELETE FROM forms.response_note WHERE id = $1',
      ]) {
        expect(await outcome(client, statement, [id]), statement).toBe('42501');
      }
    }));
});

describe('watching a form', { timeout: 60_000 }, () => {
  it('is once for each member, changed only in how often by app_api', async () => {
    const { form, member } = await formWith({});
    await asApi(async (client) => {
      const id = await insertRow(client, 'forms.form_watcher', watcherRow(tenant, form, member));
      const again = insertStatement(client, 'forms.form_watcher', watcherRow(tenant, form, member));
      expect(await outcome(client, again.text, again.values)).toBe('23505');
      const change = "UPDATE forms.form_watcher SET how_often = 'daily' WHERE id = $1";
      expect(await outcome(client, change, [id])).toBe('ok');
      const told = 'UPDATE forms.form_watcher SET told_until = now() WHERE id = $1';
      expect(await outcome(client, told, [id])).toBe('42501');
      expect(await outcome(client, 'DELETE FROM forms.form_watcher WHERE id = $1', [id])).toBe(
        'ok',
      );
    });
  });
});
