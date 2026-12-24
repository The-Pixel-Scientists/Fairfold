// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the finder tables themselves refuse (migrations 0442 and 0443): a bid
// says it was sent or won only in a stage of that kind and with what that
// needs, what it asked for stays as it was sent, a fit check and an answer's
// earlier words are never rewritten, and the worker writes nothing but what
// an erasure takes away.

import { beforeAll, describe, expect, it } from 'vitest';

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
  addBidParts,
  addCleanFile,
  answerRow,
  bidRow,
  budgetRow,
  choiceRow,
  funderRow,
  fundRow,
  questionRow,
  type BidParts,
} from './fixtures.ts';

const CHECK = '23514';
const DENIED = '42501';
const MISSING = '23503';
const STAYS = '55000';
const TAKEN = '23505';

let tenant: TestTenant;
let parts: BidParts;
let question: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    parts = await addBidParts(client, tenant);
    question = await insertRow(client, 'finder.bid_question', questionRow(tenant, parts));
  });
}, 60_000);

const as = (role: 'app_api' | 'app_worker', text: string, values: readonly unknown[] = []) =>
  asRoleIn(role, tenant.id, (client) => outcome(client, text, values));

const insert = (table: string, row: Row) =>
  asRoleIn('app_api', tenant.id, (client) => {
    const { text, values } = insertStatement(client, table, row);
    return outcome(client, text, values);
  });

const SENT = `stage_id = $2, state = 'sent', sent_on = '2026-05-01'`;

/** Each change of the bid in turn, in one transaction that is rolled back. */
const changes = (steps: readonly (readonly [string, readonly unknown[]])[]) =>
  asRoleIn('app_api', tenant.id, async (client) => {
    const answers: string[] = [];
    for (const [set, values] of steps) {
      const text = `UPDATE finder.bid SET ${set} WHERE id = $1`;
      const answer = await outcome(client, text, [parts.bid, ...values]);
      // `outcome` takes back what it tried, so a change that worked is made again.
      if (answer === 'ok') await client.query(text, [parts.bid, ...values]);
      answers.push(answer);
    }
    return answers;
  });

describe('a bid', () => {
  it('is in the state of its stage and no other', async () => {
    expect(await insert('finder.bid', bidRow(tenant, parts, { stage_id: parts.sent }))).toBe(
      MISSING,
    );
    expect(await changes([[SENT, [parts.preparing]]])).toEqual([MISSING]);
  });

  it('has a day it was sent once it is with the funder, and an amount only when it is won', async () => {
    const won = (rest: string) =>
      `stage_id = $2, state = 'won', sent_on = '2026-05-01', decided_on = '2026-06-01'${rest}`;
    expect(
      await changes([
        [`stage_id = $2, state = 'sent'`, [parts.sent]],
        [`awarded_minor = 100`, []],
        [`feedback = 'Synthetic feedback'`, []],
        [won(''), [parts.won]],
        [won(', awarded_minor = 100'), [parts.won]],
        [`decided_on = '2026-04-01'`, []],
      ]),
    ).toEqual([CHECK, CHECK, CHECK, CHECK, 'ok', CHECK]);
  });

  it('keeps what it asked for once it is sent, until it is taken back', async () => {
    expect(
      await changes([
        [SENT, [parts.sent]],
        ['asked_minor = 1', []],
        ['fund_id = NULL', []],
        [`expected_on = '2026-07-01'`, []],
        [`stage_id = $2, state = 'preparing', sent_on = NULL`, [parts.preparing]],
        ['asked_minor = 1', []],
      ]),
    ).toEqual(['ok', STAYS, STAYS, 'ok', 'ok', 'ok']);
  });

  it('keeps its questions and budget with it', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const add = insertStatement(client, 'finder.budget_line', budgetRow(tenant, parts));
      expect(await outcome(client, add.text, add.values)).toBe('ok');
      await client.query(`UPDATE finder.bid SET ${SENT} WHERE id = $1`, [parts.bid, parts.sent]);
      expect(await outcome(client, add.text, add.values)).toBe(STAYS);
      for (const text of [
        `UPDATE finder.bid_question SET answer = 'Later words' WHERE id = $1`,
        'DELETE FROM finder.bid_question WHERE id = $1',
      ]) {
        expect(await outcome(client, text, [question])).toBe(STAYS);
      }
    });
  });

  it('names a fund of its own funder, and a reason from the right list', async () => {
    const other = await asMigratorIn(tenant.id, async (client) => {
      const funder = await insertRow(client, 'finder.funder', funderRow(tenant, parts.member));
      return {
        fund: await insertRow(client, 'finder.fund', fundRow(tenant, parts.member, funder)),
        topic: await insertRow(
          client,
          'finder.choice',
          choiceRow(tenant, parts.member, 'answer_topic'),
        ),
      };
    });
    expect(await insert('finder.bid', bidRow(tenant, parts, { fund_id: other.fund }))).toBe(
      MISSING,
    );
    expect(
      await insert('finder.budget_line', budgetRow(tenant, parts, { heading_id: other.topic })),
    ).toBe(MISSING);
  });

  it('is never deleted', async () => {
    expect(await as('app_api', 'DELETE FROM finder.bid WHERE id = $1', [parts.bid])).toBe(DENIED);
  });
});

