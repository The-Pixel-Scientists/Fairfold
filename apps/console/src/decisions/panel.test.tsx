// SPDX-License-Identifier: AGPL-3.0-or-later

import { sessionSchema } from '@pixel-scientists/domain/auth';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import {
  api as submissionApi,
  detail,
  ok as okReply,
  page,
  programmes,
} from '../submissions/fixtures.ts';
import { SESSION } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, decision, list, manager, ok, row, standing, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail();
const DETAIL = `/northfield/submissions/${one.id}`;
const mine = (change = {}) => row(1, { organisation: one.organisation, ...change });

const detailReads = (found = list([mine()]), more = {}) => ({
  ...manager(),
  [submissionApi.programmes]: okReply(programmes),
  [submissionApi.stages]: okReply({ stages: [] }),
  [submissionApi.one(one.id)]: okReply(one),
  [submissionApi.files(one.id)]: okReply({ attachments: [] }),
  [submissionApi.list()]: okReply(page([one])),
  [submissionApi.assignments(one.id)]: ok({ assignments: [] }),
  [api.list]: ok(found),
  ...more,
});

const panel = () => screen.findByRole('region', { name: 'Decision' });

describe("a submission's decision", () => {
  it('says there is none yet and records one privately from the page', async () => {
    const user = userEvent.setup();
    let held = list([mine()]);
    const sent = stubApi(
      detailReads(held, {
        [api.list]: () => ok(held),
        [api.record(one.id)]: () => {
          held = list([mine({ decision: decision('accepted', {}, 15_000) })]);
          return ok(decision('accepted', {}, 15_000));
        },
      }),
    );
    openConsole(DETAIL);

    const region = await panel();
    expect(await within(region).findByText(/No decision yet/)).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Record decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    await user.type(within(dialog).getByLabelText('Amount to award'), '15000');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    expect(await within(region).findByText('Award of £15,000')).toBeTruthy();
    expect(
      within(region).getByText('Private: the applicant sees nothing until decisions are released.'),
    ).toBeTruthy();
    expect(within(region).getByRole('button', { name: 'Change decision' })).toBeTruthy();
    expect(
      within(region).getByText(
        'Decision recorded for Harbourside Youth Project. Only staff can see it.',
      ),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === api.record(one.id))?.body).toEqual({
      outcome: 'accepted',
      amount: { amountMinor: 1_500_000, currency: 'GBP' },
      first: true,
    });
    expect(
      within(region)
        .getByRole('link', { name: 'All decisions in this round' })
        .getAttribute('href'),
    ).toBe(`/northfield/rounds/${one.round.id}/decisions`);
  });

  it('says when a lowered award no longer covers its payments (#1072)', async () => {
    const over = { overScheduled: { amountMinor: 1_200_000, currency: 'GBP' as const } };
    stubApi(detailReads(list([mine({ decision: decision('accepted', over, 5000) })])));
    openConsole(DETAIL);

    const region = await panel();
    expect(
      await within(region).findByText(
        'The payments scheduled add up to £12,000, more than this award',
      ),
    ).toBeTruthy();
  });

  it('shows a released decision and does not offer to change it', async () => {
    stubApi(
      detailReads(
        list([
          mine({ decision: decision('declined', { releasedAt: '2026-11-25T09:00:00.000Z' }) }),
        ]),
      ),
    );
    openConsole(DETAIL);

    const region = await panel();
    expect(await within(region).findByText('Declined')).toBeTruthy();
    expect(within(region).getByText(/^Released on 25 November 2026/)).toBeTruthy();
    expect(within(region).queryByRole('button', { name: /decision$/ })).toBeNull();
    // No conversation was started, so there is none to read.
    expect(within(region).queryByRole('link', { name: /conversation/ })).toBeNull();
  });

  it('links a released decision to the conversation its email started (#732)', async () => {
    const started = '00000000-0000-4000-8000-000000000732';
    stubApi({
      ...detailReads(
        list([
          mine({ decision: decision('accepted', { releasedAt: '2026-11-25T09:00:00.000Z' }) }),
        ]),
      ),
      [`GET /console/submissions/${one.id}/conversations`]: ok({
        applicant: 'Low Fellgate Young Carers',
        awarded: true,
        conversations: [
          {
            id: started,
            subject: 'The decision on your application',
            about: 'decision',
            startedAt: '2026-11-25T09:00:00.000Z',
            lastMessageAt: '2026-11-25T09:00:00.000Z',
            messageCount: 1,
            unreadCount: 0,
            with: null,
            heldCount: 0,
          },
        ],
        unreadCount: 0,
        heldCount: 0,
        people: [],
        repliesByEmail: true,
      }),
    });
    openConsole(DETAIL);

    const region = await panel();
    const link = await within(region).findByRole('link', {
      name: 'Read the conversation about this decision',
    });
    expect(link.getAttribute('href')).toBe(
      `/northfield/submissions/${one.id}/conversations/${started}`,
    );
  });

  it('corrects released feedback after a reason and a sign-in, and shows what it said', async () => {
    const user = userEvent.setup();
    const releasedAt = '2026-11-25T09:00:00.000Z';
    const before = decision('declined', { releasedAt, feedback: 'The hal is small.' });
    const after = {
      ...before,
      feedback: 'The hall is small.',
      feedbackChangedAt: '2026-11-26T09:00:00.000Z',
    };
    let held = list([mine({ decision: before })]);
    let asked = 0;
    const sent = stubApi(
      detailReads(held, {
        [api.list]: () => ok(held),
        [api.stepUp]: ok(consoleSession()),
        [api.correct(one.id)]: () => {
          asked += 1;
          if (asked === 1) return problem(403, 'Confirm it is you again, then try again.');
          held = list([mine({ decision: after })]);
          return ok(after);
        },
        [api.corrections(one.id)]: ok({
          corrections: [
            {
              id: uuid(900),
              correctedAt: after.feedbackChangedAt,
              correctedBy: 'Hannah Okafor',
              why: 'A slip.',
              before: before.feedback,
            },
          ],
        }),
      }),
    );
    openConsole(DETAIL);

    const region = await panel();
    await user.click(await within(region).findByRole('button', { name: 'Correct the feedback' }));
    const dialog = await screen.findByRole('dialog', { name: 'Correct the feedback' });
    const box = within(dialog).getByLabelText(/^Feedback for the applicant/);
    await user.click(within(dialog).getByRole('button', { name: 'Save the feedback' }));
    expect(within(dialog).getByRole('link', { name: 'Say why it is changing.' })).toBeTruthy();
    expect(asked).toBe(0);
    await user.clear(box);
    await user.type(box, 'The hall is small.');
    await user.type(within(dialog).getByLabelText(/^Why it is changing/), 'A slip.');
    await user.click(within(dialog).getByRole('button', { name: 'Save the feedback' }));

    const confirm = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await user.type(within(confirm).getByLabelText('Password'), 'a-made-up-password');
    await user.type(within(confirm).getByLabelText(/code/i), '123456');
    await user.click(within(confirm).getByRole('button', { name: /^Confirm/ }));

    expect(
      await screen.findByText('Feedback saved. The applicant sees it in the portal now.'),
    ).toBeTruthy();
    expect(sent.filter(({ key }) => key === api.correct(one.id)).at(-1)?.body).toEqual({
      feedback: 'The hall is small.',
      why: 'A slip.',
    });
    expect(within(region).getByText(/^Feedback last changed on 26 November 2026/)).toBeTruthy();
    await user.click(within(region).getByText('What it said before'));
    expect(await within(region).findByText('The hal is small.')).toBeTruthy();
    expect(within(region).getByText('Why it changed: A slip.')).toBeTruthy();
  });

  it('does not offer a decision for a withdrawn submission', async () => {
    stubApi(
      detailReads(list([mine()]), {
        [submissionApi.one(one.id)]: okReply({ ...one, status: 'withdrawn' }),
      }),
    );
    openConsole(DETAIL);

    const region = await panel();
    expect(
      await within(region).findByText(
        'This submission was withdrawn, so it cannot be given a decision.',
      ),
    ).toBeTruthy();
  });

  it('says why it did not load and offers another go', async () => {
    const user = userEvent.setup();
    let reads = 0;
    stubApi(
      detailReads(list([mine()]), {
        [api.list]: () => {
          reads += 1;
          return reads === 1
            ? problem(503, 'The service is busy. Try again in a minute.')
            : ok(list([mine()]));
        },
      }),
    );
    openConsole(DETAIL);

    const region = await panel();
    expect(
      await within(region).findByText('The service is busy. Try again in a minute.'),
    ).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Try again' }));
    expect(await within(region).findByRole('button', { name: 'Record decision' })).toBeTruthy();
  });

  it('is left out for someone who cannot record decisions', async () => {
    stubApi(
      detailReads(list([mine()]), {
        'GET /auth/session': ok({
          ...consoleSession(),
          permissions: ['grants.applications.read'],
        }),
      }),
    );
    openConsole(DETAIL);

    await screen.findByRole('region', { name: 'Organisation' });
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull();
    });
  });

  it('asks again for approval of a rejected award', async () => {
    const user = userEvent.setup();
    const award = decision('accepted', {}, 8_000);
    let held = list([mine({ decision: award, authority: standing({ state: 'rejected' }) })]);
    const sent = stubApi(
      detailReads(held, {
        [api.list]: () => ok(held),
        [api.ask(one.id)]: () => {
          held = list([mine({ decision: award, authority: standing({ state: 'waiting' }) })]);
          return ok(standing({ state: 'waiting' }));
        },
      }),
    );
    openConsole(DETAIL);

    const region = await panel();
    expect(await within(region).findByText('Approval rejected')).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Ask again' }));
    expect(await within(region).findByText('Waiting for approval')).toBeTruthy();
    expect(within(region).getByRole('status').textContent).toContain('Approval asked');
    expect(sent.some(({ key }) => key === api.ask(one.id))).toBe(true);
  });

  it('names the board’s decision on an award a board decides', async () => {
    const user = userEvent.setup();
    const award = decision('accepted', {}, 12_000);
    const committee = { id: '00000000-0000-4000-8000-000000000901', name: 'Grants committee' };
    const theirs = {
      id: '00000000-0000-4000-8000-000000000902',
      title: 'December awards',
      outcome: 'Approved',
      decidedOn: '2026-12-01',
      board: committee.name,
      boardId: committee.id,
    };
    const before = {
      ...theirs,
      id: '00000000-0000-4000-8000-000000000903',
      title: 'Reminder before the round closes',
      decidedOn: '2026-10-01',
    };
    const board = { state: 'board' as const, approvers: null, holders: [], boards: [committee] };
    let held = list([mine({ decision: award, authority: standing(board) })]);
    const sent = stubApi(
      detailReads(held, {
        [api.list]: () => ok(held),
        [api.boardChoices(one.id)]: ok({
          cameInOn: '2026-11-03',
          boardDecisions: [theirs, before],
        }),
        [api.linkBoard(one.id)]: () => {
          const linked = standing({
            ...board,
            state: 'board_linked',
            ready: true,
            boardDecision: theirs,
          });
          held = list([mine({ decision: award, authority: linked })]);
          return ok(linked);
        },
      }),
    );
    openConsole(DETAIL);

    const region = await panel();
    expect(await within(region).findByText('Board decides')).toBeTruthy();
    await user.click(within(region).getByRole('button', { name: 'Name the board’s decision' }));
    const dialog = await screen.findByRole('dialog', { name: 'Name the board’s decision' });
    await user.click(await within(dialog).findByRole('button', { name: 'Name this decision' }));
    expect(
      within(dialog).getAllByText('Choose the decision that approves this award.').length,
    ).toBeGreaterThan(0);
    // Decisions made since the application came in are offered first, apart from the earlier ones.
    const box = within(dialog).getByRole('combobox', { name: /The board’s decision/ });
    expect(
      within(dialog).getByText(/Those made since this application came in, on 3 November 2026/),
    ).toBeTruthy();
    expect(
      within(within(box).getByRole('group', { name: 'Made since the application came in' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Grants committee: December awards (Approved, 1 December 2026)']);
    await user.selectOptions(box, before.id);
    expect(
      within(dialog).getByText(/This decision was made before the application came in/),
    ).toBeTruthy();
    await user.selectOptions(box, theirs.id);
    expect(within(dialog).queryByText(/This decision was made before/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Name this decision' }));
    expect(await within(region).findByText('Board approved')).toBeTruthy();
    expect(within(region).getByText(/Grants committee: December awards/)).toBeTruthy();
    expect(sent.find(({ key }) => key === api.linkBoard(one.id))?.body).toEqual({
      boardDecisionId: theirs.id,
    });
  });

  it('shows the reasons and the feedback, and says who sees which', async () => {
    const said = { reasons: ['need_unclear'], feedback: 'Tell us who will use it.' };
    stubApi(detailReads(list([mine({ decision: decision('declined', said) })])));
    openConsole(DETAIL);

    const region = await panel();
    expect(
      await within(region).findByRole('heading', { name: 'Reasons, for staff only' }),
    ).toBeTruthy();
    expect(within(region).getByText('The need was not clear')).toBeTruthy();
    expect(
      within(region).getByRole('heading', { name: 'Feedback for the applicant' }),
    ).toBeTruthy();
    expect(within(region).getByText('Tell us who will use it.')).toBeTruthy();
  });

  it('shows someone who cannot record decisions what the applicant was told', async () => {
    const session = consoleSession();
    const without = sessionSchema.parse({
      ...session,
      permissions: session.permissions.filter((item) => item !== 'grants.decisions.record'),
    });
    const told = detail({ feedbackGiven: 'Tell us who will use it.' });
    stubApi({
      ...detailReads(list([])),
      [SESSION]: ok(without),
      [submissionApi.one(told.id)]: okReply(told),
    });
    openConsole(DETAIL);
    const region = await screen.findByRole('region', { name: 'Feedback given to the applicant' });
    expect(within(region).getByText('Tell us who will use it.')).toBeTruthy();
  });
});
