// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fundraising tables' own rules (migrations 0446 and 0505 to 0508): an appeal is part of
// a campaign and never of another appeal, gifts and what they count towards
// share a currency, a gift is taken out and never deleted, a claim keeps
// its lines once sent, a gift on a claim keeps what HMRC was told, which
// declaration covers which gift, and a payment is one gift at most and loses
// who paid once it is recorded.

import { beforeAll, describe, expect, it } from 'vitest';

import { addSessionMember, asMember, attempt, type Member } from '../app/workflow-fixtures.ts';
import { withClient } from '../connect.ts';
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
  depositRow,
  giftRow,
  letterRow,
  paidInRow,
  paymentRow,
  paymentSourceRow,
  promiseRow,
  smallLineRow,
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

type Client = Parameters<Parameters<typeof asMigratorIn>[1]>[0];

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
      const { line, ...parts } = await addClaimedGift(client, tenant, clerk.id);
      const { claim } = parts;
      expect(await adding(client, 'claim', await claimRow(client, tenant, clerk.id))).toBe(
        '23505 claim_one_draft',
      );
      const again = claimLineRow(tenant, clerk.id, parts);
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

describe('small donations on a claim', { timeout: 60_000 }, () => {
  it('take no more of a gift than it came to, over every claim it is on', async () => {
    await asClerk(async (client) => {
      const gift = await insert(client, 'gift', giftRow(tenant, clerk.id, null));
      const claim = await insert(client, 'claim', await claimRow(client, tenant, clerk.id));
      await insert(client, 'small_line', smallLineRow(tenant, clerk.id, { claim, gift }));
      expect(
        await change(client, 'claim', claim, "status = 'sent', sent_on = '2026-07-01'", true),
      ).toBe('ok');
      const next = await insert(client, 'claim', await claimRow(client, tenant, clerk.id));
      const rest = smallLineRow(tenant, clerk.id, { claim: next, gift }, { amount_minor: 3_001 });
      expect(await adding(client, 'small_line', rest)).toBe('23514 small_line_over');
      expect(await adding(client, 'small_line', { ...rest, amount_minor: 3_000 })).toBe('ok');
    });
  });

  it('are never on a claim for Gift Aid as well', async () => {
    await asClerk(async (client) => {
      const parts = await addClaimedGift(client, tenant, clerk.id);
      const { claim, gift } = parts;
      expect(
        await adding(client, 'small_line', smallLineRow(tenant, clerk.id, { claim, gift })),
      ).toBe('23514 small_line_gift_aided');
      const other = await insert(client, 'gift', giftRow(tenant, clerk.id, parts.donor));
      await insert(client, 'small_line', smallLineRow(tenant, clerk.id, { claim, gift: other }));
      expect(
        await adding(
          client,
          'claim_line',
          claimLineRow(tenant, clerk.id, { ...parts, gift: other }),
        ),
      ).toBe('23514 claim_line_small');
    });
  });

  it('are fixed once the claim is sent, and hold the gift to what was claimed', async () => {
    await asClerk(async (client) => {
      const gift = await insert(client, 'gift', giftRow(tenant, clerk.id, null));
      const claim = await insert(client, 'claim', await claimRow(client, tenant, clerk.id));
      const line = await insert(
        client,
        'small_line',
        smallLineRow(tenant, clerk.id, { claim, gift }),
      );
      for (const set of ['amount_minor = 1', "method_key = 'cheque'", 'benefit_minor = 1']) {
        expect(await change(client, 'gift', gift, set), set).toBe('23514 gift_is_claimed');
      }
      expect(await change(client, 'small_line', line, 'amount_minor = 1')).toMatch(/^42501/);
      expect(
        await change(client, 'claim', claim, "status = 'sent', sent_on = '2026-07-01'", true),
      ).toBe('ok');
      expect(await remove(client, 'small_line', line)).toBe('23514 claim_is_sent');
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

  it('is the receipt for a gift once, by email, and is a thank-you unless it is a receipt', async () => {
    await asClerk(async (client) => {
      const gift = await insert(client, 'gift', giftRow(tenant, clerk.id, donor));
      const receipt = letterRow(tenant, clerk.id, donor, {
        way: 'email',
        status: 'waiting',
        person_id: donor,
        receipt_for: gift,
        thanks: false,
      });
      expect(await adding(client, 'letter', { ...receipt, way: 'print', status: 'printed' })).toBe(
        '23514 letter_receipt',
      );
      expect(await adding(client, 'letter', { ...receipt, receipt_for: null })).toBe(
        '23514 letter_thanks',
      );
      await insert(client, 'letter', receipt);
      expect(await adding(client, 'letter', { ...receipt, thanks: true })).toBe(
        '23505 letter_receipt_once',
      );
    });
  });

  it('is written by the job only as a receipt still to be emailed', async () => {
    const gift = await asMigratorIn(tenant.id, (client) =>
      insert(client, 'gift', giftRow(tenant, clerk.id, donor)),
    );
    await withClient('app_worker', async (client) => {
      await client.query('BEGIN');
      await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenant.id]);
      const { text, values } = insertStatement(
        client,
        'fundraising.letter',
        letterRow(tenant, clerk.id, donor, { way: 'print', status: 'printed' }),
      );
      expect(await attempt(client, text, values)).toMatch(/^42501/);
      const receipt = {
        ...{ way: 'email', status: 'waiting', person_id: donor, receipt_for: gift },
        ...{ thanks: false },
      };
      expect(await adding(client, 'letter', letterRow(tenant, clerk.id, donor, receipt))).toBe(
        'ok',
      );
      await client.query('ROLLBACK');
    });
  });
});

describe('fundraising.payment_source', { timeout: 60_000 }, () => {
  it('loses its key when it ends, and stays ended', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const source = await insert(client, 'payment_source', paymentSourceRow(tenant, clerk.id));
      const ended = `status = 'ended', ended_at = now(), ended_by = '${clerk.id}'`;
      expect(await change(client, 'payment_source', source, ended)).toBe(
        '23514 payment_source_ended',
      );
      expect(
        await change(
          client,
          'payment_source',
          source,
          `${ended}, sealed_secret = NULL, key_version = NULL`,
          true,
        ),
      ).toBe('ok');
      expect(await change(client, 'payment_source', source, "name = 'Another'")).toBe(
        '23514 payment_source_ended_fixed',
      );
    });
  });

  it('never records gifts by itself from a practice account', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const practice = paymentSourceRow(tenant, clerk.id, { practice: true });
      expect(await adding(client, 'payment_source', { ...practice, records_known: true })).toBe(
        '23514 payment_source_practice',
      );
      expect(await adding(client, 'payment_source', practice)).toBe('ok');
    });
  });

  it('never gives its key back to the console', async () => {
    await asClerk(async (client) => {
      expect(
        await attempt(client, 'SELECT sealed_secret FROM fundraising.payment_source', []),
      ).toMatch(/^42501/);
      expect(await attempt(client, 'DELETE FROM fundraising.payment_source', [])).toMatch(/^42501/);
    });
  });
});

