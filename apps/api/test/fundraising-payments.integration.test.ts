// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money that reaches a charity through a payment service (ADR 0103), through
// the whole API and the worker's own jobs against the test database. The
// service is a stand-in that holds an account's payments and payouts: a
// payment is matched to its donor, a payout to the bank, and money that goes
// back takes the gift with it. Then cash paid in together, and a giving
// site's file. Another organisation sees none of it.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import {
  fundraisingRefusals,
  paidInByHand,
  type Deposit,
  type DepositList,
  type FundraisingOverview,
  type Gift,
  type GiftAid,
  type GiftInput,
  type GiftList,
  type LetterList,
  type SavedFundraisingSettings,
  type PaymentFile,
  type PaymentFileRow,
  type PaymentFileTaken,
  type PaymentList,
  type PaymentRow,
  type PaymentsDone,
  type PaymentSource,
  type PaymentSourceInput,
  type PaymentSourceList,
  type ToPayIn,
} from '@pixel-scientists/fundraising/contracts';
import { openedAtHeader } from '@pixel-scientists/domain/api';
import { fundIncome, moneyIn } from '@pixel-scientists/fundraising/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { Secret, type ModuleSettings } from '../src/config.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

type Staff = Member & Actor;

const settings = {
  connect: {
    secret: {
      current: 1,
      versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
    },
  },
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
} as unknown as ModuleSettings;
const emails: { to: string; subject: string; text: string }[] = [];
const mail: Parameters<typeof workerModuleJobs>[0] = {
  portalOrigin: 'http://portal.localhost',
  sender: {
    send: (email) => {
      emails.push(email);
      return Promise.resolve({ sent: true });
    },
  },
};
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

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const on = (days: number) => ago(days).toISOString().slice(0, 10);
const seconds = (days: number) => Math.floor(ago(days).getTime() / 1000);

/** One Stripe account, as much of it as Fairfold reads. */
class StripeStandIn {
  entries: { id: string; created: number; payout: string | null; [more: string]: unknown }[] = [];
  payouts: { id: string; arrival_date: number; [more: string]: unknown }[] = [];
  status = 200;
  readonly keys = new Set<string>();

  /** Money in from somebody, `days` ago. */
  charge(id: string, days: number, amount: number, name: string, email: string, customer?: string) {
    const fee = 20 + Math.round(amount * 0.015);
    this.entry(id, days, 'charge', amount, fee, {
      id: `ch_${id}`,
      customer: customer ?? null,
      description: 'Winter appeal',
      billing_details: { name, email },
    });
  }

  entry(id: string, days: number, type: string, amount: number, fee: number, source: object) {
    this.entries.push({
      id: `txn_${id}`,
      created: seconds(days),
      payout: null,
      type,
      reporting_category: type === 'adjustment' ? 'dispute' : type,
      amount,
      fee,
      net: amount - fee,
      currency: 'gbp',
      source,
    });
  }

  back(id: string, days: number, amount: number, charge: string, type = 'refund', fee = 0) {
    this.entry(`back_${id}`, days, type, -amount, fee, { id: `re_${id}`, charge: `ch_${charge}` });
  }

  /** Pays out everything not yet paid out, `days` ago. */
  payOut(id: string, days: number): number {
    const open = this.entries.filter(({ payout }) => payout === null);
    const amount = open.reduce((sum, entry) => sum + (entry['net'] as number), 0);
    for (const entry of open) entry.payout = `po_${id}`;
    this.payouts.push({
      id: `po_${id}`,
      amount,
      arrival_date: seconds(days),
      automatic: true,
      created: seconds(days + 1),
      currency: 'gbp',
      status: 'paid',
      statement_descriptor: 'STRIPE',
      reconciliation_status: 'completed',
    });
    return amount;
  }

  readonly fetch: typeof fetch = (input, init) => {
    const url = new URL(input as string);
    if (url.host !== 'api.stripe.com') throw new Error(`Nothing answers for ${url.host}.`);
    expect(init?.method ?? 'GET').toBe('GET');
    this.keys.add(new Headers(init?.headers).get('authorization') ?? '');
    if (this.status !== 200) return Promise.resolve(new Response('', { status: this.status }));
    const one = /^\/v1\/payouts\/(.+)$/.exec(url.pathname)?.[1];
    if (one !== undefined) {
      return Promise.resolve(Response.json(this.payouts.find(({ id }) => id === one)));
    }
    const at = (name: string) => Number(url.searchParams.get(name) ?? NaN);
    const data =
      url.pathname === '/v1/payouts'
        ? this.payouts.filter((each) => each.arrival_date >= at('arrival_date[gte]'))
        : url.searchParams.has('payout')
          ? this.entries.filter(({ payout }) => payout === url.searchParams.get('payout'))
          : this.entries.filter(
              ({ created }) => created >= at('created[gte]') && created < at('created[lt]'),
            );
    return Promise.resolve(Response.json({ data, has_more: false }));
  };
}

const stripe = new StripeStandIn();
let t: ProgrammeApi;
let fundraiser: Staff;
let claimer: Staff;
let otherTenant: Staff;
let ada: { id: string; email: string };
let source: PaymentSource;

const staff = async (tenant: ProgrammeApi['tenantA'], roles: string[]): Promise<Staff> => {
  const actor = await addActor(tenant, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  signedInAgain = false,
) => t.send(member, method, `/console${path}`, body, 'console', signedInAgain ? new Date() : null);

const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  expect(got.json<Problem>().detail).toBe(detail);
};

const payments = async (query = '') =>
  (await answer<PaymentList>(call(fundraiser, 'GET', `/gift-payments${query}`))).payments;
