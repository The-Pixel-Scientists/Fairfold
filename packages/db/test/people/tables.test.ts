// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people tables' own rules (migrations 0425 to 0427): one open
// application each, scores fixed once sent, a check with nowhere to put what
// it says, and clearing a candidate, which waits for their time to be up or
// for their erasure and then leaves nothing that is about them.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { addErasureRequest, callAs, erase, rowsOf } from '../erasure/fixtures.ts';
import { addFormsParts, responseRow } from '../forms/fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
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
  addCandidateParts,
  addVacancyParts,
  candidateRow,
  documentRow,
  insertOutcome,
  monitoringRow,
  moveRow,
  namedRefereeRow,
  offerCheckRow,
  offerRow,
  referenceAnswerRow,
  referenceRow,
  scoreRow,
  settingRow,
  sheetRow,
  slotRow,
  stageRow,
  vacancyRow,
  type CandidateParts,
} from './fixtures.ts';

const CHECK = '23514';
const UNIQUE = '23505';
const REFUSED = '42501';
const FINAL = '55000';
const CLEAR = 'SELECT people.clear_candidate($1) AS cleared';

let tenant: TestTenant;
let parts: CandidateParts;

beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, async (client) => {
    const added = await addCandidateParts(client, tenant);
    await insertRow(client, 'people.setting', settingRow(tenant, added.member));
    return added;
  });
}, 60_000);

/** The SQLSTATE of a statement run by a role in the tenant, always undone, or ok. */
const run = (role: 'app_api' | 'app_worker', text: string, values: unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const insert = (table: string, row: Row) => insertOutcome('app_api', tenant, table, row);

describe('a vacancy', { timeout: 60_000 }, () => {
  it('has a currency with its pay, a summary once open and a day once closed', async () => {
    const vacancy = (change: Row) =>
      insert('people.vacancy', vacancyRow(tenant, parts.member, change));
    expect(await vacancy({ salary_from_minor: 2_800_000, currency: 'GBP' })).toBe('ok');
    expect(await vacancy({ salary_from_minor: 2_800_000 })).toBe(CHECK);
    expect(
      await vacancy({ salary_from_minor: 3_000_000, salary_to_minor: 2_800_000, currency: 'GBP' }),
    ).toBe(CHECK);
    expect(await vacancy({ score_words: ['Only one'] })).toBe(CHECK);
    expect(await vacancy({ status: 'asked' })).toBe(CHECK);
    expect(
      await run('app_api', "UPDATE people.vacancy SET status = 'open' WHERE id = $1", [
        parts.vacancy,
      ]),
    ).toBe(CHECK);
    expect(
      await run('app_api', "UPDATE people.vacancy SET status = 'closed' WHERE id = $1", [
        parts.vacancy,
      ]),
    ).toBe(CHECK);
  });
});

describe('a candidate', { timeout: 60_000 }, () => {
  it('has one open application for a job, and is never deleted', async () => {
    expect(
      await insert('people.candidate', candidateRow(tenant, parts, parts.person, { number: 2 })),
    ).toBe(UNIQUE);
    expect(
      await run('app_api', 'DELETE FROM people.candidate WHERE id = $1', [parts.candidate]),
    ).toBe(REFUSED);
    expect(
      await run('app_api', 'UPDATE people.candidate SET cleared_at = now() WHERE id = $1', [
        parts.candidate,
      ]),
    ).toBe(REFUSED);
  });

  it('has nowhere to put what a check says', async () => {
    const names = await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ name: string }>(
        `SELECT attname AS name FROM pg_catalog.pg_attribute
          WHERE attrelid = 'people.offer_check'::regclass AND attnum > 0 AND NOT attisdropped
          ORDER BY attnum`,
      );
      return rows.map((row) => row.name);
    });
    expect(names).toEqual([
      'tenant_id',
      'id',
      'candidate_id',
      'item_id',
      'level',
      'seen_on',
      'seen_by',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
    ]);
    const check = (change: Row) =>
      insertOutcome('migrator', tenant, 'people.offer_check', offerCheckRow(tenant, parts, change));
    expect(await check({ seen_on: '2026-11-01', seen_by: parts.member, level: 'Basic' })).toBe(
      'ok',
    );
    expect(await check({ seen_on: '2026-11-01' })).toBe(CHECK);
    expect(await check({ level: 'Basic' })).toBe(CHECK);
  });
});

