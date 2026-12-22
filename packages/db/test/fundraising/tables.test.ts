// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fundraising tables' own rules (migration 0465): an appeal is part of
// a campaign and never of another appeal, gifts and what they count towards
// share a currency, a gift is taken out and never deleted, a claim keeps
// its lines once sent, a gift on a claim keeps what HMRC was told, and
// which declaration covers which gift.

import { beforeAll, describe, expect, it } from 'vitest';

import { addSessionMember, asMember, attempt, type Member } from '../app/workflow-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  insertStatement,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addClaimedGift,
  askRow,
  campaignRow,
  claimLineRow,
  claimRow,
  declarationRow,
  giftRow,
  letterRow,
  promiseRow,
} from './fixtures.ts';

let tenant: TestTenant;
let clerk: Member;
let donor: string;
/** Someone no other test gives a declaration. */
let undeclared: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    clerk = await addSessionMember(client, tenant);
    donor = await addPerson(client, tenant);
    undeclared = await addPerson(client, tenant);
  });
}, 60_000);

/** Every statement of `work` as the clerk, undone at the end. */
const asClerk = <T>(work: Parameters<typeof asMember<T>>[2]) => asMember(tenant.id, clerk, work);

type Client = Parameters<Parameters<typeof asMember>[2]>[0];

const insert = (client: Client, table: string, row: Row) =>
  insertRow(client, `fundraising.${table}`, row);

/** What adding a row gives, undone. */
function adding(client: Client, table: string, row: Row): Promise<string> {
  const { text, values } = insertStatement(client, `fundraising.${table}`, row);
  return attempt(client, text, values);
}

const change = (client: Client, table: string, id: string, set: string, keep = false) =>
  attempt(client, `UPDATE fundraising.${table} SET ${set} WHERE id = $1`, [id], keep);

const remove = (client: Client, table: string, id: string) =>
  attempt(client, `DELETE FROM fundraising.${table} WHERE id = $1`, [id]);

const voided = () =>
  `status = 'voided', void_reason = 'refunded', voided_at = now(), voided_by = '${clerk.id}'`;

describe('fundraising.campaign', { timeout: 60_000 }, () => {
  it('takes an appeal into a campaign, one level deep, in one currency', async () => {
    await asClerk(async (client) => {
      const campaign = await insert(client, 'campaign', campaignRow(tenant, clerk.id));
      const appeal = await insert(
        client,
        'campaign',
        campaignRow(tenant, clerk.id, { parent_id: campaign }),
      );
      expect(
        await adding(client, 'campaign', campaignRow(tenant, clerk.id, { parent_id: appeal })),
      ).toBe('23514 campaign_one_level');
      const other = await insert(client, 'campaign', campaignRow(tenant, clerk.id));
      expect(await change(client, 'campaign', campaign, `parent_id = '${other}'`)).toBe(
        '23514 campaign_one_level',
      );
      expect(
        await adding(
          client,
          'campaign',
          campaignRow(tenant, clerk.id, { parent_id: campaign, currency: 'EUR' }),
        ),
      ).toMatch(/^23503 /);
      expect(
        await adding(
          client,
          'gift',
          giftRow(tenant, clerk.id, donor, { campaign_id: campaign, currency: 'EUR' }),
        ),
      ).toMatch(/^23503 /);
    });
  });
});

describe('fundraising.gift', { timeout: 60_000 }, () => {
  it('is taken out for good at the time the database says, and never deleted', async () => {
    await asClerk(async (client) => {
      const gift = await insert(client, 'gift', giftRow(tenant, clerk.id, donor));
      expect(await remove(client, 'gift', gift)).toMatch(/^42501/);
      expect(await change(client, 'gift', gift, voided(), true)).toBe('ok');
      expect(
        await change(
          client,
          'gift',
          gift,
          "status = 'recorded', void_reason = NULL, voided_at = NULL, voided_by = NULL",
        ),
      ).toBe('23514 gift_is_voided');
    });
  });

  it('comes from one promise, legacy or ask at most', async () => {
    await asClerk(async (client) => {
      const promise = await insert(client, 'promise', promiseRow(tenant, clerk.id, donor));
      const ask = await insert(client, 'ask', askRow(tenant, clerk.id, donor));
      expect(
        await adding(client, 'gift', giftRow(tenant, clerk.id, donor, { promise_id: promise })),
      ).toBe('ok');
      expect(
        await adding(
          client,
          'gift',
          giftRow(tenant, clerk.id, donor, { promise_id: promise, ask_id: ask }),
        ),
      ).toBe('23514 gift_one_source');
    });
  });
});

