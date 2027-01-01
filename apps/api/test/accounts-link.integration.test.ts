// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The link to the accounts package (issue 389, ADR 0073) through the whole
// API and the worker's jobs, against the test database: set up by one
// member, sent from by another, with practice accounts and then with a
// stand-in for each of Xero, QuickBooks Online and Sage Intacct (ADR 0120),
// and last with a file to import (ADR 0088). Nothing goes until a member
// sends it, nothing goes twice, and what the package says is shown and never
// acted on.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import type { Contract, Project } from '@pixel-scientists/dca/contracts';
import {
  accountsHolds,
  financeMessages,
  bankReferenceOf,
  financeRefusals,
  type AccountsChoices,
  type AccountsCodes,
  type AccountsFileDetail,
  type AccountsFileList,
  type AccountsFileText,
  type AccountsLinkSettings,
  type AccountsOverview,
  type AccountsRecordDetail,
  type AccountsRecordList,
  type AccountsSignIn,
  type PaymentLedger,
  type ReadyList,
  type ReadyRecord,
  type SendAnswer,
} from '@pixel-scientists/finance/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  intacctApp,
  IntacctStandIn,
} from '../../../modules/finance/src/server/accounts/intacct-stand-in.ts';
import {
  quickbooksApp,
  quickbooksCompany,
  QuickbooksStandIn,
} from '../../../modules/finance/src/server/accounts/quickbooks-stand-in.ts';
import {
  standInApp,
  standInBank,
  standInCategories,
  XeroStandIn,
} from '../../../modules/finance/src/server/accounts/xero-stand-in.ts';
import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import {
  addSubmission,
  decisionRow,
  release,
  type Submission,
} from '../../../packages/db/test/grants/decision-fixtures.ts';
import { addOrganisation } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { buildApp } from '../src/app.ts';
import { loadConfig, Secret, type ModuleSettings } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { createLogger } from '../src/logger.ts';
import { composeModules } from '../src/modules.ts';
import { approvalKinds, createWorkflowService } from '../src/platform/approvals/index.ts';
import { workerModuleJobs } from '../src/worker/module-jobs.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused } from './older-copy.ts';
import { events } from './settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

const { database: settings } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41179',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const auth = testAuth();
const jobs = await database.startJobs(() => undefined);
const moduleSettings = {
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
const modules = composeModules({
  publicTenants: database.publicTenants,
  mail,
  jobs,
  settings: moduleSettings,
});
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  workflow: createWorkflowService(approvalKinds, () => Promise.resolve()),
  ...modules,
});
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
const accountsJob = workerModuleJobs(mail, { jobs, settings: moduleSettings }).find(
  ({ queue }) => queue.name === 'finance.accounts_work',
);

const xero = new XeroStandIn();