describe('a scoring sheet', { timeout: 60_000 }, () => {
  it('is fixed once it is sent, until it is sent back', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const sheet = await insertRow(client, 'people.sheet', sheetRow(tenant, parts));
      const score = await insertRow(client, 'people.score', scoreRow(tenant, parts, sheet));
      const change = (text: string, id: string) => outcome(client, text, [id]);
      const setScore = 'UPDATE people.score SET score = 0 WHERE id = $1';
      const setComment = "UPDATE people.sheet SET comment = 'Synthetic view' WHERE id = $1";
      expect(await change(setScore, score)).toBe('ok');
      await client.query('UPDATE people.sheet SET submitted_at = now() WHERE id = $1', [sheet]);
      expect(await change(setScore, score)).toBe(CHECK);
      expect(await change(setComment, sheet)).toBe(CHECK);
      await client.query('UPDATE people.sheet SET submitted_at = NULL WHERE id = $1', [sheet]);
      expect(await change(setScore, score)).toBe('ok');
      expect(await change(setComment, sheet)).toBe('ok');
    });
  });
});

describe('a reference', { timeout: 60_000 }, () => {
  it('never changes once it is given, except to say it was read', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'people.reference', referenceRow(tenant, parts));
      const answer = await insertRow(
        client,
        'people.reference_answer',
        referenceAnswerRow(tenant, id),
      );
      const change = (text: string, on = id) => outcome(client, text, [on]);
      const write = "UPDATE people.reference_answer SET answer = 'Synthetic words' WHERE id = $1";
      const give = `UPDATE people.reference
                       SET status = 'given', token_hash = NULL, answered_at = now() WHERE id = $1`;
      expect(await change("UPDATE people.reference SET status = 'given' WHERE id = $1")).toBe(
        CHECK,
      );
      expect(await change('UPDATE people.reference SET read_at = now() WHERE id = $1')).toBe(CHECK);
      expect(await change(write, answer)).toBe('ok');
      await client.query(give, [id]);
      expect(await change(write, answer)).toBe(FINAL);
      expect(await change('UPDATE people.reference SET asks = 2 WHERE id = $1')).toBe(FINAL);
      expect(await change('UPDATE people.reference SET read_at = now() WHERE id = $1')).toBe('ok');
      const { text, values } = insertStatement(
        client,
        'people.reference_answer',
        referenceAnswerRow(tenant, id, { position: 1 }),
      );
      expect(await outcome(client, text, values)).toBe(FINAL);
    });
  });

  it('is asked of one address once for each candidate', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      await insertRow(client, 'people.reference', referenceRow(tenant, parts));
      await expect(
        insertRow(
          client,
          'people.reference',
          referenceRow(tenant, parts, { email: 'Referee@example.org' }),
        ),
      ).rejects.toMatchObject({ code: UNIQUE });
    });
  });
});

describe('a referee the candidate named', { timeout: 60_000 }, () => {
  it('is named once, says how they know them, and never changes', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const id = await insertRow(client, 'people.named_referee', namedRefereeRow(tenant, parts));
      const again = insertStatement(
        client,
        'people.named_referee',
        namedRefereeRow(tenant, parts, { email: 'Referee@Example.org' }),
      );
      expect(await outcome(client, again.text, again.values)).toBe(UNIQUE);
      const unsaid = insertStatement(
        client,
        'people.named_referee',
        namedRefereeRow(tenant, parts, { email: 'other@example.org', capacity: '' }),
      );
      expect(await outcome(client, unsaid.text, unsaid.values)).toBe(CHECK);
      const change = "UPDATE people.named_referee SET name = 'Someone Else' WHERE id = $1";
      expect(await outcome(client, change, [id])).not.toBe('ok');
      expect(await outcome(client, 'DELETE FROM people.named_referee WHERE id = $1', [id])).toBe(
        'ok',
      );
    });
  });
});

describe('an interview slot', { timeout: 60_000 }, () => {
  it('goes to one candidate once a stage, and only one who came or was missed was booked', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const booked = { candidate_id: parts.candidate, booked_at: '2026-11-20T10:00:00Z' };
      await insertRow(client, 'people.slot', slotRow(tenant, parts, booked));
      const { text, values } = {
        text: `UPDATE people.slot SET outcome = 'came' WHERE id = $1`,
        values: [await insertRow(client, 'people.slot', slotRow(tenant, parts))],
      };
      expect(await outcome(client, text, values)).toBe(CHECK);
    });
    expect(
      await insert('people.slot', slotRow(tenant, parts, { ends_at: '2026-11-25T10:00:00Z' })),
    ).toBe(CHECK);
  });
});

