// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether the money agrees with itself, to the penny. Made-up files with the
// columns JustGiving and Enthuse publish, and a stand-in for GoCardless that
// answers with the types it publishes, and with refund events in the order its
// own test account sent them on 29 December 2026, go through the whole API and the
// worker. Whatever happened to a gift, three things must then say the same:
// the sums that reached the bank, what each fund had, and the tax claimed
// from HMRC. The bank's side is written out by hand here, and never taken
// from the code under test.
//
// No service was asked and no real file was read: this proves how Fairfold
// reads the formats, and not the formats themselves.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { readCsvRows } from '@pixel-scientists/domain/platform';
import {
  guessPaymentColumns,
  isGiftAidReport,
  taxOn,
  type Claim,
  type FilePlatform,
  type Gift,
  type GiftAid,
  type GiftInput,
  type PaymentFileRow,
  type PaymentFileTaken,
  type PaymentList,
  type PaymentRow,
  type PaymentSource,
} from '@pixel-scientists/fundraising/contracts';
import { fundIncome, moneyIn } from '@pixel-scientists/fundraising/server';
import { incomeMovement } from '@pixel-scientists/funds/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { fundRow } from '../../../packages/db/test/funds/fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { Secret, type ModuleSettings } from '../src/config.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { addActor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { answer, startProgrammeApi, type ProgrammeApi } from './programme-api.ts';
import type { Member } from './settings-api.ts';

/** What the page a file is chosen on reads it with. The API's own code never does. */
interface FileReader {
  readonly readPaymentRows: (
    file: ReturnType<typeof readCsvRows>,
    columns: ReturnType<typeof guessPaymentColumns>,
    options: {
      platform: FilePlatform;
      claimsGiftAid: boolean;
      giftAidReport: boolean;
      headings: boolean;
      currency: string;
      digits: number;
      today: string;
    },
  ) => {
    rows: readonly PaymentFileRow[];
    unread: readonly { line: number; why: string }[];
    passed: number;
  };
  readonly rowsToTake: (
    rows: readonly PaymentFileRow[],
    arrivedOn: string | null,
  ) => PaymentFileRow[];
}
const { readPaymentRows, rowsToTake } = (await import(
  new URL('../../../modules/fundraising/src/console/payments/file-rows.ts', import.meta.url).href
)) as FileReader;

vi.setConfig({ testTimeout: 60_000 });

const settings = {
  connect: {
    secret: {
      current: 1,
      versions: new Map([[1, new Secret('synthetic-connect-secret-0123456789')]]),
    },
  },
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
} as unknown as ModuleSettings;
const mail: Parameters<typeof workerModuleJobs>[0] = {
  portalOrigin: 'http://portal.localhost',
  sender: { send: () => Promise.resolve({ sent: true }) },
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
/** As a giving site writes a day: DD/MM/YYYY. */
const uk = (days: number) => on(days).split('-').reverse().join('/');

let t: ProgrammeApi;
let fundraiser: Member & { readonly membershipId: string };
let claimer: Member;

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  member: Member = fundraiser,
) =>
  t.send(
    member,
    method,
    `/console${path}`,
    body,
    'console',
    member === claimer || path === '/payment-sources' ? new Date() : null,
  );

const asWorker = <T>(work: Parameters<typeof withTenant<unknown, T>>[2]) =>
  withTenant(worker, trustedTenantId(t.tenantA.id), work);
const aFund = () =>
  asMigratorIn(t.tenantA.id, (client) =>
    insertRow(client, 'funds.fund', fundRow(t.tenantA, fundraiser.membershipId)),
  );
