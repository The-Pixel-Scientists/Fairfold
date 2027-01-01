// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Activities' routes through the whole API against the test database, as
// app_api: sessions proved to the database, the policy, the module switch,
// the approval service, row-level security, the triggers of migration 0444
// and the audit log, for two organisations. Payments are asked for in
// Payments itself, awards released in the grant tool, and a project draws
// on a fund in Fund Accounting, each through its own routes.

import { randomUUID } from 'node:crypto';

import {
  dcaMessages,
  dcaRefusals,
  shippedDcaSettings,
  type ActivityReport,
  type Contract,
  type ContractInput,
  type CostList,
  type DcaChoices,
  type DcaOverview,
  type SavedDcaSettings,
  type DocumentList,
  type GranteeGrants,
  type ContractList,
  type Project,
  type ProjectInput,
  type ProjectList,
  type Purchase,
  type PurchaseList,
  type Support,
  type SupportList,
} from '@pixel-scientists/dca/contracts';
import { dcaWarehouse } from '@pixel-scientists/dca/server';
import type { Fund, UseDetail } from '@pixel-scientists/funds/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDatabase } from '../../../packages/db/src/database.ts';
import { asWarehouseReader } from '../../../packages/db/src/operator.ts';
import { trustedTenantId, withTenant } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addReleased } from '../../../packages/db/test/grants/decision-fixtures.ts';
import { addOrganisation } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { createFileService, loadFileSettings } from '../src/platform/files/index.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { expectChecksItsCopy, expectRecordChanged, savingFrom } from './opened-at.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { events, type Member } from './settings-api.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type Staff = Member & Actor;

let t: ProgrammeApi;
let manager: Staff;
let approver: Staff;
let reader: Staff;
let otherTenant: Staff;
/** Two suppliers of tenant A. */
let suppliers: [string, string];

