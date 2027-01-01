// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' routes through the whole API against the test database, as
// app_api: sessions proved to the database, the policy, the module switch,
// the approval service with its shipped workflows stored on first use,
// row-level security, the triggers of migrations 0143 and 0144, and the
// audit log, for two organisations. The last part lowers both approvals to
// one approver through the settings route (migration 0145) and pays a run.
// Before that, grants sends an instalment of an award to Payments (migration
// 0146) and reads back that it was paid.

import { createHash, randomUUID } from 'node:crypto';

import { financeRefusals } from '@pixel-scientists/finance/contracts';
import {
  awardMessages,
  lifecycleMessages,
  financeMessages as grantsMessages,
  termsMessages,
  type Award,
  type Terms,
  type VariationRequestList,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { committedAs } from '../../../packages/db/test/app/workflow-fixtures.ts';
import { addList, matchRow, runRow } from '../../../packages/db/test/assure/fixtures.ts';
import { addRequest, endCoolingOff } from '../../../packages/db/test/finance/fixtures.ts';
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
import { loadConfig, Secret } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { createLogger } from '../src/logger.ts';
import { composeModules, delegatedAuthority } from '../src/modules.ts';
import { approvalKinds, createWorkflowService } from '../src/platform/approvals/index.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused } from './older-copy.ts';
import { events, versions } from './settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from './support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const SECRET = 'a-test-secret-that-is-at-least-32-bytes';
const DETAILS = {
  kind: 'uk',
  accountName: 'Riverside Community Trust',
  sortCode: '12-34-56',
  accountNumber: '0012 3456',
};

const { database: settings } = loadConfig({
  ...process.env,
  ...smtpTestSettings,
  TPS_API_PORT: '41177',
  TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
});
const logger = createLogger({ level: 'silent' });
const database = openDatabase(settings, logger);
const auth = testAuth();
// Changing a grant's conditions once it is agreed queues an email; no worker runs here.
const jobs = await database.startJobs(() => undefined);
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  workflow: createWorkflowService(approvalKinds, () => Promise.resolve(), delegatedAuthority),
  ...composeModules({
    publicTenants: database.publicTenants,
    jobs,
    settings: {
      crm: undefined,
      marketing: undefined,
      forms: undefined,
      assure: { registryKeys: {}, sanctionsListUrl: undefined },
      finance: { bankDetails: { current: 1, versions: new Map([[1, new Secret(SECRET)]]) } },
    },
  }),
});

interface Answer<T> {
  readonly status: number;
  readonly body: T;
}

/** A request as `actor`, signed in again just now unless `stale`. */
async function call<T = Record<string, unknown>>(
  actor: Actor,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  payload?: object,
  stale = false,
  base = '/api/console/payments',
  headers: Readonly<Record<string, string>> = {},
): Promise<Answer<T>> {
  const session = testSession({
    userId: actor.userId,
    tenant: actor.tenant.id,
    recentAuthAt: stale ? null : new Date(),
  });
  const response = await api.inject({
    method,
    url: `${base}${path}`,
    headers: {
      ...headers,
      ...auth.as({ app: 'console', session }, actor.token),
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
    },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: response.statusCode, body: response.json<T>() };
}

async function ok<T = Record<string, unknown>>(
  answer: Promise<Answer<T>>,
  status = 200,
): Promise<T> {
  const { status: got, body } = await answer;
  expect(got, JSON.stringify(body)).toBe(status);
  return body;
}

const refused = async (
  answer: Promise<Answer<{ detail?: string }>>,
  code: keyof typeof financeRefusals,
) => {
  const { status, body } = await answer;
  expect(status, JSON.stringify(body)).toBe(409);
  expect(body.detail).toBe(financeRefusals[code]);
};

interface Version {
  id: string;
  status: string;
  accountLast4: string | null;
  activeFrom: string | null;
  verifiedBy: string[];
  sameDetailsElsewhere: boolean;
  approval: {
    approvals: number;
    requiredApprovals: number;
    status: string;
    canDecide: boolean;
    needsAuthority: boolean;
  };
}

interface Run {
  id: string;
  status: string;
  itemCount: number;
  totalMinor: number;
  releaseProblem: string | null;
  releaseCount: number;
  paidOn: string | null;
  fileSha256: string | null;
  people: {
    madeBy: string | null;
    approvedBy: string[];
    releasedBy: string | null;
    paidBy: string | null;
  };
  items: { requestId: string; payeeName: string; accountLast4: string; newAccount: boolean }[];
  skipped?: { requestId: string; reason: string }[];
}

let tenantA: TestTenant;
let tenantB: TestTenant;
let tenantOff: TestTenant;
/** Enters bank details and makes runs. */
let clerk: Actor;
let checkerA: Actor;
let checkerB: Actor;
/** Approves runs, and approved no bank details. */
let signer: Actor;
let releaser: Actor;
let reviewer: Actor;
let clerkB: Actor;
let clerkOff: Actor;
let trust: string;
let club: string;

const organisation = (tenant: TestTenant, name: string) =>
  asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant, { name }));

