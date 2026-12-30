// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Gifts that were paid in or came in a payout, and then went back, were for
// another fund or were matched by mistake: through the whole API against the
// test database, what each does to the bank, the funds and the accounts.
// Payments come from a giving site's file, which takes no service to read.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import {
  fundraisingMessages,
  fundraisingRefusals,
  type Deposit,
  type DepositList,
  type Gift,
  type GiftInput,
  type GiftList,
  type PaymentFileRow,
  type PaymentFileTaken,
  type PaymentList,
  payoutIsSettled,
  type PaymentRow,
  type PaymentSource,
  type ToPayIn,
} from '@pixel-scientists/fundraising/contracts';
import { openedAtHeader } from '@pixel-scientists/domain/api';
import { fundIncome, moneyIn } from '@pixel-scientists/fundraising/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addErasureRequest, erase } from '../../../packages/db/test/erasure/fixtures.ts';
import { linkRow, recordRow } from '../../../packages/db/test/finance/owed-fixtures.ts';
import {
  claimRow,
  paymentRow,
  paymentSourceRow,
  smallLineRow,
} from '../../../packages/db/test/fundraising/fixtures.ts';
import { fundRow } from '../../../packages/db/test/funds/fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

const workerSettings = databaseSettings('app_worker', 1);
const worker = createDatabase<unknown>({
  host: workerSettings.host,
  port: workerSettings.port,
  database: workerSettings.database,
  password: workerSettings.password,
  role: 'app_worker',
  maxConnections: 1,
  applicationName: 'tps-db-tests',
});

const on = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

let t: ProgrammeApi;
let fundraiser: Member & { readonly membershipId: string };
let ada: { id: string; email: string };
let hall: string;
let accountsLink: string | undefined;

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) => t.send(fundraiser, method, `/console${path}`, body, 'console', null, randomUUID(), headers);
const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  expect(got.json<Problem>().detail).toBe(detail);
};

const giftBody = (change: Partial<GiftInput> = {}): GiftInput => ({
  donorId: null,
  receivedOn: on(20),
  amountMinor: 1000,
  currency: 'GBP',
  methodKey: 'cheque',
  reference: null,
  campaignId: null,
  fundId: null,
  restriction: '',
  promiseId: null,
  legacyId: null,
  askId: null,
  benefitMinor: 0,
  giftAidBar: null,
  thanksWanted: false,
  note: '',
  ...change,
});
const give = (change: Partial<GiftInput> = {}) =>
  answer<Gift>(call('POST', '/gifts', giftBody(change)), 201);
const gift = (id: string) => answer<Gift>(call('GET', `/gifts/${id}`));
const changeGift = (was: Gift, change: Partial<GiftInput>) =>
  call(
    'PUT',
    `/gifts/${was.id}`,
    giftBody({
      donorId: was.donor?.id ?? null,
      receivedOn: was.receivedOn,
      amountMinor: was.amountMinor,
      methodKey: was.method.key,
      reference: was.reference,
      fundId: was.fund?.id ?? null,
      giftAidBar: was.giftAidBar,
      note: was.note,
      ...change,
    }),
    { [openedAtHeader]: was.updatedAt },
  );
const takeOut = (id: string, body: object) => call('POST', `/gifts/${id}/void`, body);
const payIn = (giftIds: string[], arrivedOn = on(10)) =>
  call('POST', '/deposits', { arrivedOn, reference: '', feeMinor: 0, giftIds });
const undo = (id: string) => call('DELETE', `/deposits/${id}`);
const toPayIn = (query = '') => answer<ToPayIn>(call('GET', `/gifts-to-pay-in${query}`));

const row = (reference: string, change: Partial<PaymentFileRow> = {}): PaymentFileRow => ({
  kind: 'payment',
  reference,
  about: null,
  takenOn: on(12),
  amountMinor: 5000,
  feeMinor: 0,
  giftAidMinor: 0,
  giftAidLeft: false,
  payerName: '',
  payerEmail: '',
  detail: '',
  payout: null,
  ...change,
});
const back = (reference: string, about: string, amountMinor: number, change = {}) =>
  row(reference, { kind: 'refund', about, amountMinor, takenOn: on(6), ...change });
const takeFile = (rows: PaymentFileRow[]) =>
  call('POST', '/payment-files', {
    fileName: 'december.csv',
    platform: 'justgiving',
    currency: 'GBP',
    methodKey: 'platform',
    campaignId: null,
    fundId: null,
    claimsGiftAid: rows.some(
      ({ kind, giftAidMinor }) => giftAidMinor > 0 || kind.startsWith('gift_aid'),
    ),
    receipts: false,
    rows,
  });
const take = (...rows: PaymentFileRow[]) => answer<PaymentFileTaken>(takeFile(rows), 201);
const deposits = async () =>
  (await answer<DepositList>(call('GET', '/deposits?show=all'))).deposits;
