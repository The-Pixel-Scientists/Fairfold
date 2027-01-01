// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A change to a grant made from a message (ADR 0097): what the message asks
// for is ticked and saved together, and each is decided under it.

import {
  changeOptionsSchema,
  shippedChangeKinds,
  staffConversationDetailSchema,
  staffConversationListSchema,
  variationRequestListSchema,
  variationRequestMessages,
  variationRequestSchema,
} from '@pixel-scientists/grants/contracts';
import type {
  Award,
  ChangeOptions,
  VariationRequest,
  VariationRequestList,
} from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { SESSION } from '../programme/fixtures.ts';
import { detail, manager, ok, uuid } from './fixtures.ts';

setUpConsoleTests();

const { id: GRANT } = detail();
const TALK = uuid(701);
const ASKED = uuid(702);
const REPORT = uuid(703);
const PRIYA = uuid(704);
const PAGE = `/northfield/submissions/${GRANT}/conversations/${TALK}`;
const base = `/console/submissions/${GRANT}`;
const READ = `GET ${base}/conversations/${TALK}`;
const SAVE = `POST ${base}/messages/${ASKED}/changes`;
const ask = (id: string) => `${base}/variation-requests/${id}`;

const line = (category: string, leftMinor: number) => ({
  category,
  year: 2027,
  quarter: null,
  amountMinor: 500_000,
  leftMinor,
});

const options = (change: Partial<ChangeOptions> = {}): ChangeOptions =>
  changeOptionsSchema.parse({
    open: true,
    kinds: shippedChangeKinds,
    currency: 'GBP',
    awardMinor: 2_500_000,
    endsOn: '2027-06-30',
    reports: [{ id: REPORT, title: 'Second quarter report', dueOn: '2026-10-29' }],
    budgetLines: [line('Equipment', 200_000), line('Sessional workers', 500_000)],
    ...change,
  });

const request = (n: number, change: Partial<VariationRequest> = {}): VariationRequest =>
  variationRequestSchema.parse({
    id: uuid(710 + n),
    kind: 'time',
    label: 'More time',
    state: 'waiting',
    details: '',
    report: null,
    proposedDueOn: null,
    proposedEndOn: '2027-09-30',
    proposedAwardMinor: null,
    moves: [],
    logged: true,
    by: 'Ada Reed',
    requestedAt: '2026-12-26T10:00:00.000Z',
    reply: null,
    decidedAt: null,
    variationId: null,
    change: null,
    askedIn: { conversationId: TALK, messageId: ASKED },
    ...change,
  });

const moving = request(2, {
  kind: 'budget',
  label: 'Move money between budget lines',
  proposedEndOn: null,
  moves: [
    {
      from: { category: 'Equipment', year: 2027, quarter: null },
      to: { category: 'Sessional workers', year: 2027, quarter: null },
      amountMinor: 60_000,
    },
  ],
});

const asks = (...requests: VariationRequest[]): VariationRequestList =>
  variationRequestListSchema.parse({
    open: true,
    mayAsk: true,
    award: { amountMinor: 2_500_000, currency: 'GBP' },
    kinds: shippedChangeKinds,
    reports: [],
    requests,
  });

const message = (id: string, side: 'staff' | 'applicant', body: string, extra: object = {}) => ({
  id,
  side,
  automatic: false,
  authorName: side === 'staff' ? 'Ada Reed' : 'Priya Shah',
  body,
  sentAt: '2026-12-26T08:41:00.000Z',
  unread: false,
  fromAddress: null,
  dropped: null,
  files: [],
  emailedTo: [],
  changes: [],
  ...extra,
});

const conversation = {
  id: TALK,
  subject: 'Second quarter report',
  about: null,
  startedAt: '2026-12-22T09:00:00.000Z',
  lastMessageAt: '2026-12-26T08:41:00.000Z',
  messageCount: 2,
  unreadCount: 0,
  with: null,
  heldCount: 0,
};

const opened = (changes: readonly VariationRequest[] = [], more: readonly object[] = []) =>
  staffConversationDetailSchema.parse({
    ...conversation,
    currency: 'GBP',
    held: [],
    messages: [
      message(uuid(705), 'staff', 'Your report was due.'),
      message(ASKED, 'applicant', 'Could we have longer?', { changes }),
      ...more,
    ],
  });

const award: Award = {
  currency: 'GBP',
  awardMinor: 2_500_000,
  decidedMinor: 2_500_000,
  financeReference: null,
  standardTerms: '',
  released: true,
  offerWithdrawn: false,
  paidMinor: 0,
  repaidMinor: 0,
  writtenBackMinor: 0,
  stillToPayMinor: 2_500_000,
  budgetUnderspendMinor: 0,
  agreement: null,
  signing: { maySign: 1, usual: 1, alone: false, who: [], invited: [] },
  conditions: [],
  reports: [],
  variations: [],
  repayments: [],
  closeout: null,
  closeBlockers: [],
  visitFollowUps: 0,
};

