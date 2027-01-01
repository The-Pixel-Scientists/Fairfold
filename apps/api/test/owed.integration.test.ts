// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Money owed back (issue 390, ADR 0073) through the whole API and the
// worker's reminder job, against the test database: recorded with its
// dates, received against a grant and taken back out, chased by email and
// by note, written off only once another member approves, cancelled and
// opened again, and never another organisation's.

import { randomUUID } from 'node:crypto';

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { financeMessages, financeRefusals } from '@pixel-scientists/finance/contracts';
import { awardMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import {
  addSubmission,
  decisionRow,
  release,
} from '../../../packages/db/test/grants/decision-fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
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
  TPS_API_PORT: '41178',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const auth = testAuth();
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
const modules = composeModules({
  publicTenants: database.publicTenants,
  mail,
  jobs: await database.startJobs(() => undefined),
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

interface Owed {
  id: string;
  reference: string;
  state: string;
  leftMinor: number;
  lateMinor: number;
  readyToChase: boolean;
  writeOffWaiting: boolean;
  grant: { id: string; path: string } | null;
  plans: { version: number; reason: string; dates: { dueOn: string; coveredMinor: number }[] }[];
  receipts: { id: string; voided: boolean; onGrant: boolean }[];
  chases: { id: string; way: string; to: string | null; status: string; body: string | null }[];
  writeOffs: { id: string; status: string; amountMinor: number; canDecide: boolean }[];
}

interface Problem {
  detail?: string;
  errors?: { field: string; message: string }[];
}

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

async function ok<T = Owed>(answer: ReturnType<typeof call>, status = 200): Promise<T> {
  const response = await answer;
  expect(response.statusCode, response.body).toBe(status);
  return response.json<T>();
}

async function refused(answer: ReturnType<typeof call>, detail: string, status = 409) {
  const response = await answer;
  expect(response.statusCode, response.body).toBe(status);
  expect(response.json<Problem>().detail).toBe(detail);
}

const OWED = '/payments/owed';
const YEAR = new Date().getUTCFullYear();
const LAST = `${String(YEAR - 1)}-01-15`;
const NEXT = `${String(YEAR + 1)}-06-15`;

let tenantA: TestTenant;
let clerk: Actor;
let approver: Actor;
let releaser: Actor;
let lead: Actor;
let clerkB: Actor;
let trust: string;
let contact: string;
let email: string;
let grant: string;

const owedInput = (change: object = {}) => ({
  payerPartyId: trust,
  kindKey: 'unspent',
  reference: null,
  agreedOn: LAST,
  reason: 'The hall cost less than planned.',
  amountMinor: 50_000,
  currency: 'GBP',
  grantId: null,
  dates: [
    { dueOn: LAST, amountMinor: 20_000 },
    { dueOn: NEXT, amountMinor: 30_000 },
  ],
  ...change,
});

const make = (change: object = {}, status = 201) =>
  ok(call(clerk, 'POST', OWED, owedInput(change)), status);

beforeAll(async () => {
  const [a, b] = await Promise.all([createTestTenant(), createTestTenant()]);
  tenantA = a;
  [clerk, approver, releaser, lead, clerkB] = await Promise.all([
    addActor(a, ['payments_preparer']),
    addActor(a, ['payments_approver']),
    addActor(a, ['payments_releaser']),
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
    await addPerson(client, a, {
      user_id: clerk.userId,
      given_name: 'Carys',
      family_name: 'Clerk',
    });
    email = `${randomUUID()}@example.test`;
    contact = await addPerson(client, a, { given_name: 'Priya', family_name: 'Shah', email });
    await insertRow(client, 'party.relationship', {
      tenant_id: a.id,
      type: 'contact_for',
      subject_id: contact,
      subject_kind: 'person',
      object_id: trust,
      object_kind: 'organisation',
    });
    const made = await addSubmission(client, a);
    await client.query('UPDATE grants.application SET organisation_id = $2 WHERE id = $1', [
      made.application,
      trust,
    ]);
    const decision = await insertRow(client, 'grants.decision', decisionRow(a, made));
    await release(client, decision, made.manager);
    grant = made.application;
  });
  // The grant was paid £1,000 before Payments was used.
  await ok(
    call(lead, 'PUT', `/submissions/${grant}/payments`, {
      payments: [
        { dueOn: LAST, amountMinor: 100_000, basis: 'liability', condition: '', paidOn: LAST },
      ],
    }),
  );
}, 60_000);

afterAll(async () => {
  await worker.destroy();
  await api.close();
  await database.close();
});

describe('recording money owed', () => {
  it('gives it the next reference and works out where it stands', async () => {
    const first = await make();
    const second = await make();
    expect(first.reference).toBe('OWED-0001');
    expect(second.reference).toBe('OWED-0002');
    expect(first).toMatchObject({
      state: 'late',
      leftMinor: 50_000,
      lateMinor: 20_000,
      readyToChase: true,
    });
    const list = await ok<{ owed: Owed[]; total: number; left: object[] }>(
      call(releaser, 'GET', `${OWED}?show=late&q=riverside`),
    );
    expect(list.total).toBe(2);
    expect(list.left).toEqual([{ currency: 'GBP', amountMinor: 100_000 }]);
    const overview = await ok<{ totals: object[]; counts: object }>(
      call(releaser, 'GET', '/payments/owed-overview'),
    );
    expect(overview.totals).toEqual([
      { currency: 'GBP', leftMinor: 100_000, lateMinor: 40_000, dueSoonMinor: 0 },
    ]);
    expect(overview.counts).toMatchObject({ open: 2, late: 2, readyToChase: 2 });
  });

  it('refuses a payer, a kind, a date or a reference that will not do', async () => {
    await refused(
      call(clerk, 'POST', OWED, owedInput({ payerPartyId: randomUUID() })),
      financeMessages.owedPayer,
      400,
    );
    await refused(
      call(clerk, 'POST', OWED, owedInput({ kindKey: 'loan' })),
      financeMessages.owedKind,
      400,
    );
    await refused(
      call(clerk, 'POST', OWED, owedInput({ agreedOn: NEXT })),
      financeMessages.owedAgreedOn,
      400,
    );
    await refused(
      call(clerk, 'POST', OWED, owedInput({ reference: 'OWED-0001' })),
      financeMessages.owedReferenceTaken,
      400,
    );
  });

  it('needs the duty to change it, and is not found for another organisation', async () => {
    expect((await call(approver, 'POST', OWED, owedInput())).statusCode).toBe(403);
    const { id } = await make();
    expect((await call(clerkB, 'GET', `${OWED}/${id}`)).statusCode).toBe(404);
    expect((await call(clerkB, 'POST', `${OWED}/${id}/cancel`, { reason: 'No.' })).statusCode).toBe(
      404,
    );
    expect((await call(clerkB, 'POST', OWED, owedInput())).statusCode).toBe(400);
  });

  it('keeps the dates it replaces, with why they changed', async () => {
    const { id } = await make();
    const dates = [{ dueOn: NEXT, amountMinor: 50_000 }];
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/plans`, {
        dates: [{ dueOn: NEXT, amountMinor: 1 }],
        reason: 'They asked.',
      }),
      financeMessages.owedTotal,
      400,
    );
    const planned = await ok(
      call(clerk, 'POST', `${OWED}/${id}/plans`, { dates, reason: 'They asked for more time.' }),
    );
    expect(planned.state).toBe('open');
    expect(planned.plans.map((plan) => [plan.version, plan.reason, plan.dates.length])).toEqual([
      [2, 'They asked for more time.', 1],
      [1, '', 2],
    ]);
  });
});

describe('money that comes in', () => {
  it('covers the oldest date first, never more than is owed, and can be taken back out', async () => {
    const { id } = await make();
    const receive = (amountMinor: number, receivedOn = LAST) =>
      call(clerk, 'POST', `${OWED}/${id}/receipts`, {
        receivedOn,
        amountMinor,
        reference: null,
        note: '',
      });
    await refused(receive(50_001), financeMessages.owedOver, 400);
    await refused(receive(1, NEXT), financeMessages.owedReceivedOn, 400);
    const part = await ok(receive(25_000));
    expect(part).toMatchObject({ state: 'open', leftMinor: 25_000, lateMinor: 0 });
    expect(part.plans[0]?.dates.map((date) => date.coveredMinor)).toEqual([20_000, 5_000]);
    expect((await ok(receive(25_000))).state).toBe('settled');
    await refused(receive(1), financeRefusals.owedSettled);

    const receiptId = part.receipts[0]?.id ?? '';
    const voided = await ok(call(clerk, 'POST', `${OWED}/${id}/receipts/${receiptId}/void`));
    expect(voided.leftMinor).toBe(25_000);
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/receipts/${receiptId}/void`),
      financeRefusals.owedReceiptVoided,
    );
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/cancel`, { reason: 'Made in error.' }),
      financeRefusals.owedReceivedKept,
    );
  });

  it('is on the grant it came from in the same step, and is taken out of both together', async () => {
    type Award = { repaidMinor: number; repayments: { id: string; status: string }[] };
    const award = () => ok<Award>(call(lead, 'GET', `/submissions/${grant}/award`));
    // The form knows them by who owes the money, or by the grant.
    for (const known of [`payer=${trust}`, `grant=${grant}`]) {
      expect(await ok<object>(call(clerk, 'GET', `/payments/owed-choices?${known}`))).toMatchObject(
        {
          payer: { id: trust },
          currencies: ['GBP'],
          grants: [{ id: grant, paidMinor: 100_000, repaidMinor: 0 }],
        },
      );
    }
    expect(await ok<object>(call(clerk, 'GET', '/payments/owed-choices'))).toMatchObject({
      payer: null,
      grants: [],
    });
    await refused(
      call(
        clerk,
        'POST',
        OWED,
        owedInput({
          grantId: grant,
          amountMinor: 100_001,
          dates: [{ dueOn: NEXT, amountMinor: 100_001 }],
        }),
      ),
      financeMessages.owedGrantUnpaid,
      400,
    );
    const { id, grant: named } = await make({ grantId: grant });
    expect(named).toMatchObject({ id: grant, path: `/grants/${grant}` });
    const received = await ok(
      call(clerk, 'POST', `${OWED}/${id}/receipts`, {
        receivedOn: LAST,
        amountMinor: 20_000,
        reference: 'BACS 77',
        note: '',
      }),
    );
    expect(received.receipts[0]?.onGrant).toBe(true);
    const repaid = await award();
    expect(repaid.repaidMinor).toBe(20_000);
    await refused(
      call(lead, 'POST', `/submissions/${grant}/repayments/${repaid.repayments[0]?.id ?? ''}/void`),
      awardMessages.repaymentInPayments,
    );
    await ok(call(clerk, 'POST', `${OWED}/${id}/receipts/${received.receipts[0]?.id ?? ''}/void`));
    expect(await award()).toMatchObject({ repaidMinor: 0, repayments: [{ status: 'voided' }] });
  });

  it('is owed on a grant once, however many records it is over (#1143)', async () => {
    const owed = (amountMinor: number) =>
      owedInput({ grantId: grant, amountMinor, dates: [{ dueOn: NEXT, amountMinor }] });
    // The test before this one left 50,000 owed of the 100,000 paid.
    expect(
      await ok<object>(call(clerk, 'GET', `/payments/owed-choices?grant=${grant}`)),
    ).toMatchObject({ grants: [{ id: grant, paidMinor: 100_000, owedMinor: 50_000 }] });
    await refused(call(clerk, 'POST', OWED, owed(50_001)), financeMessages.owedGrantOwed, 400);
    const { id } = await ok(call(clerk, 'POST', OWED, owed(50_000)), 201);
    // One that is cancelled leaves room for another, and cannot come back beside it.
    await ok(call(clerk, 'POST', `${OWED}/${id}/cancel`, { reason: 'Recorded twice.' }));
    const other = await ok(call(clerk, 'POST', OWED, owed(40_000)), 201);
    await refused(call(clerk, 'POST', `${OWED}/${id}/reopen`), financeRefusals.owedAgain);
    await ok(call(clerk, 'POST', `${OWED}/${other.id}/cancel`, { reason: 'Recorded twice.' }));
    expect(await ok(call(clerk, 'POST', `${OWED}/${id}/reopen`))).toMatchObject({
      leftMinor: 50_000,
    });
  });

  it('is paid off by a repayment recorded on the grant itself (#1221)', async () => {
    const repay = (amountMinor: number, another = false) =>
      call(lead, 'POST', `/submissions/${grant}/repayments`, {
        amountMinor,
        receivedOn: LAST,
        reference: 'BACS 78',
        note: '',
        ...(another ? { another } : {}),
      });
    const award = () =>
      ok<{
        repaidMinor: number;
        owedMinor: number;
        repayments: { id: string; status: string }[];
      }>(call(lead, 'GET', `/submissions/${grant}/award`));
    const open = async () =>
      (
        await ok<{ owed: { id: string; leftMinor: number }[] }>(
          call(clerk, 'GET', `${OWED}?show=open&grant=${grant}&q=&page=1`),
        )
      ).owed.filter(({ leftMinor }) => leftMinor > 0);
    // The tests before this one left 50,000 owed twice, of the 100,000 paid.
    expect((await open()).map(({ leftMinor }) => leftMinor)).toEqual([50_000, 50_000]);
    const { repaidMinor } = await ok<{ repaidMinor: number }>(repay(60_000));
    expect(repaidMinor).toBe(60_000);
    const [left, ...others] = await open();
    expect(others).toEqual([]);
    expect(left?.leftMinor).toBe(40_000);
    const now = await award();
    const held = now.repayments.find(({ status }) => status === 'recorded')?.id ?? '';
    await refused(
      call(lead, 'POST', `/submissions/${grant}/repayments/${held}/void`),
      awardMessages.repaymentInPayments,
    );

    // While a write-off waits nothing is received against it, and the grant says so too.
    const asked = await ok(
      call(clerk, 'POST', `${OWED}/${left?.id ?? ''}/write-offs`, { reason: 'They cannot pay.' }),
    );
    await refused(repay(40_000), awardMessages.repaymentWriteOff);
    await ok(
      call(
        clerk,
        'POST',
        `${OWED}/${left?.id ?? ''}/write-offs/${asked.writeOffs[0]?.id ?? ''}/withdraw`,
      ),
    );
    await ok(repay(40_000));
    expect(await open()).toEqual([]);
    expect(await award()).toMatchObject({ repaidMinor: 100_000, owedMinor: 0 });
  });
});

describe('chasing it', () => {
  it('fills in the wording, emails a contact once and records it, and notes a call', async () => {
    const { id, reference } = await make();
    const choices = await ok<{
      people: { id: string; name: string; canEmail: boolean }[];
      templates: { key: string; subject: string; body: string }[];
    }>(call(clerk, 'GET', `${OWED}/${id}/reminder-choices`));
    expect(choices.people).toEqual([{ id: contact, name: 'Priya Shah', canEmail: true }]);
    const template = choices.templates.find(({ key }) => key === 'first_reminder');
    expect(template?.body).toContain('Dear Riverside Community Trust,');
    expect(template?.body).toContain('£200');
    expect(template?.body).toContain(reference);

    const reminder = {
      personId: contact,
      templateKey: 'first_reminder',
      subject: template?.subject,
      body: template?.body,
    };
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/reminders`, { ...reminder, personId: randomUUID() }),
      financeMessages.owedPerson,
      400,
    );
    const queued = await ok(call(clerk, 'POST', `${OWED}/${id}/reminders`, reminder));
    expect(queued.chases[0]).toMatchObject({ way: 'email', to: 'Priya Shah', status: 'waiting' });
    expect(queued.readyToChase).toBe(false);

    const job = workerModuleJobs(mail).find(({ queue }) => queue.name === 'finance.owed_email');
    const chaseId = queued.chases[0]?.id ?? '';
    const run = () =>
      withTenant(worker, trustedTenantId(tenantA.id), (trx) =>
        Promise.resolve(
          job?.handler(trx, {
            id: randomUUID(),
            data: { chaseId },
            context: {
              sender: { insert: () => Promise.resolve(null) },
              requestId: randomUUID(),
              causingUserId: clerk.id,
            },
          } as never),
        ),
      );
    await run();
    await run();
    expect(emails.filter((sent) => sent.to === email)).toHaveLength(1);

    const noted = await ok(
      call(clerk, 'POST', `${OWED}/${id}/chases`, {
        way: 'call',
        chasedOn: LAST,
        note: 'They will pay on Friday.',
      }),
    );
    expect(noted.chases.map((chase) => [chase.way, chase.status])).toEqual([
      ['email', 'sent'],
      ['call', 'noted'],
    ]);
    const history = await ok<{ events: { action: string }[] }>(
      call(releaser, 'GET', `${OWED}/${id}/history`),
    );
    expect(history.events.map((event) => event.action)).toContain('finance.owed.reminder_sent');
    expect(JSON.stringify(history)).not.toContain('Friday');
  });
});