const payments = async (query = '?show=all') => {
  const found: PaymentRow[] = [];
  for (let page = 1; ; page += 1) {
    const { payments: some, total } = await answer<PaymentList>(
      call('GET', `/gift-payments${query}&page=${String(page)}`),
    );
    found.push(...some);
    if (some.length === 0 || found.length >= total) return found;
  }
};
const payment = async (reference: string): Promise<PaymentRow> => {
  // A refund's own reference has what it is after it.
  const every = await payments();
  const found =
    every.find((each) => each.reference === reference) ??
    every.find((each) => each.reference.split('/')[0] === reference);
  if (found === undefined) throw new Error(`No payment ${reference}.`);
  return found;
};
const record = async (reference: string, change: object = {}): Promise<Gift> => {
  const { id } = await payment(reference);
  await answer(
    call('POST', '/gift-payments/record', {
      payments: [
        {
          paymentId: id,
          donorId: null,
          newDonor: null,
          promiseId: null,
          campaignId: null,
          fundId: null,
          ...change,
        },
      ],
    }),
  );
  return gift((await payment(reference)).gift?.id ?? '');
};
const giveBack = async (reference: string) =>
  call('POST', '/gift-payments/give-back', { paymentIds: [(await payment(reference)).id] });
const leaveOut = async (reference: string) =>
  call('POST', '/gift-payments/leave-out', {
    paymentIds: [(await payment(reference)).id],
    takeOut: true,
  });
const bringBack = async (reference: string) =>
  call('POST', `/gift-payments/${(await payment(reference)).id}/bring-back`);

const deposit = (id: string) => answer<Deposit>(call('GET', `/deposits/${id}`));

/** Puts a sum in the accounts package, and answers with the record of it. */
const sendToAccounts = (sumId: string, amountMinor: number) =>
  asMigratorIn(t.tenantA.id, async (client) => {
    const by = fundraiser.membershipId;
    accountsLink ??= await insertRow(client, 'finance.accounts_link', linkRow(t.tenantA, by));
    return insertRow(
      client,
      'finance.accounts_record',
      recordRow(t.tenantA, by, accountsLink, sumId, {
        kind: 'income',
        payer_name: 'Donors',
        amount_minor: amountMinor,
        status: 'sent',
        external_id: `INV-${sumId.slice(0, 8)}`,
        sent_at: new Date(),
      }),
    );
  });

const asWorker = <T>(work: Parameters<typeof withTenant<unknown, T>>[2]) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), work);
const sums = () => asWorker((trx) => moneyIn(trx, '0001-01-01'));
const fundNet = async (fundId: string | null) =>
  (await asWorker((trx) => fundIncome(trx)))
    .filter((each) => each.fundId === fundId)
    .reduce(
      (sum, { state, amountMinor }) => sum + (state === 'received' ? 1 : -1) * amountMinor,
      0,
    );

beforeAll(async () => {
  t = await startProgrammeApi('41583');
  const actor = await addActor(t.tenantA, ['fundraiser']);
  fundraiser = { ...actor, membershipId: actor.id, app: 'console' };
  await switchModule(t.tenantA, 'fundraising');
  await switchModule(t.tenantA, 'funds');
  const email = `ada-${randomUUID().slice(0, 8)}@example.test`;
  const id = await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, { given_name: 'Ada', family_name: 'Morgan', email }),
  );
  ada = { id, email };
  hall = await asMigratorIn(t.tenantA.id, (client) =>
    insertRow(client, 'funds.fund', fundRow(t.tenantA, actor.id)),
  );
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

