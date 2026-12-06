// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Payments' routes through the whole API against the test database, as
// app_api: sessions proved to the database, the policy, the module switch,
// the approval service with its shipped workflows stored on first use,
// row-level security, the triggers of migrations 0143 and 0144, and the
// audit log, for two organisations. The last part lowers both approvals to
// one approver through the settings route (migration 0145) and pays a run.

import { createHash, randomUUID } from 'node:crypto';

import { financeRefusals } from '@pixel-scientists/finance/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addRequest, endCoolingOff } from '../../../packages/db/test/finance/fixtures.ts';
import { addOrganisation } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { buildApp } from '../src/app.ts';
import { loadConfig, Secret } from '../src/config.ts';
import { openDatabase } from '../src/database.ts';
import { createLogger } from '../src/logger.ts';
import { composeModules } from '../src/modules.ts';
import { approvalKinds, createWorkflowService } from '../src/platform/approvals/index.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { events, versions } from './settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from './support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const SECRET = 'a-test-secret-that-is-at-least-32-bytes';
const DETAILS = {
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
const api = await buildApp({
  logger,
  checkDatabase: () => database.check(),
  inTenant: database.inTenant,
  auth: auth.module,
  workflow: createWorkflowService(approvalKinds, () => Promise.resolve()),
  ...composeModules({
    publicTenants: database.publicTenants,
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
  approval: { approvals: number; requiredApprovals: number; status: string; canDecide: boolean };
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
      accountName: 'Riverside Community Trust',
      sortCode: '123456',
      accountNumber: '00123456',
      rollNumber: '',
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
    await refused(
      call(checkerA, 'POST', `/bank-details/${version.id}/stop`, { reason: 'suspected_fraud' }),
      'coolingOffOver',
    );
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
      itemCount: 0,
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
      /^Riverside Community Trust,123456,00123456,,2500\.00,GBP,FF[0-9A-F]{10},2027-04-01$/,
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
    const paid = await ok<Run>(call(releaser, 'POST', `/runs/${run.id}/paid`, { paidOn: today }));
    expect(paid).toMatchObject({ status: 'paid', paidOn: today, fileSha256: file.sha256 });
    const { requests } = await ok<{ requests: { id: string; paidOn: string }[] }>(
      call(clerk, 'GET', '/requests?status=paid'),
    );
    expect(requests).toMatchObject([{ id: asked, paidOn: today }]);
    await refused(call(clerk, 'POST', `/runs/${run.id}/cancel`), 'runClosed');
  });

  it('free their payments when rejected, and a waiting payment can then be cancelled', async () => {
    const next = await ok<Run>(call(clerk, 'POST', '/runs', {}), 201);
    expect(next.items.map(({ requestId }) => requestId)).toEqual([later]);
    expect(next.items[0]?.newAccount).toBe(false);
    await ok(call(clerk, 'POST', `/runs/${next.id}/submit`));
    const rejected = await ok<Run>(
      call(signer, 'POST', `/runs/${next.id}/reject`, { reasonCode: 'incorrect_details' }),
    );
    expect(rejected).toMatchObject({ status: 'cancelled', itemCount: 0 });
    const cancelled = await ok<{ status: string }>(
      call(clerk, 'POST', `/requests/${later}/cancel`),
    );
    expect(cancelled.status).toBe('cancelled');
    await refused(call(clerk, 'POST', `/requests/${later}/cancel`), 'requestClosed');
  });

  it("are never another organisation's to read", async () => {
    expect((await call(clerkB, 'GET', `/runs/${run.id}`)).status).toBe(404);
    expect((await ok<{ runs: unknown[] }>(call(clerkB, 'GET', '/runs'))).runs).toEqual([]);
    expect((await ok<{ requests: unknown[] }>(call(clerkB, 'GET', '/requests'))).requests).toEqual(
      [],
    );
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
  });

  it('lets one approver settle each step: three people in all, and never whoever asked', async () => {
    const hall = await organisation(tenantB, 'Canalside Village Hall');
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

    const run = await ok<Run>(call(clerkB, 'POST', '/runs', {}), 201);
    await ok(call(clerkB, 'POST', `/runs/${run.id}/submit`));
    expect(await ok<Run>(call(signerB, 'POST', `/runs/${run.id}/approve`))).toMatchObject({
      status: 'approved',
      releaseProblem: null,
    });
    const file = await ok<{ releaseCount: number }>(
      call(releaserB, 'POST', `/runs/${run.id}/release`),
    );
    expect(file.releaseCount).toBe(1);
  });
});