const paymentOf = async (amountMinor: number, query = '?show=all'): Promise<PaymentRow> => {
  const found = (await payments(query)).find((row) => row.amountMinor === amountMinor);
  if (found === undefined) throw new Error(`No payment of ${String(amountMinor)}.`);
  return found;
};
const gifts = async (query = '') =>
  (await answer<GiftList>(call(fundraiser, 'GET', `/gifts${query}`))).gifts;
const gift = (id: string) => answer<Gift>(call(fundraiser, 'GET', `/gifts/${id}`));
const deposits = async () =>
  (await answer<DepositList>(call(fundraiser, 'GET', '/deposits'))).deposits;
const record = (row: PaymentRow, change: object = {}) =>
  answer<PaymentsDone>(
    call(fundraiser, 'POST', '/gift-payments/record', {
      payments: [
        {
          paymentId: row.id,
          donorId: row.match?.donor?.id ?? null,
          newDonor: null,
          promiseId: row.match?.promiseId ?? null,
          campaignId: null,
          fundId: null,
          ...change,
        },
      ],
    }),
  );
const giveBack = (...rows: PaymentRow[]) =>
  call(fundraiser, 'POST', '/gift-payments/give-back', { paymentIds: rows.map(({ id }) => id) });

const asWorker = <T>(work: Parameters<typeof withTenant<unknown, T>>[2]) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), work);

/** One of the worker's jobs. What it queues next is left for the test to run. */
const job = (name: string, data: Record<string, unknown>) =>
  asWorker((trx) =>
    Promise.resolve(
      workerModuleJobs(mail, { jobs: t.jobs, settings })
        .find(({ queue }) => queue.name === name)
        ?.handler(trx, {
          id: randomUUID(),
          data,
          context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
        }),
    ),
  );
/** Reads the service as if it had last been read a month ago, until it has caught up. */
const readNow = async () => {
  await asMigratorIn(t.tenantA.id, (client) =>
    client.query(
      'UPDATE fundraising.payment_source SET read_to = $1 WHERE read_to > $1 AND ended_at IS NULL',
      [ago(30)],
    ),
  );
  for (let turn = 0; turn < 6; turn += 1) {
    await job('fundraising.payment_read', { sourceId: source.id, tries: 0 });
  }
};

/** What the accounts would be given, and what each fund has had. */
const accounts = () => asWorker((trx) => moneyIn(trx, on(400)));
const income = async () => {
  const rows = await asWorker((trx) => fundIncome(trx));
  return rows
    .filter(({ kind }) => kind === 'gift')
    .reduce(
      (sum, row) => sum + (row.state === 'given_back' ? -row.amountMinor : row.amountMinor),
      0,
    );
};

const connection = (change: Partial<PaymentSourceInput> = {}): PaymentSourceInput => ({
  kind: 'stripe',
  name: 'Website donations',
  methodKey: 'card',
  campaignId: null,
  fundId: null,
  recordsKnown: false,
  receipts: false,
  accountName: null,
  secret: ['rk', 'live', 'syntheticKey0123456789'].join('_'),
  practice: false,
  startOn: on(40),
  ...change,
});

beforeAll(async () => {
  t = await startProgrammeApi('41567', mail, undefined, () => ({ settings }));
  fundraiser = await staff(t.tenantA, ['fundraiser']);
  claimer = await staff(t.tenantA, ['gift_aid_claimer']);
  otherTenant = await staff(t.tenantB, ['fundraiser']);
  await switchModule(t.tenantA, 'fundraising');
  await switchModule(t.tenantB, 'fundraising');
  const email = `ada-${randomUUID().slice(0, 8)}@example.test`;
  const id = await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, { given_name: 'Ada', family_name: 'Morgan', email }),
  );
  ada = { id, email };
}, 60_000);