beforeAll(async () => {
  [tenantA, tenantB, tenantOff] = await Promise.all([
    createTestTenant(),
    createTestTenant(),
    createTestTenant(),
  ]);
  [clerk, checkerA, checkerB, signer, releaser, reviewer, clerkB, clerkOff] = await Promise.all([
    addActor(tenantA, ['payments_preparer']),
    addActor(tenantA, ['payments_approver']),
    addActor(tenantA, ['payments_approver']),
    addActor(tenantA, ['payments_approver']),
    addActor(tenantA, ['payments_releaser']),
    addActor(tenantA, ['reviewer']),
    addActor(tenantB, ['payments_preparer']),
    addActor(tenantOff, ['payments_preparer']),
  ]);
  await switchModule(tenantA, 'finance');
  await switchModule(tenantB, 'finance');
  [trust, club] = await Promise.all([
    organisation(tenantA, 'Riverside Community Trust'),
    organisation(tenantA, 'Hilltop Youth Club'),
  ]);
  // A run names who took each step: the maker and releaser have names on record.
  await asMigratorIn(tenantA.id, async (client) => {
    await addPerson(client, tenantA, {
      user_id: clerk.userId,
      given_name: 'Carys',
      family_name: 'Clerk',
    });
    await addPerson(client, tenantA, {
      user_id: releaser.userId,
      given_name: 'Rhys',
      family_name: 'Releaser',
    });
  });
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

describe('who reaches Payments', () => {
  it('needs the tool switched on, and the permission for the duty', async () => {
    expect((await call(clerkOff, 'GET', '/payees')).status).toBe(404);
    expect((await call(reviewer, 'GET', '/payees')).status).toBe(403);
    expect((await call(releaser, 'POST', `/payees/${trust}/bank-details`, DETAILS)).status).toBe(
      403,
    );
    expect((await call(clerk, 'GET', '/payees')).status).toBe(200);
  });

  it('needs a fresh sign-in to enter bank details', async () => {
    const stale = await call(clerk, 'POST', `/payees/${trust}/bank-details`, DETAILS, true);
    expect(stale.status).toBe(403);
  });
});

describe('bank details', () => {
  let version: Version;

  it('are sealed on the way in, and ask for approval through a workflow stored on first use', async () => {
    version = await ok<Version>(call(clerk, 'POST', `/payees/${trust}/bank-details`, DETAILS), 201);
    expect(version).toMatchObject({
      status: 'proposed',
      accountLast4: '3456',
      verifiedBy: [],
      sameDetailsElsewhere: false,
      approval: { approvals: 0, requiredApprovals: 2, status: 'pending', canDecide: false },
    });

    const stored = await asMigratorIn(tenantA.id, async (client) => {
      const { rows } = await client.query<{
        account_number: Buffer;
        account_name: Buffer;
        fingerprint: Buffer;
      }>(
        'SELECT account_number, account_name, fingerprint FROM finance.bank_account_version WHERE id = $1',
        [version.id],
      );
      const definitions = await client.query<{ key: string; version: number; created_by: string }>(
        `SELECT d.key, v.version, v.created_by FROM app.workflow_definition d
           JOIN app.workflow_definition_version v ON v.definition_id = d.id`,
      );
      return { row: rows[0], definitions: definitions.rows };
    });
    expect(stored.row?.account_number.includes(Buffer.from('00123456'))).toBe(false);
    expect(stored.row?.account_name.includes(Buffer.from('Riverside'))).toBe(false);
    expect(stored.row?.fingerprint).toHaveLength(32);
    expect(stored.definitions).toEqual([
      { key: 'finance.bank_details', version: 1, created_by: clerk.id },
    ]);
    expect(await versions(tenantA, 'platform.workflow_definition')).toHaveLength(1);
    const [proposed] = await events(tenantA, 'finance.bank_details.proposed');
    expect(proposed).toMatchObject({ entity_id: version.id, actor_id: clerk.id });
    expect(JSON.stringify(proposed)).not.toContain('3456');
  });

  it('take one change for a payee at a time, and bad details not at all', async () => {
    await refused(call(clerk, 'POST', `/payees/${trust}/bank-details`, DETAILS), 'changeWaiting');
    const bad = await call(clerk, 'POST', `/payees/${club}/bank-details`, {
      ...DETAILS,
      accountNumber: '123',
    });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain('123"');
    expect(
      (await call(clerk, 'POST', `/payees/${randomUUID()}/bank-details`, DETAILS)).status,
    ).toBe(404);
  });

  it('are approved by two members who each checked them, never by whoever entered them', async () => {
    const approve = { method: 'phone_on_record' };
    expect((await call(clerk, 'POST', `/bank-details/${version.id}/approve`, approve)).status).toBe(
      403,
    );
    const stale = await call(
      checkerA,
      'POST',
      `/bank-details/${version.id}/approve`,
      approve,
      true,
    );
    expect(stale.status).toBe(403);

    const first = await ok<Version>(
      call(checkerA, 'POST', `/bank-details/${version.id}/approve`, approve),
    );
    expect(first).toMatchObject({
      status: 'proposed',
      verifiedBy: [checkerA.id],
      approval: { approvals: 1, status: 'pending', canDecide: false },
    });
    const seen = await ok<Version>(call(checkerB, 'GET', `/bank-details/${version.id}`));
    expect(seen.approval.canDecide).toBe(true);

    const second = await ok<Version>(
      call(checkerB, 'POST', `/bank-details/${version.id}/approve`, { method: 'in_person' }),
    );
    expect(second).toMatchObject({
      status: 'cooling_off',
      verifiedBy: [checkerA.id, checkerB.id],
      approval: { approvals: 2, status: 'approved' },
    });
    expect(new Date(second.activeFrom ?? 0).getTime()).toBeGreaterThan(Date.now() + 2 * 86_400_000);
    expect(await events(tenantA, 'finance.bank_details.verified')).toHaveLength(2);
    expect(await events(tenantA, 'finance.bank_details.approved')).toHaveLength(1);
  });

  it('show whole only to a member with that duty, on the record', async () => {
    expect((await call(clerk, 'POST', `/bank-details/${version.id}/reveal`)).status).toBe(403);
    const shown = await ok(call(checkerA, 'POST', `/bank-details/${version.id}/reveal`));
    expect(shown).toEqual({
      id: version.id,
      kind: 'uk',
      country: 'GB',
      accountName: 'Riverside Community Trust',
      sortCode: '123456',
      accountNumber: '00123456',
      rollNumber: '',
      iban: '',
      bic: '',
      bankCode: '',
    });
    const [viewed] = await events(tenantA, 'finance.bank_details.viewed');
    expect(viewed).toMatchObject({ entity_id: version.id, actor_id: checkerA.id });
  });

  it('are in use only once the cooling-off period is over', async () => {
    const listed = async () =>
      (
        await ok<{
          payees: { partyId: string; bankDetails: string; accountLast4: string | null }[];
        }>(call(clerk, 'GET', '/payees'))
      ).payees.find(({ partyId }) => partyId === trust);
    expect(await listed()).toMatchObject({ bankDetails: 'cooling_off', accountLast4: null });
    await endCoolingOff(tenantA, version.id);
    expect(await listed()).toMatchObject({ bankDetails: 'active', accountLast4: '3456' });
  });

  it('are deleted when rejected, and flagged when another payee has the same account', async () => {
    const same = await ok<Version>(
      call(clerk, 'POST', `/payees/${club}/bank-details`, DETAILS),
      201,
    );
    expect(same.sameDetailsElsewhere).toBe(true);
    const rejected = await ok<Version>(
      call(checkerA, 'POST', `/bank-details/${same.id}/reject`, { reason: 'payee_did_not_ask' }),
    );
    expect(rejected).toMatchObject({ status: 'rejected', accountLast4: null });
    await refused(call(checkerA, 'POST', `/bank-details/${same.id}/reveal`), 'detailsDeleted');
    await refused(
      call(checkerB, 'POST', `/bank-details/${same.id}/approve`, { method: 'in_person' }),
      'notWaiting',
    );

    // The same account written another way is still the same account.
    for (const written of [
      { ...DETAILS, rollNumber: 'A/123' },
      { kind: 'iban', accountName: DETAILS.accountName, iban: 'GB80NWBK12345600123456' },
    ]) {
      const again = await ok<Version>(
        call(clerk, 'POST', `/payees/${club}/bank-details`, written),
        201,
      );
      expect(again.sameDetailsElsewhere).toBe(true);
      await ok(
        call(checkerA, 'POST', `/bank-details/${again.id}/reject`, {
          reason: 'payee_did_not_ask',
        }),
      );
    }
  });

  it('can be withdrawn by whoever entered them, and stopped while cooling off', async () => {
    const other = { ...DETAILS, accountNumber: '87654321' };
    const mine = await ok<Version>(call(clerk, 'POST', `/payees/${club}/bank-details`, other), 201);
    expect(
      await ok<Version>(
        call(clerk, 'POST', `/bank-details/${mine.id}/withdraw`, { reason: 'entered_in_error' }),
      ),
    ).toMatchObject({ status: 'withdrawn' });

    const next = await ok<Version>(call(clerk, 'POST', `/payees/${club}/bank-details`, other), 201);
    const approve = { method: 'existing_portal_account' };
    await ok(call(checkerA, 'POST', `/bank-details/${next.id}/approve`, approve));
    await ok(call(checkerB, 'POST', `/bank-details/${next.id}/approve`, approve));
    const stopped = await ok<Version>(
      call(signer, 'POST', `/bank-details/${next.id}/stop`, { reason: 'suspected_fraud' }),
    );
    expect(stopped).toMatchObject({ status: 'withdrawn', accountLast4: '4321' });
    expect(await events(tenantA, 'finance.bank_details.stopped')).toHaveLength(1);
  });

  it("are never another organisation's to read", async () => {
    expect((await call(clerkB, 'GET', `/bank-details/${version.id}`)).status).toBe(404);
    expect((await call(clerkB, 'GET', `/payees/${trust}/bank-details`)).status).toBe(404);
    expect((await ok<{ payees: unknown[] }>(call(clerkB, 'GET', '/payees'))).payees).toEqual([]);
  });
});

describe('bank details abroad', () => {
  it('take an IBAN or an account with a BIC, and show them whole only on request', async () => {
    const [gemeinde, college] = await Promise.all([
      organisation(tenantA, 'Gemeindezentrum Beispiel'),
      organisation(tenantA, 'Example Community College'),
    ]);
    const iban = await ok<Version & { kind: string; country: string; bic: string | null }>(
      call(clerk, 'POST', `/payees/${gemeinde}/bank-details`, {
        kind: 'iban',
        accountName: 'Gemeindezentrum Beispiel e.V.',
        iban: 'de89 3704 0044 0532 0130 00',
        bic: 'cobadeffxxx',
      }),
      201,
    );
    expect(iban).toMatchObject({ kind: 'iban', country: 'DE', bic: 'COBADEFFXXX' });
    expect(iban.accountLast4).toBe('3000');
    const abroad = await ok<Version & { kind: string; country: string }>(
      call(clerk, 'POST', `/payees/${college}/bank-details`, {
        kind: 'international',
        accountName: 'Example Community College',
        country: 'US',
        bic: 'CHASUS33',
        accountNumber: '0001-2345-6789',
        bankCode: '021000021',
      }),
      201,
    );
    expect(abroad).toMatchObject({ kind: 'international', country: 'US', accountLast4: '6789' });
    expect(await ok(call(checkerA, 'POST', `/bank-details/${iban.id}/reveal`))).toMatchObject({
      kind: 'iban',
      iban: 'DE89370400440532013000',
      accountNumber: '',
      sortCode: '',
      bic: 'COBADEFFXXX',
    });
    expect(await ok(call(checkerA, 'POST', `/bank-details/${abroad.id}/reveal`))).toMatchObject({
      kind: 'international',
      accountNumber: '000123456789',
      bankCode: '021000021',
      bic: 'CHASUS33',
    });
    const bad = await call(clerk, 'POST', `/payees/${trust}/bank-details`, {
      kind: 'iban',
      accountName: 'Riverside Community Trust',
      iban: 'DE88 3704 0044 0532 0130 00',
    });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain('DE88');
  });
});

describe('payment runs', () => {
  let asked: string;
  let later: string;
  let unpayable: string;
  let run: Run;

  beforeAll(async () => {
    const member = { id: clerk.id, token: clerk.token };
    asked = await addRequest(tenantA, trust, member, { amount_minor: 250_000 });
    later = await addRequest(tenantA, trust, member, { amount_minor: 100, due_on: '2027-09-01' });
    unpayable = await addRequest(tenantA, club, member);
  });

  it('list what other tools have asked to be paid', async () => {
    const { requests } = await ok<{
      requests: { id: string; status: string; payable: boolean; payeeName: string }[];
    }>(call(releaser, 'GET', '/requests?status=waiting'));
    const found = (id: string) => requests.find((request) => request.id === id);
    expect(found(asked)).toMatchObject({
      status: 'waiting',
      payable: true,
      payeeName: 'Riverside Community Trust',
    });
    expect(found(unpayable)).toMatchObject({ payable: false, payeeName: 'Hilltop Youth Club' });
  });

  it('take the waiting payments whose payees can be paid, and say which they left', async () => {
    expect((await call(releaser, 'POST', '/runs', {})).status).toBe(403);
    run = await ok<Run>(call(clerk, 'POST', '/runs', {}), 201);
    expect(run).toMatchObject({ status: 'draft', itemCount: 2, totalMinor: 250_100 });
    expect(run.items.map(({ requestId }) => requestId)).toEqual([asked, later]);
    expect(run.items[0]).toMatchObject({
      payeeName: 'Riverside Community Trust',
      accountLast4: '3456',
      reference: `FF${asked.replaceAll('-', '').slice(0, 10).toUpperCase()}`,
      newAccount: true,
    });
    expect(run.skipped).toEqual([{ requestId: unpayable, reason: 'no_bank_details' }]);
    await refused(call(clerk, 'POST', '/runs', {}), 'nothingToPay');
    await refused(call(clerk, 'POST', `/requests/${asked}/cancel`), 'requestInRun');
  });

  it('are not released when everyone who approved them also approved the bank details', async () => {
    await refused(call(releaser, 'POST', `/runs/${run.id}/release`), 'runNotSubmitted');
    expect(await ok<Run>(call(clerk, 'POST', `/runs/${run.id}/submit`))).toMatchObject({
      status: 'submitted',
      releaseProblem: 'approval_needed',
    });
    // While it waits, only its maker can cancel it: nobody else can withdraw the request.
    const colleague = await addActor(tenantA, ['payments_preparer']);
    await refused(call(colleague, 'POST', `/runs/${run.id}/cancel`), 'runWaitingNotYours');
    expect(await ok<Run>(call(clerk, 'GET', `/runs/${run.id}`))).toMatchObject({
      status: 'submitted',
      approval: { status: 'pending' },
    });
    expect((await call(clerk, 'POST', `/runs/${run.id}/approve`)).status).toBe(403);
    await ok(call(checkerA, 'POST', `/runs/${run.id}/approve`));
    const approved = await ok<Run>(call(checkerB, 'POST', `/runs/${run.id}/approve`));
    expect(approved).toMatchObject({
      status: 'approved',
      releaseProblem: 'approvers_not_independent',
    });
    await refused(call(releaser, 'POST', `/runs/${run.id}/release`), 'runApproversNotIndependent');
    expect(await ok<Run>(call(clerk, 'POST', `/runs/${run.id}/cancel`))).toMatchObject({
      status: 'cancelled',
      // It keeps what it held (#1130).
      itemCount: run.itemCount,
      totalMinor: run.totalMinor,
      items: run.items.map(({ requestId }) => ({ requestId })),
    });
  });

  it('are released as a payment file once approved, and paid on the date the bank paid', async () => {
    run = await ok<Run>(call(clerk, 'POST', '/runs', { dueBy: '2027-06-30' }), 201);
    expect(run.items.map(({ requestId }) => requestId)).toEqual([asked]);
    await ok(call(clerk, 'POST', `/runs/${run.id}/submit`));
    await ok(call(checkerA, 'POST', `/runs/${run.id}/approve`));
    const approved = await ok<Run>(call(signer, 'POST', `/runs/${run.id}/approve`));
    expect(approved).toMatchObject({ status: 'approved', releaseProblem: null });

    expect((await call(clerk, 'POST', `/runs/${run.id}/release`)).status).toBe(403);
    expect((await call(releaser, 'POST', `/runs/${run.id}/release`, undefined, true)).status).toBe(
      403,
    );
    const file = await ok<{ fileName: string; csv: string; sha256: string; releaseCount: number }>(
      call(releaser, 'POST', `/runs/${run.id}/release`),
    );
    expect(file.csv.split('\r\n')[1]).toMatch(
      /^Riverside Community Trust,123456,00123456,,2500\.00,GBP,FF[0-9A-F]{10},2027-04-01,uk,GB,,,$/,
    );
    expect(file.sha256).toBe(createHash('sha256').update(file.csv).digest('hex'));
    expect(file.releaseCount).toBe(1);
    const [released] = await events(tenantA, 'finance.payment_run.released');
    expect(JSON.stringify(released?.changes)).toContain(file.sha256);
    expect(JSON.stringify(released)).not.toContain('00123456');

    const again = await ok<{ releaseCount: number }>(
      call(releaser, 'POST', `/runs/${run.id}/release`),
    );
    expect(again.releaseCount).toBe(2);

    const today = new Date().toISOString().slice(0, 10);
    // Tomorrow where the funder is has not happened yet, though it may have in another time zone (#1137).
    const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('en-CA', {
      timeZone: 'Europe/London',
    });
    const early = await call<{ errors?: object[] }>(releaser, 'POST', `/runs/${run.id}/paid`, {
      paidOn: tomorrow,
    });
    expect(early.status).toBe(400);
    expect(early.body.errors).toEqual([
      {
        field: 'body.paidOn',
        message: 'Enter the date the bank made the payments, today or earlier.',
      },
    ]);
    const paid = await ok<Run>(call(releaser, 'POST', `/runs/${run.id}/paid`, { paidOn: today }));
    expect(paid).toMatchObject({ status: 'paid', paidOn: today, fileSha256: file.sha256 });
    expect(paid.people).toEqual({
      madeBy: 'Carys Clerk',
      approvedBy: [],
      releasedBy: 'Rhys Releaser',
      paidBy: 'Rhys Releaser',
    });
    const { requests } = await ok<{ requests: { id: string; paidOn: string }[] }>(
      call(clerk, 'GET', '/requests?status=paid'),
    );
    expect(requests).toMatchObject([{ id: asked, paidOn: today }]);
    await refused(call(clerk, 'POST', `/runs/${run.id}/cancel`), 'runClosed');

    // The ledger holds it by the date paid, in the month's total too.
    type Ledger = {
      totals: { payments: number; paidMinor: number };
      months: { month: string; paidMinor: number }[];
      payments: { id: string; paidOn: string }[];
      truncated: boolean;
    };
    const ledger = await ok<Ledger>(call(clerk, 'GET', '/ledger'));
    expect(ledger.payments).toMatchObject([{ id: asked, paidOn: today }]);
    expect(ledger.totals).toEqual({
      payments: 1,
      paidMinor: 250_000,
      returned: 0,
      returnedMinor: 0,
    });
    expect(ledger.months.at(-1)).toMatchObject({ month: today.slice(0, 7), paidMinor: 250_000 });
    expect(ledger.months).toHaveLength(12);
    expect(ledger.truncated).toBe(false);
    const elsewhere = await ok<Ledger>(
      call(clerk, 'GET', `/ledger?payee=${randomUUID()}&from=2000-01-01`),
    );
    expect(elsewhere.totals.payments).toBe(0);
    const before = await ok<Ledger>(call(clerk, 'GET', '/ledger?from=2001-01-01&to=2001-12-31'));
    expect(before.payments).toEqual([]);
  });

  it('are matched to the lines of the bank’s export, and a match can be undone (ADR 0122)', async () => {
    const today = new Date().toISOString().slice(0, 10);
    interface Bank {
      currency: string;
      currencies: string[];
      payments: { requestId: string; reference: string; lineId: string | null }[];
      lines: {
        id: string;
        leftOn: string;
        amountMinor: number;
        matchedBy: string;
        payments: { requestId: string; payeeName: string }[];
      }[];
      truncated: boolean;
    }
    const matching = (change: object = {}, line: object = {}) => ({
      currency: 'GBP',
      lines: [
        { leftOn: today, amountMinor: 250_000, requestIds: [asked], differs: false, ...line },
      ],
      ...change,
    });
    const match = (body: object, actor = clerk) => call(actor, 'POST', '/bank/matches', body);

    expect((await call(reviewer, 'GET', '/bank')).status).toBe(403);
    const open = await ok<Bank>(call(releaser, 'GET', '/bank'));
    expect(open).toMatchObject({
      currency: 'GBP',
      currencies: ['GBP'],
      lines: [],
      truncated: false,
    });
    expect(open.payments).toMatchObject([
      {
        requestId: asked,
        reference: `FF${asked.replaceAll('-', '').slice(0, 10).toUpperCase()}`,
        payeeName: 'Riverside Community Trust',
        paidOn: today,
        runId: run.id,
        lineId: null,
      },
    ]);

    // Only whoever prepares runs, for payments that are paid, that add up, and by today.
    expect((await match(matching(), releaser)).status).toBe(403);
    await refused(match(matching({}, { requestIds: [later], amountMinor: 100 })), 'bankNotPaid');
    await refused(match(matching({}, { amountMinor: 249_000 })), 'bankAmountDiffers');
    await refused(match(matching({ currency: 'EUR' })), 'bankAmountDiffers');
    await refused(match(matching({}, { leftOn: '2099-01-01' })), 'bankLeftLater');
    // A day months from the payment's needs the same look as an amount that differs (#799).
    await refused(match(matching({}, { leftOn: '2020-03-02' })), 'bankFarApart');
    expect((await match(matching({}, { requestIds: [randomUUID()] }))).status).toBe(404);
    expect((await match(matching({}, { requestIds: [asked, asked] }))).status).toBe(400);
    expect((await match(matching({}, { leftOn: '1999-01-01' }))).status).toBe(400);
    // Another organisation's payment is not there to match.
    expect((await match(matching(), clerkB)).status).toBe(404);
    expect((await ok<Bank>(call(clerkB, 'GET', '/bank'))).payments).toEqual([]);

    expect(await ok(match(matching()))).toEqual({ lines: 1, payments: 1 });
    await refused(match(matching()), 'bankMatched');
    const matched = await ok<Bank>(call(releaser, 'GET', '/bank'));
    expect(matched.lines).toMatchObject([
      {
        leftOn: today,
        amountMinor: 250_000,
        matchedBy: 'Carys Clerk',
        payments: [{ requestId: asked, payeeName: 'Riverside Community Trust' }],
      },
    ]);
    const [line] = matched.lines;
    if (line === undefined) throw new Error('No line was matched.');
    expect(matched.payments[0]?.lineId).toBe(line.id);
    // Nothing about the payment has changed.
    expect(await ok<Run>(call(clerk, 'GET', `/runs/${run.id}`))).toMatchObject({
      status: 'paid',
      paidOn: today,
    });

    expect((await call(releaser, 'POST', `/bank/lines/${line.id}/undo`)).status).toBe(403);
    expect((await call(clerkB, 'POST', `/bank/lines/${line.id}/undo`)).status).toBe(404);
    expect(await ok(call(clerk, 'POST', `/bank/lines/${line.id}/undo`))).toEqual({
      lines: 1,
      payments: 1,
    });
    expect((await call(clerk, 'POST', `/bank/lines/${line.id}/undo`)).status).toBe(404);
    const undone = await ok<Bank>(call(releaser, 'GET', '/bank'));
    expect(undone.lines).toEqual([]);
    expect(undone.payments[0]?.lineId).toBeNull();

    // The log keeps what both said, with no name.
    const kept = {
      'finance.bank_line.left_on': { after: today },
      'finance.bank_line.amount_minor': { after: 250_000 },
      'finance.bank_line.currency': { after: 'GBP' },
      'finance.bank_line_payment.payment_request_id': { after: [asked] },
      'finance.payment_run_item.run_id': { after: [run.id] },
    };
    expect((await events(tenantA, 'finance.bank_line.matched'))[0]).toMatchObject({
      entity_id: line.id,
      changes: kept,
    });
    expect((await events(tenantA, 'finance.bank_line.unmatched'))[0]).toMatchObject({
      changes: { 'finance.bank_line.amount_minor': { before: 250_000 } },
    });

    // An amount that differs is matched once somebody says they have looked.
    expect(await ok(match(matching({}, { amountMinor: 249_000, differs: true })))).toEqual({
      lines: 1,
      payments: 1,
    });
    const [other] = (await ok<Bank>(call(clerk, 'GET', `/bank?from=${today}&to=${today}`))).lines;
    await ok(call(clerk, 'POST', `/bank/lines/${other?.id ?? ''}/undo`));
    // One matched just now is listed, to be undone, however long ago the money left.
    await ok(match(matching({}, { leftOn: '2020-03-02', farApart: true })));
    const inLedger = async () =>
      (
        await ok<{ payments: { id: string; leftBankOn: string | null }[] }>(
          call(releaser, 'GET', '/ledger'),
        )
      ).payments.find((payment) => payment.id === asked)?.leftBankOn;
    expect(await inLedger()).toBe('2020-03-02');
    const [old] = (await ok<Bank>(call(clerk, 'GET', '/bank'))).lines;
    expect(old?.leftOn).toBe('2020-03-02');
    await ok(call(clerk, 'POST', `/bank/lines/${old?.id ?? ''}/undo`));
    expect(await inLedger()).toBeNull();
    expect((await call(clerk, 'GET', '/bank?from=2026-01-01&to=2028-01-01')).status).toBe(400);
    expect((await ok<Bank>(call(clerk, 'GET', '/bank?from=2001-01-01'))).payments).toEqual([]);
  });

  it('free their payments when rejected, and a waiting payment can then be cancelled', async () => {
    const next = await ok<Run>(call(clerk, 'POST', '/runs', {}), 201);
    expect(next.items.map(({ requestId }) => requestId)).toEqual([later]);
    expect(next.items[0]?.newAccount).toBe(false);
    await ok(call(clerk, 'POST', `/runs/${next.id}/submit`));
    const rejected = await ok<Run>(
      call(signer, 'POST', `/runs/${next.id}/reject`, { reasonCode: 'incorrect_details' }),
    );
    expect(rejected).toMatchObject({ status: 'cancelled', itemCount: 1 });
    const cancelled = await ok<{ status: string }>(
      call(clerk, 'POST', `/requests/${later}/cancel`),
    );
    expect(cancelled.status).toBe('cancelled');
    await refused(call(clerk, 'POST', `/requests/${later}/cancel`), 'requestClosed');
  });

  it('list a page at a time, by where they stand, with totals over every match (#276)', async () => {
    interface RunList {
      runs: { id: string; status: string; totalMinor: number; currency: string }[];
      totals: {
        runs: number;
        amounts: { currency: string; totalMinor: number; returnedMinor: number }[];
      };
      nextCursor: string | null;
    }
    const every = await ok<RunList>(call(clerk, 'GET', '/runs'));
    expect(every.totals.runs).toBe(every.runs.length);
    expect(every.nextCursor).toBeNull();
    const paid = await ok<RunList>(call(clerk, 'GET', '/runs?status=paid'));
    expect(paid.runs.map(({ id }) => id)).toContain(run.id);
    expect(paid.runs.every(({ status }) => status === 'paid')).toBe(true);
    expect(paid.totals.runs).toBe(paid.runs.length);
    expect(paid.totals.amounts).toEqual([
      {
        currency: 'GBP',
        totalMinor: paid.runs.reduce((sum, { totalMinor }) => sum + totalMinor, 0),
        returnedMinor: 0,
      },
    ]);
    const open = await ok<RunList>(call(clerk, 'GET', '/runs?status=open'));
    expect(open.runs.some(({ status }) => ['paid', 'cancelled'].includes(status))).toBe(false);
    const cancelled = await ok<RunList>(call(clerk, 'GET', '/runs?status=cancelled'));
    expect(cancelled.runs.length).toBeGreaterThan(0);
    expect(cancelled.runs.every(({ status }) => status === 'cancelled')).toBe(true);
    const future = await ok<RunList>(call(clerk, 'GET', '/runs?status=paid&paidFrom=2999-01-01'));
    expect(future.totals).toEqual({ runs: 0, amounts: [] });
    // A page starts after the run its cursor names, newest first.
    const [newest] = every.runs;
    if (newest === undefined) throw new Error('No runs to page.');
    const after = await ok<RunList>(
      call(clerk, 'GET', `/runs?cursor=${Buffer.from(newest.id).toString('base64url')}`),
    );
    expect(after.runs.map(({ id }) => id)).toEqual(every.runs.slice(1).map(({ id }) => id));
    expect((await call(clerk, 'GET', '/runs?cursor=bm90LWFuLWlk')).status).toBe(400);
    expect(
      (await call(clerk, 'GET', `/runs?cursor=${Buffer.from(randomUUID()).toString('base64url')}`))
        .status,
    ).toBe(400);
  });

  it('let one payment be left out of a draft, to wait for another run (#731)', async () => {
    const member = { id: clerk.id, token: clerk.token };
    const queried = await addRequest(tenantA, trust, member, { amount_minor: 2_200 });
    const sound = await addRequest(tenantA, trust, member, { amount_minor: 5_000 });
    const draft = await ok<Run>(
      call(clerk, 'POST', '/runs', { requestIds: [queried, sound] }),
      201,
    );
    expect(draft).toMatchObject({ status: 'draft', itemCount: 2, totalMinor: 7_200 });
    const leaveOut = <T = Record<string, unknown>>(as: Actor, runId: string, requestId: string) =>
      call<T>(as, 'POST', `/runs/${runId}/payments/${requestId}/leave-out`);

    // For whoever prepares runs, in their own organisation, and for a payment that is in the run.
    expect((await leaveOut(releaser, draft.id, queried)).status).toBe(403);
    expect((await leaveOut(clerkB, draft.id, queried)).status).toBe(404);
    expect((await leaveOut(clerk, draft.id, asked)).status).toBe(404);

    const left = await ok<Run>(leaveOut<Run>(clerk, draft.id, queried));
    expect(left).toMatchObject({ status: 'draft', itemCount: 1, totalMinor: 5_000 });
    expect(left.items.map(({ requestId }) => requestId)).toEqual([sound]);
    // It waits again, in no run, and the run's record says which payment left.
    const { requests } = await ok<{ requests: { id: string; status: string }[] }>(
      call(releaser, 'GET', '/requests?status=waiting'),
    );
    expect(requests.find(({ id }) => id === queried)).toMatchObject({ status: 'waiting' });
    const logged = await events(tenantA, 'finance.payment_run.payment_left_out');
    expect(logged.filter((event) => event.entity_id === draft.id)).toHaveLength(1);

    // The last payment stays, and nothing leaves a run once it is sent for approval.
    await refused(leaveOut(clerk, draft.id, sound), 'runLastPayment');
    expect((await leaveOut(clerk, draft.id, queried)).status).toBe(404);
    const second = await ok<Run>(call(clerk, 'POST', '/runs', { requestIds: [queried] }), 201);
    await ok(call(clerk, 'POST', `/runs/${second.id}/submit`));
    await refused(leaveOut(clerk, second.id, queried), 'runNotDraft');

    // Put away, so the tests that follow find nothing of this one waiting.
    await ok(call(clerk, 'POST', `/runs/${second.id}/cancel`));
    await ok(call(clerk, 'POST', `/runs/${draft.id}/cancel`));
    await refused(leaveOut(clerk, draft.id, sound), 'runClosed');
    await ok(call(clerk, 'POST', `/requests/${queried}/cancel`));
    await ok(call(clerk, 'POST', `/requests/${sound}/cancel`));
  });

  it("are never another organisation's to read", async () => {
    expect((await call(clerkB, 'GET', `/runs/${run.id}`)).status).toBe(404);
    expect((await ok<{ runs: unknown[] }>(call(clerkB, 'GET', '/runs'))).runs).toEqual([]);
    expect((await ok<{ requests: unknown[] }>(call(clerkB, 'GET', '/requests'))).requests).toEqual(
      [],
    );
  });
});

describe('bank details in use', () => {
  it('can be stopped, and the details they replaced do not come back (#472)', async () => {
    const payee = await organisation(tenantA, 'Harbour Lights Trust');
    const inUse = async (accountNumber: string): Promise<Version> => {
      const entered = await ok<Version>(
        call(clerk, 'POST', `/payees/${payee}/bank-details`, { ...DETAILS, accountNumber }),
        201,
      );
      const approve = { method: 'phone_on_record' };
      await ok(call(checkerA, 'POST', `/bank-details/${entered.id}/approve`, approve));
      await ok(call(checkerB, 'POST', `/bank-details/${entered.id}/approve`, approve));
      await endCoolingOff(tenantA, entered.id);
      return entered;
    };
    const old = await inUse('11112222');
    const current = await inUse('33334444');
    const request = await addRequest(tenantA, payee, { id: clerk.id, token: clerk.token });
    const run = await ok<Run>(call(clerk, 'POST', '/runs', { requestIds: [request] }), 201);

    const stop = (id: string) =>
      call(checkerA, 'POST', `/bank-details/${id}/stop`, { reason: 'entered_in_error' });
    await refused(stop(old.id), 'notStoppable');
    // The run holds these details, so they stay on the record of what it was to pay.
    expect(await ok(stop(current.id))).toMatchObject({
      status: 'withdrawn',
      accountLast4: '4444',
    });
    await refused(stop(current.id), 'notStoppable');

    const { payees } = await ok<{ payees: { partyId: string; bankDetails: string }[] }>(
      call(clerk, 'GET', '/payees'),
    );
    expect(payees.find(({ partyId }) => partyId === payee)).toMatchObject({ bankDetails: 'none' });
    await ok(call(clerk, 'POST', `/runs/${run.id}/cancel`));
    await refused(call(clerk, 'POST', '/runs', { requestIds: [request] }), 'nothingToPay');
    await ok(call(clerk, 'POST', `/requests/${request}/cancel`));
  });
});

describe('an instalment of an award', () => {
  interface Schedule {
    paymentsOn: boolean;
    payments: {
      id: string;
      dueOn: string;
      amountMinor: number;
      basis: string;
      condition: string;
      paidOn: string | null;
      sent: { status: string; at: string } | null;
      held: 'withdrawn' | 'release' | 'agreement' | 'conditions' | null;
    }[];
    changes: 'directly' | 'by_variation' | 'never';
    totals: { paidMinor: number };
    detail?: string;
  }
  interface Requests {
    requests: {
      id: string;
      status: string;
      source: { module: string; kind: string; id: string };
      offerWithdrawn: boolean;
    }[];
  }

  let lead: Actor;
  let leadOff: Actor;
  let submission: string;
  let submissionOff: string;
  let first: Schedule['payments'][number];
  let second: Schedule['payments'][number];

  /** An awarded submission from `organisation`, or from a new one, its decision released. */
  const awarded = (tenant: TestTenant, organisation?: string, told = true) =>
    asMigratorIn(tenant.id, async (client) => {
      const made = await addSubmission(client, tenant);
      const decision = await insertRow(client, 'grants.decision', decisionRow(tenant, made));
      if (told) await release(client, decision, made.manager);
      if (organisation !== undefined) {
        await client.query('UPDATE grants.application SET organisation_id = $2 WHERE id = $1', [
          made.application,
          organisation,
        ]);
      }
      return made.application;
    });
  const schedule = (
    actor: Actor,
    method: 'GET' | 'POST' | 'PUT',
    path = '',
    payload?: object,
    id = submission,
  ) =>
    call<Schedule>(
      actor,
      method,
      `/submissions/${id}/payments${path}`,
      payload,
      false,
      '/api/console',
    );
  const row = ({
    id,
    dueOn,
    amountMinor,
    basis,
    condition,
    paidOn,
  }: Schedule['payments'][number]) => ({
    id,
    dueOn,
    amountMinor,
    basis,
    condition,
    paidOn,
  });
  const fresh = (dueOn: string, amountMinor: number, change: object = {}) => ({
    dueOn,
    amountMinor,
    basis: 'liability',
    condition: '',
    paidOn: null,
    ...change,
  });
  const says = async (answer: Promise<Answer<Schedule>>, message: string) => {
    const { status, body } = await answer;
    expect(status, JSON.stringify(body)).toBe(409);
    expect(body.detail).toBe(message);
  };
  /** Payments' requests for the first instalment in `status`. */
  const requested = async (status: string) =>
    (await ok<Requests>(call(clerk, 'GET', `/requests?status=${status}`))).requests.filter(
      ({ source }) => source.id === first.id,
    );

  beforeAll(async () => {
    await Promise.all([switchModule(tenantA, 'grants'), switchModule(tenantOff, 'grants')]);
    [lead, leadOff] = await Promise.all([
      addActor(tenantA, ['programme_manager']),
      addActor(tenantOff, ['programme_manager']),
    ]);
    [submission, submissionOff] = await Promise.all([awarded(tenantA, trust), awarded(tenantOff)]);
  });

  it('keeps its id from one save of the schedule to the next', async () => {
    const saved = await ok(
      schedule(lead, 'PUT', '', {
        payments: [
          fresh('2027-05-01', 500_000),
          fresh('2027-11-01', 250_000, { basis: 'contingent', condition: 'Report accepted' }),
        ],
      }),
    );
    expect(saved.paymentsOn).toBe(true);
    expect(saved.payments.map(({ sent }) => sent)).toEqual([null, null]);
    const [a, b] = saved.payments;
    if (a === undefined || b === undefined) throw new Error('The schedule was not saved.');

    const swapped = await ok(
      schedule(lead, 'PUT', '', {
        payments: [{ ...row(b), amountMinor: 300_000 }, row(a), fresh('2028-05-01', 100_000)],
      }),
    );
    expect(swapped.payments.map(({ id, amountMinor }) => [id, amountMinor])).toEqual([
      [b.id, 300_000],
      [a.id, 500_000],
      [expect.any(String), 100_000],
    ]);
    await says(
      schedule(lead, 'PUT', '', { payments: [{ ...row(a), id: randomUUID() }] }),
      grantsMessages.instalmentGone,
    );
    const back = await ok(schedule(lead, 'PUT', '', { payments: [row(a), row(b)] }));
    expect(back.payments.map(({ id }) => id)).toEqual([a.id, b.id]);
    [first, second] = [a, b];
  });

  it('is sent to Payments once, by a member with that duty, and then cannot change', async () => {
    expect((await schedule(clerk, 'POST', `/${first.id}/send`)).status).toBe(403);
    const sent = await ok(schedule(lead, 'POST', `/${first.id}/send`));
    expect(sent.payments[0]?.sent).toMatchObject({ status: 'waiting' });
    expect(sent.payments[1]?.sent).toBeNull();
    await ok(schedule(lead, 'POST', `/${first.id}/send`));
    expect(await requested('waiting')).toMatchObject([
      { source: { module: 'grants', kind: 'award_payment', id: first.id } },
    ]);
    expect(await events(tenantA, 'grants.application.payment_sent')).toMatchObject([
      { entity_id: submission, actor_id: lead.id },
    ]);

    await says(
      schedule(lead, 'PUT', '', { payments: [{ ...row(first), amountMinor: 1 }, row(second)] }),
      grantsMessages.sentFixed,
    );
    await says(schedule(lead, 'PUT', '', { payments: [row(second)] }), grantsMessages.sentFixed);
    const moved = await ok(
      schedule(lead, 'PUT', '', {
        payments: [{ ...row(second), dueOn: '2027-12-01' }, row(first)],
      }),
    );
    expect(moved.payments.map(({ id, dueOn }) => [id, dueOn])).toEqual([
      [second.id, '2027-12-01'],
      [first.id, '2027-05-01'],
    ]);
  });

  it('can be taken back while it waits, and not once it is in a payment run', async () => {
    const taken = await ok(schedule(lead, 'POST', `/${first.id}/take-back`));
    expect(taken.payments.find(({ id }) => id === first.id)?.sent).toBeNull();
    expect(await requested('waiting')).toEqual([]);
    expect(await requested('cancelled')).toHaveLength(1);
    await says(schedule(lead, 'POST', `/${first.id}/take-back`), grantsMessages.notSent);

    await ok(schedule(lead, 'POST', `/${first.id}/send`));
    const run = await ok<Run>(call(clerk, 'POST', '/runs', {}), 201);
    expect(run).toMatchObject({ itemCount: 1, totalMinor: 500_000 });
    await says(schedule(lead, 'POST', `/${first.id}/take-back`), grantsMessages.inRun);

    await ok(call(clerk, 'POST', `/runs/${run.id}/submit`));
    await ok(call(checkerA, 'POST', `/runs/${run.id}/approve`));
    await ok(call(signer, 'POST', `/runs/${run.id}/approve`));
    await ok(call(releaser, 'POST', `/runs/${run.id}/release`));
    const today = new Date().toISOString().slice(0, 10);
    await ok(call(releaser, 'POST', `/runs/${run.id}/paid`, { paidOn: today }));

    const paid = await ok(schedule(lead, 'GET'));
    expect(paid.payments.find(({ id }) => id === first.id)).toMatchObject({
      paidOn: today,
      sent: { status: 'paid' },
    });
    expect(paid.totals.paidMinor).toBe(500_000);
    await says(schedule(lead, 'POST', `/${first.id}/take-back`), grantsMessages.paidInPayments);

    const { months } = await ok<{ months: { liabilityMinor: number; contingentMinor: number }[] }>(
      call(lead, 'GET', '/commitments?from=2027-05&months=8', undefined, false, '/api/console'),
    );
    expect(months.reduce((total, month) => total + month.liabilityMinor, 0)).toBe(0);
    expect(months.at(-1)?.contingentMinor).toBe(250_000);
  });

  it('checks an instalment again when it is sent after Payments cancelled its request', async () => {
    const id = await awarded(tenantA, trust);
    const made = await ok(
      schedule(lead, 'PUT', '', { payments: [fresh('2027-06-01', 120_000)] }, id),
    );
    const [only] = made.payments;
    if (only === undefined) throw new Error('The schedule was not saved.');
    await ok(schedule(lead, 'POST', `/${only.id}/send`, undefined, id));
    const cancelInPayments = async () => {
      const { requests } = await ok<Requests>(call(clerk, 'GET', '/requests?status=waiting'));
      const asked = requests.find(({ source }) => source.id === only.id);
      await ok(call(clerk, 'POST', `/requests/${asked?.id ?? ''}/cancel`));
    };
    await cancelInPayments();

    // An agreement offered since then holds it, as it would one never sent.
    await asMigratorIn(tenantA.id, async (client) => {
      await client.query(
        `INSERT INTO grants.agreement (tenant_id, application_id, terms, created_by, updated_by)
         VALUES ($1, $2, 'Synthetic terms.', $3, $3)`,
        [tenantA.id, id, lead.id],
      );
      await client.query(
        `UPDATE grants.agreement SET state = 'offered', offered_at = now(), offered_by = $2
          WHERE application_id = $1`,
        [id, lead.id],
      );
    });
    await says(
      schedule(lead, 'POST', `/${only.id}/send`, undefined, id),
      awardMessages.notAccepted,
    );
    const waiting = await ok<Requests>(call(clerk, 'GET', '/requests?status=waiting'));
    expect(waiting.requests.filter(({ source }) => source.id === only.id)).toEqual([]);

    // Accepted, it goes afresh, against whoever sends it now.
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `UPDATE grants.agreement SET state = 'accepted', accepted_at = now() WHERE application_id = $1`,
        [id],
      ),
    );
    const other = await addActor(tenantA, ['programme_manager']);
    const again = await ok(schedule(other, 'POST', `/${only.id}/send`, undefined, id));
    expect(again.payments[0]?.sent).toMatchObject({ status: 'waiting' });
    expect(
      (await events(tenantA, 'grants.application.payment_sent'))
        .filter((event) => event.entity_id === id)
        .map((event) => event.actor_id),
    ).toEqual([lead.id, other.id]);
    // Sent again while Payments holds it, nothing more is recorded.
    await ok(schedule(other, 'POST', `/${only.id}/send`, undefined, id));
    expect(
      (await events(tenantA, 'grants.application.payment_sent')).filter(
        (event) => event.entity_id === id,
      ),
    ).toHaveLength(2);
    // Left cancelled, so the tests that follow find nothing of this one waiting.
    await cancelInPayments();
  });

  it('shows a request that Payments cancelled, to be taken back', async () => {
    await ok(schedule(lead, 'POST', `/${second.id}/send`));
    const { requests } = await ok<Requests>(call(clerk, 'GET', '/requests?status=waiting'));
    const asked = requests.find(({ source }) => source.id === second.id);
    await ok(call(clerk, 'POST', `/requests/${asked?.id ?? ''}/cancel`));

    const seen = await ok(schedule(lead, 'GET'));
    expect(seen.payments.find(({ id }) => id === second.id)?.sent).toMatchObject({
      status: 'cancelled',
    });
    const taken = await ok(schedule(lead, 'POST', `/${second.id}/take-back`));
    expect(taken.payments.find(({ id }) => id === second.id)?.sent).toBeNull();
    expect(await events(tenantA, 'grants.application.payment_taken_back')).toHaveLength(2);
  });

  it('exports the payments made and the commitments due with the funder’s own references', async () => {
    interface Export {
      filename: string;
      csv: string;
      totals: { currency: string; amountMinor: number }[];
      rows: {
        kind: string;
        grantReference: string | null;
        status: string;
        basis: string | null;
        currency: string;
        amountMinor: number;
      }[];
    }
    const today = new Date().toISOString().slice(0, 10);
    const grantReference = (reference: string | null, actor = lead) =>
      call<{ financeReference: string | null }>(
        actor,
        'PUT',
        `/submissions/${submission}/finance-reference`,
        { reference },
        false,
        '/api/console',
      );
    expect((await grantReference('=HYPERLINK("x")')).status).toBe(400);
    expect((await grantReference('PRJ/7', clerk)).status).toBe(403);
    expect((await ok(grantReference('PRJ/7'))).financeReference).toBe('PRJ/7');
    expect(await events(tenantA, 'grants.application.finance_reference_changed')).toHaveLength(1);

    expect(
      (await call(reviewer, 'PUT', `/payees/${trust}/reference`, { reference: 'X' })).status,
    ).toBe(403);
    expect(
      (await call(clerkB, 'PUT', `/payees/${trust}/reference`, { reference: 'X' })).status,
    ).toBe(404);
    await ok(call(clerk, 'PUT', `/payees/${trust}/reference`, { reference: 'SUP-0042' }));
    expect(await ok(call(checkerA, 'GET', `/payees/${trust}/reference`))).toMatchObject({
      reference: 'SUP-0042',
    });
    const [paid] = await requested('paid');
    await ok(call(clerk, 'PUT', `/requests/${paid?.id ?? ''}/reference`, { reference: 'TXN 9' }));
    expect(await events(tenantA, 'finance.reference.changed')).toHaveLength(2);

    const payments = await ok<Export>(
      call(clerk, 'GET', `/ledger-export?what=payments&from=${today}&to=${today}`),
    );
    expect(payments.filename).toBe(`ledger-payments-${today}-to-${today}.csv`);
    // One total for each currency in the file, never two added together (#238).
    const sums = new Map<string, number>();
    for (const { currency, amountMinor } of payments.rows) {
      sums.set(currency, (sums.get(currency) ?? 0) + amountMinor);
    }
    expect(payments.totals).toEqual(
      [...sums].map(([currency, amountMinor]) => ({ amountMinor, currency })),
    );
    // Earlier tests paid other payments today: this grant's is one line of the file.
    expect(payments.csv.startsWith('Date,Type,Amount,Currency,Payee,Payee reference,')).toBe(true);
    expect(payments.csv).toContain(
      `\r\n${today},Payment,5000.00,GBP,Riverside Community Trust,SUP-0042,PRJ/7,TXN 9,${paid?.id ?? ''}\r\n`,
    );
    const commitments = await ok<Export>(
      call(clerk, 'GET', '/ledger-export?what=commitments&from=2027-12-01&to=2027-12-31'),
    );
    expect(commitments.rows).toMatchObject([
      { kind: 'commitment', grantReference: 'PRJ/7', status: 'not_sent', basis: 'contingent' },
    ]);
    expect(
      (await call(clerk, 'GET', '/ledger-export?what=payments&from=2027-02-01&to=2027-01-01'))
        .status,
    ).toBe(400);
    expect(await events(tenantA, 'finance.ledger.exported')).toHaveLength(2);

    // Money paid back on the grant is a negative line on the day it arrived.
    await ok(
      call(
        lead,
        'POST',
        `/submissions/${submission}/repayments`,
        { amountMinor: 1_000, receivedOn: today, reference: 'RTN 1' },
        false,
        '/api/console',
      ),
    );
    const withRepayment = await ok<Export>(
      call(clerk, 'GET', `/ledger-export?what=payments&from=${today}&to=${today}`),
    );
    expect(withRepayment.csv).toContain(
      `\r\n${today},Repayment,-10.00,GBP,Riverside Community Trust,SUP-0042,PRJ/7,RTN 1,\r\n`,
    );

    await ok(
      call(clerk, 'PUT', '/ledger-layout', {
        columns: ['grant_reference', 'amount', 'date'],
        dateFormat: 'uk',
        amountFormat: 'pence',
        header: false,
      }),
    );
    const laidOut = await ok<Export>(
      call(checkerA, 'GET', `/ledger-export?what=payments&from=${today}&to=${today}`),
    );
    const [year, month, day] = today.split('-');
    expect(laidOut.csv.split('\r\n')).toContain(
      `PRJ/7,500000,${day ?? ''}/${month ?? ''}/${year ?? ''}`,
    );
    expect((await call(clerkB, 'GET', '/ledger-layout')).body).toMatchObject({ saved: false });

    // Each is refused from a copy that somebody has changed since (ADR 0089).
    const sendIt: Parameters<typeof expectOlderCopyRefused>[0] = async (...request) => {
      const [method, url, body, headers] = request;
      const { status: statusCode, body: answer } = await call(
        clerk,
        method,
        url,
        body,
        false,
        undefined,
        headers,
      );
      return { statusCode, body: JSON.stringify(answer) };
    };
    for (const url of [`/payees/${trust}/reference`, `/requests/${paid?.id ?? ''}/reference`]) {
      await expectOlderCopyRefused(sendIt, {
        url,
        bodies: [{ reference: null }, { reference: 'NEW 1' }],
      });
      await expectOlderCopyRefused(sendIt, {
        url,
        bodies: [{ reference: 'NEW 2' }, { reference: 'NEW 3' }],
      });
    }
    const exported = await ok<{
      rows: { paymentId: string | null; paymentReferenceUpdatedAt: string | null }[];
    }>(call(clerk, 'GET', `/ledger-export?what=payments&from=${today}&to=${today}`));
    expect(
      exported.rows.find(({ paymentId }) => paymentId === paid?.id)?.paymentReferenceUpdatedAt,
    ).toBe((await ok(call(clerk, 'GET', `/requests/${paid?.id ?? ''}/reference`)))['updatedAt']);
    const layout = (columns: string[]) => ({
      columns,
      dateFormat: 'uk',
      amountFormat: 'pence',
      header: false,
    });
    const kept = ['grant_reference', 'amount', 'date'];
    await expectOlderCopyRefused(sendIt, {
      url: '/ledger-layout',
      bodies: [layout(['date', 'amount']), layout(kept)],
    });
    const [change] = (await events(tenantA, 'finance.ledger_layout.changed')).slice(-1);
    expect(change?.changes).toEqual({
      'finance.ledger_layout.columns': {
        before: ['date', 'amount'],
        after: kept,
      },
    });
  });

  it('waits for its decision to be released to the applicant (#802)', async () => {
    const id = await awarded(tenantA, undefined, false);
    const saved = await ok(
      schedule(lead, 'PUT', '', { payments: [fresh('2027-05-01', 500_000)] }, id),
    );
    expect(saved.payments[0]?.held).toBe('release');
    const send = () =>
      schedule(lead, 'POST', `/${saved.payments[0]?.id ?? ''}/send`, undefined, id);
    await says(send(), awardMessages.paymentNotReleased);
    await asMigratorIn(tenantA.id, (client) =>
      client.query('UPDATE grants.decision SET released_by = $2 WHERE application_id = $1', [
        id,
        lead.id,
      ]),
    );
    expect((await ok(send())).payments[0]).toMatchObject({ held: null, sent: {} });
  });

  it('is not sent while the schedule comes to more than the award (#1072)', async () => {
    const id = await awarded(tenantA, undefined, false);
    const saved = await ok(
      schedule(
        lead,
        'PUT',
        '',
        { payments: [fresh('2027-05-01', 720_000), fresh('2027-11-01', 480_000)] },
        id,
      ),
    );
    const decide = (amountMinor: number) =>
      ok<{ overScheduled?: object }>(
        call(
          lead,
          'PUT',
          `/submissions/${id}/decision`,
          { outcome: 'accepted', amount: { amountMinor, currency: 'GBP' } },
          false,
          '/api/console',
        ),
      );
    expect((await decide(1_200_000)).overScheduled).toBeUndefined();
    expect((await decide(500_000)).overScheduled).toEqual({
      amountMinor: 1_200_000,
      currency: 'GBP',
    });
    await asMigratorIn(tenantA.id, (client) =>
      client.query('UPDATE grants.decision SET released_by = $2 WHERE application_id = $1', [
        id,
        lead.id,
      ]),
    );
    const [first] = saved.payments;
    if (first === undefined) throw new Error('The schedule was not saved.');
    const send = () => schedule(lead, 'POST', `/${first.id}/send`, undefined, id);
    await says(send(), grantsMessages.scheduleOverAward);
    await ok(
      schedule(lead, 'PUT', '', { payments: [{ ...row(first), amountMinor: 500_000 }] }, id),
    );
    await ok(send());
    await ok(schedule(lead, 'POST', `/${first.id}/take-back`, undefined, id));
  });

  it('takes no paid date by hand, but for money paid before Payments was on (#1073)', async () => {
    const id = await awarded(tenantA, trust);
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const save = (payments: object[]) => schedule(lead, 'PUT', '', { payments }, id);
    const refusedByHand = async (answer: Promise<Answer<{ detail?: string }>>) => {
      const { status, body } = await answer;
      expect(status, JSON.stringify(body)).toBe(400);
      expect(body.detail).toBe(grantsMessages.paidByPayments);
    };
    await refusedByHand(save([fresh('2026-06-01', 40_000, { paidOn: day(0) })]));
    const saved = await ok(save([fresh('2026-06-01', 40_000, { paidOn: day(9) })]));
    expect(saved.payments[0]?.paidOn).toBe(day(9));
    const [paid] = saved.payments;
    if (paid === undefined) throw new Error('The schedule was not saved.');
    await refusedByHand(
      call(
        lead,
        'POST',
        `/submissions/${id}/variations`,
        {
          reason: 'Synthetic: one more instalment.',
          awardMinor: 50_000,
          payments: [row(paid), fresh('2027-01-02', 10_000, { paidOn: day(0) })],
        },
        false,
        '/api/console',
      ),
    );

    // A date stored before the rule is still sent back as it stands, or taken away.
    await asMigratorIn(tenantA.id, (client) =>
      client.query('UPDATE grants.payment SET paid_on = $2 WHERE id = $1', [paid.id, day(0)]),
    );
    expect((await ok(save([{ ...row(paid), paidOn: day(0) }]))).payments[0]?.paidOn).toBe(day(0));
    expect((await ok(save([{ ...row(paid), paidOn: null }]))).payments[0]?.paidOn).toBeNull();
  });

  it('is not sent once the offer is withdrawn, which waits for payments on their way (#1129)', async () => {
    const id = await awarded(tenantA, trust);
    const withdraw = () =>
      call<{ detail?: string }>(
        lead,
        'POST',
        `/submissions/${id}/lifecycle/status`,
        { status: 'offer_withdrawn', effectiveOn: '2026-01-05' },
        false,
        '/api/console',
      );
    const saved = await ok(
      schedule(lead, 'PUT', '', { payments: [fresh('2027-05-01', 70_000)] }, id),
    );
    const one = saved.payments[0]?.id ?? '';
    await ok(schedule(lead, 'POST', `/${one}/send`, undefined, id));
    const early = await withdraw();
    expect(early.status).toBe(409);
    expect(early.body.detail).toBe(lifecycleMessages.paymentsWaiting);
    // Only a draft run can leave a payment out, so that is not the way given (#1210).
    expect(early.body.detail).toMatch(/made the run to cancel it, or an approver to reject it/);

    // A status given from a day that has come since says so to whoever pays.
    const waiting = async () =>
      (await ok<Requests>(call(clerk, 'GET', '/requests?status=waiting'))).requests.find(
        ({ source }) => source.id === one,
      );
    expect((await waiting())?.offerWithdrawn).toBe(false);
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `INSERT INTO grants.grant_status (tenant_id, application_id, status, effective_on, recorded_by)
         VALUES ($1, $2, 'offer_withdrawn', '2026-01-05', $3)`,
        [tenantA.id, id, lead.id],
      ),
    );
    const told = await waiting();
    expect(told?.offerWithdrawn).toBe(true);
    const run = await ok<Run>(call(clerk, 'POST', '/runs', { requestIds: [told?.id] }), 201);
    expect(run.items).toMatchObject([{ offerWithdrawn: true }]);
    await ok(call(clerk, 'POST', `/runs/${run.id}/cancel`));

    const back = await ok(schedule(lead, 'POST', `/${one}/take-back`, undefined, id));
    expect(back.payments[0]?.held).toBe('withdrawn');
    await says(schedule(lead, 'POST', `/${one}/send`, undefined, id), awardMessages.offerWithdrawn);
    expect((await withdraw()).status).toBe(200);
    const { grants } = await ok<{
      grants: { id: string; status: string; remainingMinor: number }[];
    }>(call(lead, 'GET', '/grants?status=withdrawn', undefined, false, '/api/console'));
    expect(grants.find((grant) => grant.id === id)).toMatchObject({
      status: 'withdrawn',
      remainingMinor: 0,
    });
  });

  it('goes without an agreement only once somebody says so, where several usually sign (#802)', async () => {
    const usually = (needed: number) =>
      asMigratorIn(tenantA.id, (client) =>
        client.query(
          `INSERT INTO grants.agreement_setting (tenant_id, signatures_needed, updated_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id) DO UPDATE SET signatures_needed = $2`,
          [tenantA.id, needed, lead.id],
        ),
      );
    const id = await awarded(tenantA);
    const saved = await ok(
      schedule(
        lead,
        'PUT',
        '',
        { payments: [fresh('2027-05-01', 500_000), fresh('2027-06-01', 500_000)] },
        id,
      ),
    );
    const send = (at: number, query = '') =>
      schedule(lead, 'POST', `/${saved.payments[at]?.id ?? ''}/send${query}`, undefined, id);
    try {
      await usually(2);
      expect(await ok(schedule(lead, 'GET', '', undefined, id))).toMatchObject({ unsignedBy: 2 });
      await says(send(0), awardMessages.noAgreementWritten);
      await ok(send(0, '?withoutAgreement=yes'));
      const sent = await events(tenantA, 'grants.application.payment_sent');
      expect(sent.map(({ changes }) => changes)).toContainEqual({
        'grants.payment.id': { after: saved.payments[0]?.id },
        'grants.agreement.state': { after: 'none' },
      });
      // One already sent is asked for again without a word.
      await ok(send(0));
      await usually(1);
      expect(await ok(schedule(lead, 'GET', '', undefined, id))).toMatchObject({
        unsignedBy: null,
      });
      await ok(send(1));
    } finally {
      await usually(1);
    }
  });

  it('stays with grants where Payments is switched off', async () => {
    const saved = await ok(
      schedule(leadOff, 'PUT', '', { payments: [fresh('2027-05-01', 500_000)] }, submissionOff),
    );
    expect(saved.paymentsOn).toBe(false);
    await says(
      schedule(leadOff, 'POST', `/${saved.payments[0]?.id ?? ''}/send`, undefined, submissionOff),
      grantsMessages.paymentsOff,
    );
  });

  it('comes back from the bank, waits to be paid again, and can be undone (#285)', async () => {
    interface Returned {
      id: string;
      dueOn: string;
      status: string;
      paidOn: string | null;
      cameBack: { on: string; reason: string; note: string; againId: string | null } | null;
      paysAgain: { requestId: string; cameBackOn: string; sameDetails: boolean } | null;
    }
    interface Export {
      rows: { kind: string; status: string; amountMinor: number; paymentId: string | null }[];
      csv: string;
    }
    const today = new Date().toISOString().slice(0, 10);
    const due = new Date(Date.now() - 12 * 86_400_000).toISOString().slice(0, 10);
    const id = await awarded(tenantA, trust);
    const late = async () => {
      const { grants } = await ok<{ grants: { id: string; checks: { payments_late: number } }[] }>(
        call(lead, 'GET', '/grant-progress', undefined, false, '/api/console'),
      );
      return grants.find((grant) => grant.id === id)?.checks.payments_late;
    };
    const saved = await ok(schedule(lead, 'PUT', '', { payments: [fresh(due, 7_500)] }, id));
    const instalment = saved.payments[0]?.id ?? '';
    await ok(schedule(lead, 'POST', `/${instalment}/send`, undefined, id));
    const ofInstalment = async (status: string) =>
      (await ok<Requests>(call(clerk, 'GET', `/requests?status=${status}`))).requests.filter(
        ({ source }) => source.id === instalment,
      );
    const [asked] = await ofInstalment('waiting');
    const requestId = asked?.id ?? '';

    // Not paid yet, so nothing can come back.
    await refused(
      call(releaser, 'POST', `/requests/${requestId}/return`, {
        returnedOn: today,
        reason: 'account_closed',
      }),
      'notPaid',
    );
    const run = await ok<Run>(call(clerk, 'POST', '/runs', { requestIds: [requestId] }), 201);
    await ok(call(clerk, 'POST', `/runs/${run.id}/submit`));
    await ok(call(checkerA, 'POST', `/runs/${run.id}/approve`));
    await ok(call(signer, 'POST', `/runs/${run.id}/approve`));
    await ok(call(releaser, 'POST', `/runs/${run.id}/release`));
    await ok(call(releaser, 'POST', `/runs/${run.id}/paid`, { paidOn: today }));
    expect(await late()).toBe(0);

    const back = { returnedOn: today, reason: 'account_closed', note: 'Closed in March' };
    // Only those who record runs paid record what came back.
    expect((await call(clerk, 'POST', `/requests/${requestId}/return`, back)).status).toBe(403);
    const releaserElsewhere = await addActor(tenantB, ['payments_releaser']);
    expect(
      (await call(releaserElsewhere, 'POST', `/requests/${requestId}/return`, back)).status,
    ).toBe(404);
    await refused(
      call(releaser, 'POST', `/requests/${requestId}/return`, {
        ...back,
        returnedOn: '2020-01-01',
      }),
      'returnedBeforePaid',
    );
    const recorded = await ok<{ returned: Returned; again: Returned }>(
      call(releaser, 'POST', `/requests/${requestId}/return`, back),
    );
    expect(recorded.returned).toMatchObject({
      id: requestId,
      status: 'returned',
      paidOn: today,
      cameBack: {
        on: today,
        reason: 'account_closed',
        note: 'Closed in March',
        againId: recorded.again.id,
      },
    });
    expect(recorded.again).toMatchObject({
      status: 'waiting',
      paidOn: null,
      // As late as it was before, because the payee is still without it (#962).
      dueOn: due,
      // The payee's details in use are those the money came back from.
      paysAgain: { requestId, cameBackOn: today, sameDetails: true },
    });
    expect(await late()).toBe(1);
    // With 500 payments due sooner the list stops before this one, and the
    // count of those going back to the same details still includes it (#761).
    await committedAs(tenantA.id, { id: clerk.id, token: clerk.token }, (client) =>
      client.query(
        `INSERT INTO finance.payment_request
           (tenant_id, payee_party_id, amount_minor, currency, due_on,
            source_module, source_kind, source_id, requested_by)
         SELECT $1, r.payee_party_id, 761, 'GBP', r.due_on - 501 + n,
                'grants', 'award_payment', gen_random_uuid(), $3
           FROM finance.payment_request r, generate_series(1, 500) AS n
          WHERE r.id = $2`,
        [tenantA.id, requestId, clerk.id],
      ),
    );
    const cut = await ok<{
      requests: { id: string }[];
      truncated?: boolean;
      totals?: { payments: number; sameDetails?: number };
    }>(call(clerk, 'GET', '/requests?status=waiting'));
    expect(cut.truncated).toBe(true);
    expect(cut.requests.map((request) => request.id)).not.toContain(recorded.again.id);
    expect(cut.totals?.sameDetails).toBeGreaterThanOrEqual(1);
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `DELETE FROM finance.payment_request
          WHERE amount_minor = 761 AND due_on < $2 AND requested_by = $1`,
        [clerk.id, due],
      ),
    );

    await refused(call(releaser, 'POST', `/requests/${requestId}/return`, back), 'notPaid');
    expect(await events(tenantA, 'finance.payment_request.returned')).toMatchObject([
      { entity_id: requestId, actor_id: releaser.id },
    ]);

    // The grant counts it unpaid, and says it came back.
    const seen = await ok(schedule(lead, 'GET', '', undefined, id));
    expect(seen.payments[0]).toMatchObject({
      paidOn: null,
      sent: { status: 'waiting', cameBackOn: today },
    });
    expect(seen.totals.paidMinor).toBe(0);

    // The runs paid add up what went out, and say how much of it came back (#960).
    const { totals } = await ok<{
      totals: { amounts: { currency: string; returnedMinor: number }[] };
    }>(call(clerk, 'GET', '/runs?status=paid'));
    const ledgerNow = await ok<{ totals: { returnedMinor: number } }>(
      call(clerk, 'GET', '/ledger'),
    );
    expect(totals.amounts).toMatchObject([
      { currency: 'GBP', returnedMinor: ledgerNow.totals.returnedMinor },
    ]);

    // The run shows it, and the ledger has it going out and coming back.
    const shown = await ok<{ items: { requestId: string; cameBack: { on: string } | null }[] }>(
      call(clerk, 'GET', `/runs/${run.id}`),
    );
    expect(shown.items).toMatchObject([{ requestId, cameBack: { on: today } }]);
    const exported = await ok<Export>(
      call(clerk, 'GET', `/ledger-export?what=payments&from=${today}&to=${today}`),
    );
    expect(exported.rows.filter(({ paymentId }) => paymentId === requestId)).toMatchObject([
      { kind: 'payment', status: 'paid', amountMinor: 7_500 },
      { kind: 'returned', status: 'came_back', amountMinor: -7_500 },
    ]);
    // In the layout an earlier test saved: pence, with no header.
    expect(exported.csv).toContain(',-7500,');
    const ledger = await ok<{
      totals: { returned: number; returnedMinor: number };
      payments: Returned[];
    }>(call(clerk, 'GET', '/ledger'));
    expect(ledger.totals.returned).toBeGreaterThanOrEqual(1);
    expect(ledger.totals.returnedMinor).toBeGreaterThanOrEqual(7_500);
    expect(ledger.payments.find((payment) => payment.id === requestId)?.cameBack).toMatchObject({
      on: today,
    });

    // Undone while the payment made again still waits: paid again, and nothing waits.
    const undone = await ok<Returned>(call(releaser, 'POST', `/requests/${requestId}/return/undo`));
    expect(undone).toMatchObject({ status: 'paid', paidOn: today, cameBack: null });
    // The payee's history keeps the day it came back, why, and the note (#1135).
    const { events: about } = await ok<{ events: { action: string; changes: object }[] }>(
      call(clerk, 'GET', `/payees/${trust}/history`),
    );
    expect(
      about.find(({ action }) => action === 'finance.payment_request.return_undone')?.changes,
    ).toEqual({
      'finance.payment_request.status': { before: 'returned', after: 'paid' },
      'finance.payment_request.returned_on': { before: today, after: null },
      'finance.payment_request.returned_reason': { before: 'account_closed', after: null },
      'finance.payment_request.returned_note': { before: 'Closed in March' },
    });
    expect(
      JSON.stringify(await events(tenantA, 'finance.payment_request.return_undone')),
    ).not.toContain('Closed in March');
    expect(await ofInstalment('waiting')).toEqual([]);
    expect(await late()).toBe(0);
    await refused(call(releaser, 'POST', `/requests/${requestId}/return/undo`), 'notReturned');
    const paidAgain = await ok(schedule(lead, 'GET', '', undefined, id));
    expect(paidAgain.payments[0]).toMatchObject({ paidOn: today, sent: { status: 'paid' } });

    // Once the payment made again is in a run, the return stands.
    const again = await ok<{ again: Returned }>(
      call(releaser, 'POST', `/requests/${requestId}/return`, back),
    );
    const second = await ok<Run>(
      call(clerk, 'POST', '/runs', { requestIds: [again.again.id] }),
      201,
    );
    expect(second.totalMinor).toBe(7_500);
    // On its way again.
    expect(await late()).toBe(0);
    // Its approvers see that it goes to the account the money came back from.
    expect(second.items).toMatchObject([
      {
        requestId: again.again.id,
        paysAgain: {
          requestId,
          cameBackOn: today,
          reason: 'account_closed',
          sameDetails: true,
        },
      },
    ]);
    await refused(call(releaser, 'POST', `/requests/${requestId}/return/undo`), 'paidAgainInRun');
    // It still does once the payee's details have changed. A run made after that pays the new ones.
    const changed = await ok<Version>(
      call(clerk, 'POST', `/payees/${trust}/bank-details`, {
        ...DETAILS,
        accountNumber: '24681357',
      }),
      201,
    );
    await ok(
      call(checkerA, 'POST', `/bank-details/${changed.id}/approve`, { method: 'in_person' }),
    );
    await ok(
      call(checkerB, 'POST', `/bank-details/${changed.id}/approve`, { method: 'in_person' }),
    );
    await endCoolingOff(tenantA, changed.id);
    const sameAccount = (made: Run) =>
      made.items.map(
        (item) => (item as { paysAgain?: Returned['paysAgain'] }).paysAgain?.sameDetails,
      );
    expect(sameAccount(await ok<Run>(call(clerk, 'GET', `/runs/${second.id}`)))).toEqual([true]);
    await ok(call(clerk, 'POST', `/runs/${second.id}/cancel`));
    const third = await ok<Run>(
      call(clerk, 'POST', '/runs', { requestIds: [again.again.id] }),
      201,
    );
    expect(sameAccount(third)).toEqual([false]);
    await ok(call(clerk, 'POST', `/runs/${third.id}/cancel`));
    expect(await events(tenantA, 'finance.payment_request.return_undone')).toHaveLength(1);

    // The grant had closed, paid in full as far as anybody knew. It is still to pay (#1132).
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `INSERT INTO grants.closeout
           (tenant_id, application_id, award_minor, paid_minor, released_minor, underspend_minor, closed_by)
         VALUES ($1, $2, 7500, 7500, 0, 0, $3)`,
        [tenantA.id, id, lead.id],
      ),
    );
    const standing = async () => {
      const { grants } = await ok<{
        grants: {
          id: string;
          status: string;
          remainingMinor: number;
          nextPayment: object | null;
        }[];
      }>(call(lead, 'GET', '/grants?status=closed', undefined, false, '/api/console'));
      return grants.find((grant) => grant.id === id);
    };
    const month = due.slice(0, 7);
    const owedIn = async () =>
      (
        await ok<{ instalments: { submissionId: string; state: string }[] }>(
          call(
            lead,
            'GET',
            `/commitments/month?month=${month}&from=${month}`,
            undefined,
            false,
            '/api/console',
          ),
        )
      ).instalments.filter((row) => row.submissionId === id);
    expect(await standing()).toMatchObject({
      status: 'closed',
      remainingMinor: 7_500,
      nextPayment: { dueOn: due, amountMinor: 7_500 },
    });
    expect(await owedIn()).toMatchObject([{ state: 'waiting' }]);
    const closed = await ok<{ stillToPayMinor: number }>(
      call(lead, 'GET', `/submissions/${id}/award`, undefined, false, '/api/console'),
    );
    expect(closed.stillToPayMinor).toBe(7_500);
  });

  it('still warns of the account it came back from once taken back and sent again (#1131)', async () => {
    interface Asked {
      id: string;
      source: { id: string };
      paysAgain: { requestId: string; sameDetails: boolean } | null;
    }
    const today = new Date().toISOString().slice(0, 10);
    const id = await awarded(tenantA, trust);
    const saved = await ok(
      schedule(lead, 'PUT', '', { payments: [fresh('2027-05-01', 204_000)] }, id),
    );
    const instalment = saved.payments[0]?.id ?? '';
    await ok(schedule(lead, 'POST', `/${instalment}/send`, undefined, id));
    const waiting = async () =>
      (
        await ok<{ requests: Asked[] }>(call(clerk, 'GET', '/requests?status=waiting'))
      ).requests.filter(({ source }) => source.id === instalment);
    const requestId = (await waiting())[0]?.id ?? '';
    const pays = async (request: string) => {
      const made = await ok<Run>(call(clerk, 'POST', '/runs', { requestIds: [request] }), 201);
      await ok(call(clerk, 'POST', `/runs/${made.id}/submit`));
      await ok(call(checkerA, 'POST', `/runs/${made.id}/approve`));
      await ok(call(signer, 'POST', `/runs/${made.id}/approve`));
      await ok(call(releaser, 'POST', `/runs/${made.id}/release`));
      await ok(call(releaser, 'POST', `/runs/${made.id}/paid`, { paidOn: today }));
    };
    await pays(requestId);
    const back = { returnedOn: today, reason: 'account_closed' };
    await ok(call(releaser, 'POST', `/requests/${requestId}/return`, back));

    await ok(schedule(lead, 'POST', `/${instalment}/take-back`, undefined, id));
    await ok(schedule(lead, 'POST', `/${instalment}/send`, undefined, id));
    const sentAgain = await waiting();
    expect(sentAgain).toMatchObject([{ paysAgain: { requestId, sameDetails: true } }]);
    // Cancelled in Payments instead, and sent again.
    await ok(call(clerk, 'POST', `/requests/${sentAgain[0]?.id ?? ''}/cancel`));
    await ok(schedule(lead, 'POST', `/${instalment}/send`, undefined, id));
    const [third] = await waiting();
    expect(third).toMatchObject({ paysAgain: { requestId, sameDetails: true } });
    const run = await ok<Run>(call(clerk, 'POST', '/runs', { requestIds: [third?.id ?? ''] }), 201);
    expect(run.items).toMatchObject([{ paysAgain: { requestId, sameDetails: true } }]);
    await refused(call(releaser, 'POST', `/requests/${requestId}/return/undo`), 'paidAgainInRun');
    await ok(call(clerk, 'POST', `/runs/${run.id}/cancel`));

    // One asked for since with another amount is no part of the return, which says so in words.
    await ok(schedule(lead, 'POST', `/${instalment}/take-back`, undefined, id));
    await ok(
      schedule(
        lead,
        'PUT',
        '',
        { payments: [{ ...fresh('2027-05-01', 100_000), id: instalment }] },
        id,
      ),
    );
    await ok(schedule(lead, 'POST', `/${instalment}/send`, undefined, id));
    const [smaller] = await waiting();
    expect(smaller).toMatchObject({ paysAgain: { requestId, sameDetails: true } });
    await refused(call(releaser, 'POST', `/requests/${requestId}/return/undo`), 'askedAgain');
    await ok(call(clerk, 'POST', `/requests/${smaller?.id ?? ''}/cancel`));
    expect(await ok(call(releaser, 'POST', `/requests/${requestId}/return/undo`))).toMatchObject({
      status: 'paid',
    });
  });

  it('is held by its agreement and its conditions, varied with approval, and closed', async () => {
    interface Award {
      awardMinor: number;
      conditions: { id: string; state: string }[];
      variations: { id: string; status: string; approval: { canDecide: boolean } | null }[];
      closeout: { releasedMinor: number } | null;
      closeBlockers: string[];
      detail?: string;
    }
    const id = await awarded(tenantA, trust);
    const award = (method: 'GET' | 'POST' | 'PUT', path = '', payload?: object, actor = lead) =>
      call<Award>(actor, method, `/submissions/${id}${path}`, payload, false, '/api/console');
    const held = async (answer: Promise<Answer<{ detail?: string }>>, message: string) => {
      const { status, body } = await answer;
      expect(status, JSON.stringify(body)).toBe(409);
      expect(body.detail).toBe(message);
    };
    const made = await ok(
      schedule(
        lead,
        'PUT',
        '',
        { payments: [fresh('2027-05-01', 500_000), fresh('2027-11-01', 250_000)] },
        id,
      ),
    );
    const [a, b] = made.payments;
    if (a === undefined || b === undefined) throw new Error('The schedule was not saved.');

    // An agreement offered and not yet accepted holds every instalment.
    await asMigratorIn(tenantA.id, async (client) => {
      await client.query(
        `INSERT INTO grants.agreement (tenant_id, application_id, terms, created_by, updated_by)
         VALUES ($1, $2, 'Synthetic terms.', $3, $3)`,
        [tenantA.id, id, lead.id],
      );
      // Every programme has its emails from the day it is made, and messages are sent through them.
      await client.query(
        `INSERT INTO grants.email_template_version (tenant_id, programme_id, outcome, version, subject, body)
         SELECT $1, r.programme_id, 'accepted', 1, 'Synthetic subject', 'Synthetic body.'
           FROM grants.application AS a JOIN grants.round AS r ON r.id = a.round_id
          WHERE a.id = $2`,
        [tenantA.id, id],
      );
      await client.query(
        `UPDATE grants.agreement SET state = 'offered', offered_at = now(), offered_by = $2
          WHERE application_id = $1`,
        [id, lead.id],
      );
    });
    await held(schedule(lead, 'POST', `/${b.id}/send`, undefined, id), awardMessages.notAccepted);
    const offered = await ok(schedule(lead, 'GET', '', undefined, id));
    expect(offered.payments.map((payment) => payment.held)).toEqual(['agreement', 'agreement']);
    expect(offered.changes).toBe('directly');
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `UPDATE grants.agreement SET state = 'accepted', accepted_at = now() WHERE application_id = $1`,
        [id],
      ),
    );

    // A condition holds its own instalment, and only that one.
    const conditioned = await ok(
      award('PUT', '/conditions', { conditions: [{ title: 'A signed mandate', paymentId: a.id }] }),
    );
    const [condition] = conditioned.conditions;
    const holding = await ok(schedule(lead, 'GET', '', undefined, id));
    expect(holding.payments.map((payment) => payment.held)).toEqual(['conditions', null]);
    expect(holding.changes).toBe('by_variation');
    await held(
      schedule(lead, 'POST', `/${a.id}/send`, undefined, id),
      awardMessages.conditionsOpen,
    );
    await ok(schedule(lead, 'POST', `/${b.id}/send`, undefined, id));
    await ok(award('POST', `/conditions/${condition?.id ?? ''}/decide`, { outcome: 'met' }));
    await ok(schedule(lead, 'POST', `/${a.id}/send`, undefined, id));
    await ok(schedule(lead, 'POST', `/${a.id}/take-back`, undefined, id));

    // Agreed, the schedule changes through a variation, which someone else approves.
    await says(
      schedule(lead, 'PUT', '', { payments: [row(a), row(b)] }, id),
      awardMessages.agreedUseVariation,
    );
    const before = await ok(award('GET', '/award'));
    const sentB = (await ok(schedule(lead, 'GET', '', undefined, id))).payments.find(
      (payment) => payment.id === b.id,
    );
    if (sentB === undefined) throw new Error('The second instalment is gone.');
    const asked = await ok(
      award('POST', '/variations', {
        reason: 'Synthetic: a third instalment.',
        awardMinor: before.awardMinor + 100_000,
        payments: [row(a), row(sentB), fresh('2028-05-01', 100_000)],
      }),
    );
    const [variation] = asked.variations;
    expect(variation).toMatchObject({ status: 'waiting', approval: { canDecide: false } });
    const second = await addActor(tenantA, ['programme_manager']);
    const applied = await ok(
      award('POST', `/variations/${variation?.id ?? ''}/approve`, undefined, second),
    );
    expect(applied.awardMinor).toBe(before.awardMinor + 100_000);
    expect(applied.variations[0]?.status).toBe('applied');
    expect((await ok(schedule(lead, 'GET', '', undefined, id))).payments).toHaveLength(3);

    // A payment on its way stops the award closing; once it is back, the rest is released.
    expect(applied.closeBlockers).toEqual(['payments_on_their_way']);
    await held(award('POST', '/close', { underspendMinor: 0 }), awardMessages.paymentsOnTheirWay);
    await ok(schedule(lead, 'POST', `/${b.id}/take-back`, undefined, id));
    const closed = await ok(award('POST', '/close', { underspendMinor: 0 }));
    expect(closed.closeout?.releasedMinor).toBe(applied.awardMinor);
    await held(schedule(lead, 'POST', `/${a.id}/send`, undefined, id), awardMessages.closed);
  });

  it('tells the approver what a raise goes past, and refuses nothing for it (#1074)', async () => {
    interface Award {
      awardMinor: number;
      variations: {
        id: string;
        past?: {
          maximumMinor: number | null;
          budget: { budgetMinor: number; awardedMinor: number } | null;
          authority: boolean;
        };
      }[];
    }
    const id = await awarded(tenantA, trust);
    const award = (method: 'GET' | 'POST', path: string, payload?: object, actor = lead) =>
      call<Award>(actor, method, `/submissions/${id}${path}`, payload, false, '/api/console');
    const [round] = await asMigratorIn(tenantA.id, async (client) => {
      const found = await client.query<{ max: string; budget: string }>(
        `SELECT r.award_max_minor AS max, r.budget_minor AS budget
           FROM grants.application a JOIN grants.round r ON r.id = a.round_id
          WHERE a.id = $1`,
        [id],
      );
      return found.rows;
    });
    const most = Number(round?.max);
    const budget = Number(round?.budget);
    const ask = async (awardMinor: number) => {
      const [variation] = (
        await ok(
          award('POST', '/variations', { reason: 'Synthetic: a raise.', awardMinor, payments: [] }),
        )
      ).variations;
      await ok(award('POST', `/variations/${variation?.id ?? ''}/withdraw`));
      return variation?.past;
    };
    expect(await ask(most)).toBeUndefined();
    expect(await ask(budget + 1)).toEqual({
      maximumMinor: most,
      budget: { budgetMinor: budget, awardedMinor: budget + 1 },
      authority: false,
    });
  });

  it('moves money keeping the award, and writes back money not yet sent once approved', async () => {
    interface Award {
      awardMinor: number;
      writtenBackMinor: number;
      stillToPayMinor: number;
      variations: { id: string; kind: string; status: string }[];
    }
    const id = await awarded(tenantA, trust);
    const award = (method: 'GET' | 'POST', path = '', payload?: object, actor = lead) =>
      call<Award & { detail?: string }>(
        actor,
        method,
        `/submissions/${id}${path}`,
        payload,
        false,
        '/api/console',
      );
    const made = await ok(
      schedule(
        lead,
        'PUT',
        '',
        { payments: [fresh('2027-05-01', 500_000), fresh('2027-11-01', 250_000)] },
        id,
      ),
    );
    const [a, b] = made.payments;
    if (a === undefined || b === undefined) throw new Error('The schedule was not saved.');
    const before = await ok(award('GET', '/award'));
    const ask = (kind: string, awardMinor: number, laterMinor: number) =>
      award('POST', '/variations', {
        kind,
        reason: 'Synthetic: the grantee asked.',
        awardMinor,
        payments: [row(a), { ...row(b), amountMinor: laterMinor }],
      });
    const refusedWith = async (answer: ReturnType<typeof ask>, message: string) => {
      const { status, body } = await answer;
      expect(status, JSON.stringify(body)).toBe(409);
      expect(body.detail).toBe(message);
    };
    await refusedWith(ask('move', before.awardMinor - 1, 249_999), awardMessages.moveKeepsAward);
    await refusedWith(ask('writeback', before.awardMinor, 250_000), awardMessages.writebackLowers);

    const second = await addActor(tenantA, ['programme_manager']);
    const asked = await ok(ask('writeback', before.awardMinor - 100_000, 150_000));
    expect(asked.variations[0]).toMatchObject({ kind: 'writeback', status: 'waiting' });
    expect(asked.writtenBackMinor).toBe(0);
    const applied = await ok(
      award('POST', `/variations/${asked.variations[0]?.id ?? ''}/approve`, undefined, second),
    );
    expect(applied).toMatchObject({
      awardMinor: before.awardMinor - 100_000,
      writtenBackMinor: 100_000,
    });
    // The commitment falls with it: the later instalment is lower.
    const after = await ok(schedule(lead, 'GET', '', undefined, id));
    expect(after.payments.map((payment) => payment.amountMinor)).toEqual([500_000, 150_000]);

    const [first, later] = after.payments;
    if (first === undefined || later === undefined) throw new Error('The schedule changed.');
    const moved = await ok(
      award('POST', '/variations', {
        kind: 'move',
        reason: 'Synthetic: the timing changed.',
        awardMinor: applied.awardMinor,
        payments: [
          { ...row(first), amountMinor: 400_000 },
          { ...row(later), amountMinor: 250_000 },
        ],
      }),
    );
    expect(moved.variations[0]).toMatchObject({ kind: 'move', status: 'waiting' });
    const done = await ok(
      award('POST', `/variations/${moved.variations[0]?.id ?? ''}/approve`, undefined, second),
    );
    expect(done).toMatchObject({ awardMinor: applied.awardMinor, writtenBackMinor: 100_000 });
    const requested = (await events(tenantA, 'grants.application.variation_requested')).filter(
      (event) => event.entity_id === id,
    );
    expect(JSON.stringify(requested)).toContain('writeback');
  });

  it('is agreed until a new date once somebody else approves it, beside a change of money', async () => {
    interface Variation {
      id: string;
      kind: string;
      status: string;
      awardAfterMinor: number;
      dates: { startsOn: object; endsOn: object } | null;
    }
    interface Award {
      awardMinor: number;
      variations: Variation[];
    }
    const id = await awarded(tenantA, trust);
    const at = <T>(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, actor = lead) =>
      call<T & { detail?: string }>(
        actor,
        method,
        `/submissions/${id}${path}`,
        payload,
        false,
        '/api/console',
      );
    const terms = () => ok(at<Terms>('GET', '/terms'));
    const waiting = ({ variations }: Award, dates: boolean) => {
      const found = variations.find(
        ({ kind, status }) => status === 'waiting' && (kind === 'dates') === dates,
      );
      if (found === undefined) throw new Error('No variation waits.');
      return found;
    };
    const made = await ok(
      schedule(lead, 'PUT', '', { payments: [fresh('2027-05-01', 750_000)] }, id),
    );
    const [payment] = made.payments;
    if (payment === undefined) throw new Error('The schedule was not saved.');
    const agreed = { startsOn: '2026-01-01', endsOn: '2026-12-31' };
    await ok(at<Terms>('PUT', '/dates', { ...agreed, startedOn: null, endedOn: null }));
    await asMigratorIn(tenantA.id, (client) =>
      client.query(
        `INSERT INTO grants.agreement (tenant_id, application_id, terms, created_by, updated_by,
                                       state, offered_at, offered_by, accepted_at)
         VALUES ($1, $2, 'Synthetic terms.', $3, $3, 'accepted', now(), $3, now())`,
        [tenantA.id, id, lead.id],
      ),
    );

    const later = { startsOn: null, endsOn: '2027-06-30', reason: 'Synthetic: more time.' };
    const asked = await ok(at<Award>('POST', '/new-dates', later));
    const again = await at<Award>('POST', '/new-dates', { ...later, endsOn: '2027-07-31' });
    expect([again.status, again.body.detail]).toEqual([409, termsMessages.datesWaiting]);
    // More money is asked for while the dates wait, and is approved first.
    const both = await ok(
      at<Award>('POST', '/variations', {
        reason: 'Synthetic: more money.',
        awardMinor: asked.awardMinor + 100_000,
        payments: [{ ...row(payment), amountMinor: 850_000 }],
      }),
    );
    const second = await addActor(tenantA, ['programme_manager']);
    const approve = (variation: Variation, actor = second) =>
      at<Award>('POST', `/variations/${variation.id}/approve`, undefined, actor);
    expect((await approve(waiting(both, true), lead)).status).not.toBe(200);
    await ok(approve(waiting(both, false)));
    expect((await terms()).dates.endsOn).toMatchObject({ agreed: '2026-12-31' });

    const applied = await ok(approve(waiting(both, true)));
    // The dates leave the award as it is by then, not as it was when they were asked for.
    expect(applied.awardMinor).toBe(asked.awardMinor + 100_000);
    expect(applied.variations.find(({ kind }) => kind === 'dates')).toMatchObject({
      status: 'applied',
      awardAfterMinor: applied.awardMinor,
    });
    const now = await terms();
    expect(now.fixed?.because).toBe('agreement');
    expect(now.dates.startsOn).toMatchObject({ agreed: agreed.startsOn });
    expect(now.dates.endsOn).toMatchObject({ agreed: '2027-06-30' });
    expect(now.award).toMatchObject({
      originalMinor: asked.awardMinor,
      agreedMinor: applied.awardMinor,
    });
    expect(now.payments.rows).toEqual([
      expect.objectContaining({
        original: { dueOn: '2027-05-01', amountMinor: 750_000 },
        agreed: { dueOn: '2027-05-01', amountMinor: 850_000 },
        actual: null,
      }),
    ]);
  });

  it.each([
    [
      'dated',
      '2026-03-03T12:00:00Z',
      /in an email dated 3 March 2026, which a member of the team added\.$/,
    ],
    [
      'undated',
      null,
      /in an email with no usable date, which a member of the team added on .+ 20\d\d\.$/,
    ],
  ])(
    'changes as a message asked once somebody else approves it, and says which message, beside a %s email',
    async (_, emailedAt, reason) => {
      const id = await awarded(tenantA, trust);
      const at = <T>(
        method: 'GET' | 'POST' | 'PUT',
        path: string,
        payload?: object,
        actor = lead,
      ) =>
        call<T & { detail?: string }>(
          actor,
          method,
          `/submissions/${id}${path}`,
          payload,
          false,
          '/api/console',
        );
      await ok(schedule(lead, 'PUT', '', { payments: [fresh('2027-05-01', 750_000)] }, id));
      const dates = {
        startsOn: '2026-01-01',
        endsOn: '2026-12-31',
        startedOn: null,
        endedOn: null,
      };
      await ok(at('PUT', '/dates', dates));
      const askedIn = await asMigratorIn(tenantA.id, async (client) => {
        await client.query(
          `INSERT INTO grants.agreement (tenant_id, application_id, terms, created_by, updated_by,
                                       state, offered_at, offered_by, accepted_at)
         VALUES ($1, $2, 'Synthetic terms.', $3, $3, 'accepted', now(), $3, now())`,
          [tenantA.id, id, lead.id],
        );
        const conversationId = await insertRow(client, 'app.message_thread', {
          tenant_id: tenantA.id,
          subject: 'Synthetic subject',
        });
        await insertRow(client, 'grants.application_message', {
          tenant_id: tenantA.id,
          application_id: id,
          thread_id: conversationId,
        });
        const {
          rows: [application],
        } = await client.query<{ applicant: string | null }>(
          'SELECT applicant_person_id AS applicant FROM grants.application WHERE id = $1',
          [id],
        );
        const applicant = application?.applicant ?? (await addPerson(client, tenantA));
        const messageId = await insertRow(client, 'app.message', {
          tenant_id: tenantA.id,
          thread_id: conversationId,
          side: 'applicant',
          body: 'Synthetic ask.',
          author_person_id: applicant,
        });
        return { conversationId, messageId };
      });

      const logged = await ok(
        at<VariationRequestList>('POST', `/messages/${askedIn.messageId}/changes`, {
          changes: [
            { kind: 'time', endsOn: '2027-06-30' },
            { kind: 'amount', awardMinor: 9_000_000 },
          ],
        }),
      );
      const [first, later] = logged.requests;
      const agree = (requestId = '') =>
        ok(at('POST', `/variation-requests/${requestId}`, { outcome: 'accepted', make: true }));
      await agree(first?.id);
      // The same words, had a member added them from an email the grantee sent long before.
      await asMigratorIn(tenantA.id, (client) =>
        client.query(
          `INSERT INTO grants.message_email
           (tenant_id, thread_id, message_id, person_id, from_address, state, held_for,
            received_at, decided_by, decided_at)
         SELECT tenant_id, thread_id, id, author_person_id, 'sender@example.test', 'added',
                'dropped', coalesce($3, now()), $2, now()
           FROM app.message WHERE id = $1`,
          [askedIn.messageId, lead.id, emailedAt],
        ),
      );
      await agree(later?.id);
      const changes = async () =>
        (await ok(at<VariationRequestList>('GET', '/variation-requests'))).requests.map(
          ({ change }) => change,
        );
      expect(await changes()).toEqual([
        { kind: 'variation', state: 'waiting' },
        { kind: 'variation', state: 'waiting' },
      ]);

      const second = await addActor(tenantA, ['programme_manager']);
      const { variations } = await ok(at<Award>('GET', '/award'));
      expect(variations.map((variation) => variation.askedIn)).toEqual([askedIn, askedIn]);
      const reasons = variations.map(({ reason }) => reason).sort();
      expect(reasons[1]).toMatch(reason);
      expect(reasons[0]).toMatch(/^The grantee asked for this in a message on /);
      for (const variation of variations) {
        await ok(at('POST', `/variations/${variation.id}/approve`, undefined, second));
      }
      expect((await ok(at<Award>('GET', '/award'))).awardMinor).toBe(9_000_000);
      expect((await ok(at<Terms>('GET', '/terms'))).dates.endsOn.agreed).toBe('2027-06-30');
      expect((await changes()).map((change) => change?.state)).toEqual(['made', 'made']);
    },
  );
});

