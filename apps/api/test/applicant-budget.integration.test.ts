// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The project budget an applicant gives, through the whole API against the
// test database, as app_api: only where the round asks for one, only while
// the application is a draft, only their own, and required at submission
// where the round says so. Staff then read the same lines as the budget.

import { randomUUID } from 'node:crypto';

import { financeMessages } from '@pixel-scientists/grants/contracts';
import type { ApplicantBudget, Application, Round } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { complete, startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { events } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ApplicationsApi;

beforeAll(async () => {
  t = await startApplicationsApi('41171');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const budgetPath = (id: string) => t.path(id, '/budget');

const line = (category: string, change: object = {}) => ({
  category,
  year: 2027,
  quarter: null,
  plannedMinor: 500_000,
  ...change,
});

async function draftIn(budgetRequest?: 'none' | 'optional' | 'required') {
  const open = await t.openRound(t.managerA, undefined, {
    round: budgetRequest === undefined ? {} : { budgetRequest },
  });
  return { open, draft: await t.aDraft(t.ann, open.round.id) };
}

describe("a round's budget request", () => {
  it('is none unless set, is kept by a save that leaves it out, and is in the history', async () => {
    const { open } = await draftIn();
    expect(open.round.budgetRequest).toBe('none');

    const path = `/console/rounds/${open.round.id}`;
    const { round } = open;
    const body = {
      title: round.title,
      opensAt: round.opensAt,
      closesAt: round.closesAt,
      budget: round.budget,
      awardMinimum: round.awardMinimum,
      awardMaximum: round.awardMaximum,
      latePolicy: round.latePolicy,
    };
    const asked = await answer<Round>(
      t.send(t.managerA, 'PUT', path, { ...body, budgetRequest: 'required' }),
    );
    expect(asked.budgetRequest).toBe('required');
    expect((await answer<Round>(t.send(t.managerA, 'PUT', path, body))).budgetRequest).toBe(
      'required',
    );
    const response = await t.send(t.managerA, 'PUT', path, { ...body, budgetRequest: 'always' });
    expect(response.statusCode).toBe(400);
  });
});

describe("an applicant's budget", () => {
  it('is not saved from an older copy, whether lines were added or taken off since', async () => {
    const { draft } = await draftIn('optional');
    const staff = { lines: [line('Staff')] };
    for (const bodies of [
      [staff, { lines: [line('Travel')] }],
      [{ lines: [] }, staff],
    ] as const) {
      await expectOlderCopyRefused(t, { member: t.ann, url: budgetPath(draft.id), bodies });
    }
  });

  it('is not asked for unless the round asks, and nothing can be saved', async () => {
    const { draft } = await draftIn();
    expect(draft.budget).toEqual({ request: 'none', lines: 0 });
    expect(await answer<ApplicantBudget>(t.send(t.ann, 'GET', budgetPath(draft.id)))).toEqual({
      request: 'none',
      canChange: false,
      currency: 'GBP',
      lines: [],
      totalMinor: 0,
      updatedAt: expect.any(String) as string,
    });
    const response = await t.send(t.ann, 'PUT', budgetPath(draft.id), { lines: [line('Staff')] });
    expect(response.statusCode).toBe(409);
    expect(response.json<Problem>().detail).toBe(financeMessages.budgetNotAsked);
  });

  it('is replaced whole while a draft, adds up, and writes no audit event', async () => {
    const { draft } = await draftIn('optional');
    const before = (await events(t.tenantA, 'grants.application.budget_changed')).length;
    await answer(
      t.send(t.ann, 'PUT', budgetPath(draft.id), { lines: [line('Staff'), line('Travel')] }),
    );
    const saved = await answer<ApplicantBudget>(
      t.send(t.ann, 'PUT', budgetPath(draft.id), {
        lines: [line('Staff', { quarter: 1 }), line('Equipment', { plannedMinor: 120_050 })],
      }),
    );
    expect(saved).toEqual({
      request: 'optional',
      canChange: true,
      currency: 'GBP',
      lines: [line('Staff', { quarter: 1 }), line('Equipment', { plannedMinor: 120_050 })],
      totalMinor: 620_050,
      updatedAt: expect.any(String) as string,
    });
    const read = await answer<Application>(t.send(t.ann, 'GET', t.path(draft.id)));
    expect(read.budget).toEqual({ request: 'optional', lines: 2 });
    expect(await events(t.tenantA, 'grants.application.budget_changed')).toHaveLength(before);
  });

  it('refuses a category twice in one period, and amounts staff set later', async () => {
    const { draft } = await draftIn('optional');
    const twice = await t.send(t.ann, 'PUT', budgetPath(draft.id), {
      lines: [line('Staff'), line('staff')],
    });
    expect(twice.statusCode).toBe(400);
    expect(twice.json<Problem>().errors).toEqual([
      { field: 'body.lines.1.category', message: financeMessages.lineOnce },
    ]);
    const contracted = await t.send(t.ann, 'PUT', budgetPath(draft.id), {
      lines: [line('Staff', { contractedMinor: 1 })],
    });
    expect(contracted.statusCode).toBe(400);
  });

  it("is not there for another applicant, or for a member of another funder's portal", async () => {
    const { draft } = await draftIn('optional');
    const nowhere = budgetPath(randomUUID());
    const body = { lines: [line('Staff')] };
    for (const other of [t.ben, t.cat]) {
      expectLooksMissing(
        await t.send(other, 'GET', budgetPath(draft.id)),
        await t.send(other, 'GET', nowhere),
      );
      expectLooksMissing(
        await t.send(other, 'PUT', budgetPath(draft.id), body),
        await t.send(other, 'PUT', nowhere, body),
      );
    }
    expect(await answer<ApplicantBudget>(t.send(t.ann, 'GET', budgetPath(draft.id)))).toMatchObject(
      { lines: [] },
    );
  });

  it('holds up submission where the round requires it, and not where it may be left out', async () => {
    const optional = await draftIn('optional');
    const ready = await t.saved(t.ann, optional.draft, complete);
    await answer(t.send(t.ann, 'POST', t.path(ready.id, '/eligibility-check')));
    await answer(t.submit(t.ann, ready));

    const required = await draftIn('required');
    const filled = await t.saved(t.ann, required.draft, complete);
    await answer(t.send(t.ann, 'POST', t.path(filled.id, '/eligibility-check')));
    const refused = await t.submit(t.ann, filled);
    expect(refused.statusCode).toBe(400);
    expect(refused.json<Problem>().errors).toEqual([
      { field: 'budget', message: financeMessages.budgetRequired },
    ]);

    await answer(t.send(t.ann, 'PUT', budgetPath(filled.id), { lines: [line('Staff')] }));
    await answer(t.submit(t.ann, filled));
  });

  it('is fixed for the applicant once submitted, and is the budget staff then read', async () => {
    const { draft } = await draftIn('required');
    const filled = await t.saved(t.ann, draft, complete);
    await answer(t.send(t.ann, 'POST', t.path(filled.id, '/eligibility-check')));
    await answer(t.send(t.ann, 'PUT', budgetPath(filled.id), { lines: [line('Staff')] }));
    await answer(t.submit(t.ann, filled));

    const after = await answer<ApplicantBudget>(t.send(t.ann, 'GET', budgetPath(draft.id)));
    expect(after).toMatchObject({ canChange: false, totalMinor: 500_000 });
    const change = await t.send(t.ann, 'PUT', budgetPath(draft.id), { lines: [] });
    expect(change.statusCode).toBe(409);
    expect(change.json<Problem>().detail).toBe(financeMessages.budgetFixed);

    const staff = await answer<{ lines: object[]; totals: { plannedMinor: number } }>(
      t.send(t.managerA, 'GET', `/console/submissions/${draft.id}/budget`),
    );
    expect(staff.lines).toEqual([
      expect.objectContaining({
        category: 'Staff',
        plannedMinor: 500_000,
        contractedMinor: null,
        actualMinor: null,
      }),
    ]);
    expect(staff.totals.plannedMinor).toBe(500_000);
  });
});