describe('clearing a candidate', { timeout: 60_000 }, () => {
  interface Full extends CandidateParts {
    readonly file: string;
    readonly response: string;
    readonly reference: string;
  }

  /** A candidate with something in every table, whose application ended `months` ago. */
  const addFull = (kind: string, months: number | null): Promise<Full> =>
    asMigratorIn(tenant.id, async (client: pg.ClientBase) => {
      const added = await addCandidateParts(client, tenant, { message: 'Synthetic message' });
      const stage = await insertRow(
        client,
        'people.stage',
        stageRow(tenant, added.member, { kind }),
      );
      const own = { ...added, stage };
      const form = await addFormsParts(client, tenant);
      const response = await insertRow(
        client,
        'forms.response',
        responseRow(tenant, { ...form, person: own.person }),
      );
      await client.query(
        `UPDATE people.candidate SET stage_id = $2, response_id = $3, note = 'Synthetic note',
                ended_at = now() - make_interval(months => $4::integer, days => 1) WHERE id = $1`,
        [own.candidate, stage, response, months],
      );
      await insertRow(
        client,
        'people.stage_move',
        moveRow(tenant, own, { note: 'Synthetic reason' }),
      );
      const sheet = await insertRow(
        client,
        'people.sheet',
        sheetRow(tenant, own, { comment: 'Synthetic view' }),
      );
      await insertRow(client, 'people.score', scoreRow(tenant, own, sheet, { note: 'Synthetic' }));
      await client.query('UPDATE people.sheet SET submitted_at = now() WHERE id = $1', [sheet]);
      await insertRow(client, 'people.offer', offerRow(tenant, own, { terms: 'Synthetic terms' }));
      await insertRow(client, 'people.offer_check', offerCheckRow(tenant, own));
      await insertRow(client, 'people.monitoring_response', monitoringRow(tenant, own));
      await insertRow(client, 'people.named_referee', namedRefereeRow(tenant, own));
      const reference = await insertRow(client, 'people.reference', referenceRow(tenant, own));
      await insertRow(client, 'people.reference_answer', referenceAnswerRow(tenant, reference));
      const file = await addFile(client, tenant, own.member);
      await insertRow(client, 'people.document', documentRow(tenant, own, file));
      return { ...own, file, response, reference };
    });

  const expectCleared = async (own: Full) => {
    const [candidate] = await rowsOf(tenant, 'people.candidate', 'id', own.candidate);
    expect(candidate).toMatchObject({
      number: 1,
      person_id: null,
      response_id: null,
      message: '',
      note: '',
    });
    expect(candidate?.['cleared_at']).not.toBeNull();
    for (const table of [
      'document',
      'offer_check',
      'monitoring_response',
      'named_referee',
      'reference',
    ]) {
      expect(await rowsOf(tenant, `people.${table}`, 'candidate_id', own.candidate), table).toEqual(
        [],
      );
    }
    expect(await rowsOf(tenant, 'people.reference_answer', 'reference_id', own.reference)).toEqual(
      [],
    );
    const [sheet] = await rowsOf(tenant, 'people.sheet', 'candidate_id', own.candidate);
    expect(sheet).toMatchObject({ comment: '' });
    expect(await rowsOf(tenant, 'people.score', 'sheet_id', sheet?.['id'] as string)).toMatchObject(
      [{ score: 1, note: '' }],
    );
    expect(await rowsOf(tenant, 'people.stage_move', 'candidate_id', own.candidate)).toMatchObject([
      { note: '' },
    ]);
    expect(await rowsOf(tenant, 'people.offer', 'candidate_id', own.candidate)).toMatchObject([
      { terms: '' },
    ]);
    expect(await rowsOf(tenant, 'forms.response', 'id', own.response)).toMatchObject([
      { answers: {} },
    ]);
    const [file] = await rowsOf(tenant, 'app.file', 'id', own.file);
    expect(file?.['released_at']).not.toBeNull();
  };

  it('waits for the time the organisation keeps an unsuccessful one', async () => {
    const early = await addFull('unsuccessful', 5);
    expect(await callAs('app_worker', tenant, CLEAR, [early.candidate])).toEqual({ code: FINAL });
    const open = await addFull('sift', null);
    expect(await callAs('app_worker', tenant, CLEAR, [open.candidate])).toEqual({ code: FINAL });
    // Someone hired is kept for a time of their own.
    const hired = await addFull('hired', 7);
    expect(await callAs('app_worker', tenant, CLEAR, [hired.candidate])).toEqual({ code: FINAL });

    const due = await addFull('unsuccessful', 6);
    expect(await callAs('app_worker', tenant, CLEAR, [due.candidate])).toEqual({
      row: { cleared: true },
    });
    await expectCleared(due);
    expect(await callAs('app_worker', tenant, CLEAR, [due.candidate])).toEqual({
      row: { cleared: false },
    });
  });

  it.each(['portal', 'staff'])(
    'takes away their own account, and keeps what staff did, for one added by %s',
    async (source) => {
      const parts = await asMigratorIn(tenant.id, async (client) => {
        const staff = await addVacancyParts(client, tenant);
        const own = await addMember(client, tenant, ['applicant']);
        const { rows } = await client.query<{ user_id: string }>(
          'SELECT user_id FROM app.membership WHERE id = $1',
          [own],
        );
        const person = await addPerson(client, tenant, { user_id: rows[0]?.user_id });
        const adder = source === 'portal' ? own : staff.member;
        const candidate = await insertRow(
          client,
          'people.candidate',
          candidateRow(tenant, staff, person, {
            source,
            created_by: adder,
            updated_by: own,
            ended_at: '2025-01-01T09:00:00Z',
          }),
        );
        const at = { ...staff, person, candidate };
        const theirs = { updated_by: own };
        await insertRow(client, 'people.stage_move', moveRow(tenant, at, { created_by: own }));
        await insertRow(client, 'people.stage_move', moveRow(tenant, at));
        await insertRow(client, 'people.offer', offerRow(tenant, at, theirs));
        // One they came to, and one they booked and gave back.
        await insertRow(
          client,
          'people.slot',
          slotRow(tenant, at, {
            candidate_id: candidate,
            booked_at: '2024-11-20T09:00:00Z',
            ...theirs,
          }),
        );
        await insertRow(client, 'people.slot', slotRow(tenant, at, theirs));
        return { ...at, own, adder };
      });
      expect(await callAs('app_worker', tenant, CLEAR, [parts.candidate])).toEqual({
        row: { cleared: true },
      });
      expect(await rowsOf(tenant, 'people.candidate', 'id', parts.candidate)).toMatchObject([
        { created_by: source === 'portal' ? null : parts.member, updated_by: null },
      ]);
      const moves = await rowsOf(tenant, 'people.stage_move', 'candidate_id', parts.candidate);
      expect(moves.map((row) => row['created_by'])).toEqual(
        expect.arrayContaining([null, parts.member]),
      );
      const offers = await rowsOf(tenant, 'people.offer', 'candidate_id', parts.candidate);
      const slots = await rowsOf(tenant, 'people.slot', 'vacancy_id', parts.vacancy);
      expect(slots).toHaveLength(2);
      for (const row of [...offers, ...slots]) {
        expect(row).toMatchObject({ created_by: parts.member, updated_by: null });
      }
    },
  );

  it('happens at once when they are erased, after which nothing is written about them', async () => {
    const own = await addFull('sift', null);
    const request = await asMigratorIn(tenant.id, (client) =>
      addErasureRequest(client, tenant, own.member, own.person),
    );
    expect(await erase(tenant, own.person, request)).toHaveProperty('row');
    expect(
      await run('app_api', "UPDATE people.candidate SET note = 'Synthetic' WHERE id = $1", [
        own.candidate,
      ]),
    ).toBe(FINAL);
    expect(await insert('people.stage_move', moveRow(tenant, own))).toBe(FINAL);
    expect(
      await run(
        'app_api',
        "UPDATE people.reference_answer SET answer = 'Synthetic' WHERE reference_id = $1",
        [own.reference],
      ),
    ).toBe(FINAL);
    expect(await callAs('app_worker', tenant, CLEAR, [own.candidate])).toEqual({
      row: { cleared: true },
    });
    await expectCleared(own);
    expect(await insert('people.stage_move', moveRow(tenant, own))).toBe(FINAL);
    expect(await insert('people.monitoring_response', monitoringRow(tenant, own))).toBe(FINAL);
  });

  it('is for the worker alone, in its own tenant', async () => {
    const due = await addFull('withdrawn', 7);
    expect(await callAs('app_api', tenant, CLEAR, [due.candidate])).toEqual({ code: REFUSED });
    const other = await createTestTenant();
    expect(await callAs('app_worker', other, CLEAR, [due.candidate])).toEqual({
      row: { cleared: false },
    });
    expect(await callAs('app_worker', undefined, CLEAR, [due.candidate])).toEqual({ code: FINAL });
  });
});