beforeEach(() => {
  vi.stubGlobal('fetch', stripe.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

describe('connecting a payment service', () => {
  it('takes a key that can only read, from somebody who signed in again, and never shows it', async () => {
    const paths = '/payment-sources';
    const early = await call(fundraiser, 'POST', paths, connection());
    expect(early.statusCode).toBe(403);
    const wrong = await call(
      fundraiser,
      'POST',
      paths,
      connection({ secret: ['sk', 'live', 'everythingKey0123456789'].join('_') }),
      true,
    );
    expect(wrong.statusCode, wrong.body).toBe(400);
    const made = await call(fundraiser, 'POST', paths, connection(), true);
    source = await answer<PaymentSource>(Promise.resolve(made), 201);
    expect(made.body).not.toContain('syntheticKey');
    expect(source).toMatchObject({ status: 'new', practice: false, waiting: 0 });

    const { rows } = await asMigratorIn(t.tenantA.id, (client) =>
      client.query<{ sealed: string }>(
        `SELECT pg_catalog.encode(sealed_secret, 'escape') AS sealed
           FROM fundraising.payment_source WHERE id = $1`,
        [source.id],
      ),
    );
    expect(rows[0]?.sealed).not.toContain('syntheticKey');
    await refused(
      call(fundraiser, 'POST', paths, connection(), true),
      fundraisingRefusals.sourceNameTaken,
    );
  });

  it('is out of reach of anyone else’s staff', async () => {
    expect((await call(otherTenant, 'GET', `/payment-sources/${source.id}`)).statusCode).toBe(404);
    expect(
      (await answer<PaymentSourceList>(call(otherTenant, 'GET', '/payment-sources'))).sources,
    ).toEqual([]);
    expect((await call(claimer, 'POST', '/payment-sources', connection(), true)).statusCode).toBe(
      403,
    );
  });
});

describe('payments from a service', () => {
  it('wait to be checked, each with whose it probably is, and count for nothing yet', async () => {
    stripe.charge('ada', 20, 5000, 'Ada Morgan', ada.email, 'cus_ada');
    stripe.charge('bo', 19, 2500, 'Bo Ali', 'bo.ali@example.test');
    stripe.charge('ticket', 18, 1500, 'Cam Reid', 'cam@example.test');
    const paid = stripe.payOut('first', 15);
    await readNow();

    expect(stripe.keys).toEqual(
      new Set([`Bearer ${['rk', 'live', 'syntheticKey0123456789'].join('_')}`]),
    );
    const waiting = await payments();
    expect(waiting.map(({ amountMinor }) => amountMinor)).toEqual([1500, 2500, 5000]);
    expect(waiting.find(({ amountMinor }) => amountMinor === 5000)?.match).toMatchObject({
      donor: { id: ada.id },
      by: 'email',
    });
    expect(
      waiting.find(({ amountMinor }) => amountMinor === 2500)?.match?.donor ?? null,
    ).toBeNull();
    expect(await deposits()).toMatchObject([
      { kind: 'payout', amountMinor: paid, arrivedOn: on(15), state: 'open', waiting: 3 },
    ]);
    expect(await gifts()).toEqual([]);
    expect(await income()).toBe(0);
    expect(await accounts()).toEqual([]);
    expect(
      (await answer<FundraisingOverview>(call(fundraiser, 'GET', '/fundraising-overview'))).todo
        .paymentsToCheck,
    ).toBe(3);
  });

  it('are read again without coming in twice', async () => {
    await readNow();
    expect(await payments('?show=all')).toHaveLength(3);
    expect(await deposits()).toHaveLength(1);
  });

  it('become gifts from someone known, someone added and nobody at all', async () => {
    await record(await paymentOf(5000));
    await record(await paymentOf(2500), {
      newDonor: { firstName: 'Bo', lastName: 'Ali', email: 'bo.ali@example.test' },
    });
    expect((await deposits())[0]).toMatchObject({ state: 'open', waiting: 1 });
    // The third was for a ticket.
    const ticket = await paymentOf(1500);
    await answer(call(fundraiser, 'POST', '/gift-payments/leave-out', { paymentIds: [ticket.id] }));

    const recorded = await gifts();
    expect(recorded.map(({ amountMinor, donor }) => [amountMinor, donor?.name])).toEqual([
      [2500, 'Bo Ali'],
      [5000, 'Ada Morgan'],
    ]);
    const one = await gift(recorded[1]?.id ?? '');
    expect(one).toMatchObject({ method: { key: 'card' }, receivedOn: on(20) });
    expect(one.payment).not.toBeNull();
    // Fairfold keeps no second copy of who paid.
    expect(await paymentOf(5000)).toMatchObject({ payerName: '', payerEmail: '', detail: '' });
    await refused(
      call(fundraiser, 'POST', '/gift-payments/record', {
        payments: [
          {
            paymentId: (await paymentOf(5000)).id,
            donorId: null,
            newDonor: null,
            promiseId: null,
            campaignId: null,
            fundId: null,
          },
        ],
      }),
      fundraisingRefusals.paymentDone,
    );
  });

  it('go to the accounts as the one amount on the bank statement', async () => {
    const [payout] = await deposits();
    expect(payout).toMatchObject({ state: 'matched', gifts: 2, waiting: 0 });
    const whole = await answer<Deposit>(call(fundraiser, 'GET', `/deposits/${payout?.id ?? ''}`));
    expect(whole.parts.reduce((sum, part) => sum + part.amountMinor, 0)).toBe(payout?.amountMinor);
    expect(whole.parts.map(({ kind }) => kind).toSorted()).toEqual(['fee', 'left_out', 'payment']);

    const [sum, ...more] = await accounts();
    expect(more).toEqual([]);
    expect(sum).toMatchObject({ source: 'payout', netMinor: payout?.amountMinor });
    expect(
      sum?.lines.reduce((all, line) => all + (line.out ? -line.amountMinor : line.amountMinor), 0),
    ).toBe(payout?.amountMinor);
    // The whole gift is income: the fee is a cost.
    expect(await income()).toBe(7500);
  });
});

describe('money that goes back', () => {
  it('takes the gift with it, and the day the service gave', async () => {
    const [bo] = await gifts();
    stripe.back('bo', 10, 2500, 'bo');
    await readNow();
    const refund = await paymentOf(-2500);
    expect(refund.back).toMatchObject({ effect: 'take_out', gift: { id: bo?.id }, claimed: false });
    await answer(giveBack(refund));
    expect(await gift(bo?.id ?? '')).toMatchObject({
      voidReason: 'refunded',
      givenBackOn: on(10),
    });
    expect(await income()).toBe(5000);
  });

  it('leaves what was kept as a gift of its own, where only part went back', async () => {
    const [ada] = await gifts();
    stripe.back('part', 9, 2000, 'ada');
    await readNow();
    const refund = await paymentOf(-2000);
    expect(refund.back).toMatchObject({ effect: 'reduce', leftMinor: 3000 });
    await answer(giveBack(refund));
    const whole = await gift(ada?.id ?? '');
    expect(whole.voidReason).toBe('refunded');
    const rest = await gift(whole.replacedBy ?? '');
    expect(rest).toMatchObject({
      amountMinor: 3000,
      receivedOn: on(20),
      replaces: whole.id,
      donor: { name: 'Ada Morgan' },
      voidReason: null,
    });
    expect(await income()).toBe(3000);

    // Some more of it goes back, and comes off what was left.
    stripe.back('more', 8.5, 500, 'ada');
    await readNow();
    const more = await paymentOf(-500);
    expect(more.back).toMatchObject({ effect: 'reduce', leftMinor: 2500, gift: { id: rest.id } });
    await answer(giveBack(more));
    expect(await income()).toBe(2500);
  });

  it('comes back when the charity wins a disputed payment', async () => {
    stripe.charge('claimed', 8, 4000, 'Ada Morgan', ada.email, 'cus_ada');
    stripe.back('claimed', 6, 4000, 'claimed', 'adjustment', 2000);
    await readNow();
    await record(await paymentOf(4000));
    const dispute = await paymentOf(-4000);
    expect(dispute.kind).toBe('dispute');
    await answer(giveBack(dispute));
    expect(await income()).toBe(2500);

    stripe.entry('won', 4, 'adjustment', 4000, -2000, { id: 'dp_1', charge: 'ch_claimed' });
    const won = stripe.entries.at(-1);
    if (won !== undefined) won['reporting_category'] = 'dispute_reversal';
    await readNow();
    const back = (await payments()).find(({ kind }) => kind === 'dispute_won');
    if (back === undefined) throw new Error('The money that was won is not here.');
    expect(back.match?.donor?.id).toBe(ada.id);
    await record(back, { donorId: ada.id });
    expect(await income()).toBe(6500);
  });

  it('is nothing to do where the payment was never a gift', async () => {
    stripe.back('ticket', 3, 1500, 'ticket');
    await readNow();
    expect(await paymentOf(-1500)).toMatchObject({ status: 'left_out' });
    expect((await payments()).length).toBe(0);
  });

  it('nets off in the payout it was taken from, which is then matched', async () => {
    const paid = stripe.payOut('second', 1);
    await readNow();
    const [latest] = await deposits();
    expect(latest).toMatchObject({ amountMinor: paid, state: 'matched' });
    const sums = await accounts();
    const second = sums.find(({ arrivedOn }) => arrivedOn === on(1));
    expect(
      second?.lines.reduce(
        (all, line) => all + (line.out ? -line.amountMinor : line.amountMinor),
        0,
      ),
    ).toBe(paid);
    expect(sums.filter(({ source: from }) => from === 'gift_back')).toEqual([]);
  });
});

describe('a donor who is known for certain', () => {
  it('has their payment recorded with nobody looking, once somebody switches that on', async () => {
    const now = await answer<PaymentSource>(
      call(fundraiser, 'GET', `/payment-sources/${source.id}`),
    );
    await answer(
      t.send(
        fundraiser,
        'PUT',
        `/console/payment-sources/${source.id}`,
        {
          name: now.name,
          methodKey: 'card',
          campaignId: null,
          fundId: null,
          recordsKnown: true,
          receipts: false,
        },
        'console',
        new Date(),
        randomUUID(),
        { [openedAtHeader]: now.updatedAt },
      ),
    );
    stripe.charge('again', 0.5, 1200, 'A. Morgan', 'new-address@example.test', 'cus_ada');
    // The same address and another name could be somebody else in the house.
    stripe.charge('house', 0.5, 1300, 'Charlie Morgan', ada.email);
    await readNow();
    expect(await paymentOf(1200)).toMatchObject({ status: 'recorded' });
    expect((await payments()).map(({ amountMinor }) => amountMinor)).toEqual([1300]);
    const [first] = await gifts();
    expect(first).toMatchObject({ amountMinor: 1200, donor: { id: ada.id } });
  });
});

describe('a gift recorded by hand before its payment was read', () => {
  it('is offered as the same one, and is not counted twice', async () => {
    const before = await income();
    const body: GiftInput = {
      donorId: ada.id,
      receivedOn: on(2),
      amountMinor: 7700,
      currency: 'GBP',
      methodKey: 'card',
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
    };
    const byHand = await answer<Gift>(call(fundraiser, 'POST', '/gifts', body), 201);
    stripe.charge('hand', 2, 7700, 'Ada Morgan', ada.email, 'cus_ada');
    await readNow();
    const payment = await paymentOf(7700, '');
    expect(payment.match?.same?.id).toBe(byHand.id);
    await answer(
      call(fundraiser, 'POST', `/gift-payments/${payment.id}/match`, { giftId: byHand.id }),
    );
    expect((await gift(byHand.id)).payment).not.toBeNull();
    expect(await income()).toBe(before + 7700);
  });
});

describe('a payment that somebody is dealing with', () => {
  it('is left to them, and is recorded by itself only once they have let go', async () => {
    stripe.charge('held', 0.4, 1700, 'Ada Morgan', ada.email, 'cus_ada');
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query(
        'UPDATE fundraising.payment_source SET records_known = false WHERE id = $1',
        [source.id],
      );
    });
    await readNow();
    const held = await paymentOf(1700, '');
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query('UPDATE fundraising.payment_source SET records_known = true WHERE id = $1', [
        source.id,
      ]),
    );
    await asMigratorIn(t.tenantA.id, async (client) => {
      await client.query('SELECT 1 FROM fundraising.payment WHERE id = $1 FOR UPDATE', [held.id]);
      await job('fundraising.payment_read', { sourceId: source.id, tries: 0 });
    });
    expect(await paymentOf(1700)).toMatchObject({ status: 'waiting' });
    await readNow();
    expect(await paymentOf(1700)).toMatchObject({ status: 'recorded' });
    expect((await gifts()).filter(({ amountMinor }) => amountMinor === 1700)).toHaveLength(1);
  });
});