const aDonor = async (since = 300): Promise<string> => {
  const id = await asMigratorIn(t.tenantA.id, (client) =>
    addPerson(client, t.tenantA, {
      given_name: 'Robin',
      family_name: 'Synthetic',
      email: `${randomUUID()}@example.test`,
    }),
  );
  await answer(
    call('POST', '/gift-aid-declarations', {
      donorId: id,
      way: 'paper',
      givenOn: on(since),
      giftId: null,
      fromOn: on(since),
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
  return id;
};
const give = (change: Partial<GiftInput>) =>
  answer<Gift>(
    call('POST', '/gifts', {
      donorId: null,
      receivedOn: on(20),
      amountMinor: 1000,
      currency: 'GBP',
      methodKey: 'transfer',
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
      another: true,
      ...change,
    } satisfies GiftInput),
    201,
  );
const gift = (id: string) => answer<Gift>(call('GET', `/gifts/${id}`));

/** Reads a file as the page does, with the columns it guesses, and takes it in. */
const take = async (
  platform: FilePlatform,
  lines: readonly string[],
  claimsGiftAid = true,
): Promise<{ passed: number; unread: number }> => {
  const file = readCsvRows(lines.join('\n'));
  const first = file[0]?.cells ?? [];
  const { rows, passed, unread } = readPaymentRows(file, guessPaymentColumns(first, platform), {
    platform,
    claimsGiftAid,
    giftAidReport: isGiftAidReport(platform, first),
    headings: true,
    currency: 'GBP',
    digits: 2,
    today: on(0),
  });
  await answer<PaymentFileTaken>(
    call('POST', '/payment-files', {
      fileName: 'report.csv',
      platform,
      currency: 'GBP',
      methodKey: 'platform',
      campaignId: null,
      fundId: null,
      claimsGiftAid,
      receipts: false,
      rows: rowsToTake(rows, null),
    }),
    201,
  );
  return { passed, unread: unread.length };
};
const payments = async (): Promise<PaymentRow[]> => {
  const found: PaymentRow[] = [];
  for (let page = 1; ; page += 1) {
    const { payments: some, total: all } = await answer<PaymentList>(
      call('GET', `/gift-payments?show=all&page=${String(page)}`),
    );
    found.push(...some);
    if (some.length === 0 || found.length >= all) return found;
  }
};
const paymentOf = async (
  reference: string,
  kinds: readonly string[] = ['payment'],
): Promise<PaymentRow> => {
  const found = (await payments()).find(
    (row) => row.reference.split('/')[0] === reference && kinds.includes(row.kind),
  );
  if (found === undefined) throw new Error(`No ${kinds.join(' or ')} ${reference}.`);
  return found;
};
const record = async (reference: string, fundId: string | null, donorId: string | null = null) => {
  const { id } = await paymentOf(reference, ['payment', 'dispute_won']);
  await answer(
    call('POST', '/gift-payments/record', {
      payments: [
        { paymentId: id, donorId, newDonor: null, promiseId: null, campaignId: null, fundId },
      ],
    }),
  );
  return gift((await paymentOf(reference, ['payment', 'dispute_won'])).gift?.id ?? '');
};
const BACK = ['refund', 'dispute', 'failure'];
const giveBack = async (reference: string) =>
  answer(
    call('POST', '/gift-payments/give-back', {
      paymentIds: [(await paymentOf(reference, BACK)).id],
    }),
  );

const signed = (line: { amountMinor: number; out: boolean }) =>
  line.out ? -line.amountMinor : line.amountMinor;
const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

/** What a fund had, by the figures Fund Accounting shows and by what the accounts package is sent. */
const both = async (fundId: string) => {
  const income = (await asWorker((trx) => fundIncome(trx))).filter((row) => row.fundId === fundId);
  const lines = (await asWorker((trx) => moneyIn(trx, '0001-01-01'))).flatMap((sum) =>
    sum.lines.filter((line) => line.fundId === fundId),
  );
  const fund = (kind: string) =>
    total(
      income
        .filter((row) => row.kind === kind)
        .map((row) => (row.state === 'received' ? row.amountMinor : -row.amountMinor)),
    );
  return {
    fund: { gifts: fund('gift'), giftAid: fund('gift_aid') },
    accounts: {
      gifts: total(lines.filter(({ kind }) => kind !== 'gift_aid').map(signed)),
      giftAid: total(lines.filter(({ kind }) => kind === 'gift_aid').map(signed)),
    },
  };
};
/** Every sum at the bank, on the days a scenario used, each made up of exactly its lines. */
const bank = async (...days: string[]) => {
  const sums = (await asWorker((trx) => moneyIn(trx, '0001-01-01'))).filter(({ arrivedOn }) =>
    days.includes(arrivedOn),
  );
  for (const sum of sums) expect(total(sum.lines.map(signed))).toBe(sum.netMinor);
  return sums;
};
const nets = async (...days: string[]) =>
  (await bank(...days)).map(({ netMinor }) => netMinor).toSorted((a, b) => a - b);

const start = () => answer<Claim>(call('POST', '/gift-aid-claims', { toOn: on(0) }, claimer), 201);
const claimAll = async (): Promise<Claim> => {
  const claim = await start();
  await answer(
    call(
      'POST',
      `/gift-aid-claims/${claim.id}/sent`,
      { sentOn: on(0), hmrcReference: null, note: '' },
      claimer,
    ),
  );
  return answer<Claim>(
    call(
      'POST',
      `/gift-aid-claims/${claim.id}/settled`,
      { settledOn: on(0), receivedMinor: claim.taxMinor, note: '' },
      claimer,
    ),
  );
};

beforeAll(async () => {
  t = await startProgrammeApi('41597', mail, undefined, () => ({ settings }));
  const actor = await addActor(t.tenantA, ['fundraiser']);
  fundraiser = { ...actor, membershipId: actor.id, app: 'console' };
  const second = await addActor(t.tenantA, ['gift_aid_claimer']);
  claimer = { ...second, membershipId: second.id, app: 'console' };
  await switchModule(t.tenantA, 'fundraising');
  await switchModule(t.tenantA, 'funds');
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await t.close();
});

const JG_PAYMENTS =
  'Donation Ref,Donation Date,Donation Amount,Net Donation Amount,Net Donation Amount Paid,Net Total Charges By JustGiving,Payment Type,Donor FirstName,Donor LastName,Donor E-mail,Donation Payment Reference,Donation Payment Reference Date';
const JG_AID =
  'Donation Ref,Donation Date,Donation Amount,Donation Payment Reference,Gross Gift Aid Payable,Net Total Charges By JustGiving,Net Gift Aid Amount Paid,Gift Aid Payment Reference,Gift Aid Payment Reference Date';

describe('JustGiving, where the site claims the Gift Aid', () => {
  it('pays a gift and its Gift Aid in two payouts, each to the penny', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `JA1,${uk(60)},20.00,19.40,19.40,0.60,Visa,Ada,Morgan,,JGP1,${uk(55)}`,
      `JA2,${uk(59)},33.33,32.33,32.33,1.00,Visa,Bo,Ali,,JGP1,${uk(55)}`,
    ]);
    await take('justgiving', [
      JG_AID,
      `JA1,${uk(60)},20.00,JGP1,5.00,0.25,4.75,JGA1,${uk(50)}`,
      `JA2,${uk(59)},33.33,JGP1,8.33,0.42,7.91,JGA1,${uk(50)}`,
    ]);
    const donor = await aDonor();
    const made = await record('JA1', fund, donor);
    await record('JA2', fund);
    expect(await nets(on(55), on(50))).toEqual([475 + 791, 1940 + 3233]);
    expect(await both(fund)).toEqual({
      fund: { gifts: 5333, giftAid: 1333 },
      accounts: { gifts: 5333, giftAid: 1333 },
    });
    // The donor has a declaration, and JustGiving has claimed already.
    expect(made.aid).toBe('barred');
  });

  it('takes a refunded gift and its Gift Aid out of later payouts, and the fund ends at nothing', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `JB1,${uk(90)},20.00,19.40,19.40,0.60,Visa,Ada,Morgan,,JGP2,${uk(85)}`,
    ]);
    await take('justgiving', [JG_AID, `JB1,${uk(90)},20.00,JGP2,5.00,0.25,4.75,JGA2,${uk(80)}`]);
    await record('JB1', fund);
    // JustGiving: a refund keeps the donation's reference, with a minus sign, and its fees go back.
    await take('justgiving', [
      JG_PAYMENTS,
      `JB1,${uk(90)},-20.00,-19.40,-19.40,-0.60,Visa,Ada,Morgan,,JGP3,${uk(40)}`,
      `JB2,${uk(44)},50.00,48.50,48.50,1.50,Visa,,,,JGP3,${uk(40)}`,
    ]);
    await take('justgiving', [
      JG_AID,
      `JB1,${uk(90)},-20.00,JGP2,-5.00,-0.25,-4.75,JGA3,${uk(35)}`,
      `JB2,${uk(44)},50.00,JGP3,12.50,0.63,11.87,JGA3,${uk(35)}`,
    ]);
    await giveBack('JB1');
    await record('JB2', null);
    expect(await nets(on(85), on(80), on(40), on(35))).toEqual([
      475,
      1187 - 475,
      1940,
      4850 - 1940,
    ]);
    expect(await both(fund)).toEqual({
      fund: { gifts: 0, giftAid: 0 },
      accounts: { gifts: 0, giftAid: 0 },
    });
  });

  it('says a refund went back when it left the bank, and not on the day of the gift', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `JC1,${uk(200)},40.00,38.80,38.80,1.20,Visa,Ada,Morgan,,JGP4,${uk(195)}`,
    ]);
    await record('JC1', fund);
    await take('justgiving', [
      JG_PAYMENTS,
      `JC1,${uk(200)},-40.00,-38.80,-38.80,-1.20,Visa,Ada,Morgan,,JGP5,${uk(30)}`,
      `JC2,${uk(34)},90.00,87.30,87.30,2.70,Visa,,,,JGP5,${uk(30)}`,
    ]);
    await giveBack('JC1');
    const back = (await asWorker((trx) => fundIncome(trx))).filter(
      (row) => row.fundId === fund && row.state === 'given_back',
    );
    expect(back).toMatchObject([{ amountMinor: 4000, on: on(30) }]);
  });

  it('keeps a gift off the charity’s own claim once a file says JustGiving claimed on it', async () => {
    const donor = await aDonor();
    // The payment report has no Gift Aid in it, so somebody took the tick off.
    await take(
      'justgiving',
      [JG_PAYMENTS, `JD1,${uk(70)},80.00,77.60,77.60,2.40,Visa,Ada,Morgan,,JGP6,${uk(65)}`],
      false,
    );
    const made = await record('JD1', null, donor);
    expect(made.aid).toBe('ready');
    await take('justgiving', [JG_AID, `JD1,${uk(70)},80.00,JGP6,20.00,1.00,19.00,JGA4,${uk(62)}`]);
    expect((await gift(made.id)).aid).toBe('barred');
  });

  it('adds up a payout that two files split between them', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `JE1,${uk(25)},10.00,9.70,9.70,0.30,Visa,,,,JGP7,${uk(21)}`,
      `JE2,${uk(25)},11.11,10.78,10.78,0.33,Visa,,,,JGP7,${uk(21)}`,
    ]);
    await record('JE1', fund);
    await take('justgiving', [
      JG_PAYMENTS,
      `JE3,${uk(24)},7.77,7.54,7.54,0.23,Visa,,,,JGP7,${uk(21)}`,
      `JE1,${uk(25)},10.00,9.70,9.70,0.30,Visa,,,,JGP7,${uk(21)}`,
    ]);
    await record('JE2', fund);
    await record('JE3', fund);
    expect(await nets(on(21))).toEqual([970 + 1078 + 754]);
    expect((await both(fund)).fund.gifts).toBe(2888);
  });

  it('gives back part of a gift, and part of the Gift Aid with it', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `JF1,${uk(100)},50.00,48.50,48.50,1.50,Visa,,,,JGP8,${uk(98)}`,
    ]);
    await take('justgiving', [JG_AID, `JF1,${uk(100)},50.00,JGP8,12.50,0.63,11.87,JGA5,${uk(97)}`]);
    await record('JF1', fund);
    await take('justgiving', [
      JG_PAYMENTS,
      `JF1,${uk(100)},-20.00,-19.40,-19.40,-0.60,Visa,,,,JGP9,${uk(96)}`,
      `JF2,${uk(97)},50.00,48.50,48.50,1.50,Visa,,,,JGP9,${uk(96)}`,
    ]);
    await take('justgiving', [
      JG_AID,
      `JF1,${uk(100)},-20.00,JGP8,-5.00,-0.25,-4.75,JGA6,${uk(94)}`,
      `JF2,${uk(97)},50.00,JGP9,12.50,0.63,11.87,JGA6,${uk(94)}`,
    ]);
    await giveBack('JF1');
    await record('JF2', null);
    expect(await nets(on(98), on(97), on(96), on(94))).toEqual([712, 1187, 2910, 4850]);
    expect(await both(fund)).toEqual({
      fund: { gifts: 3000, giftAid: 750 },
      accounts: { gifts: 3000, giftAid: 750 },
    });
  });
});

