// SPDX-License-Identifier: AGPL-3.0-or-later
//
// States that would make the money or a tax claim wrong, tried on the
// database itself (migrations 0446, 0505 and 0507). The code above does not
// write them. The database says no as well, so that a fault in that code
// cannot either.

import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { addSessionMember, attempt, type Member } from '../app/workflow-fixtures.ts';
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
  claimLineRow,
  claimRow,
  declarationRow,
  depositRow,
  giftRow,
  paidInRow,
  paymentRow,
  paymentSourceRow,
  smallLineRow,
} from './fixtures.ts';

type Client = Parameters<Parameters<typeof asMigratorIn>[1]>[0];

let tenant: TestTenant;
let clerk: Member;
let donor: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    clerk = await addSessionMember(client, tenant);
    donor = await addPerson(client, tenant);
  });
}, 60_000);

const add = (client: Client, table: string, row: Row) =>
  insertRow(client, `fundraising.${table}`, row);
function adding(client: Client, table: string, row: Row): Promise<string> {
  const { text, values } = insertStatement(client, `fundraising.${table}`, row);
  return attempt(client, text, values);
}
const change = (client: Client, table: string, id: string, set: string, keep = false) =>
  attempt(client, `UPDATE fundraising.${table} SET ${set} WHERE id = $1`, [id], keep);

const NOBODY = "payer_name = '', payer_email = '', detail = '', decided_at = now()";
const voided = (reason = 'refunded') =>
  `status = 'voided', void_reason = '${reason}', voided_at = now(), voided_by = '${clerk.id}'`;
const recordedAs = (gift: string) => `status = 'recorded', gift_id = '${gift}', ${NOBODY}`;

const aGift = (client: Client, more: Row = {}) =>
  add(client, 'gift', giftRow(tenant, clerk.id, donor, more));
const aSource = (client: Client) =>
  add(client, 'payment_source', paymentSourceRow(tenant, clerk.id));
const aClaim = async (client: Client) =>
  add(client, 'claim', await claimRow(client, tenant, clerk.id));
const send = (client: Client, claim: string) =>
  change(client, 'claim', claim, "status = 'sent', sent_on = '2026-07-01'", true);

/** A gift on a claim that was sent, taken out since, and a new claim to put it right. */
async function claimedAndBack(client: Client) {
  const declaration = await add(client, 'declaration', declarationRow(tenant, clerk.id, donor));
  const gift = await aGift(client);
  const first = await aClaim(client);
  const parts = { claim: first, gift, declaration, donor };
  await add(client, 'claim_line', claimLineRow(tenant, clerk.id, parts));
  await send(client, first);
  return { ...parts, next: await aClaim(client) };
}