describe('a payout the bank sends back', () => {
  it('no longer counts as money that arrived, though it was matched', async () => {
    const [before] = await deposits();
    expect(before?.state).toBe('matched');
    const payout = stripe.payouts.at(-1);
    if (payout === undefined) throw new Error('There is no payout.');
    payout['status'] = 'failed';
    await readNow();
    expect((await deposits())[0]).toMatchObject({ id: before?.id, state: 'failed' });
    expect((await accounts()).filter(({ arrivedOn }) => arrivedOn === on(1))).toEqual([]);
  });
});

describe('a service that stops answering', () => {
  it('is tried again later, and only a key it refuses stops the connection', async () => {
    stripe.status = 503;
    await readNow();
    const state = () =>
      answer<PaymentSource>(call(fundraiser, 'GET', `/payment-sources/${source.id}`));
    expect(await state()).toMatchObject({ status: 'working', problem: null });
    stripe.status = 401;
    await readNow();
    expect(await state()).toMatchObject({ status: 'stopped', problem: 'key_refused' });
    await refused(
      call(fundraiser, 'POST', `/payment-sources/${source.id}/read`),
      fundraisingRefusals.sourceStopped,
    );
    stripe.status = 200;
    const key = {
      accountName: null,
      secret: ['rk', 'live', 'anotherKey0123456789'].join('_'),
      practice: false,
    };
    await answer(call(fundraiser, 'POST', `/payment-sources/${source.id}/key`, key, true));
    await readNow();
    expect(await state()).toMatchObject({ status: 'working', problem: null });
  });

  it('keeps a new key that is entered while the old one is being refused', async () => {
    const another = {
      accountName: null,
      secret: ['rk', 'live', 'thirdKey0123456789'].join('_'),
      practice: false,
    };
    vi.stubGlobal('fetch', async () => {
      await answer(call(fundraiser, 'POST', `/payment-sources/${source.id}/key`, another, true));
      return new Response('', { status: 401 });
    });
    await job('fundraising.payment_read', { sourceId: source.id, tries: 0 });
    expect(
      await answer<PaymentSource>(call(fundraiser, 'GET', `/payment-sources/${source.id}`)),
    ).toMatchObject({ status: 'new', problem: null });
  });

  it('loses its key when it is disconnected, and keeps its payments', async () => {
    const { length } = await payments('?show=all');
    const ended = await answer<PaymentSource>(
      call(fundraiser, 'POST', `/payment-sources/${source.id}/end`, undefined, true),
    );
    expect(ended.status).toBe('ended');
    stripe.charge('late', 0.1, 9900, 'Ada Morgan', ada.email, 'cus_ada');
    await readNow();
    expect(await payments('?show=all')).toHaveLength(length);
    await job('fundraising.payment_scan', { slot: randomUUID() });
  });
});

