// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes to a grant made from a message (ADR 0097, migration 0492), through
// the whole API against the test database, as app_api. A member writes down
// everything a grantee's message asks for in one save, decides each on its
// own, and agreeing makes the change: the report moves, and money moves
// between budget lines. Each change and the message that asked for it lead
// to one another. The grantee sees the reply and nothing else, and the audit
// holds no words. payments.integration.test.ts agrees to a new end date and
// a new award, which somebody else approves, with real sessions.

import { randomUUID } from 'node:crypto';

import { staleProblem } from '@pixel-scientists/domain/api';
import {
  shippedChangeKinds,
  variationRequestMessages,
  type BudgetLine,
  type ChangeOptions,
  type LoggedChangeInput,
  type SavedChangeKinds,
  type Terms,
  type VariationRequest,
  type VariationRequestKind,
  type VariationRequestList,
} from '@pixel-scientists/grants/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';

vi.setConfig({ testTimeout: 60_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41597');
}, 60_000);

afterEach(async () => {
  await t.rows('DELETE FROM grants.change_setting WHERE tenant_id = $1', [t.tenantA.id]);
});

afterAll(async () => {
  // Every message queues its email; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const staff = (id: string, tail: string) => `/console/submissions/${id}${tail}`;

const refused = async (response: ReturnType<typeof t.send>, detail: string, status = 409) => {
  const answered = await response;
  expect(answered.statusCode, answered.body).toBe(status);
  expect(answered.json<Problem>().detail).toBe(detail);
};

const line = (category: string, plannedMinor: number, actualMinor: number | null = null) => ({
  category,
  year: 2027,
  quarter: null,
  plannedMinor,
  contractedMinor: null,
  actualMinor,
});

const EQUIPMENT = { category: 'Equipment', year: 2027, quarter: null };
const STAFF = { category: 'Sessional workers', year: 2027, quarter: null };

/** An agreed grant of £25,000 with a budget, dates and a report, and a message from its grantee. */
async function granted() {
  const { id, round } = await t.submitted();
  await t.recorded(id, accepted(25_000));
  await answer(
    t.send(t.managerA, 'PUT', staff(id, '/payments'), {
      payments: [{ dueOn: '2027-04-01', amountMinor: 2_500_000, basis: 'liability', paidOn: null }],
    }),
  );
  await answer(t.release(round.open.round.id));
  await answer(
    t.send(t.managerA, 'PUT', staff(id, '/budget'), {
      lines: [line('Equipment', 1_000_000, 900_000), line('Sessional workers', 1_500_000)],
    }),
  );
  await answer(
    t.send(t.managerA, 'PUT', staff(id, '/dates'), {
      startsOn: '2026-01-01',
      endsOn: '2027-06-30',
      startedOn: null,
      endedOn: null,
    }),
  );
  await answer(t.send(t.managerA, 'PUT', staff(id, '/agreement'), { terms: 'Synthetic terms.' }));
  await answer(t.send(t.managerA, 'POST', staff(id, '/agreement/offer')));
  await answer(
    t.send(
      t.ann,
      'POST',
      `/portal/applications/${id}/agreement/accept`,
      { confirm: true },
      'portal',
    ),
  );
  const report = await answer<{ id: string }>(
    t.send(
      t.managerA,
      'POST',
      staff(id, '/progress-reports'),
      { title: 'Second quarter report', dueOn: '2027-01-10' },
      'console',
      null,
      randomUUID(),
    ),
    201,
  );
  const conversation = await t.applicantStarted(id, {
    body: 'Synthetic ask: could we have longer?',
  });
  const messageId = conversation.messages[0]?.id ?? '';
  return { id, reportId: report.id, conversationId: conversation.id, messageId };
}

type Granted = Awaited<ReturnType<typeof granted>>;

const log = (
  { id, messageId }: Pick<Granted, 'id' | 'messageId'>,
  changes: readonly LoggedChangeInput[],
  key: string = randomUUID(),
) =>
  t.send(
    t.managerA,
    'POST',
    staff(id, `/messages/${messageId}/changes`),
    { changes },
    'console',
    null,
    key,
  );

const decide = (id: string, request: VariationRequest | undefined, body: object) =>
  t.send(t.managerA, 'POST', staff(id, `/variation-requests/${request?.id ?? ''}`), body);

const of = ({ requests }: VariationRequestList, kind: VariationRequestKind) =>
  requests.find((request) => request.kind === kind);

const budgetOf = async (id: string) =>
  (
    await answer<{ lines: BudgetLine[] }>(t.send(t.managerA, 'GET', staff(id, '/budget')))
  ).lines.map(({ category, plannedMinor }) => [category, plannedMinor]);

const move = (amountMinor: number) => ({ from: EQUIPMENT, to: STAFF, amountMinor });

describe('what a message asks to change', () => {
  it('is written down in one save, decided one by one, and linked both ways', async () => {
    const grant = await granted();
    const { id, reportId, conversationId, messageId } = grant;
    const options = await answer<ChangeOptions>(
      t.send(t.managerA, 'GET', staff(id, '/change-options')),
    );
    expect(options).toMatchObject({
      open: true,
      currency: 'GBP',
      awardMinor: 2_500_000,
      endsOn: '2027-06-30',
      reports: [{ id: reportId, title: 'Second quarter report', dueOn: '2027-01-10' }],
      budgetLines: [
        { category: 'Equipment', amountMinor: 1_000_000, leftMinor: 100_000 },
        { category: 'Sessional workers', leftMinor: 1_500_000 },
      ],
    });
    expect(options.kinds.map(({ kind }) => kind)).toEqual([
      'report',
      'time',
      'budget',
      'amount',
      'other',
    ]);

    const changes: LoggedChangeInput[] = [
      { kind: 'report', reportId, dueOn: '2027-01-31' },
      { kind: 'time', endsOn: '2027-09-30' },
      { kind: 'budget', moves: [move(60_000)] },
      { kind: 'other', summary: 'Synthetic: change the name of the project.' },
    ];
    const key = randomUUID();
    const logged = await answer<VariationRequestList>(log(grant, changes, key));
    expect(logged.requests).toHaveLength(4);
    // A lost answer asked for again writes nothing down twice.
    expect((await answer<VariationRequestList>(log(grant, changes, key))).requests).toHaveLength(4);

    const askedIn = { conversationId, messageId };
    const read = await t.staffRead(id, conversationId);
    expect(read.messages[0]?.changes).toMatchObject([
      { kind: 'report', label: 'A later report date', state: 'waiting', logged: true, askedIn },
      { kind: 'time', proposedEndOn: '2027-09-30', askedIn },
      { kind: 'budget', moves: [move(60_000)], askedIn },
      { kind: 'other', details: 'Synthetic: change the name of the project.', askedIn },
    ]);

    // The report moves at once, and says which message asked.
    const reported = await answer<VariationRequestList>(
      decide(id, of(logged, 'report'), { outcome: 'accepted', make: true }),
    );
    expect(of(reported, 'report')).toMatchObject({
      state: 'accepted',
      reply: null,
      change: { kind: 'report_date', state: 'made' },
    });
    const terms = await answer<Terms>(t.send(t.managerA, 'GET', staff(id, '/terms')));
    expect(terms.reports[0]).toMatchObject({
      agreed: '2027-01-31',
      moves: [{ from: '2027-01-10', to: '2027-01-31', askedIn }],
    });

    // So does the money, line by line.
    await answer(decide(id, of(logged, 'budget'), { outcome: 'accepted', make: true }));
    expect(await budgetOf(id)).toEqual([
      ['Equipment', 940_000],
      ['Sessional workers', 1_560_000],
    ]);

    const answered = await answer<VariationRequestList>(
      decide(id, of(logged, 'time'), {
        outcome: 'declined',
        reply: 'Synthetic reply: we need it done by June.',
      }),
    );
    expect(of(answered, 'time')).toMatchObject({
      state: 'declined',
      reply: 'Synthetic reply: we need it done by June.',
      change: null,
    });

    // One only words describe has nothing to make.
    await refused(
      decide(id, of(logged, 'other'), { outcome: 'accepted', make: true }),
      variationRequestMessages.nothingToMake,
    );
    await answer(decide(id, of(logged, 'other'), { outcome: 'accepted' }));
    await refused(
      decide(id, of(logged, 'other'), { outcome: 'declined' }),
      variationRequestMessages.gone,
    );

    // The grantee reads the reply as it was written, and is shown none of the rest.
    const theirs = await t.applicantMessages(id);
    // After the message about the agreement.
    expect(theirs.slice(1).map(({ body }) => body)).toEqual([
      'Synthetic ask: could we have longer?',
      'Synthetic reply: we need it done by June.',
    ]);
    const portal = await answer<VariationRequestList>(
      t.send(t.ann, 'GET', `/portal/applications/${id}/variation-requests`),
    );
    expect(portal.requests).toEqual([]);

    const events = await t.rows<{ action: string; changes: object }>(
      'SELECT action, changes FROM app.audit_event WHERE entity_id = $1',
      [id],
    );
    expect(events.filter(({ action }) => action.endsWith('.change_logged'))).toHaveLength(4);
    expect(JSON.stringify(events)).not.toContain('Synthetic');
  });

  it('changes nothing where it cannot be done, and stays to be decided', async () => {
    const grant = await granted();
    const logged = await answer<VariationRequestList>(
      log(grant, [
        // More than is left on the line once what was spent is counted.
        { kind: 'budget', moves: [move(200_000)] },
        { kind: 'amount', awardMinor: 2_000_000 },
      ]),
    );
    const agree = { outcome: 'accepted', make: true };
    await refused(
      decide(grant.id, of(logged, 'budget'), agree),
      variationRequestMessages.lineShort,
    );
    await refused(
      decide(grant.id, of(logged, 'amount'), agree),
      variationRequestMessages.paymentsOverAward,
    );
    expect(await budgetOf(grant.id)).toEqual([
      ['Equipment', 1_000_000],
      ['Sessional workers', 1_500_000],
    ]);
    const now = await answer<VariationRequestList>(
      t.send(t.managerA, 'GET', staff(grant.id, '/variation-requests')),
    );
    expect(now.requests.map(({ state }) => state)).toEqual(['waiting', 'waiting']);
  });

  it('can be taken out while nobody has decided it', async () => {
    const grant = await granted();
    const logged = await answer<VariationRequestList>(
      log(grant, [{ kind: 'time', endsOn: '2027-09-30' }]),
    );
    const path = staff(grant.id, `/variation-requests/${of(logged, 'time')?.id ?? ''}`);
    const after = await answer<VariationRequestList>(t.send(t.managerA, 'DELETE', path));
    expect(after.requests).toEqual([]);
    await refused(t.send(t.managerA, 'DELETE', path), variationRequestMessages.gone);
  });

  it('comes only from what the grantee wrote on this grant', async () => {
    const grant = await granted();
    const other = await granted();
    const changes: LoggedChangeInput[] = [{ kind: 'time', endsOn: '2027-09-30' }];
    const ours = await t.staffStarted(grant.id);
    await refused(
      log({ id: grant.id, messageId: ours.messages[0]?.id ?? '' }, changes),
      variationRequestMessages.notFromThem,
    );
    expect((await log({ id: grant.id, messageId: other.messageId }, changes)).statusCode).toBe(404);
    await refused(
      log(grant, [{ kind: 'report', reportId: other.reportId, dueOn: '2027-02-01' }]),
      variationRequestMessages.reportNotOpen,
    );
  });

  it('answers an ask from the portal with a reply, always', async () => {
    const { id, reportId } = await granted();
    const asked = await answer<VariationRequestList>(
      t.send(t.ann, 'POST', `/portal/applications/${id}/variation-requests`, {
        kind: 'report',
        details: 'Synthetic: our coordinator left.',
        reportId,
        proposedDueOn: '2027-02-28',
      }),
    );
    const request = of(asked, 'report');
    expect(request).toMatchObject({ report: { title: 'Second quarter report' }, askedIn: null });
    await refused(
      decide(id, request, { outcome: 'accepted', make: true }),
      variationRequestMessages.reply,
      400,
    );
    await answer(decide(id, request, { outcome: 'accepted', make: true, reply: 'Synthetic yes.' }));
    const answered = await answer<VariationRequestList>(
      t.send(t.ann, 'GET', `/portal/applications/${id}/variation-requests`),
    );
    expect(of(answered, 'report')).toMatchObject({
      state: 'accepted',
      reply: 'Synthetic yes.',
      change: null,
    });
    expect(answered.reports).toMatchObject([{ dueOn: '2027-02-28' }]);
  });
});

describe('an ask answered from the grant', () => {
  const ask = (id: string, reportId: string) =>
    answer<VariationRequestList>(
      t.send(t.ann, 'POST', `/portal/applications/${id}/variation-requests`, {
        kind: 'report',
        details: 'Synthetic: our coordinator left.',
        reportId,
        proposedDueOn: '2027-02-28',
      }),
    );
  const open = async (id: string, conversationId: string) => {
    const read = await t.send(t.managerA, 'POST', t.staffPath(id, `/${conversationId}/read`));
    expect(read.statusCode).toBe(204);
  };
  const CHANGE = /^Change to the grant: /;

  it('stops waiting for somebody to open it, as its answer shows it was read', async () => {
    const { id, reportId, conversationId } = await granted();
    // The grantee's first message is opened, so only the ask waits.
    await open(id, conversationId);
    const request = of(await ask(id, reportId), 'report');
    expect(await t.unopened(id)).toEqual([expect.stringMatching(CHANGE)]);

    await answer(decide(id, request, { outcome: 'declined', reply: 'Synthetic no.' }));
    expect(await t.unopened(id)).toEqual([]);
  });

  it('keeps waiting when the grantee wrote more in the conversation that nobody has opened', async () => {
    const { id, reportId, conversationId } = await granted();
    await open(id, conversationId);
    const request = of(await ask(id, reportId), 'report');
    const theirs = (await t.applicantList(id)).conversations.find(({ subject }) =>
      CHANGE.test(subject),
    );
    await answer(t.sendApplicant(id, theirs?.id ?? ''), 201);

    await answer(decide(id, request, { outcome: 'accepted', make: true, reply: 'Synthetic yes.' }));
    expect(await t.unopened(id)).toEqual([expect.stringMatching(CHANGE)]);
  });
});

describe('the kinds of change', () => {
  const save = (kinds: unknown, openedAt?: string) =>
    t.send(
      t.managerA,
      'PUT',
      '/console/change-kinds',
      { kinds },
      'console',
      null,
      undefined,
      openedAt === undefined ? {} : { 'opened-at': openedAt },
    );

  it('go by the names the organisation gives them, and stop where it stops', async () => {
    const grant = await granted();
    const logged = await answer<VariationRequestList>(
      log(grant, [{ kind: 'time', endsOn: '2027-09-30' }]),
    );
    expect(
      await answer<SavedChangeKinds>(t.send(t.managerA, 'GET', '/console/change-kinds')),
    ).toEqual({ kinds: shippedChangeKinds, updatedAt: null });

    const kinds = shippedChangeKinds.map((kind) =>
      kind.kind === 'time' ? { ...kind, label: 'No-cost extension', used: false } : kind,
    );
    const saved = await answer<SavedChangeKinds>(save(kinds));
    expect(saved.kinds).toEqual(kinds);

    await refused(
      log(grant, [{ kind: 'time', endsOn: '2027-10-31' }]),
      variationRequestMessages.kindOff,
    );
    await refused(
      t.send(t.ann, 'POST', `/portal/applications/${grant.id}/variation-requests`, {
        kind: 'time',
        details: 'Synthetic: longer.',
        proposedEndOn: '2027-10-31',
      }),
      variationRequestMessages.kindNotTaken,
    );
    // One already asked for is still decided, under its new name.
    const declined = await answer<VariationRequestList>(
      decide(grant.id, of(logged, 'time'), { outcome: 'declined' }),
    );
    expect(of(declined, 'time')).toMatchObject({ label: 'No-cost extension', state: 'declined' });
    expect(declined.kinds.map(({ kind }) => kind)).not.toContain('time');

    await answer(save(shippedChangeKinds));
    expect(await answer<Problem>(save(kinds, saved.updatedAt ?? undefined), 409)).toMatchObject({
      type: staleProblem.type,
    });
  });
});
