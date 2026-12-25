// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance tables that name a person, against the test database.
// Subject access, as app_worker, lists a person's seats, declared interests
// and votes and nobody else's. Erasure, as app_worker after the party is
// erased, overwrites what they declared and keeps the seats and votes. A
// merge, as app_api, moves the loser's rows to the survivor, except where
// the survivor already holds the same seat or vote.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { partyErasure, partyErasureTarget } from '@pixel-scientists/party/server';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  accessRow,
  addGovernanceParts,
  answerRow,
  attendanceRow,
  commentRow,
  confirmationRow,
  decisionRow,
  interestRow,
  meetingCommentRow,
  proposalRow,
  seatRow,
  voteRow,
  type GovernanceParts,
} from '../../../../packages/db/test/governance/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './context.ts';
import { governanceErasure } from './erasure.ts';
import { governanceRepoint } from './repoint.ts';
import { governanceSubjectData, subjectTables, withheldColumns } from './subject-data.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly parts: GovernanceParts;
  readonly decision: string;
  /** Sits on the board, has declared an interest and voted. */
  readonly person: string;
  /** Sits on the board and voted, and is never erased or merged. */
  readonly bystander: string;
  readonly seat: string;
  readonly interest: string;
  readonly vote: string;
  readonly attendance: string;
  readonly confirmation: string;
  readonly access: string;
  readonly answer: string;
  readonly comment: string;
  readonly question: string;
}

type Database = ReturnType<typeof createDatabase<unknown>>;

let worker: Database;
let api: Database;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addGovernanceParts(client, tenant);
    const person = await addPerson(client, tenant, { given_name: 'Ada' });
    const bystander = await addPerson(client, tenant, { given_name: 'Grace' });
    const decision = await insertRow(
      client,
      'governance.decision_record',
      decisionRow(tenant, parts),
    );
    const seat = await insertRow(client, 'governance.board_member', seatRow(tenant, parts, person));
    await insertRow(client, 'governance.board_member', seatRow(tenant, parts, bystander));
    const interest = await insertRow(
      client,
      'governance.declared_interest',
      interestRow(tenant, parts.member, person),
    );
    await insertRow(
      client,
      'governance.declared_interest',
      interestRow(tenant, parts.member, bystander),
    );
    const vote = await insertRow(client, 'governance.vote', voteRow(tenant, decision, person));
    await insertRow(
      client,
      'governance.vote',
      voteRow(tenant, decision, bystander, { choice: 'against' }),
    );
    const attendance = await insertRow(
      client,
      'governance.meeting_attendance',
      attendanceRow(tenant, parts, person),
    );
    await insertRow(
      client,
      'governance.meeting_attendance',
      attendanceRow(tenant, parts, bystander, { status: 'apologies' }),
    );
    const [confirmation, access] = [
      await insertRow(
        client,
        'governance.interest_confirmation',
        confirmationRow(tenant, parts.member, person),
      ),
      await insertRow(client, 'governance.trustee_access', accessRow(tenant, parts.member, person)),
    ];
    await insertRow(
      client,
      'governance.interest_confirmation',
      confirmationRow(tenant, parts.member, bystander),
    );
    await insertRow(
      client,
      'governance.trustee_access',
      accessRow(tenant, parts.member, bystander),
    );
    const proposal = await insertRow(client, 'governance.proposal', proposalRow(tenant, parts));
    const [answer, comment] = [
      await insertRow(client, 'governance.proposal_answer', answerRow(tenant, proposal, person)),
      await insertRow(
        client,
        'governance.proposal_comment',
        commentRow(tenant, parts.member, proposal, person),
      ),
    ];
    await insertRow(client, 'governance.proposal_answer', answerRow(tenant, proposal, bystander));
    await insertRow(
      client,
      'governance.proposal_comment',
      commentRow(tenant, parts.member, proposal, bystander),
    );
    const question = await insertRow(
      client,
      'governance.meeting_comment',
      meetingCommentRow(tenant, parts, person),
    );
    await insertRow(
      client,
      'governance.meeting_comment',
      meetingCommentRow(tenant, parts, bystander),
    );
    return {
      tenant,
      parts,
      decision,
      person,
      bystander,
      seat,
      interest,
      vote,
      attendance,
      confirmation,
      access,
      answer,
      comment,
      question,
    };
  });
}