describe('a receipt', () => {
  let live: PaymentSource;
  const readLive = async () => {
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query('UPDATE fundraising.payment_source SET read_to = NULL WHERE id = $1', [live.id]),
    );
    for (let turn = 0; turn < 7; turn += 1) {
      await job('fundraising.payment_read', { sourceId: live.id, tries: 0 });
    }
  };
  const receipts = async () =>
    (await answer<LetterList>(call(fundraiser, 'GET', '/supporter-letters?show=receipts'))).letters;
  const giftOf = async (amountMinor: number) => {
    const found = (await gifts()).find((row) => row.amountMinor === amountMinor);
    return gift(found?.id ?? '');
  };

  it('is emailed once to a donor whose payment was recorded by itself, and never for an old one', async () => {
    live = await answer<PaymentSource>(
      call(
        fundraiser,
        'POST',
        '/payment-sources',
        connection({
          name: 'Real donations',
          secret: ['rk', 'live', 'syntheticKey0123456789'].join('_'),
          practice: false,
          recordsKnown: true,
          receipts: true,
        }),
        true,
      ),
      201,
    );
    expect(live).toMatchObject({ practice: false, receipts: true });
    stripe.charge('month', 35, 7100, 'Ada Morgan', ada.email, 'cus_ada');
    stripe.charge('now', 0.2, 9800, 'Ada Morgan', ada.email, 'cus_ada');
    await readLive();
    await readLive();
    expect((await giftOf(7100)).letters).toEqual([]);
    const made = await giftOf(9800);
    // It is a receipt alone, so somebody still has to say thank you.
    expect(made).toMatchObject({
      donor: { id: ada.id },
      thanked: false,
      letters: [{ way: 'email', status: 'waiting', receipt: true }],
    });

    const letterId = made.letters[0]?.id ?? '';
    await job('fundraising.letter_email', { letterId });
    await job('fundraising.letter_email', { letterId });
    const sent = emails.filter(({ to }) => to === ada.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain('This is a receipt for your gift to');
    expect(sent[0]?.text).toContain('£98 on');
    expect(sent[0]?.text).toContain('Reference: txn_now');
    expect(await giftOf(9800)).toMatchObject({ thanked: false, letters: [{ status: 'sent' }] });
  });

  it('goes once for a payment, though it is recorded again or won back later', async () => {
    const first = await giftOf(9800);
    const { id } = await paymentOf(9800);
    await answer(
      call(fundraiser, 'POST', '/gift-payments/leave-out', { paymentIds: [id], takeOut: true }),
    );
    await answer(call(fundraiser, 'POST', `/gift-payments/${id}/bring-back`));
    await record(await paymentOf(9800), { donorId: ada.id });
    const again = (await payments('?show=all')).find((each) => each.id === id);
    expect(again?.gift?.id).not.toBe(first.id);
    expect((await gift(again?.gift?.id ?? '')).letters).toEqual([]);

    stripe.back('now', 0.1, 9800, 'now', 'adjustment', 2000);
    await readLive();
    await answer(giveBack(await paymentOf(-9800)));
    stripe.entry('now_won', 0.05, 'adjustment', 9800, 0, { id: 'dp_2', charge: 'ch_now' });
    const won = stripe.entries.at(-1);
    if (won !== undefined) won['reporting_category'] = 'dispute_reversal';
    await readLive();
    const kept = (await payments()).find(
      ({ kind, amountMinor }) => kind === 'dispute_won' && amountMinor === 9800,
    );
    if (kept === undefined) throw new Error('The money that was won is not here.');
    await record(kept, { donorId: ada.id });
    const back = (await payments('?show=all')).find((each) => each.id === kept.id);
    expect((await gift(back?.gift?.id ?? '')).letters).toEqual([]);
  });

  it('goes to somebody added as their payment is recorded, and to nobody where no one is named', async () => {
    const before = (await receipts()).length;
    stripe.charge('new', 0.3, 4100, 'Dee Shah', 'dee@example.test');
    stripe.charge('none', 0.3, 4200, '', '');
    await readLive();
    await record(await paymentOf(4100), {
      newDonor: { firstName: 'Dee', lastName: 'Shah', email: 'dee@example.test' },
    });
    await record(await paymentOf(4200), { donorId: null });
    expect((await giftOf(4100)).letters).toMatchObject([{ receipt: true, status: 'waiting' }]);
    expect((await giftOf(4200)).letters).toEqual([]);
    expect(await receipts()).toHaveLength(before + 1);
  });

  it('in the organisation’s own words can be the thank-you too', async () => {
    const saved = await answer<SavedFundraisingSettings>(
      call(fundraiser, 'GET', '/fundraising-settings'),
    );
    const { updatedAt, ...now } = saved;
    const own = {
      key: 'our_receipt',
      name: 'Our receipt',
      subject: 'Thank you, {{greeting}}',
      body: 'We have your gift.\n\n{{gifts}}\n\n{{organisation}}',
    };
    const save = (receipt: object) =>
      t.send(
        fundraiser,
        'PUT',
        '/console/fundraising-settings',
        { ...now, letters: [...now.letters, own], receipts: receipt },
        'console',
        null,
        randomUUID(),
        updatedAt === null ? {} : { [openedAtHeader]: updatedAt },
      );
    const thankYou = now.letters[0]?.key ?? '';
    const wrong = await save({ templateKey: 'nothing', thanks: true });
    expect(wrong.statusCode, thankYou).toBe(400);
    await answer(save({ templateKey: own.key, thanks: true }));

    stripe.charge('thanks', 0.4, 4300, 'Ada Morgan', ada.email, 'cus_ada');
    await readLive();
    const made = await giftOf(4300);
    expect(made).toMatchObject({ thanked: true, letters: [{ receipt: true }] });
    await job('fundraising.letter_email', { letterId: made.letters[0]?.id ?? '' });
    expect(emails.at(-1)).toMatchObject({ to: ada.email, subject: 'Thank you, Ada' });
  });

  it('is not written for a payment that is left out, or once receipts are switched off', async () => {
    const before = (await receipts()).length;
    stripe.charge('raffle', 0.5, 4400, 'Fay Reed', 'fay@example.test');
    stripe.charge('off', 0.5, 4500, 'Eve Stone', 'eve@example.test');
    await readLive();
    await answer(
      call(fundraiser, 'POST', '/gift-payments/leave-out', {
        paymentIds: [(await paymentOf(4400)).id],
      }),
    );
    const now = await answer<PaymentSource>(call(fundraiser, 'GET', `/payment-sources/${live.id}`));
    await answer(
      t.send(
        fundraiser,
        'PUT',
        `/console/payment-sources/${live.id}`,
        {
          name: now.name,
          methodKey: 'card',
          campaignId: null,
          fundId: null,
          recordsKnown: false,
          receipts: false,
        },
        'console',
        new Date(),
        randomUUID(),
        { [openedAtHeader]: now.updatedAt },
      ),
    );
    await record(await paymentOf(4500), {
      newDonor: { firstName: 'Eve', lastName: 'Stone', email: 'eve@example.test' },
    });
    expect(await receipts()).toHaveLength(before);
    await answer(call(fundraiser, 'POST', `/payment-sources/${live.id}/end`, undefined, true));
  });
});