describe('more payments waiting than a list holds', () => {
  interface Waiting {
    requests: { id: string; dueOn: string; base: { amountMinor: number } }[];
    truncated: boolean;
    totals?: {
      payments: number;
      amounts: { currency: string; totalMinor: number }[];
      dueSoon: { amounts: { currency: string; totalMinor: number }[]; overdue: number };
      notPayable: {
        payments: number;
        payees: number;
        amounts: { currency: string; totalMinor: number }[];
      };
    };
  }
  let tenant: TestTenant;
  let reader: Actor;
  const MANY = 520;

  beforeAll(async () => {
    tenant = await createTestTenant();
    reader = await addActor(tenant, ['payments_preparer']);
    await switchModule(tenant, 'finance');
    const [first, second] = await Promise.all([
      asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant, { name: 'First' })),
      asMigratorIn(tenant.id, (client) => addOrganisation(client, tenant, { name: 'Second' })),
    ]);
    // Each is £10 more than the last and due a day later, from long ago to far ahead.
    await committedAs(tenant.id, { id: reader.id, token: reader.token }, (client) =>
      client.query(
        `INSERT INTO finance.payment_request
           (tenant_id, payee_party_id, amount_minor, currency, due_on,
            source_module, source_kind, source_id, requested_by)
         SELECT $1, CASE WHEN n % 2 = 0 THEN $2::uuid ELSE $3::uuid END, n * 1000, 'GBP',
                current_date - 10 + n, 'grants', 'award_payment', gen_random_uuid(), $4
           FROM generate_series(1, $5::int) AS n`,
        [tenant.id, first, second, reader.id, MANY],
      ),
    );
  }, 60_000);

  it('lists the soonest due and says it is cut short, with totals over every one', async () => {
    const waiting = await ok<Waiting>(call(reader, 'GET', '/requests?status=waiting'));
    expect(waiting.requests).toHaveLength(500);
    expect(waiting.truncated).toBe(true);
    const listed = waiting.requests.reduce((sum, request) => sum + request.base.amountMinor, 0);
    const every = (1000 * MANY * (MANY + 1)) / 2;
    expect(listed).toBeLessThan(every);
    expect(waiting.totals).toMatchObject({
      payments: MANY,
      amounts: [{ currency: 'GBP', totalMinor: every }],
      // No payee here has bank details in use.
      notPayable: {
        payments: MANY,
        payees: 2,
        amounts: [{ currency: 'GBP', totalMinor: every }],
      },
    });
    // Due up to 30 days from today: the 9 or 10 already past, today's, and the 30 after.
    const soon = waiting.totals?.dueSoon;
    expect([9, 10, 11]).toContain(soon?.overdue);
    const upTo = (soon?.overdue ?? 0) + 31;
    expect(soon?.amounts).toEqual([
      { currency: 'GBP', totalMinor: (1000 * upTo * (upTo + 1)) / 2 },
    ]);
  });

  it('says so where more bank lines are matched than the bank list holds', async () => {
    type Lines = { lines: unknown[]; payments: unknown[]; truncated: boolean };
    expect(await ok<Lines>(call(reader, 'GET', '/bank'))).toMatchObject({
      lines: [],
      truncated: false,
    });
    await committedAs(tenant.id, { id: reader.id, token: reader.token }, (client) =>
      client.query(
        `INSERT INTO finance.bank_line (tenant_id, left_on, amount_minor, currency, matched_by)
         SELECT $1, current_date, n, 'GBP', $2 FROM generate_series(1, 5001) AS n`,
        [tenant.id, reader.id],
      ),
    );
    const cut = await ok<Lines>(call(reader, 'GET', '/bank'));
    expect(cut.lines).toHaveLength(5000);
    expect(cut.payments).toEqual([]);
    expect(cut.truncated).toBe(true);
  }, 60_000);

  it('adds nothing to a list that is whole', async () => {
    const paid = await ok<Waiting>(call(reader, 'GET', '/requests?status=paid'));
    expect(paid).toMatchObject({ requests: [], truncated: false });
    expect(paid.totals).toBeUndefined();
  });
});