const staff = async (tenant: ProgrammeApi['tenantA'], roles: string[]): Promise<Staff> => {
  const actor = await addActor(tenant, roles);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

beforeAll(async () => {
  t = await startProgrammeApi('41543', undefined, createFileService(loadFileSettings(process.env)));
  manager = await staff(t.tenantA, ['activities_manager']);
  approver = await staff(t.tenantA, ['purchasing_approver']);
  reader = await staff(t.tenantA, ['analyst']);
  otherTenant = await staff(t.tenantB, ['activities_manager']);
  await switchModule(t.tenantA, 'dca');
  await switchModule(t.tenantB, 'dca');
  await switchModule(t.tenantA, 'finance');
  suppliers = await asMigratorIn(t.tenantA.id, async (client) => [
    await addOrganisation(client, t.tenantA, { name: 'Harrow Lane Printers' }),
    await addOrganisation(client, t.tenantA, { name: 'Coppice Design' }),
  ]);
}, 60_000);

afterAll(async () => {
  await t.close();
});

const call = (
  member: Member,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  signedInAgain = false,
) => t.send(member, method, `/console${path}`, body, 'console', signedInAgain ? new Date() : null);

const get = <T>(path: string, member: Member = manager) => answer<T>(call(member, 'GET', path));
const put = <T>(path: string, body: unknown, member: Member = manager) =>
  answer<T>(call(member, 'PUT', path, body));
const post = <T>(path: string, body?: unknown, status = 200, member: Member = manager) =>
  answer<T>(call(member, 'POST', path, body), status);
const remove = <T>(path: string) => answer<T>(call(manager, 'DELETE', path));

const refused = async (response: ReturnType<typeof call>, detail: string, status = 409) => {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  expect(got.json<Problem>().detail).toBe(detail);
};

/** `YYYY-MM-DD`, so many days from today. */
const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

let made = 0;
const reference = () => `P-${String((made += 1)).padStart(3, '0')}-${randomUUID().slice(0, 8)}`;

const projectBody = (change: Partial<ProjectInput> = {}): ProjectInput => ({
  reference: reference(),
  name: `Synthetic project ${randomUUID()}`,
  summary: '',
  kindKey: 'delivery',
  stageKey: 'running',
  activityKey: null,
  leadId: null,
  startsOn: null,
  endsOn: null,
  currency: 'GBP',
  frameworkIds: [],
  ...change,
});

const aProject = (change: Partial<ProjectInput> = {}) =>
  post<Project>('/projects', projectBody(change), 201);

const aBudget = (project: Project, amountMinor: number, categoryKey = 'services') =>
  put<Project>(`/projects/${project.id}/budget`, {
    lines: [{ categoryKey, description: '', amountMinor }],
  });

const aCost = (project: Project, amountMinor: number, spentOn = inDays(0), categoryKey = 'staff') =>
  post<Project>(`/projects/${project.id}/costs`, {
    categoryKey,
    description: 'Synthetic cost',
    spentOn,
    amountMinor,
    reference: null,
  });

const aPurchase = (project: Project, estimateMinor: number) =>
  post<Purchase>(
    '/purchases',
    {
      projectId: project.id,
      title: 'Printed guides',
      need: '',
      categoryKey: 'services',
      estimateMinor,
      neededBy: null,
    },
    201,
  );

const aQuote = (purchase: Purchase, supplierId: string, amountMinor: number) =>
  post<Purchase>(`/purchases/${purchase.id}/quotes`, {
    supplierId,
    amountMinor,
    receivedOn: inDays(-1),
    validUntil: null,
    note: '',
  });

const contractBody = (project: Project, change: Partial<ContractInput> = {}): ContractInput => ({
  projectId: project.id,
  purchaseId: null,
  supplierId: suppliers[0],
  reference: reference(),
  title: 'Printing the guides',
  categoryKey: 'services',
  valueMinor: 80_000,
  signedOn: null,
  startsOn: inDays(-10),
  endsOn: null,
  noticeDays: null,
  renews: false,
  reason: '',
  ...change,
});

/** Each with a supplier of its own, so what one has had never counts towards another's limit. */
const aSupplier = () =>
  asMigratorIn(t.tenantA.id, (client) => addOrganisation(client, t.tenantA, { name: 'Supplier' }));

const aContract = async (project: Project, change: Partial<ContractInput> = {}) =>
  post<Contract>(
    '/supplier-contracts',
    contractBody(project, { supplierId: await aSupplier(), ...change }),
    201,
  );

describe('who may do what', () => {
  it('reads with the permission to view, and changes only with the one for it', async () => {
    const project = await aProject();
    expect((await get<Project>(`/projects/${project.id}`, reader)).name).toBe(project.name);
    for (const [method, path, body] of [
      ['POST', '/projects', projectBody()],
      ['PUT', `/projects/${project.id}`, projectBody()],
      ['PUT', '/activity-settings', shippedDcaSettings],
      ['POST', `/projects/${project.id}/close`, { note: '' }],
    ] as const) {
      expect((await call(reader, method, path, body)).statusCode, path).toBe(403);
    }
    expect((await call(approver, 'POST', '/projects', projectBody())).statusCode).toBe(403);
  });

  it("keeps each organisation's work to itself", async () => {
    const project = await aProject();
    const contract = await aContract(project);
    for (const path of [
      `/projects/${project.id}`,
      `/projects/${project.id}/costs`,
      `/supplier-contracts/${contract.id}`,
    ]) {
      expect((await call(otherTenant, 'GET', path)).statusCode, path).toBe(404);
    }
    expect((await get<ProjectList>('/projects?show=all', otherTenant)).total).toBe(0);
    // A supplier of another organisation reads as one that does not exist.
    const theirs = await post<Project>('/projects', projectBody(), 201, otherTenant);
    await refused(
      call(otherTenant, 'POST', '/supplier-contracts', contractBody(theirs)),
      dcaMessages.supplier,
      400,
    );
  });

  it('answers nothing while the tool is off', async () => {
    await switchModule(t.tenantB, 'dca', false);
    expect((await call(otherTenant, 'GET', '/projects')).statusCode).toBe(404);
    await switchModule(t.tenantB, 'dca');
  });
});

describe('settings', () => {
  it('are the organisation’s own words, which are archived and never lost', async () => {
    expect(await get<SavedDcaSettings>('/activity-settings', otherTenant)).toEqual({
      ...shippedDcaSettings,
      updatedAt: null,
    });
    const own = { key: 'hatching', label: 'Hatching', phase: 'before', archived: false } as const;
    const { words } = shippedDcaSettings;
    const saved = await put<SavedDcaSettings>(
      '/activity-settings',
      { ...shippedDcaSettings, words: { ...words, stages: [own, ...words.stages] } },
      otherTenant,
    );
    expect(saved.words.stages[0]).toEqual(own);
    await refused(
      call(otherTenant, 'PUT', '/activity-settings', shippedDcaSettings),
      dcaMessages.wordKept,
      400,
    );
    const [event] = await events(t.tenantB, 'dca.settings.changed');
    expect(event?.changes).toEqual({ 'dca.settings.words': {} });
    // The first organisation keeps what ships.
    expect(await get<SavedDcaSettings>('/activity-settings')).toMatchObject(shippedDcaSettings);
  });

  it('start buying rules at nothing, and each later one higher', async () => {
    const [first, second] = shippedDcaSettings.buyingRules;
    const got = await call(manager, 'PUT', '/activity-settings', {
      ...shippedDcaSettings,
      buyingRules: [first, second, second],
    });
    expect(got.statusCode).toBe(400);
    expect(got.json<Problem>().errors).toEqual([
      { field: 'body.buyingRules.2.fromMinor', message: dcaMessages.ruleFrom },
    ]);
  });
});

describe('a project', () => {
  it('has a plan, people, a budget and what it cost, and keeps its history', async () => {
    const partner = await asMigratorIn(t.tenantA.id, (client) =>
      addOrganisation(client, t.tenantA),
    );
    const project = await aProject({
      leadId: manager.id,
      startsOn: inDays(-30),
      endsOn: inDays(60),
    });
    expect(project).toMatchObject({
      kind: { key: 'delivery', label: 'Service or programme' },
      stage: { key: 'running', phase: 'during' },
      lead: { membershipId: manager.id },
      figures: { spentMinor: 0, promisedMinor: 0 },
    });
    const { milestones } = await post<Project>(`/projects/${project.id}/milestones`, {
      name: 'First session run',
      dueOn: inDays(-2),
      doneOn: null,
      note: '',
    });
    expect(milestones).toMatchObject([{ name: 'First session run', late: true }]);
    expect((await get<ProjectList>('/projects?show=late')).projects.map(({ id }) => id)).toContain(
      project.id,
    );
    const done = { name: 'First session run', dueOn: inDays(-2), doneOn: inDays(-1), note: '' };
    const [first] = milestones;
    const reached = await put<Project>(
      `/projects/${project.id}/milestones/${first?.id ?? ''}`,
      done,
    );
    expect(reached.milestonesLate).toBe(0);
    await refused(
      call(manager, 'PUT', `/projects/${project.id}/milestones/${first?.id ?? ''}`, {
        ...done,
        doneOn: inDays(2),
      }),
      dcaMessages.milestoneDone,
      400,
    );

    const team = { membershipId: reader.id, roleKey: 'advice', fromOn: null, toOn: null };
    expect((await post<Project>(`/projects/${project.id}/team`, team)).team).toHaveLength(1);
    await refused(
      call(manager, 'POST', `/projects/${project.id}/team`, team),
      dcaRefusals.onceMember,
    );
    const person = { partyId: partner, roleKey: 'adviser', note: '', fromOn: null, toOn: null };
    const joined = await post<Project>(`/projects/${project.id}/partners`, person);
    expect(joined.partners).toMatchObject([{ party: { id: partner }, role: { key: 'adviser' } }]);

    await aBudget(project, 500_000, 'staff');
    const spent = await aCost(project, 120_000);
    expect(spent.figures).toMatchObject({
      budgetMinor: 500_000,
      spentMinor: 120_000,
      promisedMinor: 0,
      leftMinor: 380_000,
    });
    await refused(
      call(manager, 'POST', `/projects/${project.id}/costs`, {
        categoryKey: 'staff',
        description: 'Tomorrow',
        spentOn: inDays(3),
        amountMinor: 1,
        reference: null,
      }),
      dcaMessages.costDate,
      400,
    );
    // Nothing is spent on a project before it begins (#1168).
    const begun = await aProject({ startsOn: inDays(-10) });
    const early = (spentOn: string) =>
      call(manager, 'POST', `/projects/${begun.id}/costs`, {
        categoryKey: 'staff',
        description: 'Before it began',
        spentOn,
        amountMinor: 1,
        reference: null,
      });
    await refused(early(inDays(-11)), dcaMessages.costBeforeStart, 400);
    await answer(early(inDays(-10)));
    const { costs } = await get<CostList>(`/projects/${project.id}/costs`);
    const voided = await post<Project>(`/projects/${project.id}/costs/${costs[0]?.id ?? ''}/void`);
    expect(voided.figures.spentMinor).toBe(0);
    await refused(
      call(manager, 'POST', `/projects/${project.id}/costs/${costs[0]?.id ?? ''}/void`),
      dcaRefusals.costVoided,
    );
    expect((await get<CostList>(`/projects/${project.id}/costs`)).costs).toMatchObject([
      { voided: true },
    ]);

    const history = await get<{ events: { action: string }[] }>(`/projects/${project.id}/history`);
    expect(history.events.map(({ action }) => action)).toEqual([
      'dca.project.cost_voided',
      'dca.project.cost_recorded',
      'dca.project.budget_set',
      'dca.project.partner_added',
      'dca.project.member_added',
      'dca.project.milestone_changed',
      'dca.project.milestone_added',
      'dca.project.created',
    ]);
  });

  it('keeps what each budget line, milestone and partner was in its history (#1105)', async () => {
    const project = await aProject();
    const partner = await asMigratorIn(t.tenantA.id, (client) =>
      addOrganisation(client, t.tenantA, { name: 'Synthetic Partner' }),
    );
    const line = (categoryKey: string, description: string, amountMinor: number) => ({
      categoryKey,
      description,
      amountMinor,
    });
    const budget = `/projects/${project.id}/budget`;
    await put<Project>(budget, {
      lines: [line('staff', 'Caretaker', 1_000_050), line('services', '', 160_000)],
    });
    await put<Project>(budget, { lines: [line('staff', 'Caretaker', 9_900_000)] });
    const { partners } = await post<Project>(`/projects/${project.id}/partners`, {
      partyId: partner,
      roleKey: 'adviser',
      note: 'Runs the first session.',
      fromOn: inDays(-3),
      toOn: null,
    });
    await remove(`/projects/${project.id}/partners/${partners[0]?.id ?? ''}`);
    const { milestones } = await post<Project>(`/projects/${project.id}/milestones`, {
      name: 'First session run',
      dueOn: inDays(2),
      doneOn: null,
      note: 'In the hall.',
    });
    await remove(`/projects/${project.id}/milestones/${milestones[0]?.id ?? ''}`);

    const { events: said } = await get<{ events: { action: string; changes: object }[] }>(
      `/projects/${project.id}/history`,
    );
    const changes = (action: string) =>
      said.find((event) => event.action === `dca.project.${action}`)?.changes;
    expect(changes('budget_set')).toMatchObject({
      'dca.budget_line.description': {
        before: [
          expect.stringMatching(/ \(Caretaker\) £10,000\.50$/),
          expect.stringMatching(/ £1,600$/),
        ],
        after: [expect.stringMatching(/ \(Caretaker\) £99,000$/)],
      },
    });
    expect(changes('partner_removed')).toMatchObject({
      'dca.partner.party_id': { before: 'Synthetic Partner' },
      'dca.partner.role_key': { before: 'adviser' },
      'dca.partner.from_on': { before: inDays(-3) },
      'dca.partner.note': { before: 'Runs the first session.' },
    });
    expect(changes('milestone_removed')).toMatchObject({
      'dca.milestone.name': { before: 'First session run' },
      'dca.milestone.due_on': { before: inDays(2) },
      'dca.milestone.note': { before: 'In the hall.' },
    });
  });

  it('is asked for once, however often the request is sent again', async () => {
    const body = projectBody();
    const key = randomUUID();
    const send = () => t.send(manager, 'POST', '/console/projects', body, 'console', null, key);
    const first = await answer<Project>(send(), 201);
    expect((await answer<Project>(send(), 201)).id).toBe(first.id);
    await refused(call(manager, 'POST', '/projects', body), dcaRefusals.referenceTaken);
  });

  it('calls off a contract before its first day, and no other day will do', async () => {
    const contract = await aContract(await aProject(), {
      startsOn: inDays(20),
      endsOn: inDays(60),
    });
    const end = `/supplier-contracts/${contract.id}/end`;
    for (const endedOn of [inDays(-1), inDays(1)]) {
      const response = await call(manager, 'POST', end, { endedOn, note: '' });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json<Problem>().errors?.[0]?.message).toBe(dcaMessages.endedOn);
    }
    const ended = await post<Contract>(end, { endedOn: inDays(0), note: 'Called off.' });
    expect(ended).toMatchObject({ endedOn: inDays(0), state: 'ended' });
  });

  it('closes with nothing running, and does not change until it is opened again', async () => {
    const project = await aProject();
    const contract = await aContract(project);
    await refused(
      call(manager, 'POST', `/projects/${project.id}/close`, { note: '' }),
      dcaRefusals.projectUnfinished,
    );
    await post<Contract>(`/supplier-contracts/${contract.id}/end`, {
      endedOn: inDays(0),
      note: 'Delivered.',
    });
    const closed = await post<Project>(`/projects/${project.id}/close`, {
      note: 'It ran as planned.',
    });
    expect(closed).toMatchObject({ closeNote: 'It ran as planned.' });
    await refused(
      call(manager, 'POST', `/projects/${project.id}/milestones`, {
        name: 'Late idea',
        dueOn: inDays(1),
        doneOn: null,
        note: '',
      }),
      dcaRefusals.projectClosed,
    );
    const open = await post<Project>(`/projects/${project.id}/reopen`);
    expect(open.closedAt).toBeNull();
  });

  it('is found by its name or reference, a page at a time', async () => {
    const name = `Harbour ${randomUUID()}`;
    const project = await aProject({ name });
    const found = await get<ProjectList>(`/projects?q=${encodeURIComponent(name.slice(0, 20))}`);
    expect(found).toMatchObject({ total: 1, page: 1, projects: [{ id: project.id }] });
    const byReference = await get<ProjectList>(`/projects?q=${project.reference}`);
    expect(byReference.projects.map(({ id }) => id)).toEqual([project.id]);
    const choices = await get<DcaChoices>('/activity-choices');
    expect(choices).toMatchObject({ payments: true, funds: false });
    expect(choices.staff.map(({ membershipId }) => membershipId)).toContain(manager.id);
  });

  it('takes a task, which the task list says is about it', async () => {
    const project = await aProject();
    await post(
      `/projects/${project.id}/tasks`,
      { title: 'Book the hall', detail: '', assigneeId: manager.id, dueOn: null },
      200,
    );
    const listed = await get<{ tasks: { title: string }[] }>(`/projects/${project.id}/tasks`);
    expect(listed.tasks.map(({ title }) => title)).toEqual(['Book the hall']);
  });
});

