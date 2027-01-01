// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Two people changing one record (ADR 0089), through the whole API as
// app_api: the second is told before anything of the first's is replaced.
// Fund Accounting stands for every tool, and the last test asks each route
// that refuses a stale save when its own record last changed.

import { randomUUID } from 'node:crypto';

import { staleProblem, type CallResult } from '@pixel-scientists/domain/api';
import type { PublicPage } from '@pixel-scientists/engage/contracts';
import type { Fund, FundInput, SavedFundSettings } from '@pixel-scientists/funds/contracts';
import type { Form, getFormDraft } from '@pixel-scientists/forms/contracts';
import type { Meeting, Policy } from '@pixel-scientists/governance/contracts';
import type { FormVersion, ProgrammeCase } from '@pixel-scientists/grants/contracts';
import type { Dpia } from '@pixel-scientists/privacy/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { composeModules } from '../src/modules.ts';
import { tenantChange } from '../src/routes/stale.ts';
import { addActor, type Actor } from './approvals-support.ts';
import { switchModule } from './modules-on.ts';
import { answer, startProgrammeApi, type Problem, type ProgrammeApi } from './programme-api.ts';
import { events, type Member } from './settings-api.ts';
import { tenantId } from './support.ts';

// Each request runs a few statements in a transaction, which is slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

type Staff = Member & Actor;
type FormDraft = CallResult<typeof getFormDraft>;

let t: ProgrammeApi;
let first: Staff;
let second: Staff;

const staff = async (): Promise<Staff> => {
  const actor = await addActor(t.tenantA, ['funds_manager']);
  return { ...actor, membershipId: actor.id, app: 'console' };
};

beforeAll(async () => {
  t = await startProgrammeApi('41589');
  first = await staff();
  second = await staff();
  await switchModule(t.tenantA, 'funds');
}, 60_000);

afterAll(async () => {
  await t.close();
});