/** A gift somebody records by hand, from nobody in particular. */
const giveByHand = (amountMinor: number, methodKey: string, days = 5) =>
  answer<Gift>(
    call(fundraiser, 'POST', '/gifts', {
      donorId: null,
      receivedOn: on(days),
      amountMinor,
      currency: 'GBP',
      methodKey,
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
    } satisfies GiftInput),
    201,
  );

describe('cash and cheques', () => {
  const cash = giveByHand;

  it('reach the accounts once they are paid in, as the one amount on the slip', async () => {
    const one = await cash(1200, 'cash');
    const two = await cash(3400, 'cheque');
    const others = (await accounts()).map(({ id }) => id);
    const toPayIn = await answer<ToPayIn>(call(fundraiser, 'GET', '/gifts-to-pay-in'));
    expect(toPayIn.gifts.map(({ id }) => id)).toEqual(expect.arrayContaining([one.id, two.id]));
    expect((await accounts()).some(({ source: from }) => from === 'gift')).toBe(false);

    const slip = { arrivedOn: on(1), reference: 'Slip 204', feeMinor: 0 };
    const paidIn = await answer<Deposit>(
      call(fundraiser, 'POST', '/deposits', { ...slip, giftIds: [one.id, two.id] }),
      201,
    );
    expect(paidIn).toMatchObject({ kind: 'paid_in', amountMinor: 4600, state: 'matched' });
    const fresh = (await accounts()).filter(({ id }) => !others.includes(id));
    expect(fresh).toMatchObject([{ source: 'paid_in', netMinor: 4600, reference: 'Slip 204' }]);
    await refused(
      call(fundraiser, 'POST', '/deposits', { ...slip, giftIds: [one.id] }),
      fundraisingRefusals.paidInTaken,
    );
  });

  it('can be taken back off a slip that was made up by mistake', async () => {
    const paidIn = (await deposits()).find(({ kind }) => kind === 'paid_in');
    const payout = (await deposits()).find(({ kind }) => kind === 'payout');
    expect((await call(fundraiser, 'DELETE', `/deposits/${paidIn?.id ?? ''}`)).statusCode).toBe(
      204,
    );
    await refused(
      call(fundraiser, 'DELETE', `/deposits/${payout?.id ?? ''}`),
      fundraisingRefusals.paidInMistake,
    );
    expect((await answer<ToPayIn>(call(fundraiser, 'GET', '/gifts-to-pay-in'))).gifts).toHaveLength(
      2,
    );
  });
});

