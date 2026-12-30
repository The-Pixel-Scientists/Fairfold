// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How long references for applicants are kept (migration 0588, ADR 0117):
// app.apply_retention('grant_references') deletes a reference, its answers and
// the people an applicant named a year after the applicant was told the
// decision or withdrew, or after the round closed for an application never
// sent, or at the organisation's own period of 90 days or more. A request
// nobody answered goes 90 days after its link stopped, with that person's name.
// All of it stays while the applicant is on a legal hold, another tenant's is
// never touched, and even the function's owner cannot delete a row under 90
// days old.

import { randomBytes } from 'node:crypto';

import type pg from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { holdRow } from '../privacy/fixtures.ts';
import { asMigratorIn, createTestTenant, insertRow, outcome, type TestTenant } from '../tenants.ts';
import { addSubmission, decisionRow, type Submission } from './decision-fixtures.ts';

const YEAR = 365;
const MINIMUM = 90;
const LINK_DAYS = 21;

let tenant: TestTenant;
let submission: Submission;

/** Work on rows as they stand after years, which only time makes, so the tables' own rules are off. */
const asPast = <Result>(within: TestTenant, work: (client: pg.ClientBase) => Promise<Result>) =>
  asMigratorIn(within.id, async (client) => {
    const tables = ['application', 'decision', 'reference', 'reference_answer', 'named_referee'];
    for (const table of tables) {
      await client.query(`ALTER TABLE grants.${table} DISABLE TRIGGER USER`);
    }
    const result = await work(client);
    for (const table of tables) {
      await client.query(`ALTER TABLE grants.${table} ENABLE TRIGGER USER`);
    }
    return result;
  });

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

/** Somebody the applicant named, asked `days` ago with one question, and what became of it. */
const ask = (
  days: number,
  status: 'asked' | 'given' | 'declined' = 'given',
  email = 'rowan@example.org',
  [within, about]: readonly [TestTenant, Submission] = [tenant, submission],
) =>
  asPast(within, async (client) => {
    const at = daysAgo(days);
    const who = {
      tenant_id: within.id,
      application_id: about.application,
      name: 'Rowan Referee',
      email,
      capacity: 'A partner on their last project',
      created_by: about.manager,
      created_at: at,
    };
    await insertRow(client, 'grants.named_referee', { ...who, ask_first: false });
    const reference = await insertRow(client, 'grants.reference', {
      ...who,
      status,
      token_hash: status === 'asked' ? randomBytes(32) : null,
      asked_at: at,
      expires_at: daysAgo(days - LINK_DAYS),
      answered_at: status === 'asked' ? null : at,
      updated_by: about.manager,
    });
    await insertRow(client, 'grants.reference_answer', {
      tenant_id: within.id,
      reference_id: reference,
      position: 0,
      question: 'How do you know them?',
      answer: status === 'given' ? 'Synthetic words about them' : '',
      created_at: at,
    });
  });

/** The decision on the application, and how long ago the applicant was told it. */
const decide = (told: number | null) =>
  asPast(tenant, async (client) => {
    const id = await insertRow(client, 'grants.decision', decisionRow(tenant, submission));
    if (told === null) return;
    await client.query(
      'UPDATE grants.decision SET released_by = $2, released_at = $3 WHERE id = $1',
      [id, submission.manager, daysAgo(told)],
    );
  });

/** One night's work, kept, as how many of each went. */
const sweep = () =>
  withClient('app_worker', async (client) => {
    await client.query('BEGIN');
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
    const { rows } = await client.query<{ target: string; deleted: number }>(
      "SELECT target, deleted FROM app.apply_retention('grant_references')",
    );
    await client.query('COMMIT');
    return Object.fromEntries(
      rows.map(({ target, deleted }) => [target.replace('grants.', ''), deleted]),
    );
  });

const left = async (within = tenant) => {
  const { rows } = await asMigratorIn(within.id, (client) =>
    client.query<{ email: string }>('SELECT email FROM grants.reference ORDER BY email'),
  );
  return rows.map(({ email }) => email);
};

/** Sets the organisation's own period, and answers `ok` or the code it was refused with. */
const setPeriod = (days: number) =>
  asMigratorIn(tenant.id, async (client) => {
    const set = `INSERT INTO app.retention_policy (tenant_id, policy, days, created_by, updated_by)
                 VALUES ($1, 'grant_references', $2, $3, $3)`;
    const values = [tenant.id, days, submission.manager];
    const answer = await outcome(client, set, values);
    if (answer === 'ok') await client.query(set, values);
    return answer;
  });

const ONE = { reference_answer: 1, named_referee: 1, reference: 1 };
const NONE = { reference_answer: 0, named_referee: 0, reference: 0 };

beforeEach(async () => {
  tenant = await createTestTenant();
  submission = await asMigratorIn(tenant.id, (client) => addSubmission(client, tenant));
});