describe('chasing two people at once', () => {
  it('puts an email on the queue for each reminder', async () => {
    const chases: string[] = [];
    for (const { id } of [await make(), await make()]) {
      const queued = await ok(
        call(clerk, 'POST', `${OWED}/${id}/reminders`, {
          personId: contact,
          templateKey: 'first_reminder',
          subject: 'Money owed',
          body: 'Please pay.',
        }),
      );
      chases.push(queued.chases[0]?.id ?? '');
    }
    const { rows } = await asMigratorIn(tenantA.id, (client) =>
      client.query<{ chase: string }>(
        `SELECT data ->> 'chaseId' AS chase FROM pgboss.job
          WHERE name = 'finance.owed_email' AND data ->> 'chaseId' = ANY ($1)`,
        [chases],
      ),
    );
    expect(rows.map(({ chase }) => chase).toSorted()).toEqual(chases.toSorted());
  });
});

describe('writing it off', () => {
  it('takes another member, holds everything else while it waits, and can be opened again', async () => {
    const { id } = await make();
    const asked = await ok(
      call(clerk, 'POST', `${OWED}/${id}/write-offs`, { reason: 'The charity has closed.' }),
    );
    const writeOff = asked.writeOffs[0]?.id ?? '';
    expect(asked).toMatchObject({ writeOffWaiting: true, readyToChase: false });
    const at = `${OWED}/${id}/write-offs/${writeOff}`;
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/receipts`, {
        receivedOn: LAST,
        amountMinor: 1,
        reference: null,
        note: '',
      }),
      financeRefusals.owedWriteOffWaiting,
    );
    expect((await call(clerk, 'POST', `${at}/approve`)).statusCode).toBe(403);
    expect((await call(approver, 'POST', `${at}/approve`, undefined, true)).statusCode).toBe(403);
    expect((await ok(call(approver, 'GET', `${OWED}/${id}`))).writeOffs[0]?.canDecide).toBe(true);
    const done = await ok(call(approver, 'POST', `${at}/approve`));
    expect(done).toMatchObject({ state: 'written_off', leftMinor: 0 });
    await refused(call(approver, 'POST', `${at}/approve`), financeRefusals.owedWriteOffSettled);
    expect((await ok(call(clerk, 'POST', `${OWED}/${id}/reopen`))).leftMinor).toBe(50_000);
    const [event] = (await events(tenantA, 'finance.owed.reopened')).filter(
      (row) => row.entity_id === id,
    );
    expect(event?.changes).toMatchObject({
      'finance.owed.close_reason': { before: 'The charity has closed.', after: '' },
    });
  });

  it('is rejected with a reason or withdrawn by whoever asked, and leaves it owed', async () => {
    const { id } = await make();
    const ask = () => ok(call(clerk, 'POST', `${OWED}/${id}/write-offs`, { reason: 'Small.' }));
    const first = (await ask()).writeOffs[0]?.id ?? '';
    const rejected = await ok(
      call(approver, 'POST', `${OWED}/${id}/write-offs/${first}/reject`, {
        reasonCode: 'missing_evidence',
      }),
    );
    expect(rejected).toMatchObject({ state: 'late', writeOffWaiting: false });
    const second = (await ask()).writeOffs[0]?.id ?? '';
    const withdrawn = await ok(call(clerk, 'POST', `${OWED}/${id}/write-offs/${second}/withdraw`));
    expect(withdrawn.writeOffs.map((writeOff) => writeOff.status)).toEqual([
      'withdrawn',
      'rejected',
    ]);
    // Withdrawing it does not make it one person's to end (#1139).
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/cancel`, { reason: 'Not worth chasing.' }),
      financeRefusals.owedWriteOffAsked,
    );
  });

  it('is cancelled where it was never owed, and the list says by whom and why (#1139)', async () => {
    const { id } = await make();
    const cancelled = await ok(
      call(clerk, 'POST', `${OWED}/${id}/cancel`, { reason: 'Recorded twice.' }),
    );
    expect(cancelled.state).toBe('cancelled');
    await refused(
      call(clerk, 'POST', `${OWED}/${id}/cancel`, { reason: 'Again.' }),
      financeRefusals.owedClosed,
    );
    const { owed } = await ok<{ owed: { id: string; closed: object | null }[] }>(
      call(approver, 'GET', `${OWED}?show=closed`),
    );
    expect(owed.find((one) => one.id === id)?.closed).toEqual({
      at: expect.any(String) as unknown,
      by: 'Carys Clerk',
      reason: 'Recorded twice.',
    });
  });
});