describe('fundraising.payment', { timeout: 60_000 }, () => {
  it('is one gift, which no other payment is, and then says nothing of who paid', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const source = await insert(client, 'payment_source', paymentSourceRow(tenant, clerk.id));
      const gift = await insert(client, 'gift', giftRow(tenant, clerk.id, donor));
      const payment = await insert(client, 'payment', paymentRow(tenant, source));
      const recorded = `status = 'recorded', gift_id = '${gift}', decided_at = now()`;
      const nobody = "payer_name = '', payer_email = '', detail = ''";
      expect(await change(client, 'payment', payment, recorded)).toBe('23514 payment_payer_gone');
      expect(await change(client, 'payment', payment, `${recorded}, ${nobody}`, true)).toBe('ok');

      const other = await insert(client, 'payment', paymentRow(tenant, source));
      expect(await change(client, 'payment', other, `${recorded}, ${nobody}`)).toBe(
        '23505 payment_gift_once',
      );
      const refund = paymentRow(tenant, source, {
        kind: 'refund',
        amount_minor: -5_000,
        fee_minor: 0,
        payer_name: '',
        payer_email: '',
        status: 'recorded',
        gift_id: gift,
        decided_at: '2026-06-05T09:00:00Z',
      });
      expect(await adding(client, 'payment', refund)).toBe('23514 payment_gift_stands');
      await change(client, 'gift', gift, voided(), true);
      expect(await adding(client, 'payment', refund)).toBe('ok');
    });
  });

  it('is taken in once, whatever read it, and money out is below zero', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const source = await insert(client, 'payment_source', paymentSourceRow(tenant, clerk.id));
      const row = paymentRow(tenant, source);
      await insert(client, 'payment', row);
      expect(await adding(client, 'payment', row)).toBe('23505 payment_once');
      expect(await adding(client, 'payment', paymentRow(tenant, source, { kind: 'refund' }))).toBe(
        '23514 payment_kind_amount',
      );
      expect(await adding(client, 'payment', paymentRow(tenant, source, { kind: 'fee' }))).toBe(
        '23514 payment_kind_status',
      );
    });
  });
});

describe('fundraising.deposit', { timeout: 60_000 }, () => {
  it('keeps what a matched payout came to, and only a paying-in can go', async () => {
    await asMigratorIn(tenant.id, async (client) => {
      const source = await insert(client, 'payment_source', paymentSourceRow(tenant, clerk.id));
      const payout = await insert(client, 'deposit', depositRow(tenant, source));
      expect(await change(client, 'deposit', payout, 'amount_minor = 4800', true)).toBe('ok');
      expect(await change(client, 'deposit', payout, 'matched_at = now()', true)).toBe('ok');
      expect(await change(client, 'deposit', payout, 'amount_minor = 1')).toBe(
        '23514 deposit_is_matched',
      );
      expect(await remove(client, 'deposit', payout)).toBe('23514 deposit_kept');
      // The bank can send a payout back after it was matched.
      const failed = "status = 'failed', matched_at = NULL";
      expect(await change(client, 'deposit', payout, `${failed}, amount_minor = 1`)).toBe(
        '23514 deposit_is_matched',
      );
      expect(await change(client, 'deposit', payout, failed, true)).toBe('ok');

      const paidIn = await insert(client, 'deposit', paidInRow(tenant, clerk.id));
      const gift = await insert(
        client,
        'gift',
        giftRow(tenant, clerk.id, donor, { deposit_id: paidIn }),
      );
      expect(await remove(client, 'deposit', paidIn)).toMatch(/^23503|^23001/);
      expect(await change(client, 'gift', gift, 'deposit_id = NULL', true)).toBe('ok');
      expect(await remove(client, 'deposit', paidIn)).toBe('ok');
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
            -- Which gift a payment was, and nothing else of it: whether one that bounced had come in.
            AND (table_name, column_name) NOT IN (('payment', 'tenant_id'), ('payment', 'gift_id'))
            AND (column_name IN ('note', 'summary', 'close_note', 'next_step', 'restriction',
                                 'stop_reason', 'estate_name', 'title', 'first_name', 'last_name',
                                 'house', 'address', 'postcode', 'reference', 'hmrc_reference')
                 OR table_name IN ('declaration', 'letter', 'letter_gift', 'gift_import',
                                   'payment_source', 'payment', 'deposit'))`,
      );
      expect(rows).toEqual([]);
    });
  });
});
