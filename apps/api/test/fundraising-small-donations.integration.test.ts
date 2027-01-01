// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Claims on small donations in cash (ADR 0104), through the whole API: what
// counts, how much a tax year allows, and what each claim to HMRC was made
// on, so that nothing is claimed twice.

import { randomUUID } from 'node:crypto';

import { asWarehouseReader, createDatabase, withTenant } from '@pixel-scientists/db';
import {
  fundraisingMessages,
  fundraisingRefusals,
  shippedFundraisingSettings,
  taxYearOf,
  type Claim,
  type Deposit,
  type PaymentFileRow,
  type PaymentList,
  type PaymentRow,
  type ToPayIn,
  type Gift,
  type GiftInput,
  type SmallDonations,
  type SmallYear,
} from '@pixel-scientists/fundraising/contracts';
import { fundIncome, fundraisingWarehouse } from '@pixel-scientists/fundraising/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, savingFrom } from './opened-at.ts';
import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

type Staff = Member & Actor;

const connection = databaseSettings('app_worker', 1);
const worker = createDatabase<unknown>({
  host: connection.host,
  port: connection.port,
  database: connection.database,
  password: connection.password,
  role: 'app_worker',
  maxConnections: 1,
  applicationName: 'tps-db-tests',
});

let t: ProgrammeApi;
let fundraiser: Staff;
let claimer: Staff;
let donor: string;
/** Everything here came in today, so that it is all in one tax year whenever this runs. */
/** What the warehouse says of the organisation when it reads its rows. */
const warehouseTenant = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };
const today = new Date().toISOString().slice(0, 10);
const taxYear = taxYearOf(today);

const staff = async (roles: string[]): Promise<Staff> => {
  const actor = await addActor(t.tenantA, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
) =>
  t.send(
    member,
    method,
    `/console${path}`,
    body,
    'console',
    member === claimer ? new Date() : null,
  );

const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  const problem = got.json<Problem & { errors?: { message: string }[] }>();
  expect(status === 400 ? problem.errors?.[0]?.message : problem.detail).toBe(detail);
};

const aGift = (amountMinor: number, methodKey: string, change: Partial<GiftInput> = {}) =>
  answer<Gift>(
    call(fundraiser, 'POST', '/gifts', {
      donorId: null,
      receivedOn: today,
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
      ...change,
    } satisfies GiftInput),
    201,
  );
const gift = (id: string) => answer<Gift>(call(fundraiser, 'GET', `/gifts/${id}`));
const payIn = (...gifts: Gift[]) =>
  answer<Deposit>(
    call(fundraiser, 'POST', '/deposits', {
      arrivedOn: today,
      reference: '',
      feeMinor: 0,
      giftIds: gifts.map(({ id }) => id),
    }),
    201,
  );
const small = () => answer<SmallDonations>(call(claimer, 'GET', '/small-donations'));
const thisYear = async (): Promise<SmallYear> => {
  const [year] = (await small()).years;
  if (year === undefined) throw new Error('No tax year.');
  return year;
};
const start = () => answer<Claim>(call(claimer, 'POST', '/gift-aid-claims', { toOn: today }), 201);
const choose = (claim: Claim, taxYears: number[]) =>
  call(claimer, 'PUT', `/gift-aid-claims/${claim.id}/small-donations`, { taxYears });
const send = (claim: Claim) =>
  call(claimer, 'POST', `/gift-aid-claims/${claim.id}/sent`, {
    sentOn: today,
    hmrcReference: null,
    note: '',
  });

const tin = { key: 'tin', label: 'Collection tin', archived: false, arrives: 'together' as const };
const switchOn = async () => {
  const { words } = shippedFundraisingSettings;
  await answer(
    call(fundraiser, 'PUT', '/fundraising-settings', {
      ...shippedFundraisingSettings,
      words: { ...words, methods: [...words.methods, tin] },
      smallDonations: { on: true, methods: ['cash', 'tin'], collections: ['tin'] },
    }),
  );
};

beforeAll(async () => {
  t = await startProgrammeApi('41568');
  fundraiser = await staff(['fundraiser']);
  claimer = await staff(['gift_aid_claimer']);
  await switchModule(t.tenantA, 'fundraising');
  donor = await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, {
      given_name: 'Robin',
      family_name: 'Synthetic',
      email: `${randomUUID()}@example.test`,
    }),
  );
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