const reads = (extra: Record<string, unknown> = {}, awarded = true) =>
  stubApi({
    ...manager(),
    [`GET ${base}/conversations`]: ok(
      staffConversationListSchema.parse({
        applicant: 'Low Fellgate Young Carers',
        awarded,
        conversations: [conversation],
        unreadCount: 0,
        heldCount: 0,
        people: [{ personId: PRIYA, name: 'Priya Shah', part: 'applicant', hasEmail: true }],
        repliesByEmail: true,
      }),
    ),
    [READ]: ok(opened()),
    [`GET ${base}/change-options`]: ok(options()),
    [`GET ${base}/award`]: ok(award),
    ...extra,
  });

const changesList = () => screen.findByRole('list', { name: 'Changes asked for in this message' });

describe('writing down what a message asks for', () => {
  it('saves everything ticked together, and lists it under the message', async () => {
    const user = userEvent.setup();
    const sent = reads({ [SAVE]: ok(asks(moving, request(1))) });
    openConsole(PAGE);

    // Only what the grantee wrote can ask for a change.
    const buttons = await screen.findAllByRole('button', { name: 'Make a change' });
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0] as HTMLElement);
    const form = await screen.findByRole('form', { name: 'What did they ask for?' });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('What did they ask for?');
    });

    await user.click(within(form).getByRole('checkbox', { name: 'More time' }));
    const time = within(form).getByLabelText('Finish by, now 30 June 2027');
    await user.type(time, '2027-09-30');
    await user.click(
      within(form).getByRole('checkbox', { name: 'Move money between budget lines' }),
    );
    await user.selectOptions(within(form).getByLabelText('From'), 'Equipment, 2027 (£2,000 left)');
    await user.selectOptions(within(form).getByLabelText('To'), 'Sessional workers, 2027');
    await user.type(within(form).getByLabelText('Amount'), '600');
    await user.click(within(form).getByRole('button', { name: 'Save 2 changes' }));

    const list = await changesList();
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      expect.stringContaining('More time: finish by 30 September 2027'),
      expect.stringContaining(
        'Move money between budget lines: £600, Equipment to Sessional workers, 2027',
      ),
    ]);
    expect(within(list).getAllByText('To decide')).toHaveLength(2);
    await waitFor(() => {
      expect(document.activeElement).toBe(list);
    });
    expect(sent.find(({ key }) => key === SAVE)?.body).toEqual({
      changes: [
        { kind: 'time', endsOn: '2027-09-30' },
        { kind: 'budget', moves: moving.moves, summary: null },
      ],
    });
  });

  it('says beside each box what is missing, and saves nothing', async () => {
    const user = userEvent.setup();
    const sent = reads();
    openConsole(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Make a change' }));
    const form = await screen.findByRole('form', { name: 'What did they ask for?' });

    await user.click(within(form).getByRole('button', { name: 'Save the changes' }));
    expect(
      await within(form).findByRole('link', { name: variationRequestMessages.nothingLogged }),
    ).toBeTruthy();

    for (const { label } of shippedChangeKinds) {
      await user.click(within(form).getByRole('checkbox', { name: label }));
    }
    await user.click(within(form).getByRole('button', { name: 'Save 5 changes' }));
    const summary = await within(form).findByRole('alert');
    await waitFor(() => {
      expect(
        within(summary)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual([
        variationRequestMessages.dueOn,
        variationRequestMessages.finishOn,
        variationRequestMessages.moveLine,
        variationRequestMessages.moveLine,
        variationRequestMessages.moveAmount,
        variationRequestMessages.newAward,
        variationRequestMessages.summary,
      ]);
    });
    expect(sent.some(({ key }) => key === SAVE)).toBe(false);
  });

  it('asks in words what moves where there are no budget lines, and offers no report that is not there', async () => {
    const user = userEvent.setup();
    reads({ [`GET ${base}/change-options`]: ok(options({ budgetLines: [], reports: [] })) });
    openConsole(PAGE);
    await user.click(await screen.findByRole('button', { name: 'Make a change' }));

    expect(await screen.findByRole('checkbox', { name: 'A later report date' })).toHaveProperty(
      'disabled',
      true,
    );
    await user.click(screen.getByRole('checkbox', { name: 'Move money between budget lines' }));
    expect(screen.getByRole('textbox', { name: 'What moves, and where to' })).toBeTruthy();
  });

  it('is not offered before there is a grant, or to somebody who only reads', async () => {
    reads({}, false);
    openConsole(PAGE);
    await screen.findByText('Could we have longer?');
    expect(screen.queryByRole('button', { name: 'Make a change' })).toBeNull();
  });

  it('shows a reader where each change stands, with nothing to press', async () => {
    reads({
      [SESSION]: ok({ ...consoleSession(), permissions: ['grants.applications.read'] }),
      [READ]: ok(opened([request(1)])),
    });
    openConsole(PAGE);
    expect(within(await changesList()).getByText('To decide')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make a change' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Decide/ })).toBeNull();
  });
});

describe('deciding a change under its message', () => {
  it('makes the change on agreeing, and brings the reply into the conversation', async () => {
    const user = userEvent.setup();
    let replied = false;
    const agreed = request(1, {
      state: 'accepted',
      change: { kind: 'variation', state: 'waiting' },
    });
    const sent = reads({
      [READ]: () =>
        ok(
          replied
            ? opened([agreed], [message(uuid(706), 'staff', 'We are asking for September.')])
            : opened([request(1)]),
        ),
      [`POST ${ask(uuid(711))}`]: () => {
        replied = true;
        return ok(asks(agreed));
      },
    });
    openConsole(PAGE);

    await user.click(await screen.findByRole('button', { name: /^Decide ?on More time/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Decide on this change' });
    await user.click(await within(dialog).findByRole('radio', { name: 'Agree to it' }));
    expect(within(dialog).getByRole('radio', { name: /Ask for the new end date/ })).toHaveProperty(
      'checked',
      true,
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: /Your reply/ }),
      'We are asking for September.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save the decision' }));

    expect(await screen.findByText('Waiting for approval')).toBeTruthy();
    expect(await screen.findByText('We are asking for September.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${ask(uuid(711))}`)?.body).toEqual({
      outcome: 'accepted',
      make: true,
      variationId: null,
      reply: 'We are asking for September.',
    });
  });

  it('declines without a reply, and keeps the page as it is', async () => {
    const user = userEvent.setup();
    const sent = reads({
      [READ]: ok(opened([request(1)])),
      [`POST ${ask(uuid(711))}`]: ok(asks(request(1, { state: 'declined' }))),
    });
    openConsole(PAGE);
    await user.click(await screen.findByRole('button', { name: /^Decide ?on More time/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Decide on this change' });
    await user.click(await within(dialog).findByRole('button', { name: 'Save the decision' }));
    expect(
      await within(dialog).findByRole('link', { name: 'Choose whether you agree.' }),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole('radio', { name: 'Decline it' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save the decision' }));

    expect(await screen.findByText('Declined')).toBeTruthy();
    const list = await changesList();
    await waitFor(() => {
      expect(document.activeElement).toBe(list);
    });
    expect(sent.find(({ key }) => key === `POST ${ask(uuid(711))}`)?.body).toEqual({
      outcome: 'declined',
      make: false,
      variationId: null,
      reply: null,
    });
    expect(sent.filter(({ key }) => key === READ)).toHaveLength(1);
  });

  it('takes out one written down by mistake', async () => {
    const user = userEvent.setup();
    reads({ [READ]: ok(opened([request(1)])), [`DELETE ${ask(uuid(711))}`]: ok(asks()) });
    openConsole(PAGE);
    await user.click(await screen.findByRole('button', { name: /^Take out ?More time/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Take out this change?' });
    await user.click(within(dialog).getByRole('button', { name: 'Take it out' }));
    await waitFor(() => {
      expect(screen.queryByRole('list', { name: 'Changes asked for in this message' })).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Make a change');
    });
  });
});

describe('the kinds of change', () => {
  const KINDS = '/console/change-kinds';

  it('are renamed and switched off, and refuse one name twice', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...manager(),
      [`GET ${KINDS}`]: ok({ kinds: shippedChangeKinds, updatedAt: null }),
      [`PUT ${KINDS}`]: (body: unknown) =>
        ok({ ...(body as object), updatedAt: '2026-12-28T10:00:00.000Z' }),
    });
    openConsole('/northfield/change-kinds');

    const time = await screen.findByRole('region', { name: 'More time' });
    const name = within(time).getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'A different award');
    await user.click(screen.getByRole('button', { name: 'Save the kinds of change' }));
    expect(await screen.findByRole('link', { name: /Two kinds have this name/ })).toBeTruthy();

    await user.clear(name);
    await user.type(name, 'No-cost extension');
    await user.click(within(time).getByRole('checkbox', { name: 'We use this' }));
    await user.click(screen.getByRole('button', { name: 'Save the kinds of change' }));
    expect(await screen.findByRole('region', { name: 'No-cost extension' })).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${KINDS}`)?.body).toEqual({
      kinds: shippedChangeKinds.map((kind) =>
        kind.kind === 'time' ? { ...kind, label: 'No-cost extension', used: false } : kind,
      ),
    });
  });
});