describe('a giving site’s file', () => {
  const row = (change: Partial<PaymentFileRow> = {}): PaymentFileRow => ({
    kind: 'payment',
    reference: 'D-1',
    about: null,
    takenOn: on(12),
    amountMinor: 6100,
    feeMinor: 100,
    giftAidMinor: 1525,
    giftAidLeft: false,
    payerName: 'Ada Morgan',
    payerEmail: ada.email,
    detail: 'Ada’s run',
    payout: { reference: 'P-1', on: on(7) },
    ...change,
  });
  const file = (rows: PaymentFileRow[]): PaymentFile => ({
    fileName: 'december.csv',
    platform: 'justgiving',
    currency: 'GBP',
    methodKey: 'platform',
    campaignId: null,
    fundId: null,
    claimsGiftAid: true,
    receipts: false,
    rows,
  });
  const take = (rows: PaymentFileRow[]) => call(fundraiser, 'POST', '/payment-files', file(rows));

  it('brings in payments to check, and the payout they were in', async () => {
    expect(
      await answer<PaymentFileTaken>(
        take([row(), row({ reference: 'D-2', amountMinor: 900, giftAidMinor: 0, payerEmail: '' })]),
        201,
      ),
    ).toMatchObject({ platform: 'justgiving' });
    await refused(take([row()]), fundraisingRefusals.fileTaken);
    const payout = (await deposits()).find(({ platform }) => platform === 'justgiving');
    expect(payout).toMatchObject({ amountMinor: 6100 - 100 + 1525 + 900 - 100, state: 'open' });
  });

  it('keeps gifts the site claims Gift Aid on off the charity’s own claim', async () => {
    const payment = await paymentOf(6100);
    await record(payment);
    await record(await paymentOf(900), { donorId: null });
    const [made] = (await gifts('?q=Ada')).filter(({ amountMinor }) => amountMinor === 6100);
    expect(await gift(made?.id ?? '')).toMatchObject({ giftAidBar: 'platform', aid: 'barred' });
    const ready = await answer<GiftAid>(call(claimer, 'GET', '/gift-aid'));
    expect(JSON.stringify(ready)).not.toContain(made?.id ?? 'nothing');

    const sum = (await accounts()).find(({ arrivedOn }) => arrivedOn === on(7));
    expect(sum).toMatchObject({ source: 'payout', netMinor: 8325 });
    expect(sum?.lines.map(({ kind, amountMinor }) => [kind, amountMinor])).toEqual(
      expect.arrayContaining([
        ['gift', 6100],
        ['gift_aid', 1525],
        ['gift', 900],
        ['fee', 100],
      ]),
    );
  });

  const payoutOf = async (reference: string) =>
    (await deposits()).find((each) => each.reference === reference);

  it('adds the rest of a payout that an earlier file had only part of', async () => {
    const part = (reference: string, amountMinor: number) =>
      row({
        reference,
        amountMinor,
        feeMinor: 0,
        giftAidMinor: 0,
        payerEmail: '',
        payout: { reference: 'P-9', on: on(6) },
      });
    await answer(take([part('D-90', 9001)]), 201);
    await answer(take([part('D-90', 9001), part('D-91', 9102)]), 201);
    expect(await payoutOf('P-9')).toMatchObject({ amountMinor: 9001 + 9102, state: 'open' });
    await record(await paymentOf(9001), { donorId: null });
    await record(await paymentOf(9102), { donorId: null });
    expect(await payoutOf('P-9')).toMatchObject({ state: 'matched' });
    await answer(take([part('D-92', 9203)]), 201);
    expect(await payoutOf('P-9')).toMatchObject({ amountMinor: 9001 + 9102 + 9203, state: 'open' });
    await record(await paymentOf(9203), { donorId: null });
    expect(await payoutOf('P-9')).toMatchObject({ state: 'matched' });
  });

  it('refuses a payout with a gift in it that somebody has already paid in by hand', async () => {
    const loose = row({ reference: 'D-80', amountMinor: 8001, giftAidMinor: 0, payout: null });
    await answer(take([loose]), 201);
    await record(await paymentOf(8001), { donorId: null });
    const made = (await answer<ToPayIn>(call(fundraiser, 'GET', '/gifts-to-pay-in'))).gifts.find(
      ({ amountMinor }) => amountMinor === 8001,
    );
    const slip = await answer<Deposit>(
      call(fundraiser, 'POST', '/deposits', {
        arrivedOn: on(5),
        reference: 'Slip 80',
        feeMinor: 0,
        giftIds: [made?.id ?? ''],
      }),
      201,
    );
    const later = [{ ...loose, payout: { reference: 'P-8', on: on(5) } }];
    await refused(take(later), paidInByHand('Slip 80', on(5)));
    expect((await call(fundraiser, 'DELETE', `/deposits/${slip.id}`)).statusCode).toBe(204);
    await answer(take(later), 201);
    expect(await payoutOf('P-8')).toMatchObject({ amountMinor: 8001 - 100, state: 'matched' });
  });

  it('leaves Gift Aid to the charity on what the site says it has not claimed', async () => {
    await answer(
      take([
        row({ reference: 'D-70', amountMinor: 7001, giftAidMinor: 1750, payout: null }),
        row({
          reference: 'D-71',
          amountMinor: 7102,
          giftAidMinor: 0,
          giftAidLeft: true,
          payout: null,
        }),
      ]),
      201,
    );
    await record(await paymentOf(7001));
    await record(await paymentOf(7102));
    const bars = new Map<number, unknown>();
    for (const { id, amountMinor } of await gifts('?q=Ada')) {
      if (amountMinor === 7001 || amountMinor === 7102) {
        bars.set(amountMinor, (await gift(id)).giftAidBar);
      }
    }
    expect(bars).toEqual(
      new Map<number, unknown>([
        [7001, 'platform'],
        [7102, null],
      ]),
    );
  });

  it('refuses Gift Aid the site paid where nobody says the site claims it', async () => {
    const response = await call(fundraiser, 'POST', '/payment-files', {
      ...file([row({ reference: 'D-60' })]),
      claimsGiftAid: false,
    });
    expect(response.statusCode).toBe(400);
  });
});