describe('a Gift Aid claim', { timeout: 60_000 }, () => {
  it('is made up one at a time, and keeps its lines once it is sent', async () => {
    await asClerk(async (client) => {
      const { claim, line, gift, declaration } = await addClaimedGift(client, tenant, clerk.id);
      expect(await adding(client, 'claim', await claimRow(client, tenant, clerk.id))).toBe(
        '23505 claim_one_draft',
      );
      const again = claimLineRow(tenant, clerk.id, { claim, gift, declaration, donor });
      expect(await adding(client, 'claim_line', again)).toBe('23505 claim_line_once');
      expect(await remove(client, 'claim_line', line)).toBe('ok');

      const sent = "status = 'sent', sent_on = '2026-07-01'";
      expect(await change(client, 'claim', claim, sent, true)).toBe('ok');
      expect(await remove(client, 'claim_line', line)).toBe('23514 claim_is_sent');
      expect(await adding(client, 'claim_line', { ...again, kind: 'adjustment' })).toBe(
        '23514 claim_is_sent',
      );
      expect(await remove(client, 'claim', claim)).toBe('23514 claim_is_sent');
      expect(await change(client, 'claim_line', line, 'donation_minor = 1')).toMatch(/^42501/);
    });
  });

  it('holds its gifts to what HMRC was told, though one may be taken out', async () => {
    await asClerk(async (client) => {
      const { gift } = await addClaimedGift(client, tenant, clerk.id);
      for (const set of [
        'amount_minor = 1',
        "received_on = '2026-05-30'",
        'benefit_minor = 1',
        "gift_aid_bar = 'declined'",
      ]) {
        expect(await change(client, 'gift', gift, set), set).toBe('23514 gift_is_claimed');
      }
      expect(await change(client, 'gift', gift, "note = 'Synthetic note.'")).toBe('ok');
      expect(await change(client, 'gift', gift, voided())).toBe('ok');
    });
  });
});

describe('fundraising.gift_aid', { timeout: 60_000 }, () => {
  /** The declaration the view gives a gift, and whether it still needs confirming. */
  async function covering(client: Client, gift: string) {
    const { rows } = await client.query<{ declaration_id: string; unconfirmed: boolean }>(
      'SELECT declaration_id, unconfirmed FROM fundraising.gift_aid WHERE gift_id = $1',
      [gift],
    );
    return rows;
  }

  it('gives a gift the declaration that covers its day, a confirmed one first', async () => {
    await asClerk(async (client) => {
      const gift = await insert(client, 'gift', giftRow(tenant, clerk.id, undeclared));
      const none = [{ declaration_id: null, unconfirmed: null }];
      expect(await covering(client, gift)).toEqual(none);

      const declare = (own: Row) =>
        insert(client, 'declaration', declarationRow(tenant, clerk.id, undeclared, own));
      await declare({ from_on: '2026-06-01' });
      const ended = await declare({ from_on: '2026-01-01' });
      expect(await change(client, 'declaration', ended, "ended_on = '2026-05-31'", true)).toBe(
        'ok',
      );
      expect(await covering(client, gift)).toEqual(none);

      const spoken = await declare({ way: 'spoken' });
      expect(await covering(client, gift)).toEqual([{ declaration_id: spoken, unconfirmed: true }]);
      const written = await declare({ given_on: '2026-04-01' });
      expect(await covering(client, gift)).toEqual([
        { declaration_id: written, unconfirmed: false },
      ]);
      const own = await declare({ from_on: null, gift_id: gift });
      expect(await covering(client, gift)).toEqual([{ declaration_id: own, unconfirmed: false }]);
    });
  });
});

describe('fundraising.letter', { timeout: 60_000 }, () => {
  it('ends in a state its way can have, and keeps its words', async () => {
    await asClerk(async (client) => {
      expect(
        await adding(
          client,
          'letter',
          letterRow(tenant, clerk.id, donor, { way: 'email', status: 'printed' }),
        ),
      ).toBe('23514 letter_way_status');
      const letter = await insert(client, 'letter', letterRow(tenant, clerk.id, donor));
      expect(await change(client, 'letter', letter, "body = 'Other words'")).toMatch(/^42501/);
    });
  });
});

describe('who reaches fundraising', { timeout: 60_000 }, () => {
  it('keeps notes, letters, names and addresses from the warehouse', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const { rows } = await client.query<{ column: string }>(
        `SELECT DISTINCT table_name || '.' || column_name AS column
           FROM information_schema.column_privileges
          WHERE table_schema = 'fundraising' AND grantee = 'app_warehouse'
            AND (column_name IN ('note', 'summary', 'close_note', 'next_step', 'restriction',
                                 'stop_reason', 'estate_name', 'title', 'first_name', 'last_name',
                                 'house', 'address', 'postcode', 'reference', 'hmrc_reference')
                 OR table_name IN ('declaration', 'letter', 'letter_gift', 'gift_import'))`,
      );
      expect(rows).toEqual([]);
    });
  });
});