describe('a gift taken out by hand', () => {
  it('that was paid in and bounced came in and went back, on the day somebody says', async () => {
    const cheque = await give({ amountMinor: 2300, fundId: hall });
    const slip = await answer<Deposit>(payIn([cheque.id]), 201);
    const words = fundraisingMessages.givenBackOn;
    await refused(takeOut(cheque.id, { reason: 'bounced', givenBackOn: on(21) }), words, 400);
    await refused(takeOut(cheque.id, { reason: 'bounced', givenBackOn: on(-3) }), words, 400);
    const out = await answer<Gift>(takeOut(cheque.id, { reason: 'bounced', givenBackOn: on(8) }));
    expect(out).toMatchObject({ voidReason: 'bounced', givenBackOn: on(8) });
    const told = (await sums()).filter(({ id }) => id === slip.id || id === cheque.id);
    expect(told).toMatchObject([
      { source: 'paid_in', arrivedOn: on(10), netMinor: 2300, lines: [{ fundId: hall }] },
      { source: 'gift_back', arrivedOn: on(8), netMinor: -2300, lines: [{ fundId: hall }] },
    ]);
    expect(await fundNet(hall)).toBe(0);
  });

  it('went back today where nobody says, and a mistake never went back', async () => {
    const refund = await give({ methodKey: 'transfer' });
    const mistake = await give({ methodKey: 'transfer', another: true });
    expect(await answer<Gift>(takeOut(refund.id, { reason: 'refunded' }))).toMatchObject({
      givenBackOn: on(0),
    });
    expect(await answer<Gift>(takeOut(mistake.id, { reason: 'mistake' }))).toMatchObject({
      givenBackOn: null,
    });
    const told = (await sums()).filter(({ id }) => [refund.id, mistake.id].includes(id));
    expect(told.map(({ source, netMinor }) => [source, netMinor])).toEqual([
      ['gift', 1000],
      ['gift_back', -1000],
    ]);
  });

  it('keeps its fund on what the service then says went back', async () => {
    await take(row('H1', { payout: { reference: 'PH1', on: on(9) } }));
    const made = await record('H1', { fundId: hall });
    await answer(takeOut(made.id, { reason: 'refunded', givenBackOn: on(7) }));
    await take(
      back('H1R', 'H1', 5000, { payout: { reference: 'PH2', on: on(5) } }),
      row('H2', { amountMinor: 9000, payout: { reference: 'PH2', on: on(5) } }),
    );
    expect((await payment('H1R')).back?.effect).toBe('nothing');
    await answer(giveBack('H1R'));
    await record('H2');
    expect(await payment('H1R')).toMatchObject({ status: 'recorded', gift: { id: made.id } });
    const all = await sums();
    expect(all.find(({ arrivedOn }) => arrivedOn === on(5))?.lines).toContainEqual(
      expect.objectContaining({ kind: 'refund', amountMinor: 5000, out: true, fundId: hall }),
    );
    // The payout took it back, so it is not a sum of its own as well.
    expect(all.some(({ id }) => id === made.id)).toBe(false);
  });
});

describe('a payout that was matched', () => {
  it('takes the rest of itself from a later file, until the accounts have it', async () => {
    const payout = { reference: 'PQ5', on: on(3) };
    const rows = [
      row('Q1', { amountMinor: 4000, payout }),
      row('Q2', { amountMinor: 5000, payout }),
      row('Q3', { amountMinor: 6000, feeMinor: 100, payout: { ...payout, on: on(2) } }),
    ];
    await take(...rows.slice(0, 1));
    await record('Q1');
    const first = (await deposits()).find(({ reference }) => reference === 'PQ5');
    expect(first).toMatchObject({ state: 'matched', amountMinor: 4000 });
    const id = first?.id ?? '';

    await take(...rows.slice(0, 2));
    expect(await deposit(id)).toMatchObject({ state: 'open', amountMinor: 9000, waiting: 1 });
    // It is not told to the accounts at the sum it had, or at one with something unsaid in it.
    expect((await sums()).some((sum) => sum.id === id)).toBe(false);
    await record('Q2');
    expect(await deposit(id)).toMatchObject({ state: 'matched', gifts: 2, amountMinor: 9000 });
    expect((await sums()).find((sum) => sum.id === id)?.netMinor).toBe(9000);

    const sent = await sendToAccounts(id, 9000);
    await refused(takeFile(rows), payoutIsSettled('PQ5'));
    expect(await deposit(id)).toMatchObject({ state: 'matched', amountMinor: 9000 });
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE finance.accounts_record SET ledger_status = 'voided' WHERE id = $1", [
        sent,
      ]),
    );
    await take(...rows);
    await record('Q3');
    expect(await deposit(id)).toMatchObject({
      state: 'matched',
      amountMinor: 14_900,
      arrivedOn: on(2),
    });
  });

  it('is there once when one file is taken in from two windows at once', async () => {
    const rows = [row('W1', { amountMinor: 1200, payout: { reference: 'PW1', on: on(3) } })];
    const both = await Promise.all([takeFile(rows), takeFile(rows)]);
    expect(both.map(({ statusCode }) => statusCode).toSorted()).toEqual([201, 409]);
    expect(both.find(({ statusCode }) => statusCode === 409)?.json<Problem>().detail).toBe(
      fundraisingRefusals.fileTaken,
    );
    expect((await deposits()).filter(({ reference }) => reference === 'PW1')).toMatchObject([
      { amountMinor: 1200 },
    ]);
  });

  it('is read by someone who may only look, with nobody named who is still to be checked', async () => {
    const analyst = await addActor(t.tenantA, ['analyst']);
    const payout = { reference: 'PV1', on: on(11) };
    await take(
      row('V1', { payerName: 'Ada Morgan', payerEmail: ada.email, detail: 'For Ada', payout }),
    );
    const { id } = (await deposits()).find(({ reference }) => reference === 'PV1') ?? { id: '' };
    expect((await deposit(id)).payments).toMatchObject([
      { payerEmail: ada.email, match: { donor: { id: ada.id } } },
    ]);
    const seen = await answer<Deposit>(
      t.send(
        { ...analyst, membershipId: analyst.id, app: 'console' },
        'GET',
        `/console/deposits/${id}`,
      ),
    );
    expect(seen).toMatchObject({ amountMinor: 5000, waiting: 1, payments: [{ match: null }] });
    expect(JSON.stringify(seen)).not.toMatch(/Ada|example\.test/);
  });

  it('keeps what was said about the payments in it', async () => {
    const payout = { reference: 'PM1', on: on(4) };
    await take(row('M1', { payout }), row('M2', { amountMinor: 700, payout }));
    await answer(leaveOut('M2'));
    const open = await record('M1');
    expect((await changeGift(open, { note: 'Thanked at the door.' })).statusCode).toBe(200);
    await refused(leaveOut('M1'), fundraisingRefusals.paymentMatched);
    await refused(bringBack('M2'), fundraisingRefusals.paymentMatched);
  });

  it('lets the fund of a gift in it be put right, with the Gift Aid the site paid', async () => {
    const payout = { reference: 'PM5', on: on(2) };
    await take(row('M5', { amountMinor: 1600, giftAidMinor: 400, payout }));
    const made = await record('M5');
    const before = await fundNet(hall);
    const inPayout = async () =>
      (await sums()).find(({ arrivedOn, netMinor }) => arrivedOn === on(2) && netMinor === 2000);
    const sent = await inPayout();
    expect(sent?.lines.map(({ fundId }) => fundId)).toEqual([null, null]);

    expect((await changeGift(made, { fundId: hall })).statusCode).toBe(200);
    expect(await fundNet(hall)).toBe(before + 2000);
    // The same payout, amounts and all, now says it was for the hall.
    expect(await inPayout()).toEqual({
      ...sent,
      lines: sent?.lines.map((line) => ({ ...line, fundId: hall })),
    });
  });

  it('lets a fund be put right while there is still a payment in it to check', async () => {
    const payout = { reference: 'PM2', on: on(3) };
    await take(row('M3', { payout }), row('M4', { payout }));
    const open = await record('M3');
    expect((await changeGift(open, { fundId: hall })).statusCode).toBe(200);
    const listed = (await answer<DepositList>(call('GET', '/deposits'))).deposits;
    const id = listed.find(({ reference }) => reference === 'PM2')?.id ?? '';
    expect((await payments(`?payout=${id}`)).map(({ reference }) => reference)).toEqual([
      expect.stringContaining('M4'),
    ]);
  });
});