describe("app.apply_retention('grant_references')", { timeout: 60_000 }, () => {
  it('deletes a reference, its answers and the name a year after the applicant was told', async () => {
    await ask(YEAR + 60);
    await decide(YEAR + 1);
    expect(await sweep()).toEqual(ONE);
    expect(await sweep()).toEqual(NONE);
  });

  it.each([
    ['told less than a year ago', YEAR - 1],
    ['decided, and never told', null],
  ])('keeps everything about an applicant %s', async (_, told) => {
    await ask(YEAR + 60);
    await ask(YEAR + 60, 'declined', 'sam@example.org');
    await decide(told);
    expect(await sweep()).toEqual(NONE);
  });

  it('keeps everything about an application still being considered, however old', async () => {
    await ask(YEAR * 3);
    expect(await sweep()).toEqual(NONE);
  });

  it('counts a year from a withdrawal, and from the round closing for one never sent', async () => {
    const change = (set: string, days: number) =>
      asPast(tenant, (client) =>
        client.query(`UPDATE grants.application SET ${set} WHERE id = $1`, [
          submission.application,
          daysAgo(days),
        ]),
      );
    await ask(YEAR + 60);
    await change(
      "status = 'withdrawn', submitted_at = $2::timestamptz - interval '9 days', withdrawn_at = $2",
      YEAR - 1,
    );
    expect(await sweep()).toEqual(NONE);
    await change('withdrawn_at = $2', YEAR + 1);
    expect(await sweep()).toEqual(ONE);

    await ask(YEAR + 60);
    await asPast(tenant, async (client) => {
      await client.query(
        `UPDATE grants.application
            SET status = 'draft', submitted_at = NULL, stage_id = NULL, withdrawn_at = NULL
          WHERE id = $1`,
        [submission.application],
      );
    });
    const close = (days: number) =>
      asMigratorIn(tenant.id, async (client) => {
        await client.query('ALTER TABLE grants.round DISABLE TRIGGER USER');
        await client.query('UPDATE grants.round SET opens_at = $2, closes_at = $3 WHERE id = $1', [
          submission.parts.round,
          daysAgo(days + 30),
          daysAgo(days),
        ]);
        await client.query('ALTER TABLE grants.round ENABLE TRIGGER USER');
      });
    await close(YEAR - 1);
    expect(await sweep()).toEqual(NONE);
    await close(YEAR + 1);
    expect(await sweep()).toEqual(ONE);
  });

  it('deletes a request nobody answered 90 days after its link stopped, with that name alone', async () => {
    await ask(MINIMUM + LINK_DAYS + 1, 'asked', 'old@example.org');
    await ask(MINIMUM + LINK_DAYS - 1, 'asked', 'waiting@example.org');
    await ask(MINIMUM + LINK_DAYS + 1, 'declined', 'declined@example.org');
    await ask(MINIMUM + LINK_DAYS + 1, 'given', 'given@example.org');
    expect(await sweep()).toEqual(ONE);
    expect(await left()).toEqual([
      'declined@example.org',
      'given@example.org',
      'waiting@example.org',
    ]);
  });

  it('keeps to a period the organisation set, of 90 days or more', async () => {
    expect(await setPeriod(MINIMUM - 1)).toBe('23514');
    await ask(YEAR + 60);
    await decide(MINIMUM + 1);
    expect(await sweep()).toEqual(NONE);
    expect(await setPeriod(MINIMUM)).toBe('ok');
    expect(await sweep()).toEqual(ONE);
  });

  it('keeps everything while the applicant is on a legal hold', async () => {
    await ask(YEAR + 60);
    await ask(YEAR + 60, 'asked', 'sam@example.org');
    await decide(YEAR + 1);
    const hold = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ person: string }>(
        'SELECT applicant_person_id AS person FROM grants.application WHERE id = $1',
        [submission.application],
      );
      return insertRow(
        client,
        'privacy.legal_hold',
        holdRow(tenant, rows[0]?.person ?? '', submission.manager),
      );
    });
    expect(await sweep()).toEqual(NONE);
    await asMigratorIn(tenant.id, (client) =>
      client.query('UPDATE privacy.legal_hold SET lifted_by = $2 WHERE id = $1', [
        hold,
        submission.manager,
      ]),
    );
    expect(await sweep()).toEqual({ reference_answer: 2, named_referee: 2, reference: 2 });
  });

  it("never touches another tenant's", async () => {
    const other = await createTestTenant();
    const theirs = await asMigratorIn(other.id, (client) => addSubmission(client, other));
    await ask(YEAR, 'asked', 'theirs@example.org', [other, theirs]);
    expect(await sweep()).toEqual(NONE);
    expect(await left(other)).toEqual(['theirs@example.org']);
  });

  it("holds even the function's owner to rows 90 days old, and lets nobody else call the rest", async () => {
    await ask(MINIMUM - 1);
    await asMigratorIn(tenant.id, async (client) => {
      await client.query('SET LOCAL ROLE owner_app_apply_retention');
      for (const table of ['reference_answer', 'named_referee', 'reference']) {
        const { rowCount } = await client.query(
          `DELETE FROM grants.${table} WHERE tenant_id = $1`,
          [tenant.id],
        );
        expect(rowCount, table).toBe(0);
      }
    });
    for (const role of ['app_api', 'app_worker'] as const) {
      await withClient(role, async (client) => {
        await client.query('BEGIN');
        await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
        const direct = 'SELECT * FROM grants.clear_due_references(1)';
        expect(await outcome(client, direct, []), role).toBe('42501');
        await client.query('ROLLBACK');
      });
    }
  });
});