describe('JustGiving, two part refunds of one gift', () => {
  it('takes in both, though they are the same size', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `JH1,${uk(170)},50.00,48.50,48.50,1.50,Visa,,,,JGP11,${uk(168)}`,
    ]);
    await record('JH1', fund);
    for (const [index, day] of [160, 155].entries()) {
      const other = `JH${String(index + 2)}`;
      await take('justgiving', [
        JG_PAYMENTS,
        // The same reference and the donation's own day, as JustGiving writes every refund.
        `JH1,${uk(170)},-10.00,-9.70,-9.70,-0.30,Visa,,,,JGP1${String(index + 2)},${uk(day)}`,
        `${other},${uk(day + 2)},30.00,29.10,29.10,0.90,Visa,,,,JGP1${String(index + 2)},${uk(day)}`,
      ]);
      await record(other, null);
      const waiting = (await payments()).find(
        (row) => row.reference.startsWith('JH1/refund') && row.status === 'waiting',
      );
      expect(waiting).toBeDefined();
      await answer(call('POST', '/gift-payments/give-back', { paymentIds: [waiting?.id] }));
    }
    expect(await nets(on(168), on(160), on(155))).toEqual([1940, 1940, 4850]);
    expect((await both(fund)).fund.gifts).toBe(3000);
  });
});

const ENTHUSE =
  'Payment ID,Payment Date,Payment Transaction Type,Payment Category,Payment Currency,Payment Amount,Payout Net Amount,Gift Aid Amount,Gift Aid Status,Payout ID,Payout Paid On';

describe('Enthuse', () => {
  it('takes back a refund and a dispute, with the fee the dispute cost', async () => {
    const fund = await aFund();
    await take('enthuse', [
      ENTHUSE,
      `EA1,${uk(110)},Payment,Donation,GBP,20.00,19.40,5.00,Unclaimed,po_a,${uk(108)}`,
      `EA2,${uk(110)},Payment,Donation,GBP,30.00,29.10,7.50,Unclaimed,po_a,${uk(108)}`,
      `EA3,${uk(110)},Payment,Donation,GBP,40.00,38.80,10.00,Unclaimed,po_a,${uk(108)}`,
    ]);
    for (const reference of ['EA1', 'EA2', 'EA3']) await record(reference, fund);
    const { passed } = await take('enthuse', [
      ENTHUSE,
      `EA1,${uk(106)},Refund,Donation,GBP,-20.00,-20.00,,N/A,po_b,${uk(104)}`,
      `EA2,${uk(106)},Dispute,Donation,GBP,-30.00,-45.00,,N/A,po_b,${uk(104)}`,
      `EA3,${uk(106)},Refund,Donation,GBP,-40.00,-40.00,,N/A,po_b,${uk(104)}`,
      `EA4,${uk(105)},Payment,Donation,GBP,200.00,194.00,,N/A,po_b,${uk(104)}`,
    ]);
    expect(passed).toBe(0);
    for (const reference of ['EA1', 'EA2', 'EA3']) await giveBack(reference);
    await record('EA4', null);
    expect(await nets(on(108), on(104))).toEqual([8730, 19400 - 10500]);
    expect(await both(fund)).toEqual({
      fund: { gifts: 0, giftAid: 0 },
      accounts: { gifts: 0, giftAid: 0 },
    });
  });

  it('counts what a row took out of a payout, whatever the row is called', async () => {
    // Enthuse lists the type Unpaid and does not say what it does to a payout.
    // Where the row names one and an amount, that amount moved.
    await take('enthuse', [
      ENTHUSE,
      `EC1,${uk(116)},Unpaid,Donation,GBP,-40.00,-40.00,,N/A,po_f,${uk(114)}`,
      `EC2,${uk(115)},Payment,Donation,GBP,100.00,97.00,,N/A,po_f,${uk(114)}`,
    ]);
    await record('EC2', null);
    const sums = await asMigratorIn(t.tenantA.id, async (client) =>
      client.query<{ amount_minor: string }>(
        "SELECT amount_minor FROM fundraising.deposit WHERE external_id = 'po_f'",
      ),
    );
    expect(Number(sums.rows[0]?.amount_minor)).toBe(5700);
  });

  it('takes in a refund and its failure from one file, oldest first', async () => {
    await take('enthuse', [
      ENTHUSE,
      `ED1,${uk(150)},Payment,Donation,GBP,20.00,19.40,,N/A,po_g,${uk(148)}`,
    ]);
    await record('ED1', null);
    await take('enthuse', [
      ENTHUSE,
      `ED1,${uk(146)},Refund,Donation,GBP,-20.00,-20.00,,N/A,po_h,${uk(140)}`,
      `ED1,${uk(142)},Failed Refund,Donation,GBP,20.00,20.00,,N/A,po_h,${uk(140)}`,
      `ED2,${uk(142)},Payment,Donation,GBP,60.00,58.20,,N/A,po_h,${uk(140)}`,
    ]);
    // The payment itself was dealt with long ago.
    expect((await paymentOf('ED1', ['refund'])).back?.effect).toBe('take_out');
  });

  it('brings a gift back where the charity won the dispute', async () => {
    const fund = await aFund();
    await take('enthuse', [
      ENTHUSE,
      `EU1,${uk(250)},Payment,Donation,GBP,40.00,39.00,,N/A,po_u1,${uk(249)}`,
    ]);
    await record('EU1', fund);
    await take('enthuse', [
      ENTHUSE,
      `EU1,${uk(246)},Dispute,Donation,GBP,-40.00,-40.00,,N/A,po_u2,${uk(245)}`,
      `EU2,${uk(246)},Payment,Donation,GBP,50.00,48.50,,N/A,po_u2,${uk(245)}`,
    ]);
    await giveBack('EU1');
    await record('EU2', null);
    expect((await both(fund)).accounts.gifts).toBe(0);
    await take('enthuse', [
      ENTHUSE,
      `EU1,${uk(242)},Dispute,Donation,GBP,40.00,40.00,,N/A,po_u3,${uk(241)}`,
      `EU3,${uk(242)},Payment,Donation,GBP,50.00,48.50,,N/A,po_u3,${uk(241)}`,
      // What tells this file's signs apart from one that writes them all as sizes.
      `EU2,${uk(242)},Refund,Donation,GBP,-10.00,-10.00,,N/A,po_u3,${uk(241)}`,
    ]);
    const won = await paymentOf('EU1', ['dispute_won']);
    await answer(
      call('POST', '/gift-payments/record', {
        payments: [
          {
            paymentId: won.id,
            donorId: null,
            newDonor: null,
            promiseId: null,
            campaignId: null,
            fundId: fund,
          },
        ],
      }),
    );
    await record('EU3', null);
    await giveBack('EU2');
    expect(await nets(on(249), on(245), on(241))).toEqual([850, 3900, 7850]);
    expect((await both(fund)).fund.gifts).toBe(4000);
    expect((await both(fund)).accounts.gifts).toBe(4000);
  });

  it('brings a gift back where its refund failed', async () => {
    const fund = await aFund();
    await take('enthuse', [
      ENTHUSE,
      `EB1,${uk(130)},Payment,Donation,GBP,20.00,19.40,5.00,Unclaimed,po_c,${uk(128)}`,
    ]);
    await record('EB1', fund);
    await take('enthuse', [
      ENTHUSE,
      `EB1,${uk(126)},Refund,Donation,GBP,-20.00,-20.00,,N/A,po_d,${uk(124)}`,
      `EB2,${uk(126)},Payment,Donation,GBP,60.00,58.20,,N/A,po_d,${uk(124)}`,
    ]);
    await giveBack('EB1');
    await record('EB2', null);
    await take('enthuse', [
      ENTHUSE,
      `EB1,${uk(122)},Failed Refund,Donation,GBP,20.00,20.00,,N/A,po_e,${uk(120)}`,
    ]);
    const won = await paymentOf('EB1', ['dispute_won']);
    await answer(
      call('POST', '/gift-payments/record', {
        payments: [
          {
            paymentId: won.id,
            donorId: null,
            newDonor: null,
            promiseId: null,
            campaignId: null,
            fundId: fund,
          },
        ],
      }),
    );
    expect(await nets(on(128), on(124), on(120))).toEqual([1940, 2000, 3820]);
    expect((await both(fund)).fund.gifts).toBe(2000);
    expect((await both(fund)).accounts.gifts).toBe(2000);
  });
});