describe('a refund two files tell of', () => {
  const refunds = async (reference: string) =>
    (await payments()).filter((each) => each.reference.startsWith(`${reference}/refund`));

  it('is one refund, whichever file names its payout', async () => {
    const payout = { reference: 'PB1', on: on(2) };
    const lost = (change = {}) => back('N1', 'N1', 1000, { takenOn: on(12), ...change });
    await take(row('N1'), lost());
    await take(row('N2', { payout }), lost({ payout }));
    expect(await refunds('N1')).toMatchObject([{ payout: { on: on(2) } }]);
    // The file with no payouts in it, again, and then the one with them.
    await take(row('N3'), lost());
    await take(row('N4', { payout }), lost({ payout }));
    expect(await refunds('N1')).toHaveLength(1);
    // One of the same size in a later payout is another refund.
    await take(row('N5'), lost({ payout: { reference: 'PB2', on: on(1) } }));
    expect(await refunds('N1')).toHaveLength(2);
  });

  it('is one refund where somebody said which day it reached the bank', async () => {
    const said = { reference: `${on(4)} N6`, on: on(4) };
    const lost = (change = {}) => back('N6', 'N6', 1000, { takenOn: on(12), ...change });
    await take(row('N6', { payout: said }), lost({ payout: said }));
    await take(row('N7'), lost({ payout: { reference: 'PB3', on: on(4) } }));
    expect(await refunds('N6')).toHaveLength(1);
  });
});

describe('a donation whose refund or Gift Aid was read first', () => {
  it('is taken in all the same when a later file has it', async () => {
    await take(back('Y1', 'Y1', 5000));
    await take(row('Y2', { kind: 'gift_aid', amountMinor: 1250 }));
    expect(await take(row('Y1'), row('Y2'), row('Y3'))).toMatchObject({ taken: 3 });
    const kinds = (await payments())
      .filter(({ reference }) => /^Y[12]/.test(reference))
      .map(({ kind }) => kind);
    expect(kinds.filter((kind) => kind === 'payment')).toHaveLength(2);
    expect((await payment('Y1')).kind).toBe('payment');
  });
});