describe('small donations in cash', () => {
  let counted: Gift[];

  it('are not claimed on until the organisation says which ways of giving count', async () => {
    expect(await small()).toEqual({ on: false, draft: null, years: [] });
    await refused(
      call(fundraiser, 'PUT', '/fundraising-settings', {
        ...shippedFundraisingSettings,
        smallDonations: { on: true, methods: ['nothing_of_ours'], collections: [] },
      }),
      fundraisingMessages.smallMethods,
      400,
    );
    const receivedOn = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
    const cash = await aGift(700, 'cash', { receivedOn, giftAidBar: 'platform' });
    const cheque = await aGift(700, 'cheque', { receivedOn });
    const toPayIn = async () => {
      const { gifts, smallSince, older } = await answer<ToPayIn>(
        call(fundraiser, 'GET', '/gifts-to-pay-in'),
      );
      const ids = gifts.map(({ id }) => id);
      return { cash: ids.includes(cash.id), cheque: ids.includes(cheque.id), smallSince, older };
    };
    expect(await toPayIn()).toEqual({ cash: false, cheque: false, smallSince: null, older: 2 });
    await switchOn();
    expect(await small()).toMatchObject({ on: true, draft: null });
    // Cash from further back can still be claimed on, so it is worth paying in.
    expect(await toPayIn()).toMatchObject({ cash: true, cheque: false, older: 1 });
    expect((await toPayIn()).smallSince).toMatch(/-04-06$/);
  });

  it('count at £30 or less, or in a tin, once they have been paid in', async () => {
    counted = [
      await aGift(2_000, 'cash'),
      await aGift(25_000, 'tin'),
      // Somebody who said no to Gift Aid made no declaration, so theirs counts.
      await aGift(2_500, 'cash', { donorId: donor, giftAidBar: 'declined' }),
    ];
    await aGift(1_200, 'cash');
    const others = [
      await aGift(3_001, 'cash'),
      await aGift(500, 'cheque'),
      await aGift(500, 'cash', { benefitMinor: 100 }),
      await aGift(900, 'cash', { giftAidBar: 'platform' }),
      // What one person gave is one donation, whatever it was put in.
      await aGift(50_000, 'tin', { donorId: donor, giftAidBar: 'declined' }),
    ];
    expect(await thisYear()).toMatchObject({
      taxYear,
      gifts: 0,
      eligibleMinor: 0,
      unbankedGifts: 4,
      unbankedMinor: 30_700,
    });
    await payIn(...counted, ...others);
    expect(await thisYear()).toMatchObject({
      gifts: 3,
      eligibleMinor: 29_500,
      unbankedMinor: 1_200,
      // With no Gift Aid claimed in the year, none of it can be claimed on.
      limitMinor: 0,
      canClaimMinor: 0,
    });
    await refused(
      call(claimer, 'POST', '/gift-aid-claims', { toOn: today }),
      fundraisingRefusals.claimNothing,
    );
  });

  it('can be claimed on up to ten times the gifts Gift Aid was claimed on', async () => {
    await answer(
      call(fundraiser, 'POST', '/gift-aid-declarations', {
        donorId: donor,
        way: 'paper',
        givenOn: today,
        giftId: null,
        fromOn: today,
        wording: 'Synthetic words a donor agreed to.',
        title: 'Mx',
        firstName: 'Robin',
        lastName: 'Synthetic',
        house: '14',
        address: 'Example Street, Exampleton',
        postcode: 'ZZ1 1ZZ',
        overseas: false,
        confirmedOn: null,
      }),
      201,
    );
    // The declaration covers the gift they said no about, which is no longer a small donation.
    expect((await thisYear()).eligibleMinor).toBe(27_000);
    await aGift(1_000, 'transfer', { donorId: donor });
    const claim = await start();
    expect(claim).toMatchObject({ gifts: 1, smallMinor: 0, small: [], taxMinor: 250 });
    expect((await answer<Claim>(send(claim))).status).toBe('sent');
    expect(await thisYear()).toMatchObject({
      giftAidMinor: 1_000,
      limitMinor: 10_000,
      canClaimMinor: 10_000,
      taxMinor: 2_500,
    });
  });

  it('go on a claim of their own, a tax year at a time, by somebody who makes claims', async () => {
    const claim = await start();
    expect(claim).toMatchObject({ gifts: 0, taxMinor: 0 });
    await refused(send(claim), fundraisingRefusals.claimEmpty);
    expect(
      (
        await call(fundraiser, 'PUT', `/gift-aid-claims/${claim.id}/small-donations`, {
          taxYears: [taxYear],
        })
      ).statusCode,
    ).toBe(403);
    for (const years of [[taxYear - 1], [taxYear - 9]]) {
      await refused(choose(claim, years), fundraisingMessages.smallYears, 400);
    }
    const chosen = await answer<Claim>(choose(claim, [taxYear]));
    expect(chosen).toMatchObject({ smallMinor: 10_000, taxMinor: 2_500, gifts: 0 });
    expect(chosen.small).toMatchObject([{ taxYear, donationsMinor: 10_000, givenBackMinor: 0 }]);
    // Chosen again it comes to the same, and none of it is a gift that may change.
    expect(await answer<Claim>(choose(claim, [taxYear]))).toEqual({
      ...chosen,
      updatedAt: expect.any(String) as string,
    });
    expect(await thisYear()).toMatchObject({ draftMinor: 10_000, canClaimMinor: 10_000 });
    const on = (await Promise.all(counted.map(({ id }) => gift(id)))).filter(
      ({ smallClaims }) => smallClaims.length > 0,
    );
    expect(on.reduce((sum, { smallClaims }) => sum + (smallClaims[0]?.amountMinor ?? 0), 0)).toBe(
      10_000,
    );
    for (const each of on) {
      expect(each).toMatchObject({ aid: 'small', fixed: true });
      await refused(
        call(fundraiser, 'POST', `/gifts/${each.id}/void`, { reason: 'refunded' }),
        fundraisingRefusals.giftInDraft,
      );
    }

    // Taken off again, and put back: nothing was sent.
    expect(await answer<Claim>(choose(claim, []))).toMatchObject({ smallMinor: 0, small: [] });
    await answer(choose(claim, [taxYear]));
    // A choice made from a page that is out of date is refused.
    await expectChecksItsCopy<SmallDonations>({
      read: small,
      at: ({ draft }) => draft?.updatedAt,
      save: (openedAt, turn) =>
        savingFrom(
          t,
          claimer,
          `/console/gift-aid-claims/${claim.id}/small-donations`,
        )({ taxYears: turn === 1 ? [] : [taxYear] }, openedAt),
    });
    expect((await answer<Claim>(send(claim))).status).toBe('sent');
    await refused(choose(claim, []), fundraisingRefusals.claimSent);
    expect(await thisYear()).toMatchObject({ claimedMinor: 10_000, canClaimMinor: 0 });

    await answer(
      call(claimer, 'POST', `/gift-aid-claims/${claim.id}/settled`, {
        settledOn: today,
        receivedMinor: 2_500,
        note: '',
      }),
    );
    const inTenant = <T>(work: Parameters<typeof withTenant<unknown, T>>[2]) =>
      withTenant(worker, trustedTenantId(t.tenantA.id), work);
    const paid = (await inTenant((trx) => fundIncome(trx))).filter(
      ({ kind }) => kind === 'gift_aid',
    );
    expect(paid).toMatchObject([{ amountMinor: 2_500, state: 'received' }]);
    const claims = await inTenant((trx) =>
      asWarehouseReader(trx, (reader) =>
        fundraisingWarehouse.tables.fundraising_claim(reader, warehouseTenant),
      ),
    );
    expect(claims.find(({ id }) => id === claim.id)).toMatchObject({
      donations_minor: 10_000,
      tax_minor: 2_500,
    });
  });

  it('are given back on the next claim once the money has gone back', async () => {
    const on = await Promise.all(counted.map(({ id }) => gift(id)));
    const claimed = on.find(({ smallClaims }) => smallClaims.length > 0);
    const amountMinor = claimed?.smallClaims[0]?.amountMinor ?? 0;
    await answer(
      call(fundraiser, 'POST', `/gifts/${claimed?.id ?? ''}/void`, { reason: 'refunded' }),
    );
    await aGift(100_000, 'transfer', { donorId: donor });
    await payIn(await aGift(30_000, 'tin'));
    const next = await start();
    expect(next).toMatchObject({
      gifts: 1,
      smallMinor: -amountMinor,
      taxMinor: 25_000 - Math.floor(amountMinor / 4),
    });
    expect(next.small).toMatchObject([{ taxYear, donationsMinor: 0, givenBackMinor: amountMinor }]);
    // What was given back leaves room under the limit, for everything else there is.
    const year = await thisYear();
    expect(year).toMatchObject({ limitMinor: 800_000, claimedMinor: 10_000 - amountMinor });
    expect(year.canClaimMinor).toBe(year.eligibleMinor);
    await answer(choose(next, [taxYear]));

    // With its Gift Aid gift taken off, the claim asks for more than the year allows.
    const line = next.lines.find(({ givesBack }) => !givesBack);
    await answer(call(claimer, 'DELETE', `/gift-aid-claims/${next.id}/lines/${line?.id ?? ''}`));
    await refused(send(next), fundraisingRefusals.claimSmallOver);
    expect((await call(claimer, 'DELETE', `/gift-aid-claims/${next.id}`)).statusCode).toBe(204);
    expect(await thisYear()).toMatchObject({ claimedMinor: 10_000, draftMinor: 0 });
  });

  describe('that came through a giving site and went back', () => {
    const row = (reference: string, change: Partial<PaymentFileRow> = {}): PaymentFileRow => ({
      kind: 'payment',
      reference,
      about: null,
      takenOn: today,
      amountMinor: 2_000,
      feeMinor: 0,
      giftAidMinor: 0,
      giftAidLeft: false,
      payerName: '',
      payerEmail: '',
      detail: '',
      payout: { reference: `P-${reference}`, on: today },
      ...change,
    });
    const back = (reference: string, about: string, amountMinor: number) =>
      row(reference, { kind: 'refund', about, amountMinor });
    const take = (...rows: PaymentFileRow[]) =>
      answer(
        call(fundraiser, 'POST', '/payment-files', {
          fileName: 'contactless.csv',
          platform: 'justgiving',
          currency: 'GBP',
          methodKey: 'cash',
          campaignId: null,
          fundId: null,
          claimsGiftAid: false,
          receipts: false,
          rows,
        }),
        201,
      );
    const payment = async (amountMinor: number, waiting = false): Promise<PaymentRow> => {
      const { payments } = await answer<PaymentList>(
        call(fundraiser, 'GET', '/gift-payments?show=all'),
      );
      const found = payments.find(
        (each) => each.amountMinor === amountMinor && (!waiting || each.status === 'waiting'),
      );
      if (found === undefined) throw new Error(`No payment of ${String(amountMinor)}.`);
      return found;
    };
    const record = async (amountMinor: number) =>
      answer(
        call(fundraiser, 'POST', '/gift-payments/record', {
          payments: [
            {
              paymentId: (await payment(amountMinor)).id,
              donorId: null,
              newDonor: null,
              promiseId: null,
              campaignId: null,
              fundId: null,
            },
          ],
        }),
      );
    const giveBack = async (amountMinor: number) =>
      call(fundraiser, 'POST', '/gift-payments/give-back', {
        paymentIds: [(await payment(amountMinor, true)).id],
      });

    it('stay on a claim nobody has sent, and are given back on the next as it is made up', async () => {
      await aGift(100_000, 'transfer', { donorId: donor, another: true });
      await take(row('C-1', { amountMinor: 2_001 }), row('C-2', { amountMinor: 5_000 }));
      await record(2_001);
      await record(5_000);
      const first = await start();
      await answer(choose(first, [taxYear]));
      await take(back('R-1', 'C-1', 501));
      expect((await payment(-501)).back).toMatchObject({ effect: 'on_draft' });
      expect((await giveBack(-501)).statusCode).toBe(409);
      expect((await answer<Claim>(send(first))).status).toBe('sent');

      // The next claim is there before anybody puts the refund right.
      await payIn(await aGift(1_100, 'cash'));
      const next = await start();
      expect(next.small).toEqual([]);
      await answer(giveBack(-501));
      const made = await answer<Claim>(choose(next, [taxYear]));
      expect(made.small).toMatchObject([
        { taxYear, donationsMinor: 1_500 + 1_100, givenBackMinor: 2_001 },
      ]);

      // A donation of £50 was never small, whatever is left of it.
      for (const [reference, amountMinor] of [
        ['R-2', 2_500],
        ['R-3', 510],
      ] as const) {
        await take(back(reference, 'C-2', amountMinor));
        await answer(giveBack(-amountMinor));
        const again = await answer<Claim>(choose(next, [taxYear]));
        expect(again.small, reference).toEqual(made.small);
      }
    });
  });
});