describe('a gift on a claim the charity sent', () => {
  /** What HMRC has paid on every claim, less what claims gave back. */
  const claimed = async () => {
    const { claims } = await answer<GiftAid>(call('GET', '/gift-aid', undefined, claimer));
    return total(claims.map(({ taxMinor }) => taxMinor));
  };

  it('gives its tax back on the next one, whole, in part and disputed', async () => {
    const donor = await aDonor();
    const fund = await aFund();
    const names = ['CA1', 'CA2', 'CA3', 'CA4'];
    const pounds = [100.01, 60.03, 45.55, 33.33];
    await take(
      'justgiving',
      [
        'Donation Ref,Donation Date,Donation Amount,Net Donation Amount Paid,Donation Payment Reference,Donation Payment Reference Date',
        ...names.map(
          (name, index) =>
            `${name},${uk(29)},${String(pounds[index])},${String(pounds[index])},JGC1,${uk(28)}`,
        ),
      ],
      false,
    );
    for (const name of names) await record(name, fund, donor);
    const before = await claimed();
    const first = await claimAll();
    const own = taxOn(first.donationsMinor, 20);
    expect(first).toMatchObject({ adjustmentMinor: 0, taxMinor: own });

    await take(
      'justgiving',
      [
        'Donation Ref,Donation Date,Transaction Type,Donation Amount,Net Donation Amount Paid,Donation Payment Reference,Donation Payment Reference Date',
        `CA1,${uk(18)},Refund,-100.01,-100.01,JGC2,${uk(17)}`,
        `CA2,${uk(18)},Refund,-20.01,-20.01,JGC2,${uk(17)}`,
        `CA3,${uk(18)},Dispute,-45.55,-45.55,JGC2,${uk(17)}`,
        `CA5,${uk(18)},Donation,400.00,400.00,JGC2,${uk(17)}`,
      ],
      false,
    );
    for (const name of ['CA1', 'CA2', 'CA3']) await giveBack(name);
    await record('CA5', fund, donor);
    const second = await claimAll();
    // The whole of each is given back, and what is left of one is claimed on again.
    expect(second).toMatchObject({
      donationsMinor: 4002 + 40000,
      adjustmentMinor: taxOn(10001 + 6003 + 4555, 20),
      taxMinor: taxOn(44002, 20) - taxOn(20559, 20),
    });
    // Two part refunds of one gift, a claim apart.
    await take(
      'justgiving',
      [
        'Donation Ref,Donation Date,Transaction Type,Donation Amount,Net Donation Amount Paid,Donation Payment Reference,Donation Payment Reference Date',
        `CA2,${uk(10)},Refund,-10.01,-10.01,JGC3,${uk(9)}`,
        `CA6,${uk(10)},Donation,70.07,70.07,JGC3,${uk(9)}`,
      ],
      false,
    );
    const again = (await payments()).find(
      (row) => row.reference.startsWith('CA2/refund') && row.status === 'waiting',
    );
    await answer(call('POST', '/gift-payments/give-back', { paymentIds: [again?.id] }));
    await record('CA6', fund, donor);
    await claimAll();
    const kept = 3333 + 40000 + 3001 + 7007;
    // Each claim rounds down once and each give-back once, so no more than a penny a claim apart.
    const hmrc = (await claimed()) - before - (own - taxOn(23892, 20));
    expect(Math.abs(hmrc - taxOn(kept, 20))).toBeLessThanOrEqual(3);
    const money = await both(fund);
    expect(money.fund.gifts).toBe(kept);
    expect(money.accounts.gifts).toBe(kept);
    expect(money.fund.giftAid).toBe(money.accounts.giftAid);
    expect(await nets(on(28), on(17), on(9))).toEqual(
      [7007 - 1001, 23892, 40000 - 10001 - 2001 - 4555].toSorted((a, b) => a - b),
    );
  });

  it('waits for a claim that is not sent yet, then gives back the part and the rest', async () => {
    const donor = await aDonor();
    const fund = await aFund();
    const plain =
      'Donation Ref,Donation Date,Transaction Type,Donation Amount,Net Donation Amount Paid,Donation Payment Reference,Donation Payment Reference Date';
    await take('justgiving', [plain, `CB1,${uk(27)},Donation,90.00,90.00,JGC4,${uk(26)}`], false);
    await record('CB1', fund, donor);
    const send = async (claim: Claim) => {
      await answer(
        call(
          'POST',
          `/gift-aid-claims/${claim.id}/sent`,
          { sentOn: on(0), hmrcReference: null, note: '' },
          claimer,
        ),
      );
      await answer(
        call(
          'POST',
          `/gift-aid-claims/${claim.id}/settled`,
          { settledOn: on(0), receivedMinor: claim.taxMinor, note: '' },
          claimer,
        ),
      );
    };
    const draft = await start();
    await take(
      'justgiving',
      [
        plain,
        `CB1,${uk(24)},Refund,-30.00,-30.00,JGC5,${uk(23)}`,
        `CB2,${uk(24)},Donation,200.00,200.00,JGC5,${uk(23)}`,
      ],
      false,
    );
    await record('CB2', fund, donor);
    const refund = await paymentOf('CB1', ['refund']);
    expect(refund.back?.effect).toBe('on_draft');
    await answer(call('POST', '/gift-payments/give-back', { paymentIds: [refund.id] }), 409);
    await send(draft);
    await giveBack('CB1');
    const second = await start();
    expect(second).toMatchObject({
      donationsMinor: 6000 + 20000,
      adjustmentMinor: 2250,
      taxMinor: 6500 - 2250,
    });
    await send(second);
    await take(
      'justgiving',
      [
        plain,
        `CB1,${uk(14)},Refund,-60.00,-60.00,JGC6,${uk(13)}`,
        `CB3,${uk(14)},Donation,100.00,100.00,JGC6,${uk(13)}`,
      ],
      false,
    );
    const rest = (await payments()).find(
      (row) => row.reference.startsWith('CB1/refund') && row.status === 'waiting',
    );
    await answer(call('POST', '/gift-payments/give-back', { paymentIds: [rest?.id] }));
    await record('CB3', fund, donor);
    const third = await start();
    expect(third).toMatchObject({ donationsMinor: 10000, adjustmentMinor: 1500, taxMinor: 1000 });
    await send(third);
    expect(await both(fund)).toEqual({
      fund: { gifts: 30000, giftAid: 7500 },
      accounts: { gifts: 30000, giftAid: 7500 },
    });
  });

  it('says so where JustGiving turns out to have claimed on it too', async () => {
    const donor = await aDonor();
    await take(
      'justgiving',
      [JG_PAYMENTS, `CD1,${uk(12)},80.00,77.60,77.60,2.40,Visa,Ada,Morgan,,JGC7,${uk(11)}`],
      false,
    );
    await record('CD1', null, donor);
    await claimAll();
    await take('justgiving', [JG_AID, `CD1,${uk(12)},80.00,JGC7,20.00,1.00,19.00,JGC8,${uk(8)}`]);
    // HMRC pays on a gift once. JustGiving has had it, so the charity's own claim goes back.
    const { ready } = await answer<GiftAid>(call('GET', '/gift-aid', undefined, claimer));
    expect(ready.adjustmentMinor).toBe(2000);
  });

  it('comes off a claim still being made up before a file can say the site claimed on it', async () => {
    const donor = await aDonor();
    await take(
      'justgiving',
      [JG_PAYMENTS, `CG1,${uk(12)},80.00,77.60,77.60,2.40,Visa,Ada,Morgan,,JGC9,${uk(11)}`],
      false,
    );
    const made = await record('CG1', null, donor);
    const claim = await start();
    const aid = [JG_AID, `CG1,${uk(12)},80.00,JGC9,20.00,1.00,19.00,JGC10,${uk(8)}`];
    await expect(take('justgiving', aid)).rejects.toThrow('claim you are making up: CG1.');
    const sent = () =>
      answer<Claim>(
        call(
          'POST',
          `/gift-aid-claims/${claim.id}/sent`,
          { sentOn: on(0), hmrcReference: null, note: '' },
          claimer,
        ),
      );
    await sent();
    await take('justgiving', aid);
    expect(await gift(made.id)).toMatchObject({ aid: 'claimed', giftAidBar: 'platform' });
    // It never went to HMRC after all, so it leaves the claim and stays off every other.
    await answer(call('POST', `/gift-aid-claims/${claim.id}/step-back`, undefined, claimer));
    expect(await gift(made.id)).toMatchObject({ aid: 'barred', claim: null });
    const gone = await call('DELETE', `/gift-aid-claims/${claim.id}`, undefined, claimer);
    expect(gone.statusCode).toBe(204);
  });

  it('gives its tax back where it was recorded by hand and turns out to be one the site claimed on', async () => {
    const donor = await aDonor();
    const fund = await aFund();
    await give({ donorId: donor, amountMinor: 100_000, receivedOn: on(13) });
    const made = await give({
      donorId: donor,
      amountMinor: 6400,
      receivedOn: on(13),
      fundId: fund,
    });
    await claimAll();
    await take('justgiving', [
      JG_PAYMENTS,
      `CH1,${uk(13)},64.00,62.08,62.08,1.92,Visa,Ada,Morgan,,JGC11,${uk(6)}`,
    ]);
    const { id } = await paymentOf('CH1');
    // The refusal says to take the gift out and record the payment in its place.
    await answer(call('POST', `/gift-payments/${id}/match`, { giftId: made.id }), 409);
    await answer(call('POST', `/gifts/${made.id}/void`, { reason: 'mistake' }));
    expect((await record('CH1', fund, donor)).aid).toBe('barred');
    const { ready } = await answer<GiftAid>(call('GET', '/gift-aid', undefined, claimer));
    expect(ready).toMatchObject({ gifts: 0, adjustmentMinor: 1600 });
    expect((await both(fund)).accounts.gifts).toBe(6400);
    expect((await both(fund)).fund.gifts).toBe(6400);
  });

  it('adds the rest of a payout that an earlier file had only part of', async () => {
    const fund = await aFund();
    const first = `CP1,${uk(177)},30.00,29.10,29.10,0.90,Visa,Ada,Morgan,,JGP76,${uk(176)}`;
    await take('justgiving', [JG_PAYMENTS, first]);
    await record('CP1', fund);
    expect(await nets(on(176))).toEqual([2910]);
    await take('justgiving', [
      JG_PAYMENTS,
      first,
      `CP2,${uk(177)},20.00,19.40,19.40,0.60,Visa,Ada,Morgan,,JGP76,${uk(176)}`,
    ]);
    // The accounts are told nothing about it until all of it is decided, and then once.
    expect(await nets(on(176))).toEqual([]);
    await record('CP2', fund);
    expect(await nets(on(176))).toEqual([4850]);
    expect(await both(fund)).toEqual({
      fund: { gifts: 5000, giftAid: 0 },
      accounts: { gifts: 5000, giftAid: 0 },
    });
  });

  it('takes the same files again without counting anything twice', async () => {
    const fund = await aFund();
    const first = [JG_PAYMENTS, `CI1,${uk(76)},30.00,29.10,29.10,0.90,Visa,,,,JGC12,${uk(75)}`];
    const second = [
      JG_PAYMENTS,
      `CI1,${uk(76)},-10.00,-9.70,-9.70,-0.30,Visa,,,,JGC13,${uk(74)}`,
      `CI2,${uk(75)},40.00,38.80,38.80,1.20,Visa,,,,JGC13,${uk(74)}`,
    ];
    const aid = [
      JG_AID,
      `CI1,${uk(76)},30.00,JGC12,7.50,0.38,7.12,JGC14,${uk(73)}`,
      `CI1,${uk(76)},-10.00,JGC12,-2.50,-0.13,-2.37,JGC14,${uk(73)}`,
    ];
    await take('justgiving', first);
    await record('CI1', fund);
    await take('justgiving', second);
    await take('justgiving', aid);
    for (const file of [first, second, aid]) {
      await expect(take('justgiving', file)).rejects.toThrow('409');
    }
    await giveBack('CI1');
    await record('CI2', null);
    await expect(take('justgiving', second)).rejects.toThrow('409');
    expect(await nets(on(75), on(74), on(73))).toEqual([475, 2910, 2910]);
    expect(await both(fund)).toEqual({
      fund: { gifts: 2000, giftAid: 500 },
      accounts: { gifts: 2000, giftAid: 500 },
    });
  });

  it.each([
    [11, 520],
    [29, 580],
    [47, 640],
  ])(
    'agrees with a tally kept apart, over months of gifts and refunds in any order (%i)',
    { timeout: 300_000 },
    async (seed, base) => {
      // The same numbers every time, so that a failure can be looked into.
      let state = seed;
      const random = () => {
        state = (state * 16_807) % 2_147_483_647;
        return state / 2_147_483_647;
      };
      const pounds = (minor: number) => (minor / 100).toFixed(2);
      const donor = await aDonor(900);
      const fund = await aFund();
      // Whatever other tests left to claim or give back goes first.
      await give({ donorId: donor, amountMinor: 1_000_000 });
      await claimAll();

      interface Tally {
        readonly ref: string;
        readonly day: number;
        left: number;
        /** What the charity's own claims have on it now. */
        claimed: number;
        site: boolean;
        aid: number;
      }
      const gifts: Tally[] = [];
      let owed = 0;
      let hmrc = 0;
      for (let round = 0; round < 10; round += 1) {
        const day = base - round * 5;
        const payout = `S${String(seed)}P${String(round)}`;
        const ticked = random() < 0.4;
        const rows: string[] = [];
        let bankNet = 0;
        const put = (tally: Tally, minor: number) => {
          const fee = Math.sign(minor) * Math.round(Math.abs(minor) * 0.03);
          bankNet += minor - fee;
          rows.push(
            `${tally.ref},${uk(tally.day)},${pounds(minor)},${pounds(minor - fee)},${pounds(minor - fee)},${pounds(fee)},Visa,,,,${payout},${uk(day)}`,
          );
        };
        const backs: { tally: Tally; minor: number }[] = [];
        for (const tally of gifts) {
          if (tally.left === 0 || random() > 0.35) continue;
          const minor =
            random() < 0.4 ? tally.left : 1 + Math.floor(random() * (tally.left - 1 || 1));
          backs.push({ tally, minor });
          put(tally, -minor);
        }
        const fresh = Array.from({ length: 3 }, (_, index): Tally => ({
          ref: `S${String(seed)}R${String(round)}G${String(index)}`,
          day: day + 2,
          left: 101 + Math.floor(random() * 9_000),
          claimed: 0,
          site: ticked,
          aid: 0,
        }));
        for (const tally of fresh) put(tally, tally.left);
        await take('justgiving', [JG_PAYMENTS, ...rows], ticked);
        for (const tally of fresh) await record(tally.ref, fund, donor);
        gifts.push(...fresh);
        for (const { tally, minor } of backs) {
          const waiting = (await payments()).find(
            (row) => row.reference.startsWith(`${tally.ref}/refund`) && row.status === 'waiting',
          );
          await answer(call('POST', '/gift-payments/give-back', { paymentIds: [waiting?.id] }));
          tally.left -= minor;
          // The whole of what was claimed goes back, and what is left is claimed on afresh.
          owed += tally.claimed;
          tally.claimed = 0;
        }
        expect((await bank(on(day))).map(({ netMinor }) => netMinor)).toEqual([bankNet]);

        // The site's own Gift Aid: on this round's gifts, and back on those refunded.
        const aidRows: string[] = [];
        let aidNet = 0;
        const putAid = (tally: Tally, donation: number, aid: number) => {
          const fee = Math.sign(aid) * Math.round(Math.abs(aid) * 0.05);
          aidNet += aid - fee;
          tally.aid += aid;
          aidRows.push(
            `${tally.ref},${uk(tally.day)},${pounds(donation)},${payout},${pounds(aid)},${pounds(fee)},${pounds(aid - fee)},${payout}A,${uk(day - 1)}`,
          );
        };
        for (const { tally } of backs) {
          const due = Math.round(tally.left / 4) - tally.aid;
          if (tally.aid > 0 && due < 0) putAid(tally, due * 4, due);
        }
        for (const tally of gifts) {
          // Some turn out to have been claimed on by the site long after they came in.
          if (tally.aid > 0 || tally.left < 4 || random() > (tally.site ? 0.7 : 0.15)) continue;
          if (backs.some((back) => back.tally === tally)) continue;
          putAid(tally, tally.left, Math.round(tally.left / 4));
          if (!tally.site) {
            tally.site = true;
            owed += tally.claimed;
            tally.claimed = 0;
          }
        }
        if (aidRows.length > 0) {
          await take('justgiving', [JG_AID, ...aidRows]);
          expect((await bank(on(day - 1))).map(({ netMinor }) => netMinor)).toEqual([aidNet]);
        }

        if (round % 3 === 2) {
          // Something to set what goes back against, for another fund.
          await give({ donorId: donor, amountMinor: 1_000_000 });
          const ready = gifts.filter((tally) => !tally.site && tally.claimed === 0);
          const donations = 1_000_000 + total(ready.map(({ left }) => left));
          const claim = await claimAll();
          expect(claim).toMatchObject({
            donationsMinor: donations,
            adjustmentMinor: Math.floor(owed / 4),
            taxMinor: Math.floor(donations / 4) - Math.floor(owed / 4),
          });
          hmrc += claim.taxMinor - 250_000;
          for (const tally of ready) tally.claimed = tally.left;
          owed = 0;
        }
        const money = await both(fund);
        const left = total(gifts.map((tally) => tally.left));
        expect([money.fund.gifts, money.accounts.gifts]).toEqual([left, left]);
        expect(money.fund.giftAid).toBe(money.accounts.giftAid);
        // Each claim rounds, and is shared between two funds, so by no more than a few pence.
        const aid = total(gifts.map((tally) => tally.aid)) + hmrc;
        expect(Math.abs(money.fund.giftAid - aid)).toBeLessThanOrEqual(round + 1);
      }
    },
  );

  it('is claimed on again after a dispute that was won, once', async () => {
    const donor = await aDonor();
    // The odd pence the cases above left go on a claim of their own, or this fund may get one.
    await give({ donorId: donor, amountMinor: 1_000_000 });
    await claimAll();
    const fund = await aFund();
    const made = await give({ donorId: donor, amountMinor: 8000, fundId: fund });
    await claimAll();
    await answer(
      call('POST', `/gifts/${made.id}/void`, { reason: 'refunded', givenBackOn: on(3) }),
    );
    await give({ donorId: donor, amountMinor: 8000, fundId: fund, receivedOn: on(1) });
    const next = await claimAll();
    expect(next).toMatchObject({
      adjustmentMinor: 2000,
      taxMinor: taxOn(next.donationsMinor, 20) - 2000,
    });
    expect(await both(fund)).toEqual({
      fund: { gifts: 8000, giftAid: 2000 },
      accounts: { gifts: 8000, giftAid: 2000 },
    });
  });
});