describe('how many approvers a step needs', () => {
  interface Settings {
    workflows: {
      key: string;
      version: number;
      steps: { id: string; approvers: number; minApprovers: number; shippedApprovers: number }[];
    }[];
  }
  const setting = (actor: Actor, method: 'GET' | 'PUT', payload?: object, stale = false) =>
    call<Settings & { detail?: string }>(
      actor,
      method,
      '/approvals',
      payload,
      stale,
      '/api/console/settings',
    );
  const stepOf = (settings: Settings, key: string) =>
    settings.workflows.find((workflow) => workflow.key === key);
  const RUN = { key: 'finance.payment_run', stepId: 'approve_run' };
  const DETAILS_STEP = { key: 'finance.bank_details', stepId: 'approve_change' };

  let admin: Actor;
  let checker: Actor;
  let signerB: Actor;
  let releaserB: Actor;
  /** The payee, and the run released for it, that the last test carries on with. */
  let hall: string;
  let released: Run;

  beforeAll(async () => {
    [admin, checker, signerB, releaserB] = await Promise.all([
      addActor(tenantB, ['tenant_admin']),
      addActor(tenantB, ['payments_approver']),
      addActor(tenantB, ['payments_approver']),
      addActor(tenantB, ['payments_releaser']),
    ]);
  });

  it('is two as shipped, with a floor of one, for whoever manages settings to read', async () => {
    expect((await setting(clerkB, 'GET')).status).toBe(403);
    const settings = await ok(setting(admin, 'GET'));
    for (const key of [RUN.key, DETAILS_STEP.key]) {
      expect(stepOf(settings, key), key).toMatchObject({
        version: 1,
        steps: [{ approvers: 2, minApprovers: 1, shippedApprovers: 2 }],
      });
    }
  });

  it('changes with a fresh sign-in, as the next version of the workflow', async () => {
    expect((await setting(clerkB, 'PUT', { ...RUN, approvers: 1 })).status).toBe(403);
    expect((await setting(admin, 'PUT', { ...RUN, approvers: 1 }, true)).status).toBe(403);
    expect((await setting(admin, 'PUT', { ...RUN, approvers: 0 })).status).toBe(400);
    expect(
      (await setting(admin, 'PUT', { ...RUN, stepId: 'approve_change', approvers: 1 })).status,
    ).toBe(404);

    const lowered = await ok(setting(admin, 'PUT', { ...RUN, approvers: 1 }));
    expect(stepOf(lowered, RUN.key)).toMatchObject({ version: 2, steps: [{ approvers: 1 }] });
    expect(stepOf(lowered, DETAILS_STEP.key)).toMatchObject({ steps: [{ approvers: 2 }] });
    const same = await ok(setting(admin, 'PUT', { ...RUN, approvers: 1 }));
    expect(stepOf(same, RUN.key)?.version).toBe(2);

    const raised = await ok(setting(admin, 'PUT', { ...DETAILS_STEP, approvers: 3 }));
    expect(stepOf(raised, DETAILS_STEP.key)).toMatchObject({
      version: 2,
      steps: [{ approvers: 3 }],
    });
    const back = await ok(setting(admin, 'PUT', { ...DETAILS_STEP, approvers: 1 }));
    expect(stepOf(back, DETAILS_STEP.key)).toMatchObject({ version: 3, steps: [{ approvers: 1 }] });

    const history = await versions(tenantB, 'platform.workflow_definition');
    expect(history).toHaveLength(5);
    expect(history.at(-1)).toMatchObject({
      author_id: admin.id,
      diff: {
        changes: [
          { field: 'version', from: 2, to: 3 },
          { field: 'approve_change.approvers', from: 3, to: 1 },
        ],
      },
    });
    // The setting holds up two-person control over money, so the audit log says who lowered it (#1081).
    const said = (await events(tenantB, 'platform.approvers_needed.changed')).map(
      ({ actor_id, changes }) => ({ actor_id, changes }),
    );
    const change = (key: string, step: string, before: number, after: number) => ({
      actor_id: admin.id,
      changes: {
        'app.workflow_definition.key': { after: key },
        'app.approval_request.step_id': { after: step },
        'app.approval_request.required_approvals': { before, after },
      },
    });
    expect(said).toEqual([
      change(RUN.key, RUN.stepId, 2, 1),
      change(DETAILS_STEP.key, DETAILS_STEP.stepId, 2, 3),
      change(DETAILS_STEP.key, DETAILS_STEP.stepId, 3, 1),
    ]);
  });

  it('lets one approver settle each step: three people in all, and never whoever asked', async () => {
    hall = await organisation(tenantB, 'Canalside Village Hall');
    const version = await ok<Version>(
      call(clerkB, 'POST', `/payees/${hall}/bank-details`, DETAILS),
      201,
    );
    expect(version.approval.requiredApprovals).toBe(1);
    const approve = { method: 'phone_on_record' };
    expect(
      (await call(clerkB, 'POST', `/bank-details/${version.id}/approve`, approve)).status,
    ).toBe(403);
    expect(
      await ok<Version>(call(checker, 'POST', `/bank-details/${version.id}/approve`, approve)),
    ).toMatchObject({ status: 'cooling_off', approval: { approvals: 1, status: 'approved' } });
    await endCoolingOff(tenantB, version.id);

    await addRequest(tenantB, hall, { id: clerkB.id, token: clerkB.token });
    const first = await ok<Run>(call(clerkB, 'POST', '/runs', {}), 201);
    await ok(call(clerkB, 'POST', `/runs/${first.id}/submit`));
    expect((await call(clerkB, 'POST', `/runs/${first.id}/approve`)).status).toBe(403);
    // Whoever approved the bank details cannot be the run's only approver.
    expect(await ok<Run>(call(checker, 'POST', `/runs/${first.id}/approve`))).toMatchObject({
      status: 'approved',
      releaseProblem: 'approvers_not_independent',
    });
    await refused(
      call(releaserB, 'POST', `/runs/${first.id}/release`),
      'runApproversNotIndependent',
    );
    await ok(call(clerkB, 'POST', `/runs/${first.id}/cancel`));

    released = await ok<Run>(call(clerkB, 'POST', '/runs', {}), 201);
    await ok(call(clerkB, 'POST', `/runs/${released.id}/submit`));
    expect(await ok<Run>(call(signerB, 'POST', `/runs/${released.id}/approve`))).toMatchObject({
      status: 'approved',
      releaseProblem: null,
    });
    const file = await ok<{ releaseCount: number }>(
      call(releaserB, 'POST', `/runs/${released.id}/release`),
    );
    expect(file.releaseCount).toBe(1);
  });

  it('adds a payment in another currency to the ledger at the rate it was asked for (#238)', async () => {
    const today = new Date().toISOString().slice(0, 10);
    await ok(call(releaserB, 'POST', `/runs/${released.id}/paid`, { paidOn: today }));
    // 1,000.00 euros asked for at 0.85: 850.00 in the funder's pounds.
    const euros = await addRequest(
      tenantB,
      hall,
      { id: clerkB.id, token: clerkB.token },
      {
        amount_minor: 100_000,
        currency: 'EUR',
        base_currency: 'GBP',
        rate: '0.85',
        base_amount_minor: 85_000,
      },
    );
    const run = await ok<Run>(call(clerkB, 'POST', '/runs', { currency: 'EUR' }), 201);
    expect(run).toMatchObject({ itemCount: 1, totalMinor: 100_000 });
    await ok(call(clerkB, 'POST', `/runs/${run.id}/submit`));
    await ok(call(signerB, 'POST', `/runs/${run.id}/approve`));
    await ok(call(releaserB, 'POST', `/runs/${run.id}/release`));
    await ok(call(releaserB, 'POST', `/runs/${run.id}/paid`, { paidOn: today }));

    type Ledger = {
      totals: { payments: number; paidMinor: number };
      months: { month: string; paidMinor: number }[];
      payments: {
        id: string;
        amountMinor: number;
        currency: string;
        base: { amountMinor: number; currency: string; rate: string | null };
      }[];
    };
    const ledger = await ok<Ledger>(call(clerkB, 'GET', '/ledger'));
    // The sum is in the base currency: 2,500.00 pounds and 850.00, never 2,500 + 1,000.
    expect(ledger.totals).toEqual({
      payments: 2,
      paidMinor: 335_000,
      returned: 0,
      returnedMinor: 0,
    });
    expect(ledger.months.at(-1)).toMatchObject({ month: today.slice(0, 7), paidMinor: 335_000 });
    expect(ledger.payments.find(({ id }) => id === euros)).toMatchObject({
      amountMinor: 100_000,
      currency: 'EUR',
      base: { amountMinor: 85_000, currency: 'GBP' },
    });
  });

  it('lets nobody approve their own bank details, or a run that pays them', async () => {
    const paid = await addActor(tenantB, ['payments_approver']);
    const self = await asMigratorIn(tenantB.id, (client) =>
      addPerson(client, tenantB, {
        user_id: paid.userId,
        given_name: 'Morgan',
        family_name: 'Price',
      }),
    );
    const details = { ...DETAILS, accountName: 'Morgan Price', accountNumber: '55512345' };
    const version = await ok<Version>(
      call(clerkB, 'POST', `/payees/${self}/bank-details`, details),
      201,
    );
    const approve = { method: 'phone_on_record' };
    const own = await call<{ detail?: string }>(
      paid,
      'POST',
      `/bank-details/${version.id}/approve`,
      approve,
    );
    expect(own.status).toBe(403);
    expect(own.body.detail).toMatch(/about you or pays you/);
    const waiting = await ok<{ requests: { subjectId: string }[] }>(
      call(paid, 'GET', '/approvals?view=to_decide', undefined, false, '/api/console'),
    );
    expect(waiting.requests.map(({ subjectId }) => subjectId)).not.toContain(version.id);
    await ok(call(checker, 'POST', `/bank-details/${version.id}/approve`, approve));
    await endCoolingOff(tenantB, version.id);

    await addRequest(tenantB, self, { id: clerkB.id, token: clerkB.token });
    const run = await ok<Run>(call(clerkB, 'POST', '/runs', {}), 201);
    await ok(call(clerkB, 'POST', `/runs/${run.id}/submit`));
    expect((await call(paid, 'POST', `/runs/${run.id}/approve`)).status).toBe(403);
    // Whoever approved the details holds the run up, and nobody it pays is named as a help.
    const { heldUpBy } = await ok<{ heldUpBy: { payeePartyId: string; approvers: string[] }[] }>(
      call(checker, 'POST', `/runs/${run.id}/approve`),
    );
    expect(heldUpBy).toEqual([expect.objectContaining({ payeePartyId: self })]);
    expect(heldUpBy[0]?.approvers).toHaveLength(1);
  });

  it('is offered only to whoever holds the delegated authority, a role of the organisation’s own among them (#1186, #1187)', async () => {
    await switchModule(tenantB, 'governance');
    const rule = await asMigratorIn(tenantB.id, async (client) => {
      const by = { created_by: admin.id, updated_by: admin.id };
      await insertRow(client, 'app.tenant_role', {
        tenant_id: tenantB.id,
        key: 'custom_signatory',
        name: 'Signatory',
        description: '',
        permissions: [
          'finance.payments.read',
          'finance.payment_runs.approve',
          'platform.approvals.decide',
        ],
        ...by,
      });
      return insertRow(client, 'governance.delegation_rule', {
        tenant_id: tenantB.id,
        duty: 'Approve payment runs',
        action: 'payment',
        approvers: 1,
        holder_kind: 'role',
        holder_role: 'custom_signatory',
        ...by,
      });
    });
    const holder = await addActor(tenantB, ['custom_signatory']);
    await addRequest(tenantB, hall, { id: clerkB.id, token: clerkB.token });
    const run = await ok<Run>(call(clerkB, 'POST', '/runs', {}), 201);
    await ok(call(clerkB, 'POST', `/runs/${run.id}/submit`));
    const seen = async (actor: Actor) => {
      const { approval } = await ok<{ approval: Version['approval'] }>(
        call(actor, 'GET', `/runs/${run.id}`),
      );
      return { canDecide: approval.canDecide, needsAuthority: approval.needsAuthority };
    };
    // Each page agrees with what pressing the button would do.
    expect(await seen(signerB)).toEqual({ canDecide: false, needsAuthority: true });
    expect((await call(signerB, 'POST', `/runs/${run.id}/approve`)).status).toBe(403);
    expect(await seen(clerkB)).toEqual({ canDecide: false, needsAuthority: false });
    expect(await seen(holder)).toEqual({ canDecide: true, needsAuthority: false });
    expect(await ok<Run>(call(holder, 'POST', `/runs/${run.id}/approve`))).toMatchObject({
      status: 'approved',
    });

    await asMigratorIn(tenantB.id, (client) =>
      client.query('DELETE FROM governance.delegation_rule WHERE id = $1', [rule]),
    );
    await switchModule(tenantB, 'governance', false);
    await ok(call(clerkB, 'POST', `/runs/${run.id}/cancel`));
  });
});