describe('buying', () => {
  it('puts a supplier forward with what the checks found, and someone else approves', async () => {
    const project = await aProject();
    const purchase = await aPurchase(project, 600_000);
    expect(purchase).toMatchObject({ state: 'quoting', quotesWanted: 3 });
    await aQuote(purchase, suppliers[0], 650_000);
    const quoted = await aQuote(purchase, suppliers[1], 580_000);
    const dearer = quoted.quoteList.find(({ amountMinor }) => amountMinor === 650_000);
    expect(dearer?.warnings).toEqual(['few_quotes', 'not_cheapest', 'over_estimate']);

    const waiting = await post<Purchase>(`/purchases/${purchase.id}/approvals`, {
      quoteId: dearer?.id,
      reason: 'The only one who can print on recycled board in time.',
    });
    expect(waiting).toMatchObject({
      state: 'waiting',
      approvals: [{ status: 'requested', quotesHeld: 2, quotesWanted: 3, canDecide: false }],
    });
    const [asked] = waiting.approvals;
    const path = `/purchases/${purchase.id}/approvals/${asked?.id ?? ''}`;
    // While it waits, the purchase stays as the approver will see it.
    await refused(
      call(manager, 'DELETE', `/purchases/${purchase.id}/quotes/${dearer?.id ?? ''}`),
      dcaRefusals.quoteAsked,
    );
    await refused(
      call(manager, 'PUT', `/purchases/${purchase.id}`, {
        title: 'Something else',
        need: '',
        categoryKey: 'services',
        estimateMinor: 1,
        neededBy: null,
      }),
      dcaRefusals.purchaseSettled,
    );
    expect((await call(manager, 'POST', `${path}/approve`)).statusCode).toBe(403);
    expect((await call(approver, 'POST', `${path}/approve`)).statusCode).toBe(403);
    const inbox = await answer(t.send(approver, 'GET', '/console/approvals'));
    expect(JSON.stringify(inbox)).toContain(purchase.id);

    const approved = await answer<Purchase>(
      call(approver, 'POST', `${path}/approve`, undefined, true),
    );
    expect(approved).toMatchObject({ state: 'approved', supplier: { id: suppliers[0] } });
    await refused(
      call(approver, 'POST', `${path}/approve`, undefined, true),
      dcaRefusals.approvalSettled,
    );

    // The contract is checked against what was approved.
    const input = contractBody(project, { purchaseId: purchase.id, valueMinor: 700_000 });
    await refused(call(manager, 'POST', '/supplier-contracts', input), dcaRefusals.warned, 400);
    const contract = await post<Contract>(
      '/supplier-contracts',
      { ...input, reason: 'Delivery was added after it was approved.' },
      201,
    );
    expect(contract).toMatchObject({
      warnings: ['over_approved'],
      purchase: { id: purchase.id },
      unplannedMinor: 700_000,
    });
    expect((await get<Purchase>(`/purchases/${purchase.id}`)).state).toBe('contracted');
    expect((await get<PurchaseList>(`/purchases?project=${project.id}`)).total).toBe(0);
    expect((await get<PurchaseList>(`/purchases?project=${project.id}&show=all`)).total).toBe(1);
  });

  it('can be withdrawn by whoever asked, rejected with a reason, and cancelled', async () => {
    const project = await aProject();
    const purchase = await aPurchase(project, 200_000);
    const { quoteList } = await aQuote(purchase, suppliers[0], 190_000);
    const ask = async () => {
      const { approvals } = await post<Purchase>(`/purchases/${purchase.id}/approvals`, {
        quoteId: quoteList[0]?.id,
        reason: 'Good value.',
      });
      return `/purchases/${purchase.id}/approvals/${approvals[0]?.id ?? ''}`;
    };
    expect((await post<Purchase>(`${await ask()}/withdraw`)).state).toBe('quoting');
    const path = await ask();
    const rejected = await answer<Purchase>(
      call(approver, 'POST', `${path}/reject`, { reasonCode: 'missing_evidence' }, true),
    );
    expect(rejected.approvals.map(({ status }) => status)).toEqual(['rejected', 'withdrawn']);
    const cancelled = await post<Purchase>(`/purchases/${purchase.id}/cancel`, {
      reason: 'The library lent us theirs.',
    });
    expect(cancelled.state).toBe('cancelled');
    await refused(
      call(manager, 'POST', `/purchases/${purchase.id}/quotes`, {
        supplierId: suppliers[1],
        amountMinor: 1,
        receivedOn: inDays(0),
        validUntil: null,
        note: '',
      }),
      dcaRefusals.purchaseCancelled,
    );
  });

  it('asks for no approval below the amount the rules set', async () => {
    const project = await aProject();
    const purchase = await aPurchase(project, 50_000);
    const { quoteList } = await aQuote(purchase, suppliers[0], 40_000);
    await refused(
      call(manager, 'POST', `/purchases/${purchase.id}/approvals`, {
        quoteId: quoteList[0]?.id,
        reason: 'Cheap.',
      }),
      dcaRefusals.noApprovalNeeded,
    );
    const contract = await aContract(project, { purchaseId: purchase.id, valueMinor: 40_000 });
    expect(contract.warnings).toEqual([]);
  });

  it('says when a supplier passes the limit in two halves, or by a later rise (#1109)', async () => {
    const project = await aProject();
    const supplierId = await aSupplier();
    const limit = shippedDcaSettings.buyingRules.find(({ approval }) => approval)?.fromMinor ?? 0;
    const first = await aContract(project, { supplierId, valueMinor: limit - 1 });
    expect(first.warnings).toEqual([]);

    const purchase = await aPurchase(project, limit - 1);
    const { quoteList } = await aQuote(purchase, supplierId, limit - 1);
    expect(quoteList[0]?.warnings).toContain('supplier_total');
    const second = contractBody(project, {
      supplierId,
      purchaseId: purchase.id,
      valueMinor: limit - 1,
    });
    await refused(call(manager, 'POST', '/supplier-contracts', second), dcaRefusals.warned, 400);
    // Approval can be asked for, though the amount alone needs none.
    const asked = await post<Purchase>(`/purchases/${purchase.id}/approvals`, {
      quoteId: quoteList[0]?.id,
      reason: 'The second half of the same order.',
    });
    expect(asked.state).toBe('waiting');

    const before = (await get<DcaOverview>('/activities-overview')).todo.contractsUnapproved;
    const saved = await answer<Contract>(
      call(manager, 'PUT', `/supplier-contracts/${first.id}`, {
        supplierId,
        reference: first.reference,
        title: first.title,
        categoryKey: 'services',
        valueMinor: 4_500_000,
        signedOn: null,
        startsOn: first.startsOn,
        endsOn: null,
        noticeDays: null,
        renews: false,
        reason: 'The work grew.',
      }),
    );
    expect(saved.warnings).toContain('not_approved');
    expect((await get<DcaOverview>('/activities-overview')).todo.contractsUnapproved).toBe(
      before + 1,
    );
    const { contracts } = await get<ContractList>('/supplier-contracts?show=unapproved');
    expect(contracts.map(({ id }) => id)).toContain(first.id);
  });

  it('goes into the warehouse with its quotes and which was approved, and never the reasons', async () => {
    const project = await aProject();
    const open = await aPurchase(project, 50_000);
    const bought = await aPurchase(project, 200_000);
    await aQuote(bought, suppliers[0], 190_000);
    const { quoteList } = await aQuote(bought, suppliers[1], 180_000);
    const quoteId = quoteList.find(({ amountMinor }) => amountMinor === 180_000)?.id;
    const asked = await post<Purchase>(`/purchases/${bought.id}/approvals`, {
      quoteId,
      reason: 'Wording nobody outside should read.',
    });
    /** What the scheduled feed reads, as the role it reads as. */
    const feed = async () => {
      const { host, port, database, password } = databaseSettings('app_worker', 1);
      const worker = createDatabase<unknown>({
        host,
        port,
        database,
        password,
        role: 'app_worker',
        maxConnections: 1,
        applicationName: 'tps-api-tests',
      });
      try {
        return await withTenant(worker, trustedTenantId(t.tenantA.id), (tx) =>
          asWarehouseReader(tx, async (reader) => {
            const calendar = { timezone: 'Europe/London', fiscalYearStartMonth: 4 };
            const { dca_purchase, dca_quote, dca_contract } = dcaWarehouse.tables;
            const purchases = await dca_purchase(reader, calendar);
            const mine = purchases.filter((row) => row.project_id === project.id);
            const quotes = await dca_quote(reader, calendar);
            const contracts = await dca_contract(reader, calendar);
            return {
              purchases: mine,
              quotes: quotes.filter((row) => row.purchase_id === bought.id),
              contracts: contracts.filter((row) => row.project_id === project.id),
            };
          }),
        );
      } finally {
        await worker.destroy();
      }
    };
    const waiting = await feed();
    expect(waiting.purchases).toMatchObject([
      { id: open.id, state: 'open', approved_at: null, estimate_minor: 50_000 },
      { id: bought.id, state: 'waiting', approved_at: null },
    ]);
    expect(waiting.quotes.map(({ approved }) => approved)).toEqual([false, false]);

    await answer(
      call(
        approver,
        'POST',
        `/purchases/${bought.id}/approvals/${asked.approvals[0]?.id ?? ''}/approve`,
        undefined,
        true,
      ),
    );
    await aContract(project, {
      purchaseId: bought.id,
      supplierId: suppliers[1],
      valueMinor: 180_000,
    });
    await post(`/purchases/${open.id}/cancel`, { reason: 'Wording for the file.' });
    const after = await feed();
    expect(after.purchases.map(({ state }) => state)).toEqual(['cancelled', 'contracted']);
    expect(after.purchases[1]?.approved_at).toEqual(expect.any(String));
    expect(after.quotes.filter(({ approved }) => approved)).toMatchObject([
      { id: quoteId, supplier_party_id: suppliers[1], amount_minor: 180_000 },
    ]);
    expect(after.contracts).toMatchObject([{ purchase_id: bought.id }]);
    expect(JSON.stringify(after)).not.toContain('Wording');
  });
});