/** One GoCardless account, answering with the types in its own published library. */
class GoCardlessStandIn {
  payments = new Map<string, Record<string, unknown>>();
  refunds = new Map<string, Record<string, unknown>>();
  payouts: Record<string, unknown>[] = [];
  items = new Map<string, { type: string; amount: string; links: object }[]>();
  events: {
    id: string;
    action: string;
    created_at: string;
    resource_type: string;
    links: object;
  }[] = [];
  private open: { type: string; amount: string; links: object }[] = [];

  event(type: string, action: string, days: number, links: object) {
    this.events.push({
      id: `EV${String(this.events.length + 1).padStart(4, '0')}`,
      action,
      created_at: ago(days).toISOString(),
      resource_type: type,
      links,
    });
  }

  pay(id: string, days: number, amount: number, fee: string) {
    this.payments.set(id, {
      id,
      amount,
      charge_date: on(days),
      currency: 'GBP',
      description: 'Monthly gift',
      status: 'paid_out',
      links: { mandate: 'MD1' },
    });
    this.event('payments', 'confirmed', days, { payment: id });
    this.open.push(
      { type: 'payment_paid_out', amount: `${String(amount)}.0`, links: { payment: id } },
      { type: 'gocardless_fee', amount: `-${fee}`, links: { payment: id } },
    );
  }

