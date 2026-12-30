// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Income from the gift to the accounts (ADR 0102), through the whole API and
// the worker's job against the test database: what comes in for each fund,
// what is left in it from the balance the accounts gave, and each sum sent
// to practice accounts with no donor named. Another organisation sees none
// of it.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import type {
  AccountsChoices,
  AccountsOverview,
  AccountsRecordDetail,
  AccountsRecordList,
  ReadyList,
  SendAnswer,
} from '@pixel-scientists/finance/contracts';
import { financeMessages, financeRefusals } from '@pixel-scientists/finance/contracts';
import type { Claim, Deposit, Gift, GiftInput } from '@pixel-scientists/fundraising/contracts';
import { fundIncome } from '@pixel-scientists/fundraising/server';
import {
  fundsMessages,
  fundsRefusals,
  shippedFundTypes,
  type AccountsFigures,
  type Fund,
  type FundInput,
  type FundList,
  type FundsOverview,
  type FundUseList,
  type Period,
  type Statement,
} from '@pixel-scientists/funds/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  intacctApp,
  IntacctStandIn,
} from '../../../modules/finance/src/server/accounts/intacct-stand-in.ts';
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

const mail: Parameters<typeof workerModuleJobs>[0] = {
  portalOrigin: 'http://portal.localhost',
  sender: { send: () => Promise.resolve({ sent: true }) },
};
// Sage Intacct's credentials are sealed under this.
const moduleSettings = {
  connect: {
    secret: {
      current: 1,
      versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
    },
  },
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
} as unknown as ModuleSettings;
const accountsJob = workerModuleJobs(mail, { settings: moduleSettings }).find(
  ({ queue }) => queue.name === 'finance.accounts_work',
);
const settings = databaseSettings('app_worker', 1);
const worker = createDatabase<unknown>({
  host: settings.host,
  port: settings.port,
  database: settings.database,
  password: settings.password,
  role: 'app_worker',
  maxConnections: 1,
  applicationName: 'tps-db-tests',
});

let t: ProgrammeApi;
let funds: Staff;
let fundraiser: Staff;
let claimer: Staff;
let manager: Staff;
let clerk: Staff;
let fundsB: Staff;
let clerkB: Staff;
let hall: Fund;
let general: Fund;
let donor: { id: string; name: string };

const staff = async (tenant: ProgrammeApi['tenantA'], roles: string[]): Promise<Staff> => {
  const actor = await addActor(tenant, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
  signedInAgain = false,
) => t.send(member, method, `/console${path}`, body, 'console', signedInAgain ? new Date() : null);

const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  expect(got.json<Problem>().detail).toBe(detail);
};

const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const fundBody = (name: string, typeKey: string): FundInput => ({
  name,
  code: null,
  typeKey,
  currency: 'GBP',
  description: '',
  restriction: '',
  donorId: null,
  uses: ['grants'],
  programmeIds: [],
  spendFrom: null,
  spendBy: null,
  keepsCapital: false,
  giftsToCapital: false,
  giftsToCapitalFrom: null,
  askDonor: false,
});

const giftBody = (change: Partial<GiftInput> = {}): GiftInput => ({
  donorId: donor.id,
  receivedOn: inDays(-3),
  amountMinor: 10_000,
  currency: 'GBP',
  methodKey: 'transfer',
  reference: `From ${donor.name}`,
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
const aGift = (change: Partial<GiftInput> = {}) =>
  answer<Gift>(call(fundraiser, 'POST', '/gifts', giftBody(change)), 201);
const fund = (of: Fund) => answer<Fund>(call(funds, 'GET', `/funds/${of.id}`));
const overview = () => answer<FundsOverview>(call(funds, 'GET', '/funds-overview'));

const LINK = '/payments/accounts-link';
const ready = async () => (await answer<ReadyList>(call(clerk, 'GET', `${LINK}/ready`))).records;
const sent = async (query = '') =>
  (await answer<AccountsRecordList>(call(clerk, 'GET', `${LINK}/records${query}`))).records;

/** One job of the link's, as the worker runs it. */
async function work(task: 'refresh' | 'send') {
  const { link } = await answer<AccountsOverview>(call(clerk, 'GET', LINK));
  await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) =>
    Promise.resolve(
      accountsJob?.handler(trx, {
        id: randomUUID(),
        data: { linkId: link?.id, task, tries: 0 },
        context: { sender: t.jobs, requestId: randomUUID(), causingUserId: clerk.id },
      }),
    ),
  );
}

async function sendAll() {
  const records = (await ready()).map(({ kind, sourceId, turn }) => ({ kind, sourceId, turn }));
  const told = await answer<SendAnswer>(call(clerk, 'POST', `${LINK}/send`, { records }));
  await work('send');
  return told;
}

beforeAll(async () => {
  t = await startProgrammeApi('41561', mail, undefined, () => ({ settings: moduleSettings }));
  [funds, fundraiser, claimer, manager, clerk, fundsB, clerkB] = await Promise.all([
    staff(t.tenantA, ['funds_manager']),
    staff(t.tenantA, ['fundraiser']),
    staff(t.tenantA, ['gift_aid_claimer']),
    staff(t.tenantA, ['payments_approver']),
    staff(t.tenantA, ['payments_preparer']),
    staff(t.tenantB, ['funds_manager']),
    staff(t.tenantB, ['payments_preparer']),
  ]);
  for (const module of ['funds', 'fundraising', 'finance']) {
    await switchModule(t.tenantA, module);
    await switchModule(t.tenantB, module);
  }
  const family = `Synthetic${randomUUID().slice(0, 6)}`;
  const id = await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, {
      given_name: 'Robin',
      family_name: family,
      email: `${randomUUID()}@example.test`,
    }),
  );
  donor = { id, name: `Robin ${family}` };
  hall = await answer<Fund>(
    call(funds, 'POST', '/funds', fundBody('Hall fund', 'restricted')),
    201,
  );
  general = await answer<Fund>(
    call(funds, 'POST', '/funds', fundBody('General fund', 'unrestricted')),
    201,
  );
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