describe('a contract', () => {
  it('is paid through Payments, or recorded here, and never past its value', async () => {
    const project = await aProject();
    await aBudget(project, 100_000);
    const contract = await aContract(project);
    const path = `/supplier-contracts/${contract.id}/payments`;
    const plan = (amountMinor: number, dueOn: string) => ({ description: '', dueOn, amountMinor });
    await post<Contract>(path, plan(30_000, inDays(-1)));
    const planned = await post<Contract>(path, plan(50_000, inDays(20)));
    expect(planned).toMatchObject({ unplannedMinor: 0, nextPayment: { late: true } });
    await refused(call(manager, 'POST', path, plan(1, inDays(30))), dcaRefusals.paymentsOver);
    expect((await get<Project>(`/projects/${project.id}`)).figures).toMatchObject({
      spentMinor: 0,
      promisedMinor: 80_000,
      leftMinor: 20_000,
    });

    const [first, second] = planned.payments;
    const sent = await post<Contract>(`${path}/${first?.id ?? ''}/ask`);
    expect(sent.payments[0]?.state).toBe('waiting');
    const payer = await staff(t.tenantA, ['payments_preparer']);
    const { requests } = await get<{ requests: { source: object; amountMinor: number }[] }>(
      '/payments/requests',
      payer,
    );
    expect(requests).toMatchObject([
      { amountMinor: 30_000, source: { module: 'dca', kind: 'contract_payment' } },
    ]);
    await refused(
      call(manager, 'PUT', `${path}/${first?.id ?? ''}`, plan(1, inDays(1))),
      dcaRefusals.paymentNotPlanned,
    );
    const recalled = await post<Contract>(`${path}/${first?.id ?? ''}/recall`);
    expect(recalled.payments[0]?.state).toBe('planned');

    const paidHere = { paidOn: inDays(0), reference: 'BACS-22' };
    const mistake = await post<Contract>(`${path}/${first?.id ?? ''}/paid`, paidHere);
    expect(mistake.payments[0]).toMatchObject({ state: 'paid', byHand: true });
    const undone = await post<Contract>(`${path}/${first?.id ?? ''}/recall`);
    expect(undone.payments[0]).toMatchObject({ state: 'planned', paidOn: null, reference: null });
    const history = () =>
      get<{ events: { action: string; changes: object }[] }>(
        `/supplier-contracts/${contract.id}/history`,
      );
    // What it said is in the history, bank reference and all (#1105).
    expect((await history()).events[0]).toMatchObject({
      action: 'dca.contract.payment_recalled',
      changes: {
        'dca.contract_payment.paid_on': { before: inDays(0), after: null },
        'dca.contract_payment.reference': { before: 'BACS-22', after: null },
      },
    });
    const paid = await post<Contract>(`${path}/${first?.id ?? ''}/paid`, paidHere);
    expect(paid).toMatchObject({ paidMinor: 30_000, nextPayment: { amountMinor: 50_000 } });
    expect((await remove<Contract>(`${path}/${second?.id ?? ''}`)).unplannedMinor).toBe(50_000);
    expect((await get<Project>(`/projects/${project.id}`)).figures.spentMinor).toBe(30_000);
  });

  it('names the supplier it had before in its history (#1105)', async () => {
    const project = await aProject();
    await aBudget(project, 100_000);
    const contract = await aContract(project);
    const { projectId, purchaseId, ...body } = contractBody(project, {
      reference: contract.reference,
      supplierId: suppliers[1],
    });
    expect([projectId, purchaseId]).toEqual([project.id, null]);
    await put<Contract>(`/supplier-contracts/${contract.id}`, body);
    const { events: said } = await get<{ events: { changes: object }[] }>(
      `/supplier-contracts/${contract.id}/history`,
    );
    expect(said.map(({ changes }) => changes)).toContainEqual({
      'dca.contract.supplier_party_id': { before: contract.supplier.name },
    });
  });

  it('stops counting what was only planned once it ends', async () => {
    const project = await aProject({ activityKey: null });
    await aBudget(project, 100_000);
    const contract = await aContract(project);
    const path = `/supplier-contracts/${contract.id}`;
    const pay = (amountMinor: number, dueOn: string) =>
      post<Contract>(`${path}/payments`, { description: '', dueOn, amountMinor });
    const { payments } = await pay(30_000, inDays(-2));
    await pay(50_000, inDays(-1));
    await post<Contract>(`${path}/payments/${payments[0]?.id ?? ''}/paid`, {
      paidOn: inDays(-1),
      reference: null,
    });
    const figures = async () => (await get<Project>(`/projects/${project.id}`)).figures;
    expect(await figures()).toMatchObject({ spentMinor: 30_000, promisedMinor: 50_000 });

    await post<Contract>(`${path}/end`, { endedOn: inDays(0), note: '' });
    expect(await figures()).toMatchObject({
      spentMinor: 30_000,
      promisedMinor: 0,
      leftMinor: 70_000,
    });
    // Fund Accounting sees the same once the project closes.
    await switchModule(t.tenantA, 'funds');
    const treasurer = await staff(t.tenantA, ['funds_manager']);
    await post<Project>(`/projects/${project.id}/close`, { note: '' });
    const use = await get<UseDetail>(`/award-funds/${project.id}`, treasurer);
    expect(use.amountMinor).toBe(30_000);
    await switchModule(t.tenantA, 'funds', false);
  });

  it('shows in the list and on the landing page as it nears its end', async () => {
    const project = await aProject();
    const ending = await aContract(project, { endsOn: inDays(40), noticeDays: 30 });
    expect(ending).toMatchObject({ state: 'ending', noticeBy: inDays(10) });
    const { contracts } = await get<ContractList>('/supplier-contracts?show=ending');
    expect(contracts.map(({ id }) => id)).toContain(ending.id);
    const over = await aContract(project, { startsOn: inDays(-90), endsOn: inDays(-3) });
    expect(over.state).toBe('over');
    const overview = await get<DcaOverview>('/activities-overview');
    expect(overview.todo.contractsEnding).toBeGreaterThanOrEqual(1);
    expect(overview.todo.contractsOver).toBeGreaterThanOrEqual(1);
    expect(overview.coming.map(({ recordId }) => recordId)).toContain(over.id);
  });
});