const tries: Record<string, (client: Client) => Promise<string>> = {
  'a payment that is a gift of more than was paid': async (client) => {
    const payment = await add(client, 'payment', paymentRow(tenant, await aSource(client)));
    return change(
      client,
      'payment',
      payment,
      recordedAs(await aGift(client, { amount_minor: 5_001 })),
    );
  },
  'a payment that is a gift in another currency': async (client) => {
    const payment = await add(client, 'payment', paymentRow(tenant, await aSource(client)));
    return change(client, 'payment', payment, recordedAs(await aGift(client, { currency: 'EUR' })));
  },
  'a refund dealt with while its gift still counts': async (client) => {
    const refund = await add(
      client,
      'payment',
      paymentRow(tenant, await aSource(client), { kind: 'refund', amount_minor: -5_000 }),
    );
    return change(client, 'payment', refund, recordedAs(await aGift(client)));
  },
  'what is left of a gift that was never taken out': async (client) =>
    adding(
      client,
      'gift',
      giftRow(tenant, clerk.id, donor, { amount_minor: 1, replaces_id: await aGift(client) }),
    ),
  'more left of a gift than it came to': async (client) => {
    const gift = await aGift(client);
    await change(client, 'gift', gift, voided(), true);
    return adding(
      client,
      'gift',
      giftRow(tenant, clerk.id, donor, { amount_minor: 5_001, replaces_id: gift }),
    );
  },
  'what is left of a gift in another currency': async (client) => {
    const gift = await aGift(client);
    await change(client, 'gift', gift, voided(), true);
    return adding(
      client,
      'gift',
      giftRow(tenant, clerk.id, donor, { amount_minor: 1, currency: 'EUR', replaces_id: gift }),
    );
  },
  'a payment in a payout of another currency': async (client) => {
    const source = await aSource(client);
    const deposit = await add(client, 'deposit', depositRow(tenant, source, { currency: 'EUR' }));
    return adding(client, 'payment', paymentRow(tenant, source, { deposit_id: deposit }));
  },
  'a payment put into a payout that was matched': async (client) => {
    const source = await aSource(client);
    const deposit = await add(
      client,
      'deposit',
      depositRow(tenant, source, { matched_at: '2026-06-04T10:00:00Z' }),
    );
    return adding(client, 'payment', paymentRow(tenant, source, { deposit_id: deposit }));
  },
  'a payment taken out of a payout that was matched': async (client) => {
    const source = await aSource(client);
    const deposit = await add(client, 'deposit', depositRow(tenant, source));
    const payment = await add(
      client,
      'payment',
      paymentRow(tenant, source, { deposit_id: deposit }),
    );
    await change(client, 'payment', payment, recordedAs(await aGift(client)), true);
    await change(client, 'deposit', deposit, 'matched_at = now()', true);
    return change(client, 'payment', payment, 'deposit_id = NULL');
  },
  'a payout matched while a payment in it waits': async (client) => {
    const source = await aSource(client);
    const deposit = await add(client, 'deposit', depositRow(tenant, source));
    await add(client, 'payment', paymentRow(tenant, source, { deposit_id: deposit }));
    return change(client, 'deposit', deposit, 'matched_at = now()');
  },
  'a gift paid in by hand that came in a payout too': async (client) => {
    const source = await aSource(client);
    const deposit = await add(client, 'deposit', depositRow(tenant, source));
    const payment = await add(
      client,
      'payment',
      paymentRow(tenant, source, { deposit_id: deposit }),
    );
    const gift = await aGift(client);
    await change(client, 'payment', payment, recordedAs(gift), true);
    const paidIn = await add(client, 'deposit', paidInRow(tenant, clerk.id));
    return change(client, 'gift', gift, `deposit_id = '${paidIn}'`);
  },
  'a gift paid in with others in another currency': async (client) => {
    const paidIn = await add(client, 'deposit', paidInRow(tenant, clerk.id));
    return change(
      client,
      'gift',
      await aGift(client, { currency: 'EUR' }),
      `deposit_id = '${paidIn}'`,
    );
  },
  'a claim on a gift the site has claimed on': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const gift = await aGift(client, { gift_aid_bar: 'platform' });
    return adding(
      client,
      'claim_line',
      claimLineRow(tenant, clerk.id, { claim: next, gift, declaration, donor }),
    );
  },
  'a claim on a gift whose bar was lifted after the site claimed on it': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const gift = await aGift(client);
    const file = await add(client, 'gift_import', {
      tenant_id: tenant.id,
      file_name: 'december.csv',
      gifts: 1,
      platform: 'justgiving',
      method_key: 'platform',
      claims_gift_aid: true,
      created_by: clerk.id,
    });
    const row = {
      platform: 'justgiving',
      source_id: null,
      import_id: file,
      payment_ref: `D-${randomUUID()}`,
      fee_minor: 0,
    };
    const paid = await add(client, 'payment', paymentRow(tenant, '', row));
    await change(client, 'payment', paid, recordedAs(gift), true);
    await add(
      client,
      'payment',
      paymentRow(tenant, '', {
        ...row,
        kind: 'gift_aid',
        amount_minor: 1_250,
        status: 'none',
        payer_name: '',
        payer_email: '',
      }),
    );
    return adding(
      client,
      'claim_line',
      claimLineRow(tenant, clerk.id, { claim: next, gift, declaration, donor }),
    );
  },
  'a claim on a gift that was taken out': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const gift = await aGift(client);
    await change(client, 'gift', gift, voided(), true);
    return adding(
      client,
      'claim_line',
      claimLineRow(tenant, clerk.id, { claim: next, gift, declaration, donor }),
    );
  },
  'a claim on a gift in another currency': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const gift = await aGift(client, { currency: 'EUR' });
    return adding(
      client,
      'claim_line',
      claimLineRow(tenant, clerk.id, { claim: next, gift, declaration, donor }),
    );
  },
  'a claim for more than the gift': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const gift = await aGift(client);
    return adding(
      client,
      'claim_line',
      claimLineRow(
        tenant,
        clerk.id,
        { claim: next, gift, declaration, donor },
        { donation_minor: 5_001 },
      ),
    );
  },
  'a claim on somebody else’s declaration': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const other = await addPerson(client, tenant);
    const gift = await add(client, 'gift', giftRow(tenant, clerk.id, other));
    return adding(
      client,
      'claim_line',
      claimLineRow(tenant, clerk.id, { claim: next, gift, declaration, donor: other }),
    );
  },
  'tax given back on a gift that still stands': async (client) => {
    const { next, ...parts } = await claimedAndBack(client);
    return adding(
      client,
      'claim_line',
      claimLineRow(tenant, clerk.id, { ...parts, claim: next }, { kind: 'adjustment' }),
    );
  },
  'tax given back that was never claimed': async (client) => {
    const { next, declaration } = await claimedAndBack(client);
    const gift = await aGift(client);
    await change(client, 'gift', gift, voided(), true);
    return adding(
      client,
      'claim_line',
      claimLineRow(
        tenant,
        clerk.id,
        { claim: next, gift, declaration, donor },
        { kind: 'adjustment' },
      ),
    );
  },
  'more tax given back than was claimed': async (client) => {
    const { next, ...parts } = await claimedAndBack(client);
    await change(client, 'gift', parts.gift, voided(), true);
    return adding(
      client,
      'claim_line',
      claimLineRow(
        tenant,
        clerk.id,
        { ...parts, claim: next },
        { kind: 'adjustment', donation_minor: 5_001 },
      ),
    );
  },
  'more given back on a small donation than was claimed': async (client) => {
    const gift = await aGift(client, { method_key: 'cash', amount_minor: 2_000 });
    const first = await aClaim(client);
    await add(client, 'small_line', smallLineRow(tenant, clerk.id, { claim: first, gift }));
    await send(client, first);
    await change(client, 'gift', gift, voided(), true);
    return adding(
      client,
      'small_line',
      smallLineRow(
        tenant,
        clerk.id,
        { claim: await aClaim(client), gift },
        { kind: 'adjustment', amount_minor: 2_001 },
      ),
    );
  },
  'the same payment from a service twice': async (client) => {
    const source = await aSource(client);
    const row = paymentRow(tenant, source, { external_id: `txn_${randomUUID()}` });
    await add(client, 'payment', row);
    return adding(client, 'payment', row);
  },
  'one gift claimed on twice': async (client) => {
    const { next, ...parts } = await claimedAndBack(client);
    return adding(client, 'claim_line', claimLineRow(tenant, clerk.id, { ...parts, claim: next }));
  },
  'a gift changed once HMRC was told of it': async (client) => {
    const { gift } = await claimedAndBack(client);
    return change(client, 'gift', gift, 'amount_minor = 4000');
  },
  'a gift taken out by mistake brought back': async (client) => {
    const gift = await aGift(client);
    await change(client, 'gift', gift, voided('mistake'), true);
    return change(
      client,
      'gift',
      gift,
      "status = 'recorded', void_reason = NULL, voided_at = NULL, voided_by = NULL",
    );
  },
};

describe('the database refuses', { timeout: 60_000 }, () => {
  it.each(Object.entries(tries))('%s', async (_, work) => {
    const said = await asMigratorIn(tenant.id, async (client) => {
      await client.query('SAVEPOINT state');
      const answered = await work(client);
      await client.query('ROLLBACK TO SAVEPOINT state');
      return answered;
    });
    expect(said).toMatch(/^235/);
  });
});