describe('a file read again', () => {
  it('is refused in another currency, in words', async () => {
    await take(row('V5'));
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query("UPDATE app.tenant SET award_currencies = ARRAY['GBP', 'EUR'] WHERE id = $1", [
        t.tenantA.id,
      ]),
    );
    const again = {
      fileName: 'december.csv',
      platform: 'justgiving',
      currency: 'EUR',
      methodKey: 'platform',
      campaignId: null,
      fundId: null,
      claimsGiftAid: false,
      receipts: false,
      rows: [row('V5'), row('V6')],
    };
    await refused(call('POST', '/payment-files', again), fundraisingRefusals.fileCurrency);
  });
});

describe('money that went back from a gift nobody read the payment of', () => {
  it('takes the gift out on the day it went back, and the payout takes it from the bank', async () => {
    const byHand = await give({ amountMinor: 7100, methodKey: 'transfer', fundId: hall });
    const paid = await give({ amountMinor: 7100, methodKey: 'transfer', receivedOn: on(2) });
    const before = await fundNet(hall);
    const payout = { reference: 'PU1', on: on(3) };
    await take(back('U1R', 'U1', 7100, { payout }), row('U2', { amountMinor: 9000, payout }));
    const went = await payment('U1R');
    expect(went.back?.effect).toBe('unknown');
    const offered = await answer<GiftList>(call('GET', `/gifts?payment=${went.id}`));
    const ids = offered.gifts.map(({ id }) => id);
    expect(ids).toContain(byHand.id);
    // It came in after this money had gone back.
    expect(ids).not.toContain(paid.id);
    const path = `/gift-payments/${went.id}/match`;
    await refused(call('POST', path, { giftId: paid.id }), fundraisingMessages.returnGift, 400);
    await answer(call('POST', path, { giftId: byHand.id }));
    expect(await gift(byHand.id)).toMatchObject({ voidReason: 'refunded', givenBackOn: on(6) });
    expect(await payment('U1R')).toMatchObject({ status: 'recorded', gift: { id: byHand.id } });
    await record('U2');
    expect(await fundNet(hall)).toBe(before - 7100);
    const told = await sums();
    // It came in by itself, and went back inside the payout.
    expect(told.filter(({ id }) => id === byHand.id)).toMatchObject([
      { source: 'gift', netMinor: 7100 },
    ]);
    expect(told.find(({ reference }) => reference === 'PU1')?.netMinor).toBe(1900);
  });

  it('leaves the rest of the gift where part of it went back', async () => {
    const byHand = await give({ amountMinor: 6400, methodKey: 'transfer', fundId: hall });
    const before = await fundNet(hall);
    await take(
      back('U3R', 'U3', 1400, { payout: { reference: 'PU3', on: on(1) } }),
      row('U4', { amountMinor: 3000, payout: { reference: 'PU3', on: on(1) } }),
    );
    const { id } = await payment('U3R');
    await answer(call('POST', `/gift-payments/${id}/match`, { giftId: byHand.id }));
    await record('U4');
    expect(await fundNet(hall)).toBe(before - 1400);
    const told = await sums();
    expect(told.filter((sum) => sum.id === byHand.id)).toMatchObject([
      { source: 'gift', netMinor: 6400 },
    ]);
    expect(told.find(({ reference }) => reference === 'PU3')?.netMinor).toBe(1600);
  });

  it('sends the rest to the accounts where that is then given back by hand (#976)', async () => {
    const byHand = await give({ amountMinor: 6600, methodKey: 'transfer', fundId: hall });
    const before = await fundNet(hall);
    await take(
      back('U8R', 'U8', 1600, { payout: { reference: 'PU8', on: on(1) } }),
      row('U9', { amountMinor: 3000, payout: { reference: 'PU8', on: on(1) } }),
    );
    const { id } = await payment('U8R');
    await answer(call('POST', `/gift-payments/${id}/match`, { giftId: byHand.id }));
    await record('U9');
    const rest = await gift((await gift(byHand.id)).replacedBy ?? '');
    expect(rest).toMatchObject({ amountMinor: 5000, voidReason: null });
    await answer(takeOut(rest.id, { reason: 'refunded', givenBackOn: on(1) }));
    expect(await fundNet(hall)).toBe(before - 6600);
    const told = await sums();
    // In by itself, the 16.00 out inside the payout, and the 50.00 out by itself.
    expect(told.filter((sum) => [byHand.id, rest.id].includes(sum.id))).toMatchObject([
      { source: 'gift', netMinor: 6600 },
      { source: 'gift_back', arrivedOn: on(1), netMinor: -5000, lines: [{ fundId: hall }] },
    ]);
    expect(told.find(({ reference }) => reference === 'PU8')?.netMinor).toBe(1400);
  });

  it('is only tied to a gift somebody had already taken out by hand', async () => {
    const byHand = await give({ amountMinor: 8200, methodKey: 'transfer', fundId: hall });
    await answer(takeOut(byHand.id, { reason: 'refunded', givenBackOn: on(7) }));
    const before = await fundNet(hall);
    await take(
      back('U5R', 'U5', 8200, { payout: { reference: 'PU5', on: on(0) } }),
      row('U6', { amountMinor: 9000, payout: { reference: 'PU5', on: on(0) } }),
    );
    const { id } = await payment('U5R');
    const offered = await answer<GiftList>(call('GET', `/gifts?payment=${id}`));
    expect(offered.gifts.map((each) => each.id)).toContain(byHand.id);
    await answer(call('POST', `/gift-payments/${id}/match`, { giftId: byHand.id }));
    await record('U6');
    expect(await fundNet(hall)).toBe(before);
    expect((await gift(byHand.id)).givenBackOn).toBe(on(7));
    const told = await sums();
    expect(told.filter((sum) => sum.id === byHand.id)).toMatchObject([{ source: 'gift' }]);
    expect(told.find(({ reference }) => reference === 'PU5')?.netMinor).toBe(800);
  });

  it('is not tied by hand where the payment it went back from is here', async () => {
    const byHand = await give({ amountMinor: 5000, methodKey: 'transfer' });
    await take(row('U7'), back('U7R', 'U7', 5000));
    const { id } = await payment('U7R');
    await refused(
      call('POST', `/gift-payments/${id}/match`, { giftId: byHand.id }),
      fundraisingRefusals.paymentHasGift,
    );
  });
});