async function call(
  actor: Actor,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  payload?: object,
  stale = false,
  headers: Readonly<Record<string, string>> = {},
) {
  const session = testSession({
    userId: actor.userId,
    tenant: actor.tenant.id,
    recentAuthAt: stale ? null : new Date(),
  });
  return api.inject({
    method,
    url: `/api/console${path}`,
    headers: {
      ...headers,
      ...auth.as({ app: 'console', session }, actor.token),
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

async function ok<T>(answer: ReturnType<typeof call>, status = 200): Promise<T> {
  const response = await answer;
  expect(response.statusCode, response.body).toBe(status);
  return response.json<T>();
}

async function refused(answer: ReturnType<typeof call>, detail: string, status = 409) {
  const response = await answer;
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json<{ detail?: string }>().detail).toBe(detail);
}

const LINK = '/payments/accounts-link';
const today = new Date();
const daysAgo = (days: number) =>
  new Date(today.getTime() - days * 86_400_000).toISOString().slice(0, 10);

let tenantA: TestTenant;
/** Sets the link up; does not prepare payments. */
let manager: Actor;
/** Sends; may not set the link up. */
let clerk: Actor;
let lead: Actor;
let clerkB: Actor;
let trust: string;
let grant: Submission;
let first: string | undefined;

const overview = () => ok<AccountsOverview>(call(clerk, 'GET', LINK));
const ready = async (query = ''): Promise<ReadyRecord[]> =>
  (await ok<ReadyList>(call(clerk, 'GET', `${LINK}/ready${query}`))).records;
const records = async (query = '') =>
  (await ok<AccountsRecordList>(call(clerk, 'GET', `${LINK}/records${query}`))).records;
const send = (rows: readonly ReadyRecord[]) =>
  ok<SendAnswer>(
    call(clerk, 'POST', `${LINK}/send`, {
      records: rows.map(({ kind, sourceId, turn }) => ({ kind, sourceId, turn })),
    }),
  );
const save = (change: Partial<AccountsLinkSettings>, link: AccountsOverview['link']) =>
  ok<AccountsOverview>(call(manager, 'PUT', `${LINK}/settings`, { ...link?.settings, ...change }));

/** One job, as the worker runs it. What it queues next is left for the test to run. */
async function work(task: 'refresh' | 'send' | 'check') {
  const { link } = await overview();
  await withTenant(worker, trustedTenantId(tenantA.id), (trx) =>
    Promise.resolve(
      accountsJob?.handler(trx, {
        id: randomUUID(),
        data: { linkId: link?.id, task, tries: 0 },
        context: { sender: jobs, requestId: randomUUID(), causingUserId: clerk.id },
      }),
    ),
  );
}

/** The award's schedule: £9,000 owed, and the rest only once a report is in. */
const schedule = (contingent: number) =>
  call(lead, 'PUT', `/submissions/${grant.application}/payments`, {
    payments: [
      {
        ...(first === undefined ? {} : { id: first }),
        dueOn: daysAgo(20),
        amountMinor: 900_000,
        basis: 'liability',
        condition: '',
        paidOn: null,
      },
      {
        dueOn: daysAgo(-60),
        amountMinor: contingent,
        basis: 'contingent',
        condition: 'A progress report we accept.',
        paidOn: null,
      },
    ],
  });

/** A payment the bank has made, as a finished run leaves it. */
const pay = (
  source: string,
  amountMinor: number,
  paidOn: string,
  payee = trust,
  [module, kind] = ['grants', 'award_payment'],
): Promise<string> =>
  asMigratorIn(tenantA.id, async (client) => {
    const triggers = ['check_payment_request_insert', 'check_payment_request_again'];
    for (const name of triggers) {
      await client.query(`ALTER TABLE finance.payment_request DISABLE TRIGGER ${name}`);
    }
    const id = await insertRow(client, 'finance.payment_request', {
      tenant_id: tenantA.id,
      payee_party_id: payee,
      amount_minor: amountMinor,
      base_amount_minor: amountMinor,
      base_currency: 'GBP',
      currency: 'GBP',
      due_on: paidOn,
      source_module: module,
      source_kind: kind,
      source_id: source,
      status: 'paid',
      requested_by: clerk.id,
      requested_at: `${paidOn}T09:00:00Z`,
      paid_on: paidOn,
    });
    for (const name of triggers) {
      await client.query(`ALTER TABLE finance.payment_request ENABLE TRIGGER ${name}`);
    }
    return id;
  });

beforeAll(async () => {
  vi.stubGlobal('fetch', xero.fetch);
  const [a, b] = await Promise.all([createTestTenant(), createTestTenant()]);
  tenantA = a;
  [manager, clerk, lead, clerkB] = await Promise.all([
    addActor(a, ['payments_approver']),
    addActor(a, ['payments_preparer']),
    addActor(a, ['programme_manager']),
    addActor(b, ['payments_preparer']),
  ]);
  await Promise.all([
    switchModule(a, 'finance'),
    switchModule(a, 'grants'),
    switchModule(b, 'finance'),
  ]);
  await asMigratorIn(a.id, async (client) => {
    trust = await addOrganisation(client, a, { name: 'Riverside Community Trust' });
    grant = await addSubmission(client, a);
    await client.query('UPDATE grants.application SET organisation_id = $2 WHERE id = $1', [
      grant.application,
      trust,
    ]);
    const decision = await insertRow(client, 'grants.decision', decisionRow(a, grant));
    await release(client, decision, grant.manager);
  });
  const { payments } = await ok<{ payments: { id: string }[] }>(schedule(600_000));
  first = payments[0]?.id;
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await worker.destroy();
  await api.close();
  await database.close();
});

describe('practice accounts', () => {
  it('is set up by a member who manages it, after signing in again, once', async () => {
    const input = { package: 'practice', startOn: daysAgo(90) };
    expect((await call(clerk, 'POST', LINK, input)).statusCode).toBe(403);
    expect((await call(manager, 'POST', LINK, input, true)).statusCode).toBe(403);
    const made = await ok<AccountsOverview>(call(manager, 'POST', LINK, input), 201);
    expect(made).toMatchObject({
      link: { package: 'practice', status: 'new', refreshedAt: null },
      canKeepCredentials: true,
      steps: ['grants_account', 'bank_account'],
    });
    await refused(call(manager, 'POST', LINK, input), financeRefusals.accountsLinked);
    await refused(
      call(clerk, 'POST', `${LINK}/send`, {
        records: [{ kind: 'award', sourceId: grant.application, turn: 1 }],
      }),
      financeRefusals.accountsNotRefreshed,
    );
    expect(await ok<AccountsOverview>(call(clerkB, 'GET', LINK))).toMatchObject({ link: null });
  });

  it("reads the package's accounts, which are then all there is to choose from", async () => {
    await work('refresh');
    const { link } = await overview();
    expect(link).toMatchObject({ status: 'working', organisationName: 'Practice accounts' });
    const choices = await ok<AccountsChoices>(call(clerk, 'GET', `${LINK}/choices`));
    expect(choices.accounts.map(({ id }) => id)).toContain('300');
    expect(choices.mappings).toContainEqual(
      expect.objectContaining({ subject: 'programme', key: grant.programme, accountCode: null }),
    );
    await refused(
      call(manager, 'PUT', `${LINK}/settings`, {
        ...link?.settings,
        accounts: { ...link?.settings.accounts, grants: '999' },
      }),
      financeMessages.accountsCode,
      400,
    );
    const saved = await save(
      {
        sends: ['awards', 'payments', 'returns', 'repayments', 'owed'],
        accounts: {
          grants: '300',
          work: '320',
          payable: null,
          bank: 'practice-current',
          returned: null,
          receivable: null,
          donations: null,
          gift_aid: null,
          fees: null,
        },
        programmeCategoryId: 'programme',
      },
      link,
    );
    expect(saved.steps).toEqual(['payable_account']);
  });

  it('holds an award until there is an account for what is owed, and codes it by programme', async () => {
    const [award, ...rest] = await ready();
    expect(rest).toEqual([]);
    // What waits on a condition is not owed yet, so it is not sent.
    expect(award).toMatchObject({
      kind: 'award',
      amountMinor: 900_000,
      partyName: 'Riverside Community Trust',
      holds: ['no_payable'],
      uncoded: true,
      path: `/grants/${grant.application}`,
    });
    expect(await send([award as ReadyRecord])).toEqual({ queued: 0, skipped: 1 });
    const { link } = await overview();
    await save(
      {
        accounts: {
          grants: '300',
          work: '320',
          payable: '840',
          bank: 'practice-current',
          returned: null,
          receivable: null,
          donations: null,
          gift_aid: null,
          fees: null,
        },
      },
      link,
    );
    await ok(
      call(manager, 'PUT', `${LINK}/mappings`, {
        subject: 'programme',
        key: grant.programme,
        accountCode: '310',
        incomeAccountCode: null,
        optionId: 'programme-2',
      }),
    );
    expect((await ready())[0]).toMatchObject({
      holds: [],
      uncoded: false,
      lines: [
        { account: '310', accountName: 'Grants to people', options: ['Young people'] },
        { account: '840', amountMinor: -900_000 },
      ],
    });
  });

  it('sends what a member chose, once, and reads back where it stands', async () => {
    expect(await send(await ready())).toEqual({ queued: 1, skipped: 0 });
    expect(await ready()).toEqual([]);
    expect((await overview()).counts).toMatchObject({ waiting: 1, sent: 0 });
    await work('send');
    await work('send');
    await work('check');
    const [award] = await records();
    expect(award).toMatchObject({
      kind: 'award',
      status: 'sent',
      ledgerStatus: 'draft',
      difference: null,
    });
    const history = await ok<{ events: { action: string }[] }>(
      call(clerk, 'GET', `${LINK}/records/${award?.id ?? ''}/history`),
    );
    expect(history.events.map(({ action }) => action)).toEqual([
      'finance.accounts_record.status_read',
      'finance.accounts_record.sent',
      'finance.accounts_record.queued',
    ]);
  });

  it('sends the difference when what is owed on an award changes', async () => {
    await ok(schedule(400_000));
    // The rest of the award has no date yet, and nothing it waits on, so it is owed.
    const [change] = await ready();
    expect(change).toMatchObject({ kind: 'award', turn: 2, amountMinor: 200_000, down: false });
  });

  it('leaves a record out with a reason, and puts it back', async () => {
    const [change] = await ready();
    const pick = { kind: change?.kind, sourceId: change?.sourceId, turn: change?.turn };
    await ok(
      call(clerk, 'POST', `${LINK}/leave-out`, {
        records: [pick],
        reason: 'Our auditors entered this one.',
      }),
    );
    expect(await ready()).toEqual([]);
    const [left] = await records('?show=left_out');
    expect(left).toMatchObject({ reason: 'Our auditors entered this one.', turn: 2 });
    const after = await ok<AccountsOverview>(
      call(clerk, 'POST', `${LINK}/records/${left?.id ?? ''}/put-back`),
    );
    expect(after.counts).toMatchObject({ leftOut: 0, ready: 1 });
    const [sent] = await records('?show=sent');
    await refused(
      call(clerk, 'POST', `${LINK}/records/${sent?.id ?? ''}/put-back`),
      financeRefusals.accountsNotLeftOut,
    );
  });

  it('ends, keeps nothing open, and takes no more', async () => {
    expect((await call(clerk, 'POST', `${LINK}/end`)).statusCode).toBe(403);
    expect(await ok<AccountsOverview>(call(manager, 'POST', `${LINK}/end`))).toMatchObject({
      link: null,
      // Practice accounts are nobody's, so nothing in them is sent twice.
      before: null,
    });
    await refused(call(clerk, 'GET', `${LINK}/ready`), financeRefusals.accountsNoLink);
  });
});

describe('Xero', () => {
  const secretInput = {
    package: 'xero',
    accountName: standInApp.accountName,
    startOn: daysAgo(90),
  };

  it('stops on a secret Xero does not accept, and never gives the secret back', async () => {
    const made = await call(manager, 'POST', LINK, { ...secretInput, secret: 'wrong-secret' });
    expect(made.statusCode, made.body).toBe(201);
    expect(made.body).not.toContain('wrong-secret');
    await work('refresh');
    expect((await overview()).link).toMatchObject({ status: 'stopped', problem: 'signed_out' });
    const kept = await asMigratorIn(tenantA.id, (client) =>
      client.query<{ sealed_secret: Buffer }>(
        "SELECT sealed_secret FROM finance.accounts_link WHERE package = 'xero'",
      ),
    );
    expect(kept.rows[0]?.sealed_secret.toString('latin1')).not.toContain('wrong-secret');
    const fixed = await call(manager, 'PUT', `${LINK}/credentials`, standInApp);
    expect(fixed.body).not.toContain(standInApp.secret);
    await work('refresh');
    expect((await overview()).link).toMatchObject({
      status: 'working',
      organisationName: 'Synthetic Giving',
      problem: null,
    });
  });

  it('sends a payment as a bill, and the money against it once the bill is approved there', async () => {
    const { link } = await overview();
    await save(
      {
        sends: ['payments'],
        paymentsAs: 'bill',
        accounts: {
          grants: '300',
          work: '320',
          payable: '840',
          bank: standInBank,
          returned: null,
          receivable: null,
          donations: null,
          gift_aid: null,
          fees: null,
        },
        fundCategoryId: standInCategories.fund,
      },
      link,
    );
    const paymentId = await pay(first ?? '', 900_000, daysAgo(2));
    const both = await ready();
    expect(both.map(({ kind, holds }) => [kind, holds])).toEqual([
      ['bill', []],
      ['payment', ['bill_first']],
    ]);
    expect(await send(both)).toEqual({ queued: 1, skipped: 1 });
    await work('send');
    const [bill] = xero.kept.Invoices;
    expect(bill).toMatchObject({ Type: 'ACCPAY', Status: 'DRAFT' });
    // Its line carries the reference the bank shows, which finds the record here too (#961).
    const reference = bankReferenceOf(paymentId);
    expect(JSON.stringify(bill?.['LineItems'])).toContain(`"Description":"${reference} `);
    expect(await records(`?q=${reference}`)).toMatchObject([{ kind: 'bill' }]);
    expect(xero.kept.Contacts).toMatchObject([
      { Name: 'Riverside Community Trust', ContactNumber: trust },
    ]);

    expect(await send(await ready())).toEqual({ queued: 1, skipped: 0 });
    await work('send');
    const [failed] = await records('?show=failed');
    expect(failed).toMatchObject({ kind: 'payment', problem: 'waits_for_approval' });
    Object.assign(bill ?? {}, { Status: 'AUTHORISED' });
    // As it stands where the payment's currency was put right after the package refused it (#740).
    await asMigratorIn(tenantA.id, (client) =>
      client.query("UPDATE finance.accounts_record SET currency = 'USD' WHERE id = $1", [
        failed?.id,
      ]),
    );
    const again = await ok<AccountsRecordDetail>(
      call(clerk, 'POST', `${LINK}/records/${failed?.id ?? ''}/retry`),
    );
    expect(again).toMatchObject({
      status: 'waiting',
      currency: 'GBP',
      settles: { number: bill?.['InvoiceNumber'] },
    });
    // The amount is the same, so the audit log says what did change (#1023).
    const queued = await asMigratorIn(tenantA.id, (client) =>
      client.query<{ changes: object }>(
        `SELECT changes FROM app.audit_event
          WHERE action = 'finance.accounts_record.queued' AND entity_id = $1
          ORDER BY occurred_at DESC LIMIT 1`,
        [failed?.id],
      ),
    );
    expect(queued.rows[0]?.changes).toMatchObject({
      'finance.accounts_record.currency': { before: 'USD', after: 'GBP' },
    });
    await work('send');
    expect(xero.kept.Payments).toMatchObject([{ Amount: 9000 }]);

    await work('check');
    const [paidBill] = await records('?kind=bill');
    expect(paidBill).toMatchObject({ ledgerStatus: 'paid', difference: null });
    expect(
      await ok<AccountsRecordDetail>(call(clerk, 'GET', `${LINK}/records/${paidBill?.id ?? ''}`)),
    ).toMatchObject({
      link: expect.stringContaining('go.xero.com') as string,
      settledBy: [{ number: failed?.number }],
      attempts: 1,
    });
    expect(paymentId).toBe(paidBill?.sourceId);
    const { payments } = await ok<PaymentLedger>(call(clerk, 'GET', '/payments/ledger'));
    expect(payments.find(({ id }) => id === paymentId)?.accountsNumber).toBe(failed?.number);
  });

  it('shows a record voided there, and changes nothing here', async () => {
    const { link } = await overview();
    await save({ paymentsAs: 'spend' }, link);
    const paymentId = await pay(randomUUID(), 12_345, daysAgo(1));
    expect(await send(await ready())).toEqual({ queued: 1, skipped: 0 });
    await work('send');
    const [spent] = xero.kept.BankTransactions;
    expect(spent).toMatchObject({ Type: 'SPEND', LineItems: [{ UnitAmount: 123.45 }] });
    Object.assign(spent ?? {}, { Status: 'DELETED' });
    await work('check');
    expect(await records('?show=differs')).toMatchObject([
      { sourceId: paymentId, ledgerStatus: 'voided', difference: 'voided_there' },
    ]);
    const { rows } = await asMigratorIn(tenantA.id, (client) =>
      client.query('SELECT status FROM finance.payment_request WHERE id = $1', [paymentId]),
    );
    expect(rows).toEqual([{ status: 'paid' }]);
  });

  it('makes nothing twice when a job stops after Xero has answered', async () => {
    await pay(randomUUID(), 5_000, daysAgo(1));
    await send(await ready());
    const before = xero.kept.BankTransactions.length;
    const { link } = await overview();
    const crash = withTenant(worker, trustedTenantId(tenantA.id), async (trx) => {
      await accountsJob?.handler(trx, {
        id: randomUUID(),
        data: { linkId: link?.id, task: 'send', tries: 0 },
        context: { sender: jobs, requestId: randomUUID(), causingUserId: clerk.id },
      });
      throw new Error('The worker stopped before it committed.');
    });
    await expect(crash).rejects.toThrow('The worker stopped');
    expect((await overview()).counts.waiting).toBe(1);
    await work('send');
    expect(xero.kept.BankTransactions).toHaveLength(before + 1);
    expect((await overview()).counts.waiting).toBe(0);
  });

  it('waits when Xero is busy, and stops when it says no to the link', async () => {
    await pay(randomUUID(), 7_000, daysAgo(1));
    await send(await ready());
    xero.next.push(() => new Response('{}', { status: 429, headers: { 'retry-after': '5' } }));
    await work('send');
    expect(await overview()).toMatchObject({ link: { status: 'working' }, counts: { waiting: 1 } });
    xero.next.push(() => new Response('{}', { status: 403 }));
    await work('send');
    expect(await overview()).toMatchObject({
      link: { status: 'stopped', problem: 'not_allowed' },
      counts: { waiting: 1 },
    });
    await pay(randomUUID(), 8_000, daysAgo(1));
    const [next] = await ready();
    await refused(
      call(clerk, 'POST', `${LINK}/send`, {
        records: [{ kind: next?.kind, sourceId: next?.sourceId, turn: next?.turn }],
      }),
      financeRefusals.accountsStopped,
    );
    await ok(call(clerk, 'POST', `${LINK}/refresh`));
    await work('refresh');
    await work('send');
    expect(await overview()).toMatchObject({ link: { status: 'working' }, counts: { waiting: 0 } });
  });

  it('says what a held record needs when it is tried again', async () => {
    await send(await ready());
    xero.next.push(
      () => new Response('{"BankTransactions":[]}', { status: 200 }),
      () =>
        new Response(
          JSON.stringify({ Elements: [{ ValidationErrors: [{ Message: 'Period is locked.' }] }] }),
          { status: 400 },
        ),
    );
    await work('send');
    const [failed] = await records('?show=failed');
    expect(failed).toMatchObject({ problem: 'refused', problemDetail: 'Period is locked.' });
    const { link } = await overview();
    await save(
      {
        accounts: {
          grants: null,
          work: null,
          payable: null,
          bank: null,
          returned: null,
          receivable: null,
          donations: null,
          gift_aid: null,
          fees: null,
        },
      },
      link,
    );
    await refused(
      call(clerk, 'POST', `${LINK}/records/${failed?.id ?? ''}/retry`),
      accountsHolds.no_account,
    );
  });

  it('names nobody in a record for someone erased since, and says it goes in by hand', async () => {
    const { link } = await overview();
    await save(
      {
        sends: ['payments'],
        paymentsAs: 'spend',
        accounts: {
          grants: '300',
          work: '320',
          payable: '840',
          bank: standInBank,
          returned: null,
          receivable: null,
          donations: null,
          gift_aid: null,
          fees: null,
        },
        fundCategoryId: null,
      },
      link,
    );
    const person = await asMigratorIn(tenantA.id, (client) =>
      insertRow(client, 'party.party', { tenant_id: tenantA.id, kind: 'person' }),
    );
    const paid = await pay(randomUUID(), 50_000, daysAgo(1), person);
    await asMigratorIn(tenantA.id, async (client) => {
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [person]);
    });
    const mine = (await ready()).filter((entry) => entry.sourceId === paid);
    expect(mine).toMatchObject([{ kind: 'payment', partyName: null, holds: [] }]);
    expect(await send(mine)).toEqual({ queued: 1, skipped: 0 });
    await work('send');
    const [failed] = (await records('?show=failed')).filter((entry) => entry.sourceId === paid);
    expect(failed).toMatchObject({ problem: 'no_payee', partyName: null, problemDetail: null });
  });

  it('puts a payment for work of their own to its own account, and never to grants', async () => {
    await switchModule(tenantA, 'dca');
    const runner = await addActor(tenantA, ['activities_manager']);
    const project = await ok<Project>(
      call(runner, 'POST', '/projects', {
        reference: 'P-001',
        name: 'Harbour tool library',
        summary: '',
        kindKey: 'delivery',
        stageKey: 'running',
        activityKey: null,
        leadId: null,
        startsOn: null,
        endsOn: null,
        currency: 'GBP',
        frameworkIds: [],
      }),
      201,
    );
    const contract = await ok<Contract>(
      call(runner, 'POST', '/supplier-contracts', {
        projectId: project.id,
        purchaseId: null,
        supplierId: trust,
        reference: 'C-001',
        title: 'Shelving',
        categoryKey: 'materials',
        valueMinor: 80_000,
        signedOn: null,
        startsOn: daysAgo(10),
        endsOn: null,
        noticeDays: null,
        renews: false,
        reason: '',
      }),
      201,
    );
    const { payments } = await ok<Contract>(
      call(runner, 'POST', `/supplier-contracts/${contract.id}/payments`, {
        description: '',
        dueOn: daysAgo(1),
        amountMinor: 80_000,
      }),
    );
    const { link } = await overview();
    const accounts = {
      grants: '300',
      payable: '840',
      bank: standInBank,
      returned: null,
      receivable: null,
      donations: null,
      gift_aid: null,
      fees: null,
    };
    const sends = { sends: ['payments'], paymentsAs: 'spend' } as const;
    await save({ ...sends, sends: ['payments'], accounts: { ...accounts, work: null } }, link);
    const paid = await pay(payments[0]?.id ?? '', 80_000, daysAgo(1), trust, [
      'dca',
      'contract_payment',
    ]);
    const theirs = async () => (await ready()).find(({ sourceId }) => sourceId === paid);
    expect(await theirs()).toMatchObject({
      detail: 'Harbour tool library',
      path: `/activities/projects/${project.id}`,
      holds: ['no_account'],
    });
    await save({ accounts: { ...accounts, work: '320' } }, (await overview()).link);
    expect(await theirs()).toMatchObject({
      holds: [],
      lines: [{ account: '320', amountMinor: 80_000 }, { bank: true }],
    });
  });
});

describe('QuickBooks Online', () => {
  const books = new QuickbooksStandIn();
  const SIGN_IN = `${LINK}/sign-in`;
  let other: Actor;

  const begin = async (actor: Actor) =>
    new URL((await ok<AccountsSignIn>(call(actor, 'POST', SIGN_IN))).address).searchParams;
  const finish = (actor: Actor, state: string, companyId = quickbooksCompany) =>
    call(actor, 'POST', `${SIGN_IN}/finish`, { code: books.code(), state, companyId });
  const signIn = async () =>
    ok<AccountsOverview>(finish(manager, (await begin(manager)).get('state') ?? ''));
  const keptSignIn = async () => {
    const { rows } = await asMigratorIn(tenantA.id, (client) =>
      client.query<{ sealed_sign_in: Buffer | null }>(
        "SELECT sealed_sign_in FROM finance.accounts_link WHERE package = 'quickbooks'",
      ),
    );
    return rows[0]?.sealed_sign_in;
  };

  beforeAll(async () => {
    vi.stubGlobal('fetch', books.fetch);
    other = await addActor(tenantA, ['payments_approver']);
    await ok(call(manager, 'POST', `${LINK}/end`));
  });

  it('asks for nothing until a member signs in, and takes an answer only from who began', async () => {
    const input = { package: 'quickbooks', ...quickbooksApp, testCompany: false };
    const made = await ok<AccountsOverview>(
      call(manager, 'POST', LINK, { ...input, startOn: daysAgo(90) }),
      201,
    );
    expect(made).toMatchObject({
      link: { status: 'new', signedIn: false, settings: { arriveAs: 'approved' } },
    });
    expect(made.steps[0]).toBe('sign_in');
    await work('refresh');
    expect(books.calls).toEqual([]);

    expect((await call(clerk, 'POST', SIGN_IN)).statusCode).toBe(403);
    expect((await call(manager, 'POST', SIGN_IN, undefined, true)).statusCode).toBe(403);
    const asked = await begin(manager);
    expect(asked.get('client_id')).toBe(quickbooksApp.accountName);
    expect(asked.get('redirect_uri')).toBe(made.returnTo);
    expect(made.returnTo).toMatch(/\/payments\/accounts\/connected$/);
    books.returnTo = made.returnTo;

    const state = asked.get('state') ?? '';
    await refused(finish(other, state), financeRefusals.accountsSignInOld);
    await refused(finish(manager, '1.bm90LWEtbm90ZQ'), financeRefusals.accountsSignInOld);
    const done = await finish(manager, state);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ link: { signedIn: true, status: 'new' } });
    // The page opened again, from history or by a reload.
    await refused(finish(manager, state), financeRefusals.accountsSignInOld);
  });

  it('swaps the code for tokens before anything else, seals them, and reads the accounts', async () => {
    await work('refresh');
    expect(books.calls).toEqual([]);
    const sealed = (await keptSignIn())?.toString('latin1') ?? '';
    expect(sealed).not.toBe('');
    expect(sealed).not.toMatch(/access-|refresh-|AB-code/);
    await work('refresh');
    expect(await overview()).toMatchObject({
      link: { status: 'working', organisationName: 'Synthetic Giving', signedIn: true },
    });
    const state = (await begin(manager)).get('state') ?? '';
    await refused(finish(manager, state, '999'), financeRefusals.accountsOtherCompany);
  });

  it('renews a token that is refused before its time, and carries on', async () => {
    books.expire();
    const before = await keptSignIn();
    await work('refresh');
    expect(await overview()).toMatchObject({ link: { status: 'working', problem: null } });
    await work('refresh');
    expect(await keptSignIn()).not.toEqual(before);
    books.calls.length = 0;
    await work('refresh');
    expect(books.calls).toContain('GET Account');
  });

  it('sends a payment once, even where a job stops after QuickBooks has answered', async () => {
    const accounts = {
      grants: '60',
      work: null,
      payable: '80',
      bank: '35',
      returned: null,
      receivable: null,
      donations: null,
      gift_aid: null,
      fees: null,
    };
    const { link } = await overview();
    await refused(
      call(manager, 'PUT', `${LINK}/settings`, {
        ...link?.settings,
        accounts,
        arriveAs: 'draft',
      }),
      financeMessages.accountsAs,
      400,
    );
    await save({ sends: ['payments'], accounts, fundCategoryId: 'class' }, link);
    const paid = await pay(randomUUID(), 15_000, daysAgo(1));
    const [one] = (await ready()).filter(({ sourceId }) => sourceId === paid);
    expect(one).toMatchObject({ kind: 'payment', holds: [] });
    expect(await send(one === undefined ? [] : [one])).toEqual({ queued: 1, skipped: 0 });
    const crash = withTenant(worker, trustedTenantId(tenantA.id), async (trx) => {
      await accountsJob?.handler(trx, {
        id: randomUUID(),
        data: { linkId: link?.id, task: 'send', tries: 0 },
        context: { sender: jobs, requestId: randomUUID(), causingUserId: clerk.id },
      });
      throw new Error('The worker stopped before it committed.');
    });
    await expect(crash).rejects.toThrow('The worker stopped');
    await work('send');
    expect(books.kept.Purchase).toMatchObject([{ TotalAmt: 150, AccountRef: { value: '35' } }]);
    expect(books.kept.Vendor).toMatchObject([{ DisplayName: 'Riverside Community Trust' }]);
    const [sent] = await records('?kind=payment&show=sent');
    expect(
      await ok<AccountsRecordDetail>(call(clerk, 'GET', `${LINK}/records/${sent?.id ?? ''}`)),
    ).toMatchObject({ link: expect.stringContaining('app.qbo.intuit.com/app/expense') as string });
  });

  it('keeps the sign-in where a server is missing the key to open it', async () => {
    const before = await keptSignIn();
    const { link } = await overview();
    const keyless = workerModuleJobs(mail).find(
      ({ queue }) => queue.name === 'finance.accounts_work',
    );
    await withTenant(worker, trustedTenantId(tenantA.id), (trx) =>
      Promise.resolve(
        keyless?.handler(trx, {
          id: randomUUID(),
          data: { linkId: link?.id, task: 'refresh', tries: 0 },
          context: { sender: jobs, requestId: randomUUID(), causingUserId: clerk.id },
        }),
      ),
    );
    expect(await overview()).toMatchObject({
      link: { status: 'stopped', problem: 'no_secret', signedIn: true },
    });
    expect(await keptSignIn()).toEqual(before);
    await ok(call(clerk, 'POST', `${LINK}/refresh`));
    await work('refresh');
    expect(await overview()).toMatchObject({ link: { status: 'working', problem: null } });
  });

  it('stops when the sign-in is ended there, and carries on after another', async () => {
    const paid = await pay(randomUUID(), 25_000, daysAgo(1));
    await send((await ready()).filter(({ sourceId }) => sourceId === paid));
    books.disconnect();
    await work('send');
    await work('send');
    expect(await overview()).toMatchObject({
      link: { status: 'stopped', problem: 'sign_in_again', signedIn: false },
      counts: { waiting: 1 },
    });
    expect((await overview()).steps[0]).toBe('sign_in');
    expect(await keptSignIn()).toBeNull();
    expect(await signIn()).toMatchObject({ link: { signedIn: true, problem: null } });
    await work('refresh');
    await work('refresh');
    await work('send');
    expect(books.kept.Purchase).toHaveLength(2);
  });

  it('keeps no sign-in once it is linked no longer', async () => {
    const { before } = await ok<AccountsOverview>(call(manager, 'POST', `${LINK}/end`));
    expect(before?.sent).toBeGreaterThanOrEqual(2);
    expect(before?.lastDated).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(await keptSignIn()).toBeNull();
    await refused(call(manager, 'POST', SIGN_IN), financeRefusals.accountsNoLink);
  });
});