const body = (description: string): FundInput => ({
  name: `Synthetic fund ${randomUUID()}`,
  code: null,
  typeKey: 'restricted',
  currency: 'GBP',
  description,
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

const aFund = () => answer<Fund>(t.send(first, 'POST', '/console/funds', body('As it was.')), 201);
const read = (id: string) => answer<Fund>(t.send(second, 'GET', `/console/funds/${id}`));
const save = (member: Member, id: string, description: string, openedAt?: string) =>
  t.send(
    member,
    'PUT',
    `/console/funds/${id}`,
    body(description),
    'console',
    null,
    randomUUID(),
    openedAt === undefined ? {} : { 'opened-at': openedAt },
  );

describe('a save from a copy that is out of date', () => {
  it('is refused with nothing written, and goes through once it is sent again without the copy', async () => {
    const { id, updatedAt } = await aFund();
    const theirs = await answer<Fund>(save(first, id, 'What the first person wrote.', updatedAt));
    expect(theirs.updatedAt).not.toBe(updatedAt);

    const refused = await save(second, id, 'What the second person wrote.', updatedAt);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json<Problem>()).toMatchObject({
      type: staleProblem.type,
      detail: staleProblem.detail,
    });
    expect((await read(id)).description).toBe('What the first person wrote.');
    const changes = async () =>
      (await events(t.tenantA, 'funds.fund.changed')).filter((event) => event.entity_id === id);
    expect(await changes()).toHaveLength(1);

    await answer(save(second, id, 'What the second person wrote.'));
    expect((await read(id)).description).toBe('What the second person wrote.');
    expect(await changes()).toHaveLength(2);
  });

  it('is told apart from the one before it, so a form that stays open can save twice', async () => {
    const { id, updatedAt } = await aFund();
    const once = await answer<Fund>(save(first, id, 'Once.', updatedAt));
    const twice = await answer<Fund>(save(first, id, 'Twice.', once.updatedAt));
    expect(twice.description).toBe('Twice.');
  });

  it("goes through after the person's own save that had no answer, and never after anybody else's (#1225)", async () => {
    const { id, updatedAt } = await aFund();
    const saving = (
      member: Member,
      description: string,
      { saveId = randomUUID(), unanswered = [] }: { saveId?: string; unanswered?: string[] } = {},
    ) =>
      t.send(
        member,
        'PUT',
        `/console/funds/${id}`,
        body(description),
        'console',
        null,
        randomUUID(),
        {
          'opened-at': updatedAt,
          'save-id': saveId,
          ...(unanswered.length === 0 ? {} : { 'unanswered-saves': unanswered.join(',') }),
        },
      );
    // It went in, and its answer never arrived. Another never went in at all.
    const [lost, neverSent] = [randomUUID(), randomUUID()];
    await answer(saving(first, 'Once.', { saveId: lost }));
    await isRefused(saving(first, 'From their other window.'));
    await isRefused(saving(first, 'Twice.', { unanswered: [neverSent] }));
    // Somebody else cannot name it as theirs.
    await isRefused(saving(second, 'Not theirs.', { unanswered: [lost] }));
    const again = randomUUID();
    await answer(saving(first, 'Twice.', { saveId: again, unanswered: [neverSent, lost] }));
    expect((await read(id)).description).toBe('Twice.');

    // A change by somebody else since is still caught, whatever had no answer before it.
    await answer(save(second, id, 'What the second person wrote.'));
    await isRefused(saving(first, 'Three times.', { unanswered: [neverSent, lost, again] }));
    expect((await read(id)).description).toBe('What the second person wrote.');
    expect((await saving(first, 'x', { unanswered: ['not-an-id'] })).statusCode).toBe(400);
  });

  it('is refused to one of two people who press save together', async () => {
    const { id, updatedAt } = await aFund();
    const both = await Promise.all([
      save(first, id, 'One.', updatedAt),
      save(second, id, 'The other.', updatedAt),
    ]);
    expect(both.map(({ statusCode }) => statusCode).toSorted()).toEqual([200, 409]);
  });

  it('is a bad request where the time is not one, and not found where the record is not there', async () => {
    const { id, updatedAt } = await aFund();
    expect((await save(first, id, 'x', 'yesterday')).statusCode).toBe(400);
    expect((await save(first, randomUUID(), 'x', updatedAt)).statusCode).toBe(404);
  });
});

const at = (member: Member, url: string, change: object, openedAt: string) =>
  t.send(member, 'PUT', url, change, 'console', null, randomUUID(), { 'opened-at': openedAt });

const approving = (url: string, openedAt: string, change?: object) =>
  t.send(t.adminA, 'POST', url, change, 'console', null, randomUUID(), { 'opened-at': openedAt });

const isRefused = async (response: ReturnType<typeof at>) => {
  expect(await answer<Problem>(response, 409)).toMatchObject({ type: staleProblem.type });
};

it("a policy's draft is refused to the second person who started it, and to one who wrote over it", async () => {
  await switchModule(t.tenantA, 'governance');
  const url = '/console/policies';
  const policy = await answer<Policy>(
    t.send(t.adminA, 'POST', url, {
      title: `Synthetic policy ${randomUUID()}`,
      summary: '',
      category: 'Finance',
      ownerId: null,
      boardId: null,
      reviewMonths: 12,
      nextReviewOn: null,
      staffRead: true,
      trusteesRead: false,
    }),
    201,
  );
  const draft = (words: string, openedAt: string) =>
    at(
      t.adminA,
      `${url}/${policy.id}/draft`,
      { body: words, fileId: null, changeNote: '' },
      openedAt,
    );
  const drafted = await answer<Policy>(draft('The first.', policy.updatedAt));
  await isRefused(draft('The second.', policy.updatedAt));
  const version = drafted.versions[0]?.updatedAt ?? '';
  const again = await answer<Policy>(draft('The first, longer.', version));
  expect(again.versions[0]?.body).toBe('The first, longer.');
  await isRefused(draft('The second.', version));

  // Nobody approves words that came after the ones they opened.
  const current = again.versions[0]?.updatedAt ?? '';
  const approve = (openedAt: string) =>
    approving(`${url}/${policy.id}/approve`, openedAt, {
      approvedOn: again.today,
      effectiveOn: again.today,
      decisionId: null,
    });
  await isRefused(approve(version));
  const approved = await answer<Policy>(approve(current));
  expect(approved.versions[0]?.approvedOn).toBe(again.today);
});

it("a meeting's minutes and an impact assessment are not approved by somebody who has not read them", async () => {
  await switchModule(t.tenantA, 'governance');
  await switchModule(t.tenantA, 'privacy');
  const send = <T>(method: 'POST' | 'PUT', url: string, change: object, status = 200) =>
    answer<T>(t.send(t.adminA, method, url, change), status);

  const board = await send<{ id: string }>(
    'POST',
    '/console/boards',
    {
      name: `Synthetic board ${randomUUID()}`,
      parentId: null,
      kind: 'board',
      description: '',
      quorum: null,
    },
    201,
  );
  const about = { title: 'Winter meeting', heldOn: '2026-09-01', location: '', agenda: [] };
  const planned = await send<Meeting>(
    'POST',
    '/console/board-meetings',
    { boardId: board.id, ...about },
    201,
  );
  const url = `/console/board-meetings/${planned.id}`;
  const minuted = (minutes: string) =>
    send<Meeting>('PUT', url, { ...about, status: 'held', minutes });
  const read = await minuted('Three awards were agreed.');
  const now = await minuted('No award was agreed.');
  await isRefused(approving(`${url}/approve-minutes`, read.updatedAt));
  await answer(approving(`${url}/approve-minutes`, now.updatedAt));

  const body = {
    title: 'Synthetic assessment',
    processingActivityIds: [],
    screening: {},
    risks: [],
    dpoAdvice: '',
  };
  const opened = await send<Dpia>('POST', '/console/dpias', body, 201);
  const at = `/console/dpias/${opened.id}`;
  const advised = await send<Dpia>('PUT', at, {
    ...body,
    status: 'in_review',
    dpoAdvice: 'Do not go ahead.',
  });
  const reviewOn = { reviewOn: '2099-01-01' };
  await isRefused(approving(`${at}/sign-off`, opened.updatedAt, reviewOn));
  await answer(approving(`${at}/sign-off`, advised.updatedAt, reviewOn));
});

it("a programme's business case is refused to someone who opened it before it changed", async () => {
  const { id } = await t.aProgramme();
  const url = `/console/programmes/${id}/case`;
  const written = (need: string) => ({
    activity: 'direct_charitable',
    need,
    strategicFit: '',
    outcomes: '',
    indicators: '',
    risks: '',
    sponsorId: null,
    budgetHolderId: null,
    budgetMinor: null,
    boardDecisionId: null,
  });
  const made = await answer<ProgrammeCase>(t.send(t.managerA, 'PUT', url, written('As it was.')));
  const openedAt = made.updatedAt ?? '';
  const changed = await answer<ProgrammeCase>(at(t.managerA, url, written('The first.'), openedAt));
  expect(changed.need).toBe('The first.');
  await isRefused(at(t.managerA, url, written('The second.'), openedAt));
});

it("a form's draft is refused to the second person who saved it, before and after it is published", async () => {
  await switchModule(t.tenantA, 'forms');
  const actor = await addActor(t.tenantA, ['programme_manager']);
  const editor: Staff = { ...actor, membershipId: actor.id, app: 'console' };
  const form = await answer<Form>(
    t.send(editor, 'POST', '/console/forms', {
      title: `Synthetic form ${randomUUID()}`,
      description: '',
      respondents: 'signed_in',
      kind: 'other',
      opensAt: null,
      closesAt: null,
      responseLimit: null,
      confirmationMessage: '',
    }),
    201,
  );
  const url = `/console/forms/${form.id}/draft`;
  const opened = () => answer<FormDraft>(t.send(editor, 'GET', url));
  const asks = (label: string) => ({
    definition: {
      sections: [
        { id: 's_one', title: 'One', fields: [{ id: 'f_one', type: 'short_text', label }] },
      ],
    },
  });

  const first = (await opened()).updatedAt;
  const saved = await answer<FormDraft>(at(editor, url, asks('The first?'), first));
  await isRefused(at(editor, url, asks('The second?'), first));

  // With no draft, the copy is the published version, and its time is when it was published.
  await answer(t.send(editor, 'POST', `/console/forms/${form.id}/versions`), 201);
  await isRefused(at(editor, url, asks('The second?'), saved.updatedAt));
  const published = (await opened()).updatedAt;
  await answer<FormDraft>(at(editor, url, asks('The first, again?'), published));
  await isRefused(at(editor, url, asks('The second?'), published));
  expect((await opened()).definition).toMatchObject(asks('The first, again?').definition);
});

it("a round's form draft is refused to someone who opened it before it changed", async () => {
  const { id } = await t.aProgramme();
  const round = await t.aRound(id);
  const url = `/console/rounds/${round.id}/form-versions`;
  const draft = await answer<FormVersion>(t.send(t.managerA, 'POST', url), 201);
  const definition = (label: string) => ({
    definition: {
      sections: [
        { id: 's_one', title: 'One', fields: [{ id: 'f_one', type: 'short_text', label }] },
      ],
    },
  });
  const save = (label: string) =>
    at(
      t.managerA,
      `/console/form-versions/${draft.id}/definition`,
      definition(label),
      draft.updatedAt,
    );
  const saved = await answer<FormVersion>(save('The first?'));
  expect(saved.updatedAt).not.toBe(draft.updatedAt);
  await isRefused(save('The second?'));
});

it('the public page is refused to someone who opened it before its words changed', async () => {
  await switchModule(t.tenantA, 'engage');
  const url = '/console/public-page';
  const words = (heading: string) => ({
    heading,
    introduction: '',
    showStories: true,
    showAwards: false,
    showAmounts: false,
    includeIndividuals: false,
    awardsFrom: null,
  });
  const made = await answer<PublicPage>(t.send(t.managerA, 'PUT', url, words('What we fund')));
  const save = (heading: string) => at(t.managerA, url, words(heading), made.updatedAt ?? '');
  await answer(save('The first'));
  await isRefused(save('The second'));
});

it("a tool's settings are refused to someone who opened them before they changed", async () => {
  const url = '/console/fund-settings';
  const read = () => answer<SavedFundSettings>(t.send(first, 'GET', url));
  const { types } = await read();
  const warned = (warnDays: number) => ({ types, warnDays, incomeFundId: null });
  await answer(t.send(first, 'PUT', url, warned(20)));
  const { updatedAt } = await read();
  const saved = await answer<SavedFundSettings>(at(first, url, warned(30), updatedAt ?? ''));
  expect(saved.updatedAt).not.toBe(updatedAt);
  await isRefused(at(second, url, warned(40), updatedAt ?? ''));
  expect(await read()).toEqual(saved);
});

it('every route that refuses one can say when its record last changed', async () => {
  const { routes } = composeModules({ publicTenants: t.database.publicTenants });
  const guarded = routes.filter(({ contract }) => contract.refusesStale === true);
  expect(guarded.length).toBeGreaterThan(71);
  // An organisation with none of these records, not even a public page.
  await t.database.inTenant(tenantId(t.tenantB.id), async (tx) => {
    for (const { contract, lastChange } of guarded) {
      const params = Object.fromEntries(
        [...contract.path.matchAll(/:(\w+)/g)].map(([, name = '']) => [name, randomUUID()]),
      );
      const by = {
        session: { userId: randomUUID(), email: () => Promise.resolve('nobody@example.test') },
        membershipId: randomUUID(),
        query: {},
      };
      const changed = await lastChange?.(tx, params, { key: 'reviewer' }, by);
      // What the organisation itself is set up with is there from the start.
      if (lastChange === tenantChange.lastChange) {
        expect(changed, contract.path).toBeInstanceOf(Date);
        continue;
      }
      // A shipped role nobody has changed says it never has, so its first change is checked too.
      expect(changed === null ? 0 : changed?.getTime(), contract.path).toBe(0);
    }
  });
});