describe('Gift Aid the site paid', () => {
  it('is not claimed again by somebody lifting the bar on the gift', async () => {
    await take(row('A5', { giftAidMinor: 1250 }));
    const made = await record('A5', { donorId: ada.id });
    expect(made.giftAidBar).toBe('platform');
    await refused(changeGift(made, { giftAidBar: null }), fundraisingRefusals.giftSiteClaims);
    await answer(changeGift(made, { note: 'Rang to thank them.' }));
    // One nobody claimed on can still be claimed by the charity.
    await take(row('A6'));
    const plain = await record('A6', { donorId: ada.id });
    await answer(changeGift(plain, { giftAidBar: 'platform' }));
    const now = await gift(plain.id);
    expect(await answer<Gift>(changeGift(now, { giftAidBar: null }))).toMatchObject({
      giftAidBar: null,
    });
  });

  it('bars nothing where the same file says it went back again', async () => {
    await take(row('A7'));
    const made = await record('A7', { donorId: ada.id });
    await take(
      row('A7', { kind: 'gift_aid', amountMinor: 1250 }),
      row('A7', { kind: 'gift_aid_back', amountMinor: 1250 }),
    );
    expect((await gift(made.id)).giftAidBar).toBeNull();
  });

  it('keeps a gift off a claim though its payment is recorded afterwards', async () => {
    await take(row('A1'));
    await take(row('A1', { kind: 'gift_aid', amountMinor: 1250 }));
    expect((await record('A1', { donorId: ada.id })).giftAidBar).toBe('platform');
  });

  it('comes off the fund again as the site takes it back, a part at a time', async () => {
    const payout = (reference: string, days: number) => ({ reference, on: on(days) });
    await take(row('A3', { giftAidMinor: 1250, payout: payout('PA1', 8) }));
    await record('A3', { fundId: hall });
    const before = await fundNet(hall);
    const less = (reference: string, days: number) =>
      row('A3', {
        kind: 'gift_aid_back',
        amountMinor: 250,
        payout: payout(reference, days),
      });
    await take(less('PA2', 5));
    await take(less('PA3', 4));
    expect(await fundNet(hall)).toBe(before - 500);
    const taken = (await sums()).filter(({ reference }) =>
      ['PA2', 'PA3'].includes(reference ?? ''),
    );
    expect(taken.map(({ netMinor }) => netMinor)).toEqual([-250, -250]);
    expect(taken[0]?.lines).toMatchObject([
      { kind: 'gift_aid', amountMinor: 250, out: true, fundId: hall },
    ]);
  });
});