describe('what a payment run keeps and warns about', () => {
  interface Item {
    requestId: string;
    payeeName: string;
    payeeNameNow: string | null;
    amountMinor: number;
    earlierFile: { runId: string; savedAt: string } | null;
  }
  type FullRun = Omit<Run, 'items'> & { items: Item[] };

  let tenant: TestTenant;
  let maker: Actor;
  let checker: Actor;
  let second: Actor;
  let signerC: Actor;
  let payer: Actor;

  beforeAll(async () => {
    tenant = await createTestTenant();
    [maker, checker, second, signerC, payer] = await Promise.all([
      addActor(tenant, ['payments_preparer']),
      addActor(tenant, ['payments_approver']),
      addActor(tenant, ['payments_approver']),
      addActor(tenant, ['payments_approver']),
      addActor(tenant, ['payments_releaser']),
    ]);
    await switchModule(tenant, 'finance');
  }, 60_000);

  /** Bank details for a payee, approved by two members and in use. */
  async function detailsFor(payee: string, accountNumber: string): Promise<Version> {
    const version = await ok<Version>(
      call(maker, 'POST', `/payees/${payee}/bank-details`, { ...DETAILS, accountNumber }),
      201,
    );
    for (const actor of [checker, second]) {
      await ok(call(actor, 'POST', `/bank-details/${version.id}/approve`, { method: 'in_person' }));
    }
    await endCoolingOff(tenant, version.id);
    return version;
  }

  async function payable(name: string, accountNumber: string): Promise<string> {
    const payee = await organisation(tenant, name);
    await detailsFor(payee, accountNumber);
    return payee;
  }

  const asks = (payee: string, change: object = {}) =>
    addRequest(tenant, payee, { id: maker.id, token: maker.token }, { ...change });

  /** A run of these payments, approved and with its file saved. */
  async function savedRun(requestIds: string[]): Promise<FullRun> {
    const made = await ok<FullRun>(call(maker, 'POST', '/runs', { requestIds }), 201);
    await ok(call(maker, 'POST', `/runs/${made.id}/submit`));
    await ok(call(checker, 'POST', `/runs/${made.id}/approve`));
    await ok(call(signerC, 'POST', `/runs/${made.id}/approve`));
    await ok(call(payer, 'POST', `/runs/${made.id}/release`));
    return made;
  }

  it('is what it held once cancelled, and a later run says who was in its file (#1130)', async () => {
    const [mill, abbey] = [
      await payable('Mill Lane Arts', '11111111'),
      await payable('Abbey Fields', '22222222'),
    ];
    const source = randomUUID();
    const requests = [
      await asks(mill, { amount_minor: 300_000, source_id: source }),
      await asks(abbey, { amount_minor: 200_000 }),
    ];
    const first = await savedRun(requests);
    await ok(call(payer, 'POST', `/runs/${first.id}/release`));
    const cancelled = await ok<FullRun>(call(maker, 'POST', `/runs/${first.id}/cancel`));
    expect(cancelled).toMatchObject({ status: 'cancelled', itemCount: 2, totalMinor: 500_000 });
    expect(cancelled.items.map(({ requestId }) => requestId).sort()).toEqual(requests.sort());
    expect(cancelled.items.every(({ earlierFile }) => earlierFile === null)).toBe(true);
    const listed = await ok<{ runs: Run[]; totals: { amounts: object[] } }>(
      call(maker, 'GET', '/runs?status=cancelled'),
    );
    expect(listed.runs).toMatchObject([{ id: first.id, itemCount: 2, totalMinor: 500_000 }]);
    expect(listed.totals.amounts).toEqual([
      { currency: 'GBP', totalMinor: 500_000, returnedMinor: 0 },
    ]);

    // One is taken back and asked for again: it is the same payment, whatever its request.
    const [again] = requests.filter((id) =>
      cancelled.items.some((item) => item.requestId === id && item.payeeName === 'Mill Lane Arts'),
    );
    await ok(call(maker, 'POST', `/requests/${again ?? ''}/cancel`));
    await asks(mill, { amount_minor: 300_000, source_id: source });
    const next = await ok<FullRun>(call(maker, 'POST', '/runs', {}), 201);
    expect(next.items).toHaveLength(2);
    for (const item of next.items) {
      expect(item.earlierFile).toEqual({
        runId: first.id,
        savedAt: expect.any(String) as unknown,
      });
    }

    // Saving the file again changes the count and the fingerprint, and not where the run stands.
    const [, resaved] = (await events(tenant, 'finance.payment_run.released')).map(
      ({ changes }) => changes,
    );
    expect(resaved).toEqual({
      'finance.payment_run.release_count': { before: 1, after: 2 },
      'finance.payment_run.file_sha256': {
        before: expect.any(String) as unknown,
        after: expect.any(String) as unknown,
      },
    });
    await ok(call(maker, 'POST', `/runs/${next.id}/cancel`));
  });

  it('says that new details wait for approval, and shows their name to whoever approves (#1136, #1145)', async () => {
    const payee = await payable('Brook Community Hall', '44444444');
    const request = await asks(payee);
    const made = await ok<{ id: string; items: { changeWaiting: boolean }[] }>(
      call(maker, 'POST', '/runs', { requestIds: [request] }),
      201,
    );
    expect(made.items).toMatchObject([{ changeWaiting: false }]);
    const version = await ok<Version & { accountName: string | null }>(
      call(maker, 'POST', `/payees/${payee}/bank-details`, {
        ...DETAILS,
        accountName: 'Insider Ltd',
        accountNumber: '55555555',
      }),
      201,
    );
    expect(version.accountName).toBeNull();
    const seenBy = async (actor: Actor) =>
      (
        await ok<{ versions: { id: string; accountName: string | null }[] }>(
          call(actor, 'GET', `/payees/${payee}/bank-details`),
        )
      ).versions.map(({ accountName }) => accountName);
    expect(await seenBy(checker)).toEqual(['Insider Ltd', null]);
    expect(await seenBy(maker)).toEqual([null, null]);
    expect(await ok<{ items: object[] }>(call(payer, 'GET', `/runs/${made.id}`))).toMatchObject({
      items: [{ changeWaiting: true }],
    });
    await ok(
      call(maker, 'POST', `/bank-details/${version.id}/withdraw`, { reason: 'entered_in_error' }),
    );
    expect(await ok<{ items: object[] }>(call(payer, 'GET', `/runs/${made.id}`))).toMatchObject({
      items: [{ changeWaiting: false }],
    });
    await ok(call(maker, 'POST', `/runs/${made.id}/cancel`));
  });

  it('shows the name on an account only to an approver whose role gives that permission', async () => {
    const payee = await organisation(tenant, 'Fold Arts Trust');
    await ok(
      call(maker, 'POST', `/payees/${payee}/bank-details`, {
        ...DETAILS,
        accountNumber: '66666666',
      }),
      201,
    );
    // A role of the funder's own, which approves bank details and is not given the name.
    const key = 'custom_checks_only';
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `INSERT INTO app.tenant_role (tenant_id, key, name, permissions, created_by, updated_by)
         VALUES ($1, $2, 'Checks only', $3, $4, $4)`,
        [
          tenant.id,
          key,
          ['platform.approvals.decide', 'finance.payees.read', 'finance.bank_details.approve'],
          maker.id,
        ],
      ),
    );
    const checksOnly = await addActor(tenant, [key]);
    const seenBy = async (actor: Actor) =>
      (
        await ok<{ versions: { accountName: string | null; approval: { canDecide: boolean } }[] }>(
          call(actor, 'GET', `/payees/${payee}/bank-details`),
        )
      ).versions.map(({ accountName, approval }) => [accountName, approval.canDecide]);
    expect(await seenBy(checksOnly)).toEqual([[null, true]]);
    expect(await seenBy(checker)).toEqual([[DETAILS.accountName, true]]);
  });

  it('tells only whoever may approve a run about a payee on the sanctions list', async () => {
    const payee = await payable('Listed Example Ltd', '77777777');
    const request = await asks(payee);
    const made = await ok<{ id: string }>(
      call(maker, 'POST', '/runs', { requestIds: [request] }),
      201,
    );
    const sanctions = async (actor: Actor) =>
      (
        await ok<{ items: { sanctions: string | null }[] }>(call(actor, 'GET', `/runs/${made.id}`))
      ).items.map((item) => item.sanctions);
    const { match } = await asMigratorIn(tenant.id, async (client) => {
      const list = await addList(client);
      const run = await insertRow(client, 'assure.screening_run', runRow(tenant, payee));
      return {
        match: await insertRow(
          client,
          'assure.screening_match',
          matchRow(tenant, run, payee, list),
        ),
      };
    });
    // Due Diligence is not in use yet.
    expect(await sanctions(checker)).toEqual([null]);
    await switchModule(tenant, 'assure');
    expect(await sanctions(checker)).toEqual(['possible']);
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'assure.match_decision', {
        tenant_id: tenant.id,
        match_id: match,
        outcome: 'confirmed',
        reason_code: 'identity_confirmed',
        decided_by: checker.id,
      }),
    );
    expect(await sanctions(checker)).toEqual(['confirmed']);
    expect(await sanctions(maker)).toEqual([null]);
    expect(await sanctions(payer)).toEqual([null]);
    await ok(call(maker, 'POST', `/runs/${made.id}/cancel`));
    expect(await sanctions(checker)).toEqual([null]);
  });

  it('names the payee that will hold it up, and who could approve instead (#1138)', async () => {
    interface Held extends Run {
      releaseProblem: string | null;
      heldUpBy: { payeePartyId: string; payeeName: string; approvers: string[] }[];
    }
    const payee = await payable('Mere Bowls Club', '66666666');
    const request = await asks(payee);
    const make = async () => {
      const run = await ok<Held>(call(maker, 'POST', '/runs', { requestIds: [request] }), 201);
      return { run, sent: await ok<Held>(call(maker, 'POST', `/runs/${run.id}/submit`)) };
    };
    // Somebody who may approve runs but not decide requests is no help, and is not named.
    const key = 'custom_runs_only';
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.tenant_role', {
        tenant_id: tenant.id,
        key,
        name: 'Runs only',
        description: '',
        permissions: ['finance.payments.read', 'finance.payment_runs.approve'],
        created_by: maker.id,
        updated_by: maker.id,
      }),
    );
    await addActor(tenant, [key]);
    const { run, sent } = await make();
    // One other member could still approve it, and two approvals are to come.
    expect(run.heldUpBy).toEqual([]);
    expect(sent.heldUpBy).toEqual([]);
    const held = { payeePartyId: payee, payeeName: 'Mere Bowls Club' };
    const once = await ok<Held>(call(checker, 'POST', `/runs/${run.id}/approve`));
    expect(once.heldUpBy).toMatchObject([held]);
    expect(once.heldUpBy[0]?.approvers).toHaveLength(1);
    const twice = await ok<Held>(call(second, 'POST', `/runs/${run.id}/approve`));
    expect(twice).toMatchObject({
      status: 'approved',
      releaseProblem: 'approvers_not_independent',
      heldUpBy: [held],
    });
    await ok(call(maker, 'POST', `/runs/${run.id}/cancel`));

    // With only the two who approved the details, nobody can: it is said from the start.
    const standing = (status: string) =>
      asMigratorIn(tenant.id, (client) =>
        client.query('UPDATE app.membership SET status = $2 WHERE id = $1', [signerC.id, status]),
      );
    await standing('suspended');
    const again = await make();
    expect(again.run.heldUpBy).toEqual([{ ...held, approvers: [] }]);
    await ok(call(maker, 'POST', `/runs/${again.run.id}/cancel`));
    await standing('active');
  });

  it('keeps the name each payee was approved under, and says what they are called now (#1142)', async () => {
    const payee = await payable('Vale Hospice at Home', '33333333');
    const request = await asks(payee);
    const made = await savedRun([request]);
    expect(made.items).toMatchObject([{ payeeName: 'Vale Hospice at Home', payeeNameNow: null }]);
    await asMigratorIn(tenant.id, (client) =>
      client.query(`UPDATE party.organisation SET name = 'Dawn Trading Ltd' WHERE id = $1`, [
        payee,
      ]),
    );
    const renamed = [{ payeeName: 'Vale Hospice at Home', payeeNameNow: 'Dawn Trading Ltd' }];
    expect((await ok<FullRun>(call(payer, 'GET', `/runs/${made.id}`))).items).toMatchObject(
      renamed,
    );
    const today = new Date().toISOString().slice(0, 10);
    await ok(call(payer, 'POST', `/runs/${made.id}/paid`, { paidOn: today }));
    const { rows } = await ok<{ rows: { paymentId: string; payeeName: string }[] }>(
      call(maker, 'GET', `/ledger-export?what=payments&from=${today}&to=${today}`),
    );
    expect(rows).toMatchObject([{ paymentId: request, payeeName: 'Vale Hospice at Home' }]);
  });
});