  refund(id: string, payment: string, days: number, amount: number, status = 'paid') {
    this.refunds.set(id, {
      id,
      amount,
      created_at: ago(days).toISOString(),
      currency: 'GBP',
      status,
      links: { payment, mandate: 'MD1' },
    });
    this.event('refunds', 'created', days, { refund: id });
    if (status === 'cancelled') {
      this.event('refunds', 'cancelled', days - 0.5, { refund: id });
      return;
    }
    this.event('refunds', 'paid', days - 0.1, { refund: id });
    // Its bank sent it back to GoCardless, which has yet to give it to the charity.
    if (status === 'bounced') this.event('refunds', 'failed', days - 0.2, { refund: id });
    this.open.push({
      type: 'payment_refunded',
      amount: `-${String(amount)}.0`,
      links: { payment, refund: id, mandate: 'MD1' },
    });
  }

  /** The donor's bank would not take it, so GoCardless puts it back in the next payout. */
  returned(id: string, days: number) {
    const refund = this.refunds.get(id);
    if (refund === undefined) throw new Error(`No refund ${id}.`);
    refund['status'] = 'funds_returned';
    const links = refund['links'] as object;
    this.event('refunds', 'failed', days + 0.1, { ...links, refund: id });
    this.event('refunds', 'funds_returned', days, { ...links, refund: id });
    this.open.push({
      type: 'refund_funds_returned',
      amount: `${String(refund['amount'])}.0`,
      links: { ...links, refund: id },
    });
  }