describe('Sage Intacct', () => {
  const intacct = new IntacctStandIn();
  let paid: string;

  beforeAll(() => {
    vi.stubGlobal('fetch', intacct.fetch);
  });

  it('is linked with whom to sign in as and the currency its accounts are in', async () => {
    const input = { package: 'intacct', ...intacctApp, currency: 'GBP', startOn: daysAgo(90) };
    expect((await call(manager, 'POST', LINK, { ...input, signInAs: 'fairfold' })).statusCode).toBe(
      400,
    );
    const made = await call(manager, 'POST', LINK, input);
    expect(made.statusCode, made.body).toBe(201);
    expect(made.body).not.toContain(intacctApp.secret);
    await refused(call(manager, 'POST', `${LINK}/sign-in`), financeRefusals.accountsNoSignIn);
    await work('refresh');
    expect(await overview()).toMatchObject({
      link: {
        status: 'working',
        organisationName: 'Synthetic-Giving',
        organisationCurrency: 'GBP',
      },
      steps: ['grants_account', 'bank_account', 'journal'],
    });
  });

  it('may sign in as someone else, but not to another company', async () => {
    const as = (signInAs: string) =>
      call(manager, 'PUT', `${LINK}/credentials`, { ...intacctApp, signInAs });
    const [, company = ''] = intacctApp.signInAs.split('@');
    for (const other of ['Another-Company|HQ', 'Synthetic-Giving|Other', 'Synthetic-Giving']) {
      await refused(as(`fairfold@${other}`), financeRefusals.accountsOtherCompany);
    }
    // The worker reading the package is no change to the credentials, and a member's is (ADR 0089).
    const credentialsAt = async () => (await overview()).link?.credentialsUpdatedAt;
    const opened = await credentialsAt();
    await work('refresh');
    expect(await credentialsAt()).toBe(opened);
    await expectOlderCopyRefused<AccountsOverview>(
      (method, url, body, headers) => call(manager, method, url, body, false, headers),
      {
        url: `${LINK}/credentials`,
        read: LINK,
        bodies: [{ ...intacctApp, signInAs: `someone.else@${company}` }, intacctApp],
        timeOf: ({ link }) => link?.credentialsUpdatedAt,
      },
    );
    await work('refresh');
  });

  it('sends a payment as a draft entry that balances, in the journal chosen', async () => {
    paid = await pay(randomUUID(), 35_000, daysAgo(1));
    const accounts = {
      grants: '6000',
      work: null,
      payable: '2100',
      bank: '1000',
      returned: null,
      receivable: null,
      donations: null,
      gift_aid: null,
      fees: null,
    };
    const mine = async () => (await ready()).filter(({ sourceId }) => sourceId === paid);
    await save({ sends: ['payments'], accounts }, (await overview()).link);
    expect(await mine()).toMatchObject([{ holds: ['no_journal'] }]);
    await save({ journalId: 'GJ', arriveAs: 'draft' }, (await overview()).link);
    expect(await mine()).toMatchObject([
      {
        holds: [],
        lines: [
          { account: '6000', amountMinor: 35_000 },
          { account: '1000', amountMinor: -35_000 },
        ],
      },
    ]);
    expect(await send(await mine())).toEqual({ queued: 1, skipped: 0 });
    await work('send');
    expect(intacct.entries).toMatchObject([{ glJournal: { id: 'GJ' }, state: 'draft' }]);
    expect((await overview()).counts).toMatchObject({ waiting: 0, failed: 0 });
  });

  it('shows what was taken back here until a member says it was put right', async () => {
    await asMigratorIn(tenantA.id, async (client) => {
      await client.query('ALTER TABLE finance.payment_request DISABLE TRIGGER USER');
      await client.query(
        "UPDATE finance.payment_request SET status = 'cancelled', paid_on = NULL, cancelled_at = now(), cancelled_by = requested_by WHERE id = $1",
        [paid],
      );
      await client.query('ALTER TABLE finance.payment_request ENABLE TRIGGER USER');
    });
    const [differs] = await records('?show=differs');
    expect(differs).toMatchObject({ sourceId: paid, difference: 'gone_here' });
    const put = await ok<AccountsRecordDetail>(
      call(clerk, 'POST', `${LINK}/records/${differs?.id ?? ''}/put-right`),
    );
    expect(put).toMatchObject({ difference: null, putRightAt: expect.any(String) as string });
    expect(await records('?show=differs')).toEqual([]);
  });
});