describe('history', () => {
  type History = { events: { action: string; entityId: string }[] };

  it("shows a payee's bank details and payments, and a run's steps, newest first", async () => {
    const payee = await ok<History>(call(checkerA, 'GET', `/payees/${trust}/history`));
    const actions = payee.events.map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'finance.bank_details.proposed',
        'finance.bank_details.verified',
        'finance.bank_details.approved',
        'finance.bank_details.viewed',
      ]),
    );
    expect(actions.every((action) => action.startsWith('finance.'))).toBe(true);
    const verified = await ok<History>(
      call(checkerA, 'GET', `/payees/${trust}/history?by=${checkerA.id}`),
    );
    expect(verified.events.length).toBeGreaterThan(0);
    expect(verified.events.length).toBeLessThan(payee.events.length);

    const { runs } = await ok<{ runs: { id: string }[] }>(call(clerk, 'GET', '/runs'));
    const run = runs.at(-1);
    expect(run).toBeDefined();
    const steps = await ok<History>(call(clerk, 'GET', `/runs/${run?.id ?? ''}/history`));
    expect(steps.events.at(-1)?.action).toBe('finance.payment_run.created');
    expect(steps.events.every((event) => event.entityId === run?.id)).toBe(true);
  });

  it("is another funder's not found, and needs the duty that reads the record", async () => {
    expect((await call(clerkB, 'GET', `/payees/${trust}/history`)).status).toBe(404);
    expect((await call(reviewer, 'GET', `/payees/${trust}/history`)).status).toBe(403);
  });
});