  /** A payout with nothing in it but refunds. It is in no list, and only their events name it. */
  payOutRefunds(id: string, days: number): void {
    const items = this.open;
    this.payOut(id, days);
    Object.assign(this.payouts.at(-1) ?? {}, { arrival_date: null, reference: 'UNPAID' });
    for (const { links } of items) {
      const { refund } = links as { refund?: string };
      if (refund !== undefined) {
        this.event('refunds', 'refund_settled', days + 0.5, { refund, payout: id });
      }
    }
  }

  payOut(id: string, days: number): number {
    const amount = Math.round(total(this.open.map((item) => Number(item.amount))));
    this.items.set(id, this.open);
    this.open = [];
    this.payouts.push({
      id,
      amount,
      arrival_date: on(days),
      created_at: ago(days + 1).toISOString(),
      currency: 'GBP',
      reference: `REF-${id}`,
      status: 'paid',
    });
    return amount;
  }

  readonly fetch: typeof fetch = (input) => {
    const url = new URL(input as string);
    expect(url.host).toBe('api.gocardless.com');
    const [, list, id] = url.pathname.split('/');
    const query = url.searchParams;
    const reply = (body: unknown) => Promise.resolve(Response.json(body));
    const gone = () => Promise.resolve(new Response('', { status: 404 }));
    const from = query.get('created_at[gte]') ?? '';
    const to = query.get('created_at[lt]') ?? '9';
    switch (list) {
      case 'mandates':
        return reply({ mandates: { id, links: { customer: 'CU1' } } });
      case 'customers':
        return reply({
          customers: { id, given_name: 'Ada', family_name: 'Morgan', email: 'ada@example.test' },
        });
      case 'payments':
        return reply({ payments: this.payments.get(id ?? '') });
      case 'refunds':
        return reply({ refunds: this.refunds.get(id ?? '') });
      case 'payout_items':
        return reply({ payout_items: this.items.get(query.get('payout') ?? '') });
      case 'payouts':
        if (id !== undefined)
          return reply({ payouts: this.payouts.find((each) => each['id'] === id) });
        return reply({
          payouts: this.payouts.filter((each) => each['arrival_date'] !== null),
        });
      case 'events':
        return reply({
          events: this.events
            .filter(
              (each) =>
                each.resource_type === query.get('resource_type') &&
                each.created_at >= from &&
                each.created_at < to,
            )
            .toReversed(),
          linked: { payments: [...this.payments.values()] },
        });
      default:
        return gone();
    }
  };
}