describe('a paying-in', () => {
  it('lets the fund of a gift in it be put right, and never the amount', async () => {
    const one = await give();
    await answer<Deposit>(payIn([one.id]), 201);
    expect((await changeGift(await gift(one.id), { fundId: hall })).statusCode).toBe(200);
    await refused(
      changeGift(await gift(one.id), { fundId: hall, amountMinor: 1100 }),
      fundraisingRefusals.giftAmountFixed,
    );
  });

  it('is not undone once one of its gifts went back', async () => {
    const one = await give();
    const slip = await answer<Deposit>(payIn([one.id]), 201);
    await answer(takeOut(one.id, { reason: 'bounced' }));
    await refused(undo(slip.id), fundraisingRefusals.paidInBack);
  });

  it('is not undone while the accounts package has it', async () => {
    const one = await give();
    const slip = await answer<Deposit>(payIn([one.id]), 201);
    const change = (sql: string, id: string) =>
      asMigratorIn(t.tenantA.id, (client) => client.query(sql, [id]));
    const id = await sendToAccounts(slip.id, 1000);
    await refused(undo(slip.id), fundraisingRefusals.paidInSent);
    expect((await deposit(slip.id)).stays).toBe(fundraisingRefusals.paidInSent);
    await change("UPDATE finance.accounts_record SET ledger_status = 'voided' WHERE id = $1", id);
    expect((await undo(slip.id)).statusCode).toBe(204);
  });

  it('is not undone once small donations in it were claimed', async () => {
    const one = await give({ methodKey: 'cash' });
    const slip = await answer<Deposit>(payIn([one.id]), 201);
    await asMigratorIn(t.tenantA.id, async (client) => {
      const by = fundraiser.membershipId;
      const claim = await insertRow(
        client,
        'fundraising.claim',
        await claimRow(client, t.tenantA, by),
      );
      await insertRow(
        client,
        'fundraising.small_line',
        smallLineRow(
          t.tenantA,
          by,
          { claim, gift: one.id },
          { amount_minor: 1000, given_on: one.receivedOn },
        ),
      );
    });
    await refused(undo(slip.id), fundraisingRefusals.paidInClaimed);
  });

  it('knows what a giving site took and claimed on a gift no payout has', async () => {
    await take(
      row('F1', { amountMinor: 10_000, feeMinor: 465, giftAidMinor: 1750 }),
      row('F2', { amountMinor: 700 }),
    );
    const one = await record('F1');
    const other = await record('F2');
    const { fromSites } = await toPayIn();
    expect(fromSites.filter(({ giftId }) => [one.id, other.id].includes(giftId))).toEqual(
      expect.arrayContaining([
        { giftId: one.id, platform: 'justgiving', feeMinor: 465, giftAidMinor: 1750 },
        { giftId: other.id, platform: 'justgiving', feeMinor: 0, giftAidMinor: 0 },
      ]),
    );
  });

  it('never takes what is left of a gift that was paid in whole', async () => {
    await take(row('L1'));
    const whole = await record('L1');
    // A file that names no payout leaves the paying-in to a person.
    expect((await payIn([whole.id])).statusCode).toBe(201);
    await take(back('L1R', 'L1', 2000));
    await answer(giveBack('L1R'));
    const { replacedBy } = await gift(whole.id);
    expect((await toPayIn()).gifts.map(({ id }) => id)).not.toContain(replacedBy);
    await refused(payIn([replacedBy ?? '']), fundraisingRefusals.paidInTaken);
  });

  it('says how many older gifts it does not list, and lists them when asked', async () => {
    const old = await give({ receivedOn: on(900) });
    const first = await toPayIn();
    expect(first).toMatchObject({ older: 1 });
    expect(first.gifts.map(({ id }) => id)).not.toContain(old.id);
    const all = await toPayIn('?all=yes');
    expect(all).toMatchObject({ older: 0 });
    expect(all.gifts.map(({ id }) => id)).toContain(old.id);
  });
});

