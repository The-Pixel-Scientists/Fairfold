// SPDX-License-Identifier: AGPL-3.0-or-later

import { shippedDecisionReasons } from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, decision, heading, ids, list, ok, pageReads, row, rows } from './fixtures.ts';

setUpConsoleTests();

const PATH = `/northfield/rounds/${ids.round}/decisions`;
const TABLE = 'Submissions and their decisions';

const bodyRows = () =>
  within(screen.getByRole('table', { name: TABLE }))
    .getAllByRole('row')
    .slice(1);
const names = () =>
  bodyRows().map(
    (line) => within(within(line).getByRole('rowheader')).getByRole('link').textContent,
  );

describe('the decisions of a round', () => {
  it('adds up why there was no award, and says nothing while every one has an award', async () => {
    const [first, second] = shippedDecisionReasons.map(({ key }) => key);
    if (first === undefined || second === undefined) throw new Error('No reasons ship.');
    const said = (n: number, reasons: string[], feedback = '') =>
      row(n, { decision: decision('declined', { reasons, feedback }) });
    stubApi(
      pageReads(
        list([
          row(1, { decision: decision('accepted') }),
          said(2, [first], 'Try the next round.'),
          said(3, [second, first]),
          row(4, { decision: decision('waitlisted') }),
          row(5),
        ]),
      ),
    );
    const user = userEvent.setup();
    openConsole(PATH);
    await user.click(await screen.findByText('Why there was no award'));
    const counted = screen.getByRole('table', { name: 'A decision can give several reasons' });
    const lines = within(counted).getAllByRole('row').slice(1);
    expect(lines.map((line) => line.textContent)).toEqual(
      [first, second].map(
        (key, index) =>
          `${shippedDecisionReasons.find((one) => one.key === key)?.label ?? ''}${String(2 - index)}0`,
      ),
    );
    expect(
      screen.getByRole('link', { name: /^Compare with other rounds/ }).getAttribute('href'),
    ).toBe(`/northfield/decision-reasons?roundId=${ids.round}`);
  });

  it('shows each submission with its score, outcome, amount and whether it is released', async () => {
    stubApi(
      pageReads(
        list([
          row(1, {
            decision: decision('accepted', { releasedAt: '2026-11-25T09:00:00.000Z' }),
            email: 'sent',
          }),
          row(2, { decision: decision('waitlisted') }),
          row(3, { decision: decision('declined') }),
          row(4),
          row(5, { meanScore: null, reviews: 0 }),
        ]),
      ),
    );
    openConsole(PATH);

    expect(await heading('Decisions')).toBeTruthy();
    await screen.findByRole('table', { name: TABLE });
    const [first, second, third, fourth, fifth] = bodyRows() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(first.textContent).toContain('Harbourside Youth Project');
    expect(first.textContent).toContain('4.20');
    expect(first.textContent).toContain('2 reviews');
    expect(within(first).getByText('Accepted')).toBeTruthy();
    expect(first.textContent).toContain('£12,500');
    expect(within(first).getByText('Released')).toBeTruthy();
    expect(first.textContent).toContain('Email: sent');
    expect(within(first).queryByRole('button', { name: /Change decision/ })).toBeNull();
    expect(within(second).getByText('Waitlisted')).toBeTruthy();
    expect(within(second).getByText('Not released')).toBeTruthy();
    expect(within(third).getByText('Declined')).toBeTruthy();
    expect(within(fourth).getByText('No decision yet')).toBeTruthy();
    expect(within(fifth).getByText('No reviews yet')).toBeTruthy();
    expect(within(fifth).getByText('No amount')).toBeTruthy();
    const breadcrumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(breadcrumbs).getByText('Community Spaces Fund')).toBeTruthy();
  });

  it('says that an offer was withdrawn, and leaves it out of the total (#1207)', async () => {
    stubApi(
      pageReads(
        list([row(1, { decision: decision('accepted'), offerWithdrawn: true }), row(2)], {
          awarded: { amountMinor: 0, currency: 'GBP' },
        }),
      ),
    );
    openConsole(PATH);

    await screen.findByRole('table', { name: TABLE });
    expect(bodyRows()[0]?.textContent).toContain('Offer withdrawn, so not counted');
    expect(screen.getByText('to 0 submissions')).toBeTruthy();
  });

  it('says how many reviews came before the applicant changed their answers (#1115)', async () => {
    stubApi(
      pageReads(
        list([row(1, { reviewsBeforeChange: 2 }), row(2, { reviewsBeforeChange: 1 }), row(3)]),
      ),
    );
    openConsole(PATH);

    await screen.findByRole('table', { name: TABLE });
    const said = bodyRows().map(
      (line) => /Answers changed since (these reviews|1 review)/.exec(line.textContent)?.[0],
    );
    expect(said).toEqual([
      'Answers changed since these reviews',
      'Answers changed since 1 review',
      undefined,
    ]);
  });

  it('shows the score as it was when decided, where reviews have come in since (#1133)', async () => {
    stubApi(
      pageReads(
        list([
          row(1, { decision: decision('accepted'), whenDecided: { meanScore: 4.43, reviews: 3 } }),
          row(2, { decision: decision('declined'), whenDecided: { meanScore: null, reviews: 0 } }),
        ]),
      ),
    );
    openConsole(PATH);

    await screen.findByRole('table', { name: TABLE });
    expect(screen.getByText('4.43 from 3 reviews when it was decided')).toBeTruthy();
    expect(screen.getByText('No reviews when it was decided')).toBeTruthy();
  });

  it('says plainly that applicants see nothing until decisions are released', async () => {
    stubApi(pageReads());
    openConsole(PATH);

    expect(
      await screen.findByText('Applicants see nothing until you release decisions'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Release decisions' }).getAttribute('href')).toBe(
      `/northfield/rounds/${ids.round}/decisions/release`,
    );
  });

  it('adds up the awards against the budget, in words', async () => {
    stubApi(pageReads());
    openConsole(PATH);

    const meter = await screen.findByRole('meter', { name: 'Awarded against budget' });
    expect(meter.getAttribute('aria-valuetext')).toBe('£12,500 of £150,000, £137,500 left');
    const summary = screen.getByRole('group', { name: 'Decision summary' });
    expect(summary.textContent).toContain('Awarded£12,500to 1 submission');
    expect(summary.textContent).toContain('Decided3 of 5');
    expect(screen.queryByText("The awards are over the round's budget")).toBeNull();
  });

  it('shows going over the budget in words, and does not refuse it', async () => {
    const big = (n: number) => row(n, { decision: decision('accepted', {}, 90_000) });
    stubApi(pageReads(list([big(1), big(2)])));
    openConsole(PATH);

    const meter = await screen.findByRole('meter', { name: 'Awarded against budget' });
    expect(meter.getAttribute('aria-valuetext')).toBe('£180,000 of £150,000, £30,000 over budget');
    expect(screen.getByText("The awards are over the round's budget")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Release decisions' })).toBeTruthy();
  });

  it('filters by outcome with counts, and sorts by a column', async () => {
    const user = userEvent.setup();
    stubApi(pageReads());
    openConsole(PATH);
    await screen.findByRole('table', { name: TABLE });

    expect(screen.getByRole('button', { name: /^No decision/ }).textContent).toContain('2');
    await user.click(screen.getByRole('button', { name: /^No decision/ }));
    expect(names()).toEqual(['Riverside Repair Cafe', 'Eastgate Music Trust']);
    expect(screen.getByRole('button', { name: /^No decision/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    await user.click(screen.getByRole('button', { name: /^All/ }));
    await user.click(screen.getByRole('button', { name: 'Mean score' }));
    await user.click(screen.getByRole('button', { name: 'Mean score' }));
    expect(names()[0]).toBe('Harbourside Youth Project');
    await user.click(screen.getByRole('button', { name: 'Organisation' }));
    expect(names()[0]).toBe('Eastgate Music Trust');
  });

  it('explains an outcome nobody has yet', async () => {
    const user = userEvent.setup();
    stubApi(pageReads(list([row(1), row(2)])));
    openConsole(PATH);
    await screen.findByRole('table', { name: TABLE });

    await user.click(screen.getByRole('button', { name: /^Accepted/ }));
    expect(screen.getByRole('heading', { level: 2, name: 'No submissions here' })).toBeTruthy();
  });

  it('lists the keys, and opens the decision from Enter on a row', async () => {
    const user = userEvent.setup();
    stubApi(pageReads());
    openConsole(PATH);
    await screen.findByRole('table', { name: TABLE });

    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
    await user.keyboard('{Escape}');
    bodyRows()[3]?.focus();
    await user.keyboard('?');
    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Record decision' })).toBeTruthy();
  });

  it('tells a manager with no submissions what to do next', async () => {
    stubApi(pageReads(list([])));
    openConsole(PATH);

    expect(
      await screen.findByRole('heading', { level: 2, name: 'No submissions to decide yet' }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to submissions' }).getAttribute('href')).toBe(
      `/northfield/submissions?roundId=${ids.round}`,
    );
  });

  it('says why it did not load and offers another go', async () => {
    const user = userEvent.setup();
    let reads = 0;
    stubApi({
      ...pageReads(),
      [api.list]: () => {
        reads += 1;
        return reads === 1
          ? problem(503, 'The service is busy. Try again in a minute.')
          : ok(list(rows));
      },
    });
    openConsole(PATH);

    expect(await screen.findByText('The service is busy. Try again in a minute.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: TABLE })).toBeTruthy();
  });

  it('is for someone who can record decisions, and never for a reviewer', async () => {
    stubApi({ 'GET /auth/session': ok(consoleSession({ roles: ['reviewer'] })) });
    openConsole(PATH);

    expect(await heading('Decisions')).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 2, name: 'You cannot record decisions' }),
    ).toBeTruthy();
  });

  it('offers to send emails that did not go', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...pageReads(list(rows, { unsentEmails: 2 })),
      [api.send]: ok({ sent: 2, failed: 0, pending: 0 }),
    });
    openConsole(PATH);

    expect(await screen.findByText('2 decision emails not sent yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send unsent emails' }));

    expect(await screen.findByText('2 emails sent. 0 waiting to send.')).toBeTruthy();
    expect(sent.filter(({ key }) => key === api.send)).toHaveLength(1);
  });

  it('stops warning once the emails are queued again, as the API answers', async () => {
    const user = userEvent.setup();
    stubApi({
      ...pageReads(list(rows, { unsentEmails: 2 })),
      [api.send]: ok({ sent: 0, failed: 0, pending: 2 }),
    });
    openConsole(PATH);

    await user.click(await screen.findByRole('button', { name: 'Send unsent emails' }));

    expect(await screen.findByText('2 emails on their way.')).toBeTruthy();
    expect(await screen.findByText('2 decision emails on their way')).toBeTruthy();
    expect(screen.queryByText(/not sent yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send unsent emails' })).toBeNull();
  });

  it('asks the person to confirm it is them when sending needs a recent sign-in', async () => {
    const user = userEvent.setup();
    let tries = 0;
    const sent = stubApi({
      ...pageReads(list(rows, { unsentEmails: 1 })),
      [api.send]: () => {
        tries += 1;
        return tries === 1
          ? problem(403, 'Confirm it is you again, then try again.')
          : ok({ sent: 1, failed: 0, pending: 0 });
      },
      [api.stepUp]: ok(consoleSession()),
    });
    openConsole(PATH);

    await user.click(await screen.findByRole('button', { name: 'Send unsent emails' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    await user.type(within(dialog).getByLabelText('Password'), 'correct horse battery');
    await user.type(within(dialog).getByLabelText(/Code from your authenticator app/), '123456');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm it is you' }));

    expect(await screen.findByText('1 email sent. 0 waiting to send.')).toBeTruthy();
    expect(sent.filter(({ key }) => key === api.stepUp)).toHaveLength(1);
  });

  it('lists adjusted scores beside the ones given when the round uses them, and says so', async () => {
    stubApi(
      pageReads(
        list(
          [
            row(2, { adjustedScore: 4.35 }),
            row(1, { adjustedScore: 4.02, reviews: 1 }),
            row(5, { withheld: 'own_review', meanScore: null }),
          ],
          { adjustedScores: 'in_use' },
        ),
      ),
    );
    openConsole(PATH);

    await screen.findByRole('table', { name: TABLE });
    expect(screen.getByText('Scores are adjusted for reviewers who mark high or low')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mean score as given' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Adjusted score' })).toBeTruthy();
    expect(screen.getByText(/cannot tell a strict reviewer from one who is right/)).toBeTruthy();
    const [first, second, third] = bodyRows();
    expect(first?.textContent).not.toContain('From one review');
    expect(second?.textContent).toContain('From one review');
    expect(first?.textContent).toContain('4.10');
    expect(first?.textContent).toContain('4.35');
    expect(third?.textContent).toContain('Hidden until you submit your review');
    expect(
      screen.getByText(/Where scores are hidden from you, the row shows none and comes last/),
    ).toBeTruthy();

    // The form says the same as the row it was opened from.
    const user = userEvent.setup();
    const formFor = async (line: HTMLElement | undefined) => {
      await user.click(
        within(line as HTMLElement).getByRole('button', { name: /^(Record|Change) decision/ }),
      );
      const dialog = await screen.findByRole('dialog');
      const words = dialog.textContent;
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      return words;
    };
    expect(await formFor(first)).toContain('Mean score 4.10 as given, 4.35 adjusted, from');
    expect(await formFor(third)).toContain('Scores: hidden until you submit your review.');
  });

  it('says when there are too few scores to adjust, and shows only the ones given', async () => {
    stubApi(pageReads(list(rows, { adjustedScores: 'too_few' })));
    openConsole(PATH);

    expect(
      await screen.findByText('There are too few scores to adjust, so they count as given'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adjusted score' })).toBeNull();
  });

  it('says when only some stages are adjusted', async () => {
    stubApi(pageReads(list([row(1, { adjustedScore: 4.02 })], { adjustedScores: 'in_part' })));
    openConsole(PATH);

    expect(
      await screen.findByText('Scores are adjusted at some stages, and count as given at others'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Adjusted score' })).toBeTruthy();
  });

  it('says when there are too many reviewers to adjust', async () => {
    stubApi(pageReads(list(rows, { adjustedScores: 'too_many' })));
    openConsole(PATH);

    expect(
      await screen.findByText('There are too many reviewers to adjust, so scores count as given'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Adjusted score' })).toBeNull();
  });
});