describe('what comes in for a fund', () => {
  let paidBack: Gift;

  it('is added up from the gifts for it, and one paid back is taken off', async () => {
    await aGift({ fundId: hall.id, amountMinor: 50_000 });
    paidBack = await aGift({ fundId: hall.id, amountMinor: 7_000 });
    const mistake = await aGift({ fundId: hall.id, amountMinor: 900 });
    expect((await fund(hall)).receivedMinor).toBe(57_900);
    await answer(call(fundraiser, 'POST', `/gifts/${paidBack.id}/void`, { reason: 'refunded' }));
    await answer(call(fundraiser, 'POST', `/gifts/${mistake.id}/void`, { reason: 'mistake' }));
    expect(await fund(hall)).toMatchObject({ receivedMinor: 50_000, left: null });
  });

  it('is counted as having no fund until the organisation says where it goes', async () => {
    await aGift({ amountMinor: 4_000 });
    expect((await overview()).strayIncome).toEqual([
      { currency: 'GBP', amountMinor: 4_000, gifts: 1 },
    ]);
    const body = { types: shippedFundTypes, warnDays: 90, incomeFundId: general.id };
    await answer(call(funds, 'PUT', '/fund-settings', body));
    expect((await overview()).strayIncome).toEqual([]);
    expect((await fund(general)).receivedMinor).toBe(4_000);
    await refused(call(funds, 'POST', `/funds/${general.id}/close`), fundsRefusals.incomeFund);
    // Another organisation's fund reads as one that does not exist.
    await refused(call(fundsB, 'PUT', '/fund-settings', body), fundsMessages.incomeFund, 400);
  });

  it('has the Gift Aid on its own gifts', async () => {
    await answer(
      call(fundraiser, 'POST', '/gift-aid-declarations', {
        donorId: donor.id,
        way: 'paper',
        givenOn: inDays(-10),
        giftId: null,
        fromOn: inDays(-300),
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
    const claiming = <T>(path: string, body: unknown, status = 200) =>
      answer<T>(call(claimer, 'POST', `/gift-aid-claims${path}`, body, true), status);
    const claim = await claiming<Claim>('', { toOn: inDays(0) }, 201);
    expect(claim.taxMinor).toBe(13_500);
    await claiming(`/${claim.id}/sent`, {
      sentOn: inDays(-1),
      hmrcReference: 'R68-0002',
      note: '',
    });
    // It is income once HMRC has paid, and not before.
    expect((await fund(hall)).receivedMinor).toBe(50_000);
    await claiming(`/${claim.id}/settled`, {
      settledOn: inDays(-1),
      receivedMinor: 13_500,
      note: '',
    });
    expect((await fund(hall)).receivedMinor).toBe(62_500);
    expect((await fund(general)).receivedMinor).toBe(5_000);
  });
});

describe('what is left in a fund', () => {
  const figure = (change: object = {}) => ({
    asAt: inDays(-2),
    amountMinor: 90_000,
    overdrawn: false,
    promisedMinor: 0,
    capitalMinor: null,
    leftOut: [],
    note: '',
    ...change,
  });
  const path = () => `/funds/${hall.id}/accounts-figures`;

  it('starts from what the accounts said, and adds what came in since', async () => {
    const added = await answer<AccountsFigures>(call(funds, 'POST', path(), figure()));
    expect(added.figures).toMatchObject([
      { asAt: inDays(-2), amountMinor: 90_000, expectedMinor: null },
    ]);
    // The gift paid back today went after that day. The Gift Aid came in after it too.
    expect((await fund(hall)).left).toMatchObject({
      startMinor: 90_000,
      receivedMinor: 12_500 - 7_000,
      leftMinor: 95_500,
      afterMinor: 95_500,
    });
    await refused(call(funds, 'POST', path(), figure()), fundsRefusals.figureTaken);
    expect((await call(funds, 'POST', path(), figure({ asAt: inDays(2) }))).statusCode).toBe(400);
  });

  it('says what it would have come to by the next balance, and goes back to the one before', async () => {
    const { figures } = await answer<AccountsFigures>(
      call(funds, 'POST', path(), figure({ asAt: inDays(-1), amountMinor: 100_000 })),
    );
    expect(figures.map(({ expectedMinor }) => expectedMinor)).toEqual([102_500, null]);
    const [latest] = figures;
    await answer(call(funds, 'POST', `${path()}/${latest?.id ?? ''}/remove`));
    expect((await fund(hall)).left?.leftMinor).toBe(95_500);
  });

  it('is changed only by a member who looks after funds, in their own organisation', async () => {
    const [kept] = (await answer<AccountsFigures>(call(funds, 'GET', path()))).figures;
    expect((await call(clerk, 'POST', path(), figure())).statusCode).toBe(403);
    expect((await call(fundsB, 'GET', path())).statusCode).toBe(404);
    expect((await call(fundsB, 'POST', path(), figure({ asAt: inDays(-5) }))).statusCode).toBe(404);
    expect((await call(fundsB, 'POST', `${path()}/${kept?.id ?? ''}/remove`)).statusCode).toBe(404);
  });

  it('is counted where more is promised than there is', async () => {
    expect((await overview()).todo.fundsShort).toBe(0);
    const uses = await answer<FundUseList>(call(funds, 'GET', `/funds/${hall.id}/uses`));
    expect(uses.total).toBe(0);
  });
});

describe('income in the accounts', () => {
  let gift: Gift;

  it('is held until its accounts are chosen, and names no donor', async () => {
    await answer(
      call(manager, 'POST', LINK, { package: 'practice', startOn: inDays(-30) }, true),
      201,
    );
    await work('refresh');
    const { link } = await answer<AccountsOverview>(call(manager, 'GET', LINK));
    const change = (accounts: object, donorsName = 'Our donors') =>
      call(
        manager,
        'PUT',
        `${LINK}/settings`,
        {
          ...link?.settings,
          sends: ['income'],
          donorsName,
          fundCategoryId: 'fund',
          accounts: { ...link?.settings.accounts, ...accounts },
        },
        true,
      );
    await refused(change({ donations: '999' }), financeMessages.accountsCode, 400);
    const blank = await change({}, ' ');
    expect(blank.statusCode).toBe(400);
    expect(blank.json<Problem>().errors?.[0]?.message).toBe(financeMessages.accountsDonors);
    expect((await answer<AccountsOverview>(change({}))).steps).toEqual([
      'bank_account',
      'donations_account',
    ]);
    expect((await ready())[0]?.holds).toEqual(['no_donations', 'no_bank']);

    await answer(change({ donations: '200', gift_aid: '210', bank: 'practice-current' }));
    const rows = await ready();
    expect(rows.map(({ kind, amountMinor }) => [kind, amountMinor]).toSorted()).toEqual(
      [
        ['income', 50_000],
        ['income', 7_000],
        ['income', 4_000],
        ['income', 13_500],
        ['income_back', 7_000],
      ].toSorted(),
    );
    expect(JSON.stringify(rows)).not.toContain(donor.name);
    expect(new Set(rows.map(({ partyName }) => partyName))).toEqual(
      new Set(['Our donors', 'HMRC']),
    );
    expect(rows.every(({ holds }) => holds.length === 0)).toBe(true);
  });

  it('is split between the funds, each with its own account and category', async () => {
    const mapping = {
      subject: 'fund',
      key: hall.id,
      accountCode: null,
      incomeAccountCode: '260',
      optionId: 'fund-3',
    };
    const { mappings } = await answer<AccountsChoices>(
      call(manager, 'PUT', `${LINK}/mappings`, mapping, true),
    );
    expect(mappings.find(({ key }) => key === hall.id)).toMatchObject({ incomeAccountCode: '260' });
    await refused(
      call(
        manager,
        'PUT',
        `${LINK}/mappings`,
        { ...mapping, subject: 'owed_kind', key: 'unspent', optionId: null },
        true,
      ),
      financeMessages.accountsCode,
      400,
    );
    const claim = (await ready()).find(({ detail }) => detail.startsWith('Gift Aid claim'));
    expect(claim).toMatchObject({ partyName: 'HMRC', uncoded: true });
    expect(
      claim?.lines.map(({ account, bank, amountMinor, options }) => [
        account,
        bank,
        amountMinor,
        options,
      ]),
    ).toEqual(
      expect.arrayContaining([
        ['260', false, 12_500, ['Restricted']],
        ['210', false, 1_000, []],
        ['practice-current', true, 13_500, []],
      ]),
    );
  });

  it('goes once, and is watched for a change here afterwards', async () => {
    gift = await aGift({ fundId: hall.id, amountMinor: 2_500 });
    expect(await sendAll()).toEqual({ queued: 6, skipped: 0 });
    expect(await ready()).toEqual([]);
    const records = await sent();
    expect(records.map(({ status }) => status)).toEqual(Array.from({ length: 6 }, () => 'sent'));
    expect(records.every(({ difference }) => difference === null)).toBe(true);

    // The money was for another fund, which the total does not show.
    const body = giftBody({ fundId: general.id, amountMinor: 2_500 });
    await answer(call(fundraiser, 'PUT', `/gifts/${gift.id}`, body));
    const [differs, ...others] = await sent('?show=differs');
    expect(others).toEqual([]);
    expect(differs).toMatchObject({ sourceId: gift.id, difference: 'changed_here' });
    const record = await answer<AccountsRecordDetail>(
      call(clerk, 'GET', `${LINK}/records/${differs?.id ?? ''}`),
    );
    expect(record.change).toMatchObject({
      was: { dated: inDays(-3), funds: [{ id: hall.id, name: hall.name, amountMinor: 2_500 }] },
      now: { dated: inDays(-3), funds: [{ id: general.id, amountMinor: 2_500 }] },
    });
    const putRight = `${LINK}/records/${differs?.id ?? ''}/put-right`;
    expect((await call(clerkB, 'POST', putRight)).statusCode).toBe(404);
    const right = await answer<AccountsRecordDetail>(call(clerk, 'POST', putRight));
    expect(right).toMatchObject({ difference: null, change: null });
    expect(right.putRightAt).not.toBeNull();
    await refused(call(clerk, 'POST', putRight), financeRefusals.accountsNotDifferent);
  });

  it('is watched again after it was put right, for the next change', async () => {
    const corrected = { fundId: general.id, amountMinor: 3_000 };
    await answer(call(fundraiser, 'PUT', `/gifts/${gift.id}`, giftBody(corrected)));
    const [differs, ...others] = await sent('?show=differs');
    expect(others).toEqual([]);
    expect(differs).toMatchObject({ sourceId: gift.id, difference: 'changed_here' });
    await answer(call(clerk, 'POST', `${LINK}/records/${differs?.id ?? ''}/put-right`));
    expect(await sent('?show=differs')).toEqual([]);
  });

  it('is still here when the link’s start day moves past it', async () => {
    const { link } = await answer<AccountsOverview>(call(manager, 'GET', LINK));
    const startOn = (day: string) =>
      answer(call(manager, 'PUT', `${LINK}/settings`, { ...link?.settings, startOn: day }, true));
    await startOn(inDays(0));
    expect(await sent('?show=differs')).toEqual([]);
    // Its day can go back before anything that was sent, and it is still found.
    const earlier = { fundId: general.id, amountMinor: 3_000, receivedOn: inDays(-20) };
    await answer(call(fundraiser, 'PUT', `/gifts/${gift.id}`, giftBody(earlier)));
    expect(await sent('?show=differs')).toMatchObject([
      { sourceId: gift.id, difference: 'changed_here' },
    ]);
    expect(await ready()).toEqual([]);
    await answer(
      call(
        fundraiser,
        'PUT',
        `/gifts/${gift.id}`,
        giftBody({ ...earlier, receivedOn: inDays(-3) }),
      ),
    );
    expect(await sent('?show=differs')).toEqual([]);
    await startOn(link?.settings.startOn ?? '');
  });

  it('says so where a gift that was sent turns out to be a mistake', async () => {
    await answer(call(fundraiser, 'POST', `/gifts/${gift.id}/void`, { reason: 'mistake' }));
    const [gone] = await sent('?show=differs');
    expect(gone).toMatchObject({ sourceId: gift.id, difference: 'gone_here' });
    // It goes once it is voided in the accounts, which are asked.
    await refused(
      call(clerk, 'POST', `${LINK}/records/${gone?.id ?? ''}/put-right`),
      financeRefusals.accountsNotDifferent,
    );
    expect(await ready()).toEqual([]);
  });
});

/** A package that takes journals alone, with no file, has money in as a credit. */
describe('income in Sage Intacct', () => {
  const intacct = new IntacctStandIn();

  beforeAll(() => {
    vi.stubGlobal('fetch', intacct.fetch);
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('goes as entries that balance, and differs only once something changes here', async () => {
    await answer(call(manager, 'POST', `${LINK}/end`, undefined, true));
    const input = { package: 'intacct', ...intacctApp, currency: 'GBP', startOn: inDays(-30) };
    await answer(call(manager, 'POST', LINK, input, true), 201);
    await work('refresh');
    const { link } = await answer<AccountsOverview>(call(manager, 'GET', LINK));
    const accounts = { ...link?.settings.accounts, donations: '4300', bank: '1000' };
    const settings = { ...link?.settings, sends: ['income'], accounts, journalId: 'GJ' };
    await answer(call(manager, 'PUT', `${LINK}/settings`, settings, true));
    const gift = await aGift({ fundId: hall.id, amountMinor: 3_300 });
    const { queued, skipped } = await sendAll();
    expect(skipped).toBe(0);
    expect(intacct.entries).toHaveLength(queued);
    const records = await sent();
    expect(new Set(records.map(({ kind }) => kind))).toEqual(new Set(['income', 'income_back']));
    expect(records.filter(({ difference }) => difference !== null)).toEqual([]);

    const change = async (amountMinor: number) => {
      const body = giftBody({ fundId: general.id, amountMinor });
      await answer(call(fundraiser, 'PUT', `/gifts/${gift.id}`, body));
      return sent('?show=differs');
    };
    // Neither fund has an account of its own here, so the move is no change to the entry.
    expect(await change(3_300)).toEqual([]);
    const differs = await change(3_400);
    expect(differs).toMatchObject([{ sourceId: gift.id, difference: 'changed_here' }]);
    await answer(call(clerk, 'POST', `${LINK}/records/${differs[0]?.id ?? ''}/put-right`));
    expect(await sent('?show=differs')).toEqual([]);
    expect(await change(3_500)).toMatchObject([{ difference: 'changed_here' }]);
  });
});

/**
 * A balance from the accounts has what the bank had by its day, so what came in
 * since goes by the day the money reached the bank. What came in by year goes
 * on by the day it was received.
 */
describe('what the bank had by the day of a balance', () => {
  const RECEIVED = '2026-03-30';
  const BALANCE = '2026-03-31';
  const BANKED = '2026-04-02';
  let service: string;
  let lastYear: Period;
  let thisYear: Period;

  const aFund = (name: string) =>
    answer<Fund>(call(funds, 'POST', '/funds', fundBody(name, 'restricted')), 201);
  const balance = (of: Fund, asAt: string, amountMinor = 1_000_000) =>
    answer<AccountsFigures>(
      call(funds, 'POST', `/funds/${of.id}/accounts-figures`, {
        asAt,
        amountMinor,
        overdrawn: false,
        promisedMinor: 0,
        capitalMinor: null,
        leftOut: [],
        note: '',
      }),
    );
  const since = async (of: Fund) => (await fund(of)).left?.receivedMinor;
  const cameIn = async (of: Fund, period: Period) => {
    const query = `?period=${period.id}&q=${encodeURIComponent(of.name)}`;
    const { funds: rows } = await answer<FundList>(call(funds, 'GET', `/funds${query}`));
    return rows.find(({ id }) => id === of.id)?.receivedMinor;
  };
  /** What Fundraising says came in for a fund, each with the day received and the bank day. */
  const rows = async (of: Fund) =>
    (await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) => fundIncome(trx)))
      .filter(({ fundId }) => fundId === of.id)
      .map(({ kind, state, on, bankedOn, amountMinor }) => ({
        kind,
        state,
        on,
        bankedOn,
        amountMinor,
      }));
  const payIn = (gifts: readonly Gift[], arrivedOn: string, feeMinor = 0) =>
    answer<Deposit>(
      call(fundraiser, 'POST', '/deposits', {
        arrivedOn,
        reference: '',
        feeMinor,
        giftIds: gifts.map(({ id }) => id),
      }),
      201,
    );

  interface Taken {
    readonly kind: 'payment' | 'refund' | 'fee';
    readonly gift?: Gift;
    readonly takenOn: string;
    /** Before the fee, and below zero for money out. */
    readonly amountMinor: number;
    readonly feeMinor?: number;
  }
  /**
   * What a payment service took, as the worker keeps it once somebody has said
   * whose gift each payment is, and the payout that brought it to the bank.
   * With no `arrivedOn` the service has not paid it out yet.
   */
  const taken = (
    parts: readonly Taken[],
    arrivedOn: string | null,
    status: 'arrived' | 'coming' = 'arrived',
  ) =>
    asMigratorIn(t.tenantA.id, async (client) => {
      const net = parts.reduce((sum, part) => sum + part.amountMinor - (part.feeMinor ?? 0), 0);
      const payout =
        arrivedOn === null
          ? null
          : (
              await client.query<{ id: string }>(
                `INSERT INTO fundraising.deposit
                   (tenant_id, kind, platform, source_id, external_id, arrived_on, amount_minor,
                    currency, reference, status, listed_at)
                 VALUES ($1, 'payout', 'stripe', $2, $3, $4, $5, 'GBP', 'STRIPE', $6, now())
                 RETURNING id`,
                [t.tenantA.id, service, `po_${randomUUID()}`, arrivedOn, net, status],
              )
            ).rows[0]?.id;
      for (const part of parts) {
        const tied = part.gift !== undefined;
        await client.query(
          `INSERT INTO fundraising.payment
             (tenant_id, platform, source_id, kind, external_id, taken_on, amount_minor, fee_minor,
              currency, status, gift_id, deposit_id, decided_at)
           VALUES ($1, 'stripe', $2, $3, $4, $5, $6, $7, 'GBP', $8, $9, $10,
                   CASE WHEN $9::uuid IS NULL THEN NULL ELSE now() END)`,
          [
            t.tenantA.id,
            service,
            part.kind,
            `txn_${randomUUID()}`,
            part.takenOn,
            part.amountMinor,
            part.feeMinor ?? 0,
            tied ? 'recorded' : 'none',
            part.gift?.id ?? null,
            payout ?? null,
          ],
        );
      }
      if (payout !== null && status === 'arrived') {
        await client.query('UPDATE fundraising.deposit SET matched_at = now() WHERE id = $1', [
          payout,
        ]);
      }
    });
  const byCard = (of: Fund, amountMinor: number, receivedOn = RECEIVED) =>
    aGift({ fundId: of.id, amountMinor, receivedOn, methodKey: 'card' });
  const paid = (gift: Gift): Taken => ({
    kind: 'payment',
    gift,
    takenOn: gift.receivedOn,
    amountMinor: gift.amountMinor,
  });

  const aService = (name: string) =>
    asMigratorIn(t.tenantA.id, async (client) => {
      const made = await client.query<{ id: string }>(
        `INSERT INTO fundraising.payment_source
           (tenant_id, kind, name, sealed_secret, key_version, start_on, method_key,
            created_by, updated_by)
         VALUES ($1, 'stripe', $3, decode(repeat('00', 32), 'hex'), 1,
                 DATE '2026-01-01', 'card', $2, $2)
         RETURNING id`,
        [t.tenantA.id, fundraiser.id, name],
      );
      return made.rows[0]?.id ?? '';
    });

  beforeAll(async () => {
    service = await aService('Synthetic card payments');
    const period = (name: string, startsOn: string, endsOn: string) =>
      answer<Period>(call(funds, 'POST', '/fund-periods', { name, startsOn, endsOn }), 201);
    lastYear = await period('2025 to 2026', '2025-04-01', '2026-03-31');
    thisYear = await period('2026 to 2027', '2026-04-01', '2027-03-31');
  });

  it('counts a gift received before the balance whose payout arrived after it', async () => {
    const coast = await aFund('Coast fund');
    const gift = await byCard(coast, 50_000);
    await taken([paid(gift)], BANKED);
    expect(await rows(coast)).toEqual([
      { kind: 'gift', state: 'received', on: RECEIVED, bankedOn: BANKED, amountMinor: 50_000 },
    ]);
    await balance(coast, BALANCE);
    expect((await fund(coast)).left).toMatchObject({
      startMinor: 1_000_000,
      receivedMinor: 50_000,
      leftMinor: 1_050_000,
    });
    // It came in last year, whenever the bank had it.
    expect(await cameIn(coast, lastYear)).toBe(50_000);
    expect(await cameIn(coast, thisYear)).toBe(0);
    // The next balance has it, so it is expected there and is not counted again after it.
    const { figures } = await balance(coast, '2026-04-30', 1_050_000);
    expect(figures.map(({ expectedMinor }) => expectedMinor)).toEqual([1_050_000, null]);
    expect(await since(coast)).toBe(0);
  });

  it('does not count again a gift whose payout arrived on the day of the balance or before', async () => {
    const [onTheDay, before] = [await aFund('Harbour fund'), await aFund('Lifeboat fund')];
    await taken([paid(await byCard(onTheDay, 30_000))], BALANCE);
    await taken([paid(await byCard(before, 20_000, '2026-03-20'))], '2026-03-24');
    await balance(onTheDay, BALANCE);
    await balance(before, BALANCE);
    expect(await since(onTheDay)).toBe(0);
    expect(await since(before)).toBe(0);
    expect((await rows(onTheDay))[0]).toMatchObject({ on: RECEIVED, bankedOn: BALANCE });
  });

  it('counts a gift that a payout has yet to bring, and expects it in no balance', async () => {
    const pier = await aFund('Pier fund');
    const waiting = await byCard(pier, 12_000);
    await taken([paid(waiting)], null);
    const coming = await byCard(pier, 8_000, '2026-03-29');
    await taken([paid(coming)], BANKED, 'coming');
    expect((await rows(pier)).map(({ on, bankedOn }) => [on, bankedOn]).toSorted()).toEqual([
      ['2026-03-29', null],
      [RECEIVED, null],
    ]);
    await balance(pier, BALANCE);
    expect(await since(pier)).toBe(20_000);
    const { figures } = await balance(pier, '2026-04-30');
    expect(figures[0]?.expectedMinor).toBe(1_000_000);
    expect(await since(pier)).toBe(20_000);
    expect(await cameIn(pier, lastYear)).toBe(20_000);
  });

  it('keeps the day a gift was received where it is in no payout and on no paying-in slip', async () => {
    const quay = await aFund('Quay fund');
    // A transfer reaches the bank by itself, on the day it is received.
    await aGift({ fundId: quay.id, amountMinor: 7_000, receivedOn: RECEIVED });
    await aGift({ fundId: quay.id, amountMinor: 3_000, receivedOn: '2026-04-01' });
    // Nothing says whether a cheque nobody has paid in is at the bank, so it keeps its day too.
    const cheque = await aGift({
      fundId: quay.id,
      amountMinor: 4_000,
      receivedOn: RECEIVED,
      methodKey: 'cheque',
    });
    await balance(quay, BALANCE);
    expect(await since(quay)).toBe(3_000);
    // Paid in after the balance, it reached the bank after it.
    await payIn([cheque], BANKED);
    expect((await rows(quay)).toSorted((a, b) => a.amountMinor - b.amountMinor)).toEqual([
      {
        kind: 'gift',
        state: 'received',
        on: '2026-04-01',
        bankedOn: '2026-04-01',
        amountMinor: 3_000,
      },
      { kind: 'gift', state: 'received', on: RECEIVED, bankedOn: BANKED, amountMinor: 4_000 },
      { kind: 'gift', state: 'received', on: RECEIVED, bankedOn: RECEIVED, amountMinor: 7_000 },
    ]);
    expect(await since(quay)).toBe(7_000);
    expect(await cameIn(quay, lastYear)).toBe(11_000);
    expect(await cameIn(quay, thisYear)).toBe(3_000);
  });

  it('takes off money that went back from the day it left the bank', async () => {
    const [byHand, byService] = [await aFund('Slipway fund'), await aFund('Jetty fund')];
    // Paid in before the balance, and paid back by hand after it.
    const cash = await aGift({
      fundId: byHand.id,
      amountMinor: 6_000,
      receivedOn: '2026-03-10',
      methodKey: 'cash',
    });
    await payIn([cash], '2026-03-12');
    await answer(
      call(fundraiser, 'POST', `/gifts/${cash.id}/void`, {
        reason: 'refunded',
        givenBackOn: '2026-04-08',
      }),
    );
    await balance(byHand, BALANCE);
    expect(await since(byHand)).toBe(-6_000);
    // Somebody said on 30 March that a card payment went back. The service took it out of a later payout.
    const card = await byCard(byService, 9_000, '2026-03-10');
    await taken([paid(card)], '2026-03-13');
    await answer(
      call(fundraiser, 'POST', `/gifts/${card.id}/void`, {
        reason: 'refunded',
        givenBackOn: RECEIVED,
      }),
    );
    await taken([{ kind: 'refund', gift: card, takenOn: RECEIVED, amountMinor: -9_000 }], BANKED);
    expect((await rows(byService)).toSorted((a, b) => a.state.localeCompare(b.state))).toEqual([
      { kind: 'gift', state: 'given_back', on: RECEIVED, bankedOn: BANKED, amountMinor: 9_000 },
      {
        kind: 'gift',
        state: 'received',
        on: '2026-03-10',
        bankedOn: '2026-03-13',
        amountMinor: 9_000,
      },
    ]);
    await balance(byService, BALANCE);
    expect(await since(byService)).toBe(-9_000);
    // Both were in last year, by the days the gift came in and went back.
    expect(await cameIn(byService, lastYear)).toBe(0);
    expect(await cameIn(byHand, lastYear)).toBe(6_000);
    expect(await cameIn(byHand, thisYear)).toBe(-6_000);
  });

  /**
   * A gift that was paid back came in, and went back on the day the money did. One
   * recorded by mistake never came in, whenever somebody takes it out.
   */
  describe('a gift taken out in the year after it was recorded', () => {
    const takeOut = (gift: Gift, body: object) =>
      answer(call(fundraiser, 'POST', `/gifts/${gift.id}/void`, body));

    it('came in the first year and went back the next, where it was paid back', async () => {
      const groyne = await aFund('Groyne fund');
      const gift = await aGift({
        fundId: groyne.id,
        amountMinor: 10_000,
        receivedOn: '2026-03-11',
      });
      await takeOut(gift, { reason: 'refunded', givenBackOn: '2026-05-12' });
      expect((await rows(groyne)).toSorted((a, b) => a.on.localeCompare(b.on))).toEqual([
        {
          kind: 'gift',
          state: 'received',
          on: '2026-03-11',
          bankedOn: '2026-03-11',
          amountMinor: 10_000,
        },
        {
          kind: 'gift',
          state: 'given_back',
          on: '2026-05-12',
          bankedOn: '2026-05-12',
          amountMinor: 10_000,
        },
      ]);
      expect(await cameIn(groyne, lastYear)).toBe(10_000);
      expect(await cameIn(groyne, thisYear)).toBe(-10_000);
      // A balance between the two has the gift, and the money that went back comes off it.
      await balance(groyne, BALANCE);
      expect(await since(groyne)).toBe(-10_000);
    });

    it('is in neither year where it was recorded by mistake', async () => {
      const breakwater = await aFund('Breakwater fund');
      const byTransfer = await aGift({
        fundId: breakwater.id,
        amountMinor: 11_000,
        receivedOn: '2026-03-11',
      });
      const byCheque = await aGift({
        fundId: breakwater.id,
        amountMinor: 13_000,
        receivedOn: '2026-03-12',
        methodKey: 'cheque',
      });
      await balance(breakwater, '2026-03-05');
      expect(await cameIn(breakwater, lastYear)).toBe(24_000);
      expect(await since(breakwater)).toBe(24_000);
      // Taken out today, which is in the year after.
      await takeOut(byTransfer, { reason: 'mistake' });
      await takeOut(byCheque, { reason: 'mistake' });
      expect(await rows(breakwater)).toEqual([]);
      expect(await cameIn(breakwater, lastYear)).toBe(0);
      expect(await cameIn(breakwater, thisYear)).toBe(0);
      expect(await since(breakwater)).toBe(0);
      const { months } = await answer<{ months: { month: string; receivedMinor: number }[] }>(
        call(funds, 'GET', `/funds/${breakwater.id}/months`),
      );
      expect(months.filter(({ receivedMinor }) => receivedMinor !== 0)).toEqual([]);
    });

    it('counts only the part paid back, where what was left turned out to be no gift', async () => {
      const spit = await aFund('Spit fund');
      const whole = await byCard(spit, 10_500, '2026-03-13');
      await taken([paid(whole)], '2026-03-17');
      // As Payments leaves it: the part refund took the whole gift out and recorded what was
      // left in its place, and then somebody said the payment was no gift after all.
      await asMigratorIn(t.tenantA.id, async (client) => {
        await client.query(
          `UPDATE fundraising.payment SET status = 'left_out', gift_id = NULL
            WHERE gift_id = $1 AND kind = 'payment'`,
          [whole.id],
        );
        await client.query(
          `UPDATE fundraising.gift
              SET status = 'voided', void_reason = 'refunded', given_back_on = DATE '2026-05-14',
                  voided_at = now(), voided_by = $2
            WHERE id = $1`,
          [whole.id, fundraiser.id],
        );
        await client.query(
          `INSERT INTO fundraising.gift
             (tenant_id, donor_party_id, received_on, amount_minor, currency, method_key,
              reference, fund_id, replaces_id, status, void_reason, voided_at, voided_by,
              created_by, updated_by)
           SELECT tenant_id, donor_party_id, received_on, 6500, currency, method_key,
                  reference, fund_id, id, 'voided', 'mistake', now(), $2, $2, $2
             FROM fundraising.gift WHERE id = $1`,
          [whole.id, fundraiser.id],
        );
      });
      await taken(
        [{ kind: 'refund', gift: whole, takenOn: '2026-05-12', amountMinor: -4_000 }],
        '2026-05-14',
      );
      // The 6,500 recorded by mistake is in neither year: 4,000 came in and 4,000 went back.
      expect((await rows(spit)).toSorted((a, b) => a.on.localeCompare(b.on))).toEqual([
        {
          kind: 'gift',
          state: 'received',
          on: '2026-03-13',
          bankedOn: '2026-03-13',
          amountMinor: 4_000,
        },
        {
          kind: 'gift',
          state: 'given_back',
          on: '2026-05-14',
          bankedOn: '2026-05-14',
          amountMinor: 4_000,
        },
      ]);
      expect(await cameIn(spit, lastYear)).toBe(4_000);
      expect(await cameIn(spit, thisYear)).toBe(-4_000);
    });
  });

  /**
   * The accounts charge a fee to the fund that has income with none chosen, on
   * the day the payout reached the bank. So it comes off what is left there,
   * and is never taken off what came in.
   */
  describe('fees that a payment service or the bank kept', () => {
    let reef: Fund;
    let sinceBefore: number;
    let lastYearBefore: number | undefined;
    let thisYearBefore: number | undefined;
    const fees = async () =>
      (await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) => fundIncome(trx)))
        .filter(({ kind }) => kind === 'fee')
        .map(({ fundId, state, on, bankedOn, amountMinor, count }) => ({
          fundId,
          state,
          on,
          bankedOn,
          amountMinor,
          count,
        }))
        .toSorted((a, b) => a.on.localeCompare(b.on) || a.state.localeCompare(b.state));

    beforeAll(async () => {
      reef = await aFund('Reef fund');
      // Income with no fund goes to the general fund, so fees come off it.
      await balance(general, BALANCE);
      await balance(reef, BALANCE);
      sinceBefore = (await since(general)) ?? 0;
      lastYearBefore = await cameIn(general, lastYear);
      thisYearBefore = await cameIn(general, thisYear);
    });

    it('leaves alone a fee on a payout that arrived before the balance', async () => {
      const gift = await byCard(reef, 20_000, '2026-03-18');
      await taken([{ ...paid(gift), feeMinor: 320 }], '2026-03-24');
      expect(await fees()).toEqual([
        {
          fundId: null,
          state: 'received',
          on: '2026-03-24',
          bankedOn: '2026-03-24',
          amountMinor: 320,
          count: 1,
        },
      ]);
      expect(await since(general)).toBe(sinceBefore);
      expect(await since(reef)).toBe(0);
    });

    it('takes a fee off what is left on the day its payout reached the bank', async () => {
      const [one, two] = [await byCard(reef, 51_000), await byCard(reef, 25_000, '2026-03-29')];
      await taken(
        [
          { ...paid(one), feeMinor: 770 },
          { ...paid(two), feeMinor: 395 },
          // What the service charges by itself, for the month.
          { kind: 'fee', takenOn: '2026-03-31', amountMinor: -200 },
        ],
        BANKED,
      );
      expect((await fees()).at(-1)).toEqual({
        fundId: null,
        state: 'received',
        on: BANKED,
        bankedOn: BANKED,
        amountMinor: 1_365,
        count: 3,
      });
      // The gifts count in full for their own fund, and the fees come off the general fund.
      expect(await since(reef)).toBe(76_000);
      expect(await since(general)).toBe(sinceBefore - 1_365);
      expect((await fund(general)).left?.leftMinor).toBe(1_000_000 + sinceBefore - 1_365);
    });

    it('adds back a fee the service returned, and takes off what the bank kept of a paying-in', async () => {
      const refunded = await byCard(reef, 9_000, '2026-03-12');
      await taken([{ ...paid(refunded), feeMinor: 155 }], '2026-03-16');
      await answer(
        call(fundraiser, 'POST', `/gifts/${refunded.id}/void`, {
          reason: 'refunded',
          givenBackOn: '2026-04-07',
        }),
      );
      await taken(
        [
          {
            kind: 'refund',
            gift: refunded,
            takenOn: '2026-04-07',
            amountMinor: -9_000,
            feeMinor: -155,
          },
        ],
        '2026-04-10',
      );
      const cash = await aGift({
        fundId: reef.id,
        amountMinor: 6_500,
        receivedOn: '2026-04-03',
        methodKey: 'cash',
      });
      await payIn([cash], '2026-04-06', 100);
      expect((await fees()).slice(-2)).toEqual([
        {
          fundId: null,
          state: 'received',
          on: '2026-04-06',
          bankedOn: '2026-04-06',
          amountMinor: 100,
          count: 1,
        },
        {
          fundId: null,
          state: 'given_back',
          on: '2026-04-10',
          bankedOn: '2026-04-10',
          amountMinor: 155,
          count: 1,
        },
      ]);
      expect(await since(general)).toBe(sinceBefore - 1_365 - 100 + 155);
      // The gift paid in counts in full, and the one paid back went back in full.
      expect(await since(reef)).toBe(76_000 + 6_500 - 9_000);
    });

    it('leaves what came in by year as it was', async () => {
      expect(await cameIn(general, lastYear)).toBe(lastYearBefore);
      expect(await cameIn(general, thisYear)).toBe(thisYearBefore);
      expect(await cameIn(reef, lastYear)).toBe(20_000 + 51_000 + 25_000 + 9_000);
      expect(await cameIn(reef, thisYear)).toBe(6_500 - 9_000);
      const months = await answer<{ months: { month: string; receivedMinor: number }[] }>(
        call(funds, 'GET', `/funds/${general.id}/months?period=${lastYear.id}`),
      );
      expect(months.months.reduce((sum, month) => sum + month.receivedMinor, 0)).toBe(
        lastYearBefore,
      );
    });

    it('never counts them as income that has no fund', async () => {
      const settings = { types: shippedFundTypes, warnDays: 90 };
      await answer(call(funds, 'PUT', '/fund-settings', { ...settings, incomeFundId: null }));
      const noFund = (
        await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) => fundIncome(trx))
      ).filter(({ fundId, kind }) => fundId === null && kind !== 'fee');
      const cameInWithNone = noFund.reduce(
        (sum, row) => sum + (row.state === 'received' ? row.amountMinor : -row.amountMinor),
        0,
      );
      expect(cameInWithNone).toBeGreaterThan(0);
      expect((await overview()).strayIncome).toMatchObject([
        { currency: 'GBP', amountMinor: cameInWithNone },
      ]);
      // With no fund chosen for them to come off, they come off none.
      expect(await since(general)).toBe(sinceBefore - cameInWithNone);
      await answer(call(funds, 'PUT', '/fund-settings', { ...settings, incomeFundId: general.id }));
    });

    it('expects them in the next balance, with the gifts that reached the bank by then', async () => {
      const { figures } = await balance(general, '2026-04-30');
      expect(figures[0]?.expectedMinor).toBe(1_000_000 - 1_365 - 100 + 155);
      const next = await balance(reef, '2026-04-30');
      expect(next.figures[0]?.expectedMinor).toBe(1_000_000 + 76_000 + 6_500 - 9_000);
    });

    it("are on a donor's statement, with each gift on the day it reached the bank", async () => {
      const statement = (of: Fund, from: string, to: string) =>
        answer<Statement>(call(funds, 'GET', `/funds/${of.id}/statement?from=${from}&to=${to}`));
      // Received in March and at the bank on 2 April: £510.00 and £250.00. Cash of £65.00 came later.
      const april = await statement(reef, '2026-04-01', '2026-04-29');
      expect([april.opening.totalMinor, april.closing.totalMinor]).toEqual([1_000_000, 1_073_500]);
      expect(april.lines).toEqual([
        { kind: 'gift', totalMinor: 82_500, capitalMinor: null },
        { kind: 'gift_back', totalMinor: -9_000, capitalMinor: null },
      ]);
      // £7.70, £3.95, £2.00 and £1.00 kept, and £1.55 given back.
      const kept = await statement(general, '2026-04-01', '2026-04-29');
      expect(kept.closing.totalMinor).toBe(1_000_000 - 1_465 + 155);
      expect(kept.lines).toEqual([
        { kind: 'fee', totalMinor: -1_465, capitalMinor: null },
        { kind: 'fee_back', totalMinor: 155, capitalMinor: null },
      ]);
      const first = await statement(reef, '2026-04-01', '2026-04-01');
      expect([first.lines, first.closing.totalMinor]).toEqual([[], 1_000_000]);
    });
  });

  it('goes by the day the service took a payment once nothing will read its payout (#976)', async () => {
    const [dock, connected] = [await aFund('Dock fund'), service];
    service = await aService('Connection ended early');
    const [kept, wentBack] = [await byCard(dock, 40_000), await byCard(dock, 10_000, '2026-04-03')];
    await taken([{ ...paid(kept), feeMinor: 333 }, paid(wentBack)], null);
    await answer(
      call(fundraiser, 'POST', `/gifts/${wentBack.id}/void`, {
        reason: 'refunded',
        givenBackOn: '2026-04-06',
      }),
    );
    await taken(
      [{ kind: 'refund', gift: wentBack, takenOn: '2026-04-06', amountMinor: -10_000 }],
      null,
    );
    const banked = async () =>
      (await rows(dock)).map(({ state, bankedOn }) => [state, bankedOn]).toSorted();
    const feesTaken = async () =>
      (await withTenant(worker, trustedTenantId(t.tenantA.id), (trx) => fundIncome(trx))).filter(
        ({ kind, amountMinor }) => kind === 'fee' && amountMinor === 333,
      );
    expect(await banked()).toEqual([
      ['given_back', null],
      ['received', null],
      ['received', null],
    ]);
    expect(await feesTaken()).toEqual([]);

    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        `UPDATE fundraising.payment_source
            SET status = 'ended', ended_at = now(), ended_by = $2, updated_by = $2,
                sealed_secret = NULL, key_version = NULL
          WHERE id = $1`,
        [service, fundraiser.id],
      ),
    );
    service = connected;
    expect(await banked()).toEqual([
      ['given_back', '2026-04-06'],
      ['received', RECEIVED],
      ['received', '2026-04-03'],
    ]);
    expect(await feesTaken()).toMatchObject([{ on: RECEIVED, bankedOn: RECEIVED }]);
    // The balance has the first gift, and what came in since went back again.
    await balance(dock, BALANCE);
    expect(await since(dock)).toBe(0);
  });
});