describe('a payment to check', () => {
  it('is not taken from the gift somebody has just recorded it as', async () => {
    await take(row('T1', { amountMinor: 3300 }));
    const seen = await payment('T1');
    const made = await record('T1');
    // From a page opened before the gift was recorded.
    await refused(
      call('POST', '/gift-payments/leave-out', { paymentIds: [seen.id] }),
      fundraisingRefusals.paymentDone,
    );
    expect((await gift(made.id)).voidReason).toBeNull();
    await answer(leaveOut('T1'));
    expect((await gift(made.id)).voidReason).toBe('mistake');
  });

  it('is offered the gift recorded by hand, though that was paid in already', async () => {
    const byHand = await give({ donorId: ada.id, receivedOn: on(12), amountMinor: 6200 });
    const slip = await answer<Deposit>(payIn([byHand.id]), 201);
    await take(row('S1', { amountMinor: 6200, payerName: 'Ada Morgan', payerEmail: ada.email }));
    const found = await payment('S1');
    expect(found.match?.same?.id).toBe(byHand.id);
    const path = `/gift-payments/${found.id}/match`;
    await refused(call('POST', path, { giftId: byHand.id }), fundraisingRefusals.giftPaidIn);
    const offered = () => answer<GiftList>(call('GET', `/gifts?payment=${found.id}`));
    expect((await offered()).gifts).toEqual([]);
    expect((await undo(slip.id)).statusCode).toBe(204);
    expect((await offered()).gifts.map(({ id }) => id)).toEqual([byHand.id]);
    await answer(call('POST', path, { giftId: byHand.id }));
  });

  it('that comes back to the list brings back the money that went back from it', async () => {
    await take(row('B1'));
    await answer(leaveOut('B1'));
    await take(back('B1R', 'B1', 5000));
    expect((await payment('B1R')).status).toBe('left_out');
    await answer(bringBack('B1'));
    expect(await payment('B1R')).toMatchObject({
      status: 'waiting',
      back: { effect: 'payment_first' },
    });
  });

  it('that went back from a gift is not left out while the gift counts it', async () => {
    await take(row('R1'), back('R1R', 'R1', 5000));
    await record('R1');
    await refused(leaveOut('R1R'), fundraisingRefusals.paymentPutRight);
    await answer(giveBack('R1R'));
  });

  it('waits for a person where more went back than the gift', async () => {
    await take(row('D1'), back('D1R', 'D1', 5600));
    const made = await record('D1');
    expect((await payment('D1R')).back?.effect).toBe('differs');
    await refused(giveBack('D1R'), fundraisingRefusals.paymentDiffers);
    expect((await gift(made.id)).voidReason).toBeNull();
    await answer(takeOut(made.id, { reason: 'refunded', givenBackOn: on(6) }));
    await answer(giveBack('D1R'));
    expect(await payment('D1R')).toMatchObject({ status: 'recorded', gift: { id: made.id } });
  });

  it('counts towards a regular gift only where it is the same amount', async () => {
    const promiseId = await asMigratorIn(t.tenantA.id, async (client) => {
      const by = { created_by: fundraiser.membershipId, updated_by: fundraiser.membershipId };
      const made = await insertRow(client, 'fundraising.promise', {
        tenant_id: t.tenantA.id,
        donor_party_id: ada.id,
        kind: 'regular',
        amount_minor: 1500,
        currency: 'GBP',
        frequency: 'monthly',
        method_key: 'card',
        starts_on: on(60),
        ...by,
      });
      const from = await insertRow(
        client,
        'fundraising.payment_source',
        paymentSourceRow(t.tenantA, fundraiser.membershipId),
      );
      const add = (external_id: string, amount_minor: number, taken_on: string) =>
        insertRow(
          client,
          'fundraising.payment',
          paymentRow(t.tenantA, from, {
            external_id,
            amount_minor,
            fee_minor: 0,
            taken_on,
            payer_ref: 'cus_ada',
            payer_name: '',
            payer_email: '',
          }),
        );
      await add('txn_month1', 1500, on(40));
      await add('txn_month2', 1500, on(9));
      await add('txn_extra', 9900, on(8));
      return made;
    });
    await record('txn_month1', { donorId: ada.id, promiseId });
    expect((await payment('txn_month2')).match).toMatchObject({ by: 'payer', promiseId });
    expect((await payment('txn_extra')).match).toMatchObject({ by: 'payer', promiseId: null });
  });
});

describe('a donor who was erased', () => {
  it('can still have part of a gift given back, and a payment matched to a gift', async () => {
    const grace = await asMigratorIn(t.tenantA.id, (client) =>
      addPerson(client, t.tenantA, { given_name: 'Grace', family_name: 'Okafor' }),
    );
    await take(row('E1'));
    const whole = await record('E1', { donorId: grace });
    const byHand = await give({ donorId: grace, amountMinor: 3131, methodKey: 'card' });
    const waiting = await asMigratorIn(t.tenantA.id, async (client) => {
      const from = await insertRow(
        client,
        'fundraising.payment_source',
        paymentSourceRow(t.tenantA, fundraiser.membershipId),
      );
      const id = await insertRow(
        client,
        'fundraising.payment',
        paymentRow(t.tenantA, from, { amount_minor: 3131, payer_ref: 'cus_grace' }),
      );
      return {
        id,
        request: await addErasureRequest(client, t.tenantA, fundraiser.membershipId, grace),
      };
    });
    expect(await erase(t.tenantA, grace, waiting.request)).not.toHaveProperty('code');

    await take(back('E1R', 'E1', 1000));
    await answer(giveBack('E1R'));
    const { replacedBy } = await gift(whole.id);
    expect(await gift(replacedBy ?? '')).toMatchObject({ amountMinor: 4000, donor: null });

    await answer(call('POST', `/gift-payments/${waiting.id}/match`, { giftId: byHand.id }));
    const kept = await asMigratorIn(t.tenantA.id, (client) =>
      client.query('SELECT payer_ref FROM fundraising.payment WHERE id = $1', [waiting.id]),
    );
    expect(kept.rows).toEqual([{ payer_ref: null }]);
  });
});

describe('an example connection on a demo', () => {
  it('says so, and is never asked for payments', async () => {
    const id = await asMigratorIn(t.tenantA.id, (client) =>
      insertRow(
        client,
        'fundraising.payment_source',
        paymentSourceRow(t.tenantA, fundraiser.membershipId, { made_up: true }),
      ),
    );
    const path = `/payment-sources/${id}`;
    expect(await answer<PaymentSource>(call('GET', path))).toMatchObject({ madeUp: true });
    await refused(call('POST', `${path}/read`), fundraisingRefusals.sourceExample);
  });
});