describe('a save from a copy that is out of date', () => {
  const saving = (path: string) => savingFrom(t, manager, `/console${path}`);

  it('is refused for a budget, whatever else has changed on the project', async () => {
    const project = await aProject();
    expect(project.budgetSetAt).toBeNull();
    const first = await aBudget(project, 100_000);
    expect(first.updatedAt).toBe(project.updatedAt);
    const body = (amountMinor: number) => ({
      lines: [{ categoryKey: 'services', description: '', amountMinor }],
    });
    const save = saving(`/projects/${project.id}/budget`);
    const read = () => get<Project>(`/projects/${project.id}`);
    await expectChecksItsCopy<Project>({
      read,
      at: ({ budgetSetAt }) => budgetSetAt,
      save: (openedAt, turn) => save(body(turn * 1000), openedAt),
    });
    // Another part of the project is no change to the budget.
    const { budgetSetAt } = await read();
    await post<Project>(`/projects/${project.id}/close`, { note: '' });
    await post<Project>(`/projects/${project.id}/reopen`);
    expect((await read()).budgetSetAt).toBe(budgetSetAt);
    // Taking every line out is one.
    await answer(save({ lines: [] }, budgetSetAt ?? ''));
    await expectRecordChanged(save(body(1), budgetSetAt ?? ''));
    expect((await read()).budget).toEqual([]);
  });

  it('is refused for a milestone and a planned payment', async () => {
    const project = await aProject();
    const { milestones } = await post<Project>(`/projects/${project.id}/milestones`, {
      name: 'Doors open',
      dueOn: inDays(2),
      doneOn: null,
      note: '',
    });
    await expectChecksItsCopy<Project>({
      read: () => get(`/projects/${project.id}`),
      at: (read) => read.milestones[0]?.updatedAt,
      save: (openedAt, turn) =>
        saving(`/projects/${project.id}/milestones/${milestones[0]?.id ?? ''}`)(
          { name: `Doors open ${String(turn)}`, dueOn: inDays(2), doneOn: null, note: '' },
          openedAt,
        ),
    });
    const contract = await aContract(project);
    const { payments } = await post<Contract>(`/supplier-contracts/${contract.id}/payments`, {
      description: 'On signing',
      dueOn: inDays(3),
      amountMinor: 1000,
    });
    await expectChecksItsCopy<Contract>({
      read: () => get(`/supplier-contracts/${contract.id}`),
      at: (read) => read.payments[0]?.updatedAt,
      save: (openedAt, turn) =>
        saving(`/supplier-contracts/${contract.id}/payments/${payments[0]?.id ?? ''}`)(
          { description: `On signing ${String(turn)}`, dueOn: inDays(3), amountMinor: 1000 },
          openedAt,
        ),
    });
  });

  it('is refused for help given and a shared cost, and the earlier note is kept', async () => {
    const help = {
      granteeId: suppliers[1],
      grantId: null,
      projectId: null,
      kindKey: 'training',
      givenOn: inDays(0),
      minutes: null,
      givenById: manager.id,
      note: 'First',
    };
    const support = await post<Support>('/grantee-support', help, 201);
    await expectChecksItsCopy<SupportList>({
      read: () => get(`/grantee-support?grantee=${suppliers[1]}`),
      at: (read) => read.support[0]?.updatedAt,
      save: (openedAt, turn) =>
        saving(`/grantee-support/${support.id}`)(
          { ...help, note: `Note ${String(turn)}` },
          openedAt,
        ),
    });
    const kept = () =>
      rowsOf<{ value: string }>(
        t.tenantA,
        `SELECT value FROM app.earlier_value
          WHERE entity_id = $1 AND field_id = 'dca.support.note' ORDER BY value`,
        [support.id],
      );
    expect((await kept()).map(({ value }) => value)).toEqual(['First', 'Note 1']);
    await call(manager, 'DELETE', `/grantee-support/${support.id}`);
    expect(await kept()).toEqual([]);

    const { year } = await get<ActivityReport>('/activity-report');
    const shared = await post<ActivityReport>('/activity-shared-costs', {
      name: 'Premises',
      year: year.startsOn,
      amountMinor: 1000,
      basis: 'all',
    });
    const cost = shared.shared.find(({ name }) => name === 'Premises')?.id ?? '';
    await expectChecksItsCopy<ActivityReport>({
      read: () => get('/activity-report'),
      at: (read) => read.shared.find(({ id }) => id === cost)?.updatedAt,
      save: (openedAt, turn) =>
        saving(`/activity-shared-costs/${cost}`)(
          { name: 'Premises', amountMinor: 1000 + turn, basis: 'all' },
          openedAt,
        ),
    });
    await remove(`/activity-shared-costs/${cost}`);
  });
});