describe('its details, saved from a copy somebody has changed since (ADR 0089)', () => {
  it('are refused, then saved from the new copy, and the history keeps what was written before', async () => {
    const { id, reference } = await make();
    const details = (reason: string) => ({
      kindKey: 'unspent',
      reference,
      agreedOn: LAST,
      reason,
    });
    await expectOlderCopyRefused(
      (method, url, body, headers) => call(clerk, method, url, body, false, headers),
      {
        url: `${OWED}/${id}`,
        bodies: [details('The hall cost much less.'), details('The hall was lent for nothing.')],
      },
    );
    const { events: history } = await ok<{ events: { changes: object[] }[] }>(
      call(clerk, 'GET', `${OWED}/${id}/history`),
    );
    expect(JSON.stringify(history)).toContain('The hall cost much less.');
    expect(JSON.stringify(history)).toContain('The hall cost less than planned.');
  });
});

describe('the organisation’s own words', () => {
  it('saves its kinds and reminders, and keeps every kind it has saved', async () => {
    const path = '/payments/owed-settings';
    type Settings = { kinds: { key: string }[]; templates: object[]; chaseDays: number };
    const { kinds: known, templates } = await ok<Settings>(call(clerk, 'GET', path));
    const shipped = { kinds: known, templates, chaseDays: 14 };
    const kinds = [
      ...shipped.kinds,
      { key: 'match_funding', label: 'Match funding', about: '', archived: false },
    ];
    await ok(call(clerk, 'PUT', path, { ...shipped, kinds, chaseDays: 7 }));
    expect((await ok<Settings>(call(releaser, 'GET', path))).chaseDays).toBe(7);
    await refused(call(clerk, 'PUT', path, shipped), financeMessages.owedKindKept, 400);
  });
});