describe('what a bid is written from', () => {
  it('is one name for each funder and stage, whatever its capitals', async () => {
    const row = funderRow(tenant, parts.member, { name: 'Synthetic Trust' });
    await asRoleIn('app_api', tenant.id, async (client) => {
      const first = insertStatement(client, 'finder.funder', row);
      await client.query(first.text, first.values);
      const again = insertStatement(client, 'finder.funder', { ...row, name: 'SYNTHETIC TRUST' });
      expect(await outcome(client, again.text, again.values)).toBe(TAKEN);
    });
  });

  it('has fund dates and amounts in order', async () => {
    const fund = (change: Row) =>
      insert('finder.fund', fundRow(tenant, parts.member, parts.funder, change));
    expect(await fund({ smallest_minor: 2, largest_minor: 1 })).toBe(CHECK);
    expect(await fund({ opens_on: '2026-02-01', closes_on: '2026-01-01' })).toBe(CHECK);
    expect(await fund({ closes_on: '2026-02-01', decision_on: '2026-01-01' })).toBe(CHECK);
    expect(await fund({ smallest_minor: 1, largest_minor: 1, opens_on: '2026-02-01' })).toBe('ok');
  });

  it('keeps each fit check and each version of an answer as it was', async () => {
    const answer = await asMigratorIn(tenant.id, async (client) => {
      const id = await insertRow(client, 'finder.answer', answerRow(tenant, parts.member));
      return insertRow(client, 'finder.answer_version', {
        tenant_id: tenant.id,
        answer_id: id,
        number: 1,
        body: 'First words',
        created_by: parts.member,
      });
    });
    for (const [text, values] of [
      [`UPDATE finder.answer_version SET body = 'Other words' WHERE id = $1`, [answer]],
      ['DELETE FROM finder.answer_version WHERE id = $1', [answer]],
      [`UPDATE finder.fit_check SET decision = 'leave'`, []],
      ['DELETE FROM finder.fit_check', []],
    ] as const) {
      expect(await as('app_api', text, values), text).toBe(DENIED);
    }
  });

  it('links a clean file once', async () => {
    const file = await asMigratorIn(tenant.id, (client) =>
      addCleanFile(client, tenant, parts.member),
    );
    const row = {
      tenant_id: tenant.id,
      bid_id: parts.bid,
      file_id: file,
      what: 'Synthetic budget',
      created_by: parts.member,
      updated_by: parts.member,
    };
    await asRoleIn('app_api', tenant.id, async (client) => {
      const { text, values } = insertStatement(client, 'finder.bid_file', row);
      await client.query(text, values);
      expect(await outcome(client, text, values)).toBe(TAKEN);
      const { rows } = await client.query<{ linked: boolean }>(
        'SELECT linked_at IS NOT NULL AS linked FROM app.file WHERE id = $1',
        [file],
      );
      expect(rows).toEqual([{ linked: true }]);
    });
  });
});

describe('the worker', () => {
  it('takes an erased person away from a funder, and changes nothing else', async () => {
    const contact = await asMigratorIn(tenant.id, async (client) =>
      insertRow(client, 'finder.funder_contact', {
        tenant_id: tenant.id,
        funder_id: parts.funder,
        person_id: await addPerson(client, tenant),
        role: 'Grants officer',
        created_by: parts.member,
        updated_by: parts.member,
      }),
    );
    expect(
      await as('app_worker', `UPDATE finder.funder_contact SET role = 'x' WHERE id = $1`, [
        contact,
      ]),
    ).toBe(DENIED);
    expect(await as('app_worker', `UPDATE finder.bid SET title = 'x'`)).toBe(DENIED);
    expect(
      await as('app_worker', 'DELETE FROM finder.funder_contact WHERE id = $1', [contact]),
    ).toBe('ok');
  });
});