describe('GoCardless refunds', () => {
  const account = new GoCardlessStandIn();
  let source: PaymentSource;
  let fund: string;

  beforeEach(() => {
    vi.stubGlobal('fetch', account.fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const read = async () => {
    await asMigratorIn(t.tenantA.id, (client) =>
      client.query(
        'UPDATE fundraising.payment_source SET read_to = NULL, checked_at = NULL WHERE id = $1',
        [source.id],
      ),
    );
    for (let turn = 0; turn < 8; turn += 1) {
      await asWorker((trx) =>
        Promise.resolve(
          workerModuleJobs(mail, { jobs: t.jobs, settings })
            .find(({ queue }) => queue.name === 'fundraising.payment_read')
            ?.handler(trx, {
              id: randomUUID(),
              data: { sourceId: source.id, tries: 0 },
              context: { sender: t.jobs, requestId: randomUUID(), causingUserId: null },
            }),
        ),
      );
    }
  };

  it('come out of the payout they were in, whole and in part, with the fees to the penny', async () => {
    fund = await aFund();
    source = await answer<PaymentSource>(
      call('POST', '/payment-sources', {
        kind: 'gocardless',
        name: 'Friends by Direct Debit',
        methodKey: 'direct_debit',
        campaignId: null,
        fundId: null,
        recordsKnown: false,
        receipts: false,
        accountName: null,
        secret: ['live', 'syntheticToken0123456789'].join('_'),
        practice: false,
        startOn: on(48),
      }),
      201,
    );
    account.pay('PM1', 46, 2000, '40.4');
    account.pay('PM2', 46, 3500, '55.4');
    account.pay('PM3', 46, 1234, '32.3');
    const first = account.payOut('PO1', 43);
    await read();
    for (const id of ['PM1', 'PM2', 'PM3']) await record(id, fund);
    account.refund('RF1', 'PM1', 42, 2000);
    account.refund('RF2', 'PM2', 42, 1001);
    account.pay('PM4', 41, 9000, '110.0');
    const second = account.payOut('PO2', 39);
    await read();
    await giveBack('RF1');
    await giveBack('RF2');
    await record('PM4', null);
    expect([first, second]).toEqual([6606, 5889]);
    expect(await nets(on(43), on(39))).toEqual([5889, 6606]);
    const money = await both(fund);
    expect(money.fund.gifts).toBe(3500 - 1001 + 1234);
    expect(money.accounts.gifts).toBe(3500 - 1001 + 1234);
    expect((await bank(on(39)))[0]?.lines.filter(({ kind }) => kind === 'other')).toEqual([]);
  });

  it('are money back with the charity where the donor’s bank would not take them', async () => {
    account.returned('RF1', 14);
    account.pay('PM5', 14, 5000, '70.0');
    const net = account.payOut('PO3', 12);
    await read();
    await record('PM5', null);
    const waiting = (await payments()).filter(
      (row) =>
        row.platform === 'gocardless' && row.kind === 'dispute_won' && row.status === 'waiting',
    );
    expect(waiting).toMatchObject([{ amountMinor: 2000 }]);
    // The accounts have the payout once somebody has said whose the money was.
    expect(await nets(on(12))).toEqual([]);
    await record('RF1:returned', fund);
    expect(await nets(on(12))).toEqual([net]);
    expect((await bank(on(12)))[0]?.lines.filter(({ kind }) => kind === 'other')).toEqual([]);
  });

  it('went back even where they bounced, until GoCardless returns the money', async () => {
    account.refund('RF4', 'PM5', 11, 1000, 'bounced');
    await read();
    expect(await paymentOf('RF4', ['refund'])).toMatchObject({
      status: 'waiting',
      amountMinor: -1000,
    });
    await giveBack('RF4');
  });

  it('are placed in a payout that has nothing else in it', async () => {
    account.payOutRefunds('PO4', 10);
    await read();
    expect((await paymentOf('RF4', ['refund'])).payout).not.toBeNull();
    await bank(on(10), on(11));
  });

  it('never happened where they were cancelled before they went', async () => {
    account.refund('RF3', 'PM3', 8, 1234, 'cancelled');
    await read();
    const found = (await payments()).filter((row) => row.reference === 'RF3');
    expect(found.filter(({ status }) => status === 'waiting')).toEqual([]);
  });
});

describe('a fund whose gifts add to its capital from a day (#993)', () => {
  /** The gifts and the Gift Aid in a fund, each as a total and how much of it is capital. */
  const splitOf = async (fundId: string, giftsToCapital: boolean, changedOn: string) => {
    const rules = { keepsCapital: true, giftsToCapital, giftsToCapitalChangedOn: [changedOn] };
    const rows = (await asWorker((trx) => fundIncome(trx))).filter((row) => row.fundId === fundId);
    const of = (kind: string) => {
      const some = rows.filter((row) => row.kind === kind).map((row) => incomeMovement(row, rules));
      return {
        all: total(some.map(({ totalMinor }) => totalMinor)),
        capital: total(some.map(({ capitalMinor }) => capitalMinor)),
      };
    };
    return { gifts: of('gift'), aid: of('gift_aid') };
  };

  it('keeps the Gift Aid a giving site paid, and what was kept of a gift, with that gift', async () => {
    const fund = await aFund();
    await take('justgiving', [
      JG_PAYMENTS,
      `ZF1,${uk(100)},50.00,48.50,48.50,1.50,Visa,,,,ZGP8,${uk(98)}`,
    ]);
    await take('justgiving', [JG_AID, `ZF1,${uk(100)},50.00,ZGP8,12.50,0.63,11.87,ZGA5,${uk(96)}`]);
    await record('ZF1', fund);
    // The gift reached the bank the day before the change, and its Gift Aid the day after.
    expect(await splitOf(fund, true, on(97))).toEqual({
      gifts: { all: 5000, capital: 0 },
      aid: { all: 1250, capital: 0 },
    });
    await take('justgiving', [
      JG_PAYMENTS,
      `ZF1,${uk(100)},-20.00,-19.40,-19.40,-0.60,Visa,,,,ZGP9,${uk(95)}`,
      `ZF2,${uk(97)},40.00,38.80,38.80,1.20,Visa,,,,ZGP9,${uk(95)}`,
    ]);
    await take('justgiving', [
      JG_AID,
      `ZF1,${uk(100)},-20.00,ZGP8,-5.00,-0.25,-4.75,ZGA6,${uk(94)}`,
      `ZF2,${uk(97)},40.00,ZGP9,10.00,0.50,9.50,ZGA6,${uk(94)}`,
    ]);
    await giveBack('ZF1');
    await record('ZF2', fund);
    // £30.00 of the first is kept, with £7.50. The second is £40.00, with £10.00.
    expect(await splitOf(fund, true, on(97))).toEqual({
      gifts: { all: 7000, capital: 4000 },
      aid: { all: 1750, capital: 1000 },
    });
    expect(await splitOf(fund, false, on(97))).toEqual({
      gifts: { all: 7000, capital: 3000 },
      aid: { all: 1750, capital: 750 },
    });
  });

  it('shares a claim between gifts from both sides of the day, and takes tax back the same way', async () => {
    const donor = await aDonor();
    const fund = await aFund();
    const head =
      'Donation Ref,Donation Date,Transaction Type,Donation Amount,Net Donation Amount Paid,Donation Payment Reference,Donation Payment Reference Date';
    const row = (ref: string, day: number, type: string, sum: string, payout: string) =>
      `${ref},${uk(day + 1)},${type},${sum},${sum},${payout},${uk(day)}`;
    const file = (...rows: string[]) => take('justgiving', [head, ...rows], false);
    await file(
      row('ZA1', 28, 'Donation', '100.01', 'ZC1'),
      row('ZA2', 28, 'Donation', '60.03', 'ZC1'),
    );
    await file(row('ZA3', 22, 'Donation', '45.55', 'ZC2'));
    for (const name of ['ZA1', 'ZA2', 'ZA3']) await record(name, fund, donor);
    await claimAll();
    const claimed = await splitOf(fund, true, on(25));
    expect(claimed.gifts).toEqual({ all: 20_559, capital: 4555 });
    // A quarter of £45.55 is £11.3875. A penny can go either way, and no total changes.
    expect(Math.abs(claimed.aid.capital - 1139)).toBeLessThanOrEqual(1);
    await file(
      row('ZA1', 17, 'Refund', '-100.01', 'ZC3'),
      row('ZA2', 17, 'Refund', '-20.01', 'ZC3'),
      row('ZA3', 17, 'Refund', '-5.55', 'ZC3'),
      row('ZA4', 17, 'Donation', '400.00', 'ZC3'),
    );
    for (const name of ['ZA1', 'ZA2', 'ZA3']) await giveBack(name);
    await record('ZA4', fund, donor);
    await claimAll();
    // Kept: £40.02 from before the day, and £40.00 and £400.00 from after it.
    const kept = await splitOf(fund, true, on(25));
    expect(kept.gifts).toEqual({ all: 48_002, capital: 44_000 });
    expect(Math.abs(kept.aid.capital - 11_000)).toBeLessThanOrEqual(3);
    const money = await both(fund);
    expect(money.fund).toEqual(money.accounts);
  });
});
