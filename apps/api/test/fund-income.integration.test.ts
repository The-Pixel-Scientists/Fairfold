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
import type { Claim, Gift, GiftInput } from '@pixel-scientists/fundraising/contracts';
import {
  fundsMessages,
  fundsRefusals,
  shippedFundTypes,
  type AccountsFigures,
  type Fund,
  type FundInput,
  type FundsOverview,
  type FundUseList,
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