describe('a file to import', () => {
  const FILES = `${LINK}/files`;
  const codes: AccountsCodes = {
    currency: 'GBP',
    accounts: [
      { code: '4000', name: 'Grants' },
      { code: '4100', name: 'Our own work' },
      { code: '2200', name: 'Grants payable' },
    ],
    banks: [{ code: '1200', name: 'Current account' }],
    categories: [{ id: null, name: 'Department', options: [{ code: '10', name: 'Arts' }] }],
  };
  const chosen = {
    grants: '4000',
    work: '4100',
    payable: '2200',
    bank: '1200',
    returned: null,
    receivable: null,
    donations: null,
    gift_aid: null,
    fees: null,
  };
  const make = (upTo: string) =>
    ok<AccountsFileDetail>(call(clerk, 'POST', FILES, { upTo, records: null }), 201);
  const settle = (file: string, how: string) =>
    ok<AccountsFileDetail>(call(clerk, 'POST', `${FILES}/${file}/${how}`));
  let made: AccountsFileDetail;

  it('is linked with nothing to connect to, and asks for the codes first', async () => {
    await ok(call(manager, 'POST', `${LINK}/end`));
    const input = { package: 'file', currency: 'GBP', layout: 'sage50', startOn: daysAgo(90) };
    const linked = await ok<AccountsOverview>(call(manager, 'POST', LINK, input), 201);
    expect(linked).toMatchObject({
      link: { package: 'file', status: 'working', refreshedAt: null, layout: { debitWord: 'JD' } },
      steps: ['codes'],
    });
    await refused(
      call(clerk, 'POST', FILES, { upTo: daysAgo(0), records: null }),
      financeRefusals.accountsNoCodes,
    );
    await refused(call(clerk, 'POST', `${LINK}/refresh`), financeRefusals.accountsIsFile);
  });

  it('takes a list of codes from a member who manages it, and follows it with the layout', async () => {
    expect((await call(clerk, 'PUT', `${LINK}/codes`, codes)).statusCode).toBe(403);
    expect((await call(manager, 'PUT', `${LINK}/codes`, codes, true)).statusCode).toBe(403);
    // Entered in another order than their names', the layout still follows them.
    const area = { id: null, name: 'Area', options: [{ code: 'N', name: 'North' }] };
    const two = await ok<AccountsChoices>(
      call(manager, 'PUT', `${LINK}/codes`, {
        ...codes,
        categories: [...codes.categories, area],
      }),
    );
    expect(two.categories.map(({ name }) => name)).toEqual(['Area', 'Department']);
    expect((await overview()).link?.layout?.columns[3]?.categoryId).toBe(two.categories[0]?.id);
    const choices = await ok<AccountsChoices>(call(manager, 'PUT', `${LINK}/codes`, codes));
    const [department] = choices.categories;
    expect(department?.options).toMatchObject([{ code: '10', name: 'Arts' }]);
    const { link } = await overview();
    expect(link?.layout?.columns[3]).toMatchObject({
      heading: 'Department Code',
      holds: 'option_code',
      categoryId: department?.id,
    });
    await refused(
      call(manager, 'PUT', `${LINK}/settings`, { ...link?.settings, paymentsAs: 'bill' }),
      financeMessages.accountsAs,
      400,
    );
    const ready = await save(
      {
        sends: ['payments'],
        accounts: chosen,
        programmeCategoryId: department?.id ?? null,
      },
      link,
    );
    expect(ready.steps).toEqual([]);
    await ok(
      call(manager, 'PUT', `${LINK}/mappings`, {
        subject: 'programme',
        key: grant.programme,
        accountCode: null,
        incomeAccountCode: null,
        optionId: department?.options[0]?.id,
      }),
    );

    // The same code keeps what is matched to it when the list is entered again.
    const again = await ok<AccountsChoices>(
      call(manager, 'PUT', `${LINK}/codes`, {
        ...codes,
        categories: [
          {
            id: department?.id,
            name: 'Department',
            options: [
              { code: '10', name: 'Arts and culture' },
              { code: '20', name: 'Sport' },
            ],
          },
        ],
      }),
    );
    expect(again.categories[0]?.options[0]?.id).toBe(department?.options[0]?.id);
  });

  it('refuses a save of any part from a copy that somebody has changed since (ADR 0089)', async () => {
    const sendIt: Parameters<typeof expectOlderCopyRefused>[0] = (...request) => {
      const [method, url, body, headers] = request;
      return call(manager, method, url, body, false, headers);
    };
    const lastChange = async () =>
      (await events(tenantA, 'finance.accounts_link.changed')).at(-1)?.changes;
    const { link } = await overview();
    const before = await ok<AccountsChoices>(call(manager, 'GET', `${LINK}/choices`));
    const linkTime =
      (part: 'settingsUpdatedAt' | 'layoutUpdatedAt') =>
      ({ link: now }: AccountsOverview) =>
        now?.[part];

    const settings = (returned: string | null) => ({
      ...link?.settings,
      accounts: { ...chosen, returned },
    });
    await expectOlderCopyRefused<AccountsOverview>(sendIt, {
      url: `${LINK}/settings`,
      read: LINK,
      bodies: [settings('4100'), settings(null)],
      timeOf: linkTime('settingsUpdatedAt'),
    });
    const accounts = ['grants: 4000', 'work: 4100', 'payable: 2200', 'bank: 1200'];
    expect(await lastChange()).toEqual({
      'finance.accounts_link.accounts': {
        before: expect.arrayContaining([...accounts, 'returned: 4100']) as string[],
        after: expect.not.arrayContaining(['returned: 4100']) as string[],
      },
    });

    const layout = (debitWord: string) => ({ ...link?.layout, debitWord });
    await expectOlderCopyRefused<AccountsOverview>(sendIt, {
      url: `${LINK}/layout`,
      read: LINK,
      bodies: [layout('DEBIT'), layout(link?.layout?.debitWord ?? '')],
      timeOf: linkTime('layoutUpdatedAt'),
    });
    expect(await lastChange()).toEqual({
      'finance.accounts_link.file_layout': {
        before: expect.arrayContaining(['debit DEBIT, credit JC']) as string[],
        after: expect.arrayContaining(['debit JD, credit JC']) as string[],
      },
    });

    // Neither of those moved the other's time, nor that of the codes.
    const listed = (name: string) => ({
      currency: 'GBP',
      accounts: [...codes.accounts, { code: '9000', name }],
      banks: codes.banks,
      categories: before.categories.map(({ id, name: category, options }) => ({
        id,
        name: category,
        options: options.map(({ code, name: option }) => ({ code, name: option })),
      })),
    });
    await expectOlderCopyRefused<AccountsChoices>(sendIt, {
      url: `${LINK}/codes`,
      read: `${LINK}/choices`,
      bodies: [listed('Suspense'), listed('To sort out')],
    });
    expect((await events(tenantA, 'finance.accounts_link.codes_changed')).at(-1)?.changes).toEqual({
      'finance.accounts_item.external_id': {
        before: ['account 9000 Suspense'],
        after: ['account 9000 To sort out'],
      },
    });

    const mapped = ({ mappings }: AccountsChoices) =>
      mappings.find(({ key }) => key === grant.programme);
    const was = mapped(before);
    const mapping = (accountCode: string | null, optionId: string | null) => ({
      subject: 'programme',
      key: grant.programme,
      accountCode,
      incomeAccountCode: null,
      optionId,
    });
    await expectOlderCopyRefused<AccountsChoices>(sendIt, {
      url: `${LINK}/mappings`,
      read: `${LINK}/choices`,
      bodies: [mapping(null, null), mapping(null, was?.optionId ?? null)],
      timeOf: (choices) => mapped(choices)?.updatedAt,
    });
  });

  it('holds everything ready up to a day, in journals that balance, and says it is on nothing twice', async () => {
    const waiting = await ready();
    expect(waiting.flatMap(({ holds }) => holds)).toEqual([]);
    await refused(
      call(clerk, 'POST', `${LINK}/send`, {
        records: waiting.slice(0, 1).map(({ kind, sourceId, turn }) => ({ kind, sourceId, turn })),
      }),
      financeRefusals.accountsIsFile,
    );
    await refused(
      call(clerk, 'POST', FILES, { upTo: daysAgo(89), records: null }),
      financeRefusals.accountsFileEmpty,
    );
    made = await make(daysAgo(0));
    expect(made).toMatchObject({
      number: 1,
      status: 'made',
      records: waiting.length,
      // One was paid to somebody erased since.
      unnamed: 1,
      kinds: [{ kind: 'payment', records: waiting.length }],
      lines: waiting.length * 2,
      filename: 'accounts-file-1.csv',
    });
    expect(await ready()).toEqual([]);
    expect((await overview()).counts).toMatchObject({ waiting: waiting.length, files: 1 });

    const { text } = await ok<AccountsFileText>(call(clerk, 'GET', `${FILES}/${made.id}/text`));
    const rows = text
      .trimEnd()
      .split('\r\n')
      .slice(1)
      .map((row) => row.replace(/"[^"]*"/g, '').split(','));
    const side = (word: string) =>
      rows
        .filter(([type]) => type === word)
        .reduce((sum, row) => sum + Math.round(Number(row[7]) * 100), 0);
    expect(side('JD')).toBe(made.totalMinor);
    expect(side('JC')).toBe(made.totalMinor);
    // The award's own programme goes to its department.
    expect(rows).toContainEqual(expect.arrayContaining(['JD', '4000', '10', '9000.00']));
    expect((await call(manager, 'GET', `${FILES}/${made.id}/text`)).statusCode).toBe(403);
  });

  it('is laid out again as the layout is now, with the same records', async () => {
    const { link } = await overview();
    const layout = link?.layout;
    const changed = {
      ...layout,
      separator: 'tab',
      header: false,
      columns: layout?.columns.slice(0, 8),
    };
    await refused(
      call(manager, 'PUT', `${LINK}/layout`, {
        ...changed,
        columns: [
          ...(changed.columns ?? []),
          { ...layout?.columns[3], categoryId: 'somewhere-else' },
        ],
      }),
      financeMessages.accountsCategory,
      400,
    );
    await ok(call(manager, 'PUT', `${LINK}/layout`, changed));
    const file = await ok<AccountsFileText>(call(clerk, 'GET', `${FILES}/${made.id}/text`));
    expect(file.filename).toBe('accounts-file-1.txt');
    expect(file.text.trimEnd().split('\r\n')).toHaveLength(made.lines);
  });

  it('gives everything back when it is taken back, and holds it again in the next', async () => {
    const back = await settle(made.id, 'take-back');
    expect(back).toMatchObject({ status: 'taken_back', records: made.records, lines: 0 });
    expect(await ready()).toHaveLength(made.records);
    await refused(
      call(clerk, 'POST', `${FILES}/${made.id}/imported`),
      financeRefusals.accountsFileNotMade,
    );
    await refused(
      call(clerk, 'GET', `${FILES}/${made.id}/text`),
      financeRefusals.accountsFileNotMade,
    );
    const [one] = await ready();
    const some = await ok<AccountsFileDetail>(
      call(clerk, 'POST', FILES, {
        upTo: null,
        records: [{ kind: one?.kind, sourceId: one?.sourceId, turn: one?.turn }],
      }),
      201,
    );
    expect(some).toMatchObject({ number: 2, records: 1 });
    made = await make(daysAgo(0));
    expect(made).toMatchObject({ number: 3 });
  });

  it('counts as in the accounts once a member says it was imported, and can be put back', async () => {
    const { counts } = await overview();
    const done = await settle(made.id, 'imported');
    expect(done).toMatchObject({ status: 'imported', settledBy: made.madeBy });
    expect((await overview()).counts).toMatchObject({
      sent: made.records,
      files: counts.files - 1,
    });
    await refused(
      call(clerk, 'POST', `${FILES}/${made.id}/take-back`),
      financeRefusals.accountsFileNotMade,
    );
    await settle(made.id, 'not-imported');
    expect((await overview()).counts).toMatchObject({ sent: 0, files: counts.files });
    await refused(
      call(clerk, 'POST', `${FILES}/${made.id}/not-imported`),
      financeRefusals.accountsFileNotImported,
    );
    await settle(made.id, 'imported');
    const history = await ok<{ events: { action: string }[] }>(
      call(clerk, 'GET', `${FILES}/${made.id}/history`),
    );
    expect(history.events.map(({ action }) => action)).toEqual([
      'finance.accounts_file.imported',
      'finance.accounts_file.not_imported',
      'finance.accounts_file.imported',
      'finance.accounts_file.made',
    ]);
  });

  it('shows what was taken back here after it went in, until a member says it was put right', async () => {
    const [record] = await records(`?file=${made.id}`);
    await asMigratorIn(tenantA.id, async (client) => {
      const guards = 'ALTER TABLE finance.payment_request %s TRIGGER USER';
      await client.query(guards.replace('%s', 'DISABLE'));
      await client.query(
        "UPDATE finance.payment_request SET status = 'cancelled', paid_on = NULL, cancelled_at = now(), cancelled_by = requested_by WHERE id = $1",
        [record?.sourceId],
      );
      await client.query(guards.replace('%s', 'ENABLE'));
    });
    expect(await records('?show=differs')).toMatchObject([
      { id: record?.id, difference: 'gone_here', file: { number: 3 } },
    ]);
    const right = `${LINK}/records/${record?.id ?? ''}/put-right`;
    expect(await ok<AccountsRecordDetail>(call(clerk, 'POST', right))).toMatchObject({
      difference: null,
      putRightAt: expect.any(String) as string,
    });
    await refused(call(clerk, 'POST', right), financeRefusals.accountsNotDifferent);
  });

  it('lists the files newest first, to their own organisation alone', async () => {
    const list = await ok<AccountsFileList>(call(clerk, 'GET', FILES));
    expect(list.files.map(({ number, status }) => [number, status])).toEqual([
      [3, 'imported'],
      [2, 'made'],
      [1, 'taken_back'],
    ]);
    expect((await call(clerkB, 'GET', `${FILES}/${made.id}`)).statusCode).toBe(404);
    expect((await call(clerkB, 'POST', `${FILES}/${made.id}/imported`)).statusCode).toBe(404);
  });

  it('shows a payment sent back once more each time its return is undone and recorded again', async () => {
    const releaser = await addActor(tenantA, ['payments_releaser']);
    const source = await pay(randomUUID(), 12_500, daysAgo(2));
    const sentBack = () =>
      ok(
        call(releaser, 'POST', `/payments/requests/${source}/return`, {
          returnedOn: daysAgo(1),
          reason: 'account_closed',
        }),
      );
    const undo = () => ok(call(releaser, 'POST', `/payments/requests/${source}/return/undo`));
    const { link } = await overview();
    await save({ sends: ['payments', 'returns'] }, link);
    await sentBack();
    const file = await make(daysAgo(0));
    expect(file.kinds).toContainEqual(expect.objectContaining({ kind: 'return', records: 1 }));
    await settle(file.id, 'imported');
    const record = (await records(`?file=${file.id}&kind=return`)).find(
      ({ sourceId }) => sourceId === source,
    );
    const now = () =>
      ok<AccountsRecordDetail>(call(clerk, 'GET', `${LINK}/records/${record?.id ?? ''}`));
    const right = () => ok(call(clerk, 'POST', `${LINK}/records/${record?.id ?? ''}/put-right`));
    expect((await now()).difference).toBeNull();

    await undo();
    expect((await now()).difference).toBe('gone_here');
    await right();
    expect((await now()).difference).toBeNull();
    await sentBack();
    expect((await now()).difference).toBe('back_here');
    expect(await records('?show=differs')).toMatchObject([{ id: record?.id }]);
    await right();
    expect((await now()).difference).toBeNull();
    await undo();
    expect((await now()).difference).toBe('gone_here');
  });
});