describe('a second account', () => {
  const toPayIn = () => answer<ToPayIn>(call(fundraiser, 'GET', '/gifts-to-pay-in'));
  const connect = (change: Partial<PaymentSourceInput>) =>
    call(fundraiser, 'POST', '/payment-sources', connection(change), true);
  const read = async (id: string, turns: number) => {
    for (let turn = 0; turn < turns; turn += 1) {
      await job('fundraising.payment_read', { sourceId: id, tries: 0 });
    }
    return answer<PaymentSource>(call(fundraiser, 'GET', `/payment-sources/${id}`));
  };

  it('for practice never makes a gift, by itself or by anybody', async () => {
    const practice = {
      name: 'Trying it out',
      secret: ['rk', 'test', 'syntheticKey0123456789'].join('_'),
    };
    await refused(connect({ ...practice, recordsKnown: true }), fundraisingRefusals.sourcePractice);
    await refused(connect({ ...practice, receipts: true }), fundraisingRefusals.sourcePractice);
    const made = await answer<PaymentSource>(connect({ ...practice, startOn: on(6) }), 201);
    expect(made.practice).toBe(true);
    stripe.entries = [];
    stripe.payouts = [];
    stripe.charge('pretend', 4, 7130, 'Ada Morgan', ada.email);
    stripe.payOut('pretend', 2);
    await read(made.id, 1);
    const pretend = await paymentOf(7130);
    expect(pretend.status).toBe('waiting');
    await refused(
      call(fundraiser, 'POST', '/gift-payments/record', {
        payments: [
          {
            paymentId: pretend.id,
            donorId: null,
            newDonor: null,
            promiseId: null,
            campaignId: null,
            fundId: null,
          },
        ],
      }),
      fundraisingRefusals.practiceNotGifts,
    );
    const before = await accounts();
    await answer(
      call(fundraiser, 'POST', '/gift-payments/leave-out', { paymentIds: [pretend.id] }),
    );
    expect(
      (await deposits()).find(({ source: from }) => from?.name === practice.name),
    ).toMatchObject({
      state: 'matched',
    });
    expect(await accounts()).toEqual(before);
  });

  it('is read a week at a time, and asks about what was paid before its first day', async () => {
    stripe.entries = [];
    stripe.payouts = [];
    stripe.charge('early', 26, 6130, 'Old Friend', 'old@example.test');
    stripe.charge('first', 24, 6230, 'New Friend', 'new@example.test');
    const amount = stripe.payOut('mixed', 22);
    const made = await answer<PaymentSource>(
      connect({ name: 'Second account', startOn: on(25) }),
      201,
    );
    const once = await read(made.id, 1);
    expect(once.checkedAt).toBeNull();
    expect(Date.parse(once.readTo ?? '')).toBeLessThan(Date.now() - 17 * DAY);
    const all = await read(made.id, 4);
    expect(all.readTo).toBe(all.checkedAt);
    // It was probably recorded by hand, so somebody says which gift it was.
    const early = await paymentOf(6130);
    expect(early).toMatchObject({ status: 'waiting', beforeStart: true });
    const later = await paymentOf(6230);
    expect(later).toMatchObject({ status: 'waiting', beforeStart: false });
    const payout = async () => (await deposits()).find((row) => row.amountMinor === amount);
    expect(await payout()).toMatchObject({ state: 'open', waiting: 2 });

    const byHand = await giveByHand(6130, 'card', 26);
    await record(later, { donorId: ada.id });
    expect(await payout()).toMatchObject({ state: 'open', waiting: 1 });
    expect((await toPayIn()).gifts.map(({ id }) => id)).toContain(byHand.id);
    await answer(
      call(fundraiser, 'POST', `/gift-payments/${early.id}/match`, { giftId: byHand.id }),
    );
    expect(await payout()).toMatchObject({ state: 'matched', waiting: 0, gifts: 2 });
    // The payout brought it to the bank, so nobody is asked to pay it in as well.
    expect((await toPayIn()).gifts.map(({ id }) => id)).not.toContain(byHand.id);
  });

  it('never records what was paid before its first day by itself', async () => {
    stripe.entries = [];
    stripe.payouts = [];
    stripe.charge('known-early', 26, 6340, 'Ada Morgan', ada.email, 'cus_ada');
    stripe.charge('known-later', 24, 6440, 'Ada Morgan', ada.email, 'cus_ada');
    stripe.payOut('known', 22);
    const made = await answer<PaymentSource>(
      connect({
        name: 'Third account',
        secret: ['rk', 'live', 'anotherSyntheticKey012345'].join('_'),
        practice: false,
        recordsKnown: true,
        startOn: on(25),
      }),
      201,
    );
    await read(made.id, 5);
    expect(await paymentOf(6440)).toMatchObject({ status: 'recorded' });
    expect(await paymentOf(6340)).toMatchObject({ status: 'waiting', beforeStart: true });
  });

  it('cannot start further back than PayPal looks', async () => {
    const response = await connect({
      kind: 'paypal',
      name: 'PayPal',
      accountName: 'synthetic-client-id-0123',
      secret: ['synthetic', 'secret', '0123456789'].join('-'),
      startOn: on(1_200),
    });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('PayPal looks back three years at most.');
  });
});