const inWorker = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(fixture.tenant.id), work);
const inApi = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(fixture.tenant.id), work);

interface Stored {
  readonly person_id: string;
  readonly id: string;
  readonly [column: string]: unknown;
}

const stored = (fixture: Fixture, table: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<Stored>(`SELECT * FROM ${table} ORDER BY created_at, id`);
    return rows;
  });

const subject = (partyId: string) => ({
  partyId,
  givenName: null,
  familyName: null,
  email: null,
  accountId: null,
});

beforeAll(async () => {
  const asWorker = databaseSettings('app_worker', 4);
  worker = createDatabase<unknown>({
    host: asWorker.host,
    port: asWorker.port,
    database: asWorker.database,
    password: asWorker.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  const asApi = databaseSettings('app_api', 4);
  api = createDatabase<unknown>({
    host: asApi.host,
    port: asApi.port,
    database: asApi.database,
    password: asApi.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 120_000);

afterAll(async () => {
  await worker.destroy();
  await api.destroy();
});

describe('governanceSubjectData', { timeout: 60_000 }, () => {
  it('lists every classified column of the tables that name a person, which the worker may read', async () => {
    const allowed = await asMigratorIn(a.tenant.id, async (client) => {
      const missing: string[] = [];
      for (const [table, columns] of Object.entries(subjectTables)) {
        const { rows } = await client.query<{ column_name: string }>(
          `SELECT column_name FROM information_schema.columns
            WHERE table_schema || '.' || table_name = $1`,
          [table],
        );
        expect(columns.map(([name]) => name).sort()).toEqual(
          rows
            .map((row) => row.column_name)
            .filter((column) => !(`${table}.${column}` in withheldColumns))
            .sort(),
        );
        for (const [column] of columns) {
          const answer = await client.query<{ ok: boolean }>(
            "SELECT has_column_privilege('app_worker', $1, $2, 'SELECT') AS ok",
            [table, column],
          );
          if (answer.rows[0]?.ok !== true) missing.push(`${table}.${column}`);
        }
      }
      return missing;
    });
    expect(allowed).toEqual([]);
  });

  it("gives a person's seats, interests and votes, and nobody else's", async () => {
    const data = await inWorker(a, (tx) => governanceSubjectData.subjectData(tx, a.person));

    expect(Object.keys(data).sort()).toEqual(Object.keys(subjectTables).sort());
    expect(data['governance.board_member']).toHaveLength(1);
    expect(data['governance.board_member']?.[0]?.['governance.board_member.role']).toEqual({
      value: 'Trustee',
      sensitivity: 'internal',
    });
    expect(
      data['governance.declared_interest']?.[0]?.['governance.declared_interest.summary'],
    ).toEqual({ value: 'Synthetic summary of an interest.', sensitivity: 'personal' });
    expect(
      data['governance.declared_interest']?.[0]?.['governance.declared_interest.declared_on'],
    ).toEqual({ value: '2026-11-01', sensitivity: 'internal' });
    expect(data['governance.vote']?.[0]?.['governance.vote.choice']?.value).toBe('for');
    expect(
      data['governance.meeting_attendance']?.[0]?.['governance.meeting_attendance.status']?.value,
    ).toBe('present');

    const other = await inWorker(a, (tx) => governanceSubjectData.subjectData(tx, b.person));
    expect(Object.values(other).flat()).toEqual([]);
  });
});

describe('governanceRepoint', { timeout: 60_000 }, () => {
  it("moves the loser's seat, interest, vote and attendance to the survivor, and nothing in another tenant", async () => {
    const survivor = await asMigratorIn(b.tenant.id, (client) => addPerson(client, b.tenant));
    const result = await inApi(b, (tx) =>
      governanceRepoint.repoint(tx, { loserId: b.person, survivorId: survivor, kind: 'person' }),
    );

    expect(result).toEqual({
      ok: true,
      rows: [
        { table: 'governance.board_member', rowId: b.seat, change: 'repointed' },
        { table: 'governance.declared_interest', rowId: b.interest, change: 'repointed' },
        { table: 'governance.vote', rowId: b.vote, change: 'repointed' },
        { table: 'governance.meeting_attendance', rowId: b.attendance, change: 'repointed' },
        { table: 'governance.interest_confirmation', rowId: b.confirmation, change: 'repointed' },
        { table: 'governance.trustee_access', rowId: b.access, change: 'repointed' },
        { table: 'governance.proposal_answer', rowId: b.answer, change: 'repointed' },
        { table: 'governance.proposal_comment', rowId: b.comment, change: 'repointed' },
        { table: 'governance.meeting_comment', rowId: b.question, change: 'repointed' },
      ],
    });
    for (const table of Object.keys(subjectTables)) {
      const rows = await stored(b, table);
      expect(rows.map((row) => row.person_id).sort()).toEqual([b.bystander, survivor].sort());
      expect((await stored(a, table)).some((row) => row.person_id === a.person)).toBe(true);
    }
  });

  it('leaves a seat, a vote and attendance the survivor already holds, and moves nothing for an organisation', async () => {
    const none = await inApi(b, (tx) =>
      governanceRepoint.repoint(tx, {
        loserId: b.bystander,
        survivorId: b.person,
        kind: 'organisation',
      }),
    );
    expect(none).toEqual({ ok: true, rows: [] });

    const before = await stored(b, 'governance.vote');
    const survivor = before.find((row) => row.person_id !== b.bystander)?.person_id ?? '';
    const result = await inApi(b, (tx) =>
      governanceRepoint.repoint(tx, { loserId: b.bystander, survivorId: survivor, kind: 'person' }),
    );
    // Both hold an open seat on the board, voted on the decision, are
    // recorded at the meeting and have been let into the trustees' pages.
    expect(result.ok && result.rows.map((row) => row.table)).toEqual([
      'governance.declared_interest',
      'governance.interest_confirmation',
      'governance.proposal_comment',
      'governance.meeting_comment',
    ]);
    expect(await stored(b, 'governance.vote')).toEqual(before);
    expect(
      (await stored(b, 'governance.meeting_attendance')).filter(
        (row) => row.person_id === b.bystander,
      ),
    ).toHaveLength(1);
  });

  it('moves interests in the losing organisation and the decisions about it, unless the decision already names the survivor', async () => {
    const fixture = await addFixture();
    const [loser, survivor] = await asMigratorIn(fixture.tenant.id, async (client) => {
      const ids = [
        await addOrganisation(client, fixture.tenant),
        await addOrganisation(client, fixture.tenant),
      ];
      await client.query(
        'UPDATE governance.declared_interest SET organisation_id = $1 WHERE id = $2',
        [ids[0], fixture.interest],
      );
      const other = await insertRow(
        client,
        'governance.decision_record',
        decisionRow(fixture.tenant, fixture.parts),
      );
      for (const [decision, organisation] of [
        [fixture.decision, ids[0]],
        [other, ids[0]],
        [other, ids[1]],
      ] as const) {
        await insertRow(client, 'governance.decision_subject', {
          tenant_id: fixture.tenant.id,
          decision_id: decision,
          organisation_id: organisation,
        });
      }
      return ids as [string, string];
    });

    const result = await inApi(fixture, (tx) =>
      governanceRepoint.repoint(tx, { loserId: loser, survivorId: survivor, kind: 'organisation' }),
    );
    expect(result.ok && result.rows.map((row) => row.table)).toEqual([
      'governance.declared_interest',
      'governance.decision_subject',
    ]);
    const subjects = await stored(fixture, 'governance.decision_subject');
    expect(subjects.map((row) => [row['decision_id'], row['organisation_id']])).toEqual(
      expect.arrayContaining([
        [fixture.decision, survivor],
        [expect.any(String), loser],
        [expect.any(String), survivor],
      ]),
    );
    const interests = await stored(fixture, 'governance.declared_interest');
    expect(interests.find((row) => row.id === fixture.interest)?.['organisation_id']).toBe(
      survivor,
    );

    const undo = await inApi(fixture, (tx) =>
      governanceRepoint.restore(tx, {
        loserId: loser,
        survivorId: survivor,
        kind: 'organisation',
        rows: result.ok ? result.rows : [],
      }),
    );
    expect(undo).toEqual(result);
    const back = await stored(fixture, 'governance.decision_subject');
    expect(back.find((row) => row['decision_id'] === fixture.decision)?.['organisation_id']).toBe(
      loser,
    );
    expect(back.filter((row) => row['organisation_id'] === survivor)).toHaveLength(1);
  });

  it('refuses to give back a row it never records', async () => {
    const result = await inApi(a, (tx) =>
      governanceRepoint.restore(tx, {
        loserId: a.person,
        survivorId: a.bystander,
        kind: 'person',
        rows: [{ table: 'governance.decision_subject', rowId: a.decision, change: 'repointed' }],
      }),
    );
    expect(result).toEqual({ ok: false, conflict: 'module_refused' });
  });
});

describe('governanceErasure', { timeout: 60_000 }, () => {
  it('clears nothing until the party is erased, and nothing for another tenant', async () => {
    expect(await inWorker(a, (tx) => governanceErasure.erase(tx, [subject(a.person)]))).toEqual({
      'governance.declared_interest': 0,
      'governance.trustee_access': 0,
      'governance.proposal_comment': 0,
      'governance.meeting_comment': 0,
    });
    expect(await inWorker(b, (tx) => governanceErasure.erase(tx, [subject(a.person)]))).toEqual({
      'governance.declared_interest': 0,
      'governance.trustee_access': 0,
      'governance.proposal_comment': 0,
      'governance.meeting_comment': 0,
    });
    const interests = await stored(a, 'governance.declared_interest');
    expect(interests.every((row) => row['summary'] !== 'erased')).toBe(true);
  });

  it("overwrites an erased person's interest, ends their access, keeps their seat and vote, and a repeat clears nothing", async () => {
    await asMigratorIn(a.tenant.id, (client) =>
      addErasureRequest(client, a.tenant, a.parts.member, a.person),
    );
    const counts = await inWorker(a, async (tx) => {
      const target = await partyErasureTarget(tx, a.person);
      const subjects = target?.subjects ?? [];
      await partyErasure.erase(tx, subjects);
      return governanceErasure.erase(tx, subjects);
    });

    expect(counts).toEqual({
      'governance.declared_interest': 1,
      'governance.trustee_access': 1,
      'governance.proposal_comment': 1,
      'governance.meeting_comment': 1,
    });
    const comments = await stored(a, 'governance.proposal_comment');
    expect(comments.find((row) => row.id === a.comment)?.['body']).toBe('erased');
    expect(comments.find((row) => row.person_id === a.bystander)?.['body']).toBe(
      'Synthetic comment.',
    );
    expect((await stored(a, 'governance.proposal_answer')).map((row) => row.id)).toContain(
      a.answer,
    );
    const questions = await stored(a, 'governance.meeting_comment');
    expect(questions.find((row) => row.id === a.question)?.['body']).toBe('erased');
    expect(questions.find((row) => row.person_id === a.bystander)?.['body']).toBe(
      'Synthetic question.',
    );
    const access = await stored(a, 'governance.trustee_access');
    expect(access.find((row) => row.id === a.access)).toMatchObject({
      status: 'ended',
      email: null,
      token_hash: null,
    });
    expect(access.find((row) => row.person_id === a.bystander)?.['status']).toBe('invited');
    const interests = await stored(a, 'governance.declared_interest');
    expect(interests.find((row) => row.id === a.interest)).toMatchObject({
      nature: 'erased',
      summary: 'erased',
    });
    expect(interests.find((row) => row.person_id === a.bystander)?.['summary']).toBe(
      'Synthetic summary of an interest.',
    );
    expect((await stored(a, 'governance.board_member')).map((row) => row.id)).toContain(a.seat);
    expect((await stored(a, 'governance.vote')).map((row) => row.id)).toContain(a.vote);

    const again = await inWorker(a, (tx) => governanceErasure.erase(tx, [subject(a.person)]));
    expect(again).toEqual({
      'governance.declared_interest': 0,
      'governance.trustee_access': 0,
      'governance.proposal_comment': 0,
      'governance.meeting_comment': 0,
    });
  });

  it("lets nobody rewrite an erased person's interest or give them a new one", async () => {
    const rewrite = inApi(a, (tx) =>
      tx
        .$extendTables<{ 'governance.declared_interest': { id: string; summary: string } }>()
        .updateTable('governance.declared_interest')
        .set({ summary: 'Written again.' })
        .where('id', '=', a.interest)
        .execute(),
    );
    await expect(rewrite).rejects.toThrow(/erased party/);

    const add = asMigratorIn(a.tenant.id, (client) =>
      insertRow(
        client,
        'governance.declared_interest',
        interestRow(a.tenant, a.parts.member, a.person),
      ),
    );
    await expect(add).rejects.toThrow(/erased party/);
  });
});