describe('documents', () => {
  it('are scanned, kept with a project, downloaded with the read recorded, and taken out', async () => {
    const project = await aProject();
    const bytes = Buffer.from(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${randomUUID()}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    );
    const uploaded = await t.upload(
      manager,
      '/console/activity-files',
      'Signed contract.pdf',
      bytes,
    );
    expect(uploaded.statusCode, uploaded.body).toBe(201);
    const { id: fileId } = uploaded.json<{ id: string }>();
    const input = { fileId, title: 'Signed contract', purchaseId: null, contractId: null };
    const path = `/projects/${project.id}/documents`;
    const { documents } = await post<DocumentList>(path, input);
    expect(documents).toMatchObject([
      { title: 'Signed contract', fileName: 'Signed contract.pdf' },
    ]);
    await refused(call(manager, 'POST', path, input), dcaRefusals.documentUsed);
    const download = await call(reader, 'GET', `${path}/${documents[0]?.id ?? ''}`);
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.equals(bytes)).toBe(true);
    expect((await remove<DocumentList>(`${path}/${documents[0]?.id ?? ''}`)).documents).toEqual([]);
  });
});

describe('beside the grants', () => {
  it('records help given to a grantee, and reports it beside grants and direct work', async () => {
    const award = await asMigratorIn(t.tenantA.id, (client) => addReleased(client, t.tenantA));
    const { rows } = await asMigratorIn(t.tenantA.id, (client) =>
      client.query<{ id: string }>(
        `SELECT coalesce(organisation_id, applicant_person_id) AS id
           FROM grants.application WHERE id = $1`,
        [award.application],
      ),
    );
    const grantee = rows[0]?.id ?? '';
    const { grants } = await get<GranteeGrants>(`/grantees/${grantee}/grants`);
    expect(grants.map(({ id }) => id)).toEqual([award.application]);
    const help = {
      granteeId: grantee,
      grantId: award.application,
      projectId: null,
      kindKey: 'training',
      givenOn: inDays(0),
      minutes: 90,
      givenById: manager.id,
      note: 'Went through their budget together.',
    };
    const support = await post<Support>('/grantee-support', help, 201);
    expect(support).toMatchObject({ grant: { id: award.application }, minutes: 90 });
    await put<Support>(`/grantee-support/${support.id}`, { ...help, minutes: 60 });
    expect(await get<SupportList>(`/grantee-support?grantee=${grantee}`)).toMatchObject({
      total: 1,
      minutes: 60,
      grantees: 1,
    });

    // The programme and a project are placed in one activity, so they are added up together.
    await put<SavedDcaSettings>('/activity-settings', {
      ...shippedDcaSettings,
      programmeActivities: [{ programmeId: award.programme, activityKey: 'charitable_work' }],
    });
    const project = await aProject({ activityKey: 'charitable_work' });
    await aCost(project, 200_000);
    await aCost(project, 50_000, inDays(0), 'management');
    const report = await get<ActivityReport>('/activity-report');
    const row = report.activities.find(({ key }) => key === 'charitable_work');
    expect(row?.now).toMatchObject({ directMinor: 200_000, supportMinor: 50_000 });
    const granted = (row?.now.institutionsMinor ?? 0) + (row?.now.individualsMinor ?? 0);
    expect(granted).toBeGreaterThan(0);
    expect(report.support).toEqual({ times: 1, grantees: 1, minutes: 60 });

    const shared = await post<ActivityReport>('/activity-shared-costs', {
      name: 'Finance and payroll',
      year: report.year.startsOn,
      amountMinor: 100_001,
      basis: 'all',
    });
    // Shared to the penny.
    expect(shared.totals.now.totalMinor).toBe(report.totals.now.totalMinor + 100_001);
    const [cost] = shared.shared;
    const without = await remove<ActivityReport>(`/activity-shared-costs/${cost?.id ?? ''}`);
    expect(without.totals.now).toEqual(report.totals.now);
    expect((await call(manager, 'DELETE', `/grantee-support/${support.id}`)).statusCode).toBe(204);
  });

  it('draws on a fund in Fund Accounting, as an award does', async () => {
    await switchModule(t.tenantA, 'funds');
    const treasurer = await staff(t.tenantA, ['funds_manager']);
    const project = await aProject();
    await aBudget(project, 400_000);
    await aCost(project, 150_000);
    const fund = await post<Fund>(
      '/funds',
      {
        name: `Synthetic fund ${randomUUID()}`,
        code: null,
        typeKey: 'restricted',
        currency: 'GBP',
        description: '',
        restriction: '',
        donorId: null,
        uses: ['activities'],
        programmeIds: [],
        spendFrom: null,
        spendBy: null,
        keepsCapital: false,
        giftsToCapital: false,
        askDonor: false,
      },
      201,
      treasurer,
    );
    const drawn = await put<UseDetail>(
      `/award-funds/${project.id}`,
      { funds: [{ fundId: fund.id, amountMinor: 400_000 }], reason: '' },
      treasurer,
    );
    expect(drawn).toMatchObject({ name: project.name, amountMinor: 400_000 });
    const after = await get<Fund>(`/funds/${fund.id}`, treasurer);
    expect(after.figures).toMatchObject({ spentMinor: 150_000, promisedMinor: 250_000 });
    await switchModule(t.tenantA, 'funds', false);
  });
});
