// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { submissionScores } from '../assessment/fixtures.ts';
import { problem, stubApi } from '../testing/api.ts';
import { joined } from '../testing/names.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, decision, ids, list, ok, pageReads, pounds, row, rows } from './fixtures.ts';

setUpConsoleTests();

const PATH = `/northfield/rounds/${ids.round}/decisions`;
const TABLE = 'Submissions and their decisions';
const cafe = row(4);
const music = row(5);

async function openPage() {
  openConsole(PATH);
  await screen.findByRole('table', { name: TABLE });
}

/** A row's button, named by what it does and for whom: the visible words, then the hidden ones. */
const action = (verb: string, organisation: string) => joined(verb, `for ${organisation}`);

const award = (pounds: number) => ({ amountMinor: pounds * 100, currency: 'GBP' });

describe('recording one decision', () => {
  it('records an award privately with the amount in pounds, and says so', async () => {
    const user = userEvent.setup();
    let held = list(rows);
    const sent = stubApi({
      ...pageReads(),
      [api.list]: () => ok(held),
      [api.record(cafe.submissionId)]: (body) => {
        held = list(
          rows.map((item) =>
            item.submissionId === cafe.submissionId
              ? row(4, { decision: decision('accepted', {}, 12_500) })
              : item,
          ),
        );
        return ok({
          ...(body as object),
          recordedAt: '2026-11-20T10:00:00.000Z',
          releasedAt: null,
        });
      },
    });
    await openPage();

    const opener = screen.getByRole('button', {
      name: action('Record decision', 'Riverside Repair Cafe'),
    });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    expect(dialog.textContent).toContain('For Riverside Repair Cafe.');
    expect(within(dialog).queryByLabelText('Amount to award')).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    expect(within(dialog).getByText('Between £5,000 and £25,000, in pounds.')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Amount to award'), '12,500');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    const message = await screen.findByText(
      'Decision recorded for Riverside Repair Cafe. Only staff can see it.',
    );
    expect(message.closest('[role="status"]')).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
    expect(sent.find(({ key }) => key === api.record(cafe.submissionId))?.body).toEqual({
      outcome: 'accepted',
      amount: award(12_500),
      first: true,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    const line = screen.getByRole('row', { name: /Riverside Repair Cafe/ });
    expect(line.textContent).toContain('£12,500');
    expect(line.textContent).toContain('Not released');
  });

  it('records a waitlisting or a decline with no amount', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...pageReads(),
      [api.record(cafe.submissionId)]: ok(decision('waitlisted')),
    });
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Record decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    await user.click(within(dialog).getByRole('radio', { name: 'Waitlisted' }));
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.record(cafe.submissionId))?.body).toEqual({
        outcome: 'waitlisted',
        first: true,
      });
    });
  });

  it('gives a decline its reasons and feedback, and never asks an award for reasons', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...pageReads(),
      [api.record(cafe.submissionId)]: ok(decision('declined')),
    });
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Record decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    expect(within(dialog).queryByRole('group', { name: 'Reasons (optional)' })).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    const reasons = within(dialog).getByRole('group', { name: 'Reasons (optional)' });
    expect(reasons.textContent).toContain('Applicants do not see these in the portal');
    await user.click(within(reasons).getByRole('checkbox', { name: /^The need was not clear/ }));
    await user.type(
      within(dialog).getByLabelText(/^Feedback for the applicant/),
      'Tell us who will use it.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.record(cafe.submissionId))?.body).toEqual({
        outcome: 'declined',
        reasons: ['need_unclear'],
        feedback: 'Tell us who will use it.',
        first: true,
      });
    });
  });

  it('starts from the decision already recorded, and names the change', async () => {
    const user = userEvent.setup();
    stubApi(pageReads());
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Change decision', 'Harbourside Youth Project') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Change decision' });
    expect(within(dialog).getByRole('radio', { name: /^Accepted/ })).toHaveProperty(
      'checked',
      true,
    );
    expect(within(dialog).getByLabelText('Amount to award')).toHaveProperty('value', '12500');
  });

  it('shows the score, and sends feedback written for another outcome only when asked', async () => {
    const user = userEvent.setup();
    const written = row(4, { decision: decision('waitlisted', { feedback: 'On our list.' }) });
    const sent = stubApi({
      ...pageReads(
        list(rows.map((item) => (item.submissionId === cafe.submissionId ? written : item))),
      ),
      [api.record(cafe.submissionId)]: ok(decision('declined')),
    });
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Change decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Change decision' });
    expect(within(dialog).getByText(/^Mean score \d+\.\d\d, from \d+ reviews?\.$/)).toBeTruthy();
    const warning = 'Feedback written for another outcome';
    expect(within(dialog).queryByText(warning)).toBeNull();
    const box = within(dialog).getByLabelText<HTMLTextAreaElement>(/^Feedback for the applicant/);
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    expect(box.value).toBe('');
    expect(within(dialog).getByText('It is removed when you record this decision.')).toBeTruthy();
    // The old outcome brings it back, and it can be used for the new one by asking for it.
    await user.click(within(dialog).getByRole('radio', { name: 'Waitlisted' }));
    expect(box.value).toBe('On our list.');
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    await user.click(within(dialog).getByRole('button', { name: 'Use it for this one' }));
    expect(within(dialog).getByText(/^Check it still makes sense/)).toBeTruthy();
    await user.clear(box);
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.record(cafe.submissionId))?.body).toEqual({
        outcome: 'declined',
        feedback: '',
      });
    });
  });

  it('shows the budget and what reviewers wrote, and adds a comment to the feedback', async () => {
    const user = userEvent.setup();
    const scores = `GET /console/submissions/${cafe.submissionId}/scores`;
    const said = 'Strong local need.\nThe costs are vague.';
    const [stage] = submissionScores.stages;
    if (stage === undefined) throw new Error('The fixture has no stage.');
    const sent = stubApi({
      ...pageReads(
        list(
          rows.map((item) =>
            item.submissionId === cafe.submissionId
              ? row(4, { amountAsked: pounds(14_200) })
              : item,
          ),
        ),
      ),
      [scores]: ok({
        stages: [
          {
            ...stage,
            reviews: stage.reviews.map((review, index) => ({
              ...review,
              scores: review.scores.map((score, at) =>
                index === 0 && at === 0 ? { ...score, comment: said } : score,
              ),
            })),
          },
        ],
      }),
      [api.record(cafe.submissionId)]: ok(decision('declined')),
    });
    await openPage();
    await user.click(
      screen.getByRole('button', { name: action('Record decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    expect(within(dialog).getByText('Their budget comes to £14,200.')).toBeTruthy();

    // Nobody waits for the comments until they ask for them.
    expect(sent.some(({ key }) => key === scores)).toBe(false);
    await user.click(within(dialog).getByText('What the reviewers wrote'));
    expect(await within(dialog).findByText(/^Strong local need\./)).toBeTruthy();
    expect(within(dialog).getByText('Priya Shah, scored 5')).toBeTruthy();
    expect(within(dialog).queryByText(/^Tom Okafor/)).toBeNull();
    const add = { name: /^Add to feedback/ };
    expect(within(dialog).queryByRole('button', add)).toBeNull();

    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    const box = within(dialog).getByLabelText<HTMLTextAreaElement>(/^Feedback for the applicant/);
    await user.type(box, 'Thank you.');
    await user.click(within(dialog).getByRole('button', add));
    expect(box.value).toBe(`Thank you.\n\n${said}`);
    expect(within(dialog).getByText(/^Added what Priya Shah wrote about /)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.record(cafe.submissionId))?.body).toEqual({
        outcome: 'declined',
        feedback: `Thank you.\n\n${said}`,
        first: true,
      });
    });
  });

  it('offers no comments with no reviews, or while the scores are kept from the reader', async () => {
    const user = userEvent.setup();
    stubApi(
      pageReads(
        list(
          rows.map((item) =>
            item.submissionId === cafe.submissionId
              ? row(4, { meanScore: null, withheld: 'own_review' })
              : item,
          ),
        ),
      ),
    );
    await openPage();
    for (const name of ['Riverside Repair Cafe', 'Eastgate Music Trust']) {
      await user.click(screen.getByRole('button', { name: action('Record decision', name) }));
      const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
      expect(within(dialog).queryByText('What the reviewers wrote')).toBeNull();
      expect(within(dialog).queryByText(/^Their budget/)).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    }
  });

  it('says what to fix before sending anything', async () => {
    const user = userEvent.setup();
    const sent = stubApi(pageReads());
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Record decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(within(dialog).getAllByText('Choose an outcome.').length).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(
      within(dialog).getAllByText('Enter the amount to award, in pounds.').length,
    ).toBeGreaterThan(0);

    await user.type(within(dialog).getByLabelText('Amount to award'), '30000');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(
      within(dialog).getAllByText('Enter an amount between £5,000 and £25,000.').length,
    ).toBeGreaterThan(0);

    await user.clear(within(dialog).getByLabelText('Amount to award'));
    await user.type(within(dialog).getByLabelText('Amount to award'), 'lots');
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));
    expect(
      within(dialog).getAllByText('Enter the amount in pounds, such as 12,500.').length,
    ).toBeGreaterThan(0);
    expect(sent.filter(({ key }) => key.startsWith('PUT'))).toEqual([]);
  });

  it('shows what the server refused, and keeps the dialog open', async () => {
    const user = userEvent.setup();
    stubApi({
      ...pageReads(),
      [api.record(cafe.submissionId)]: problem(
        409,
        'This decision has been released, so it can no longer change.',
      ),
    });
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Record decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    await user.click(within(dialog).getByRole('button', { name: 'Record decision' }));

    expect(
      await within(dialog).findByText(
        'This decision has been released, so it can no longer change.',
      ),
    ).toBeTruthy();
  });

  it('says someone else decided first, once, and then lets them change it', async () => {
    const user = userEvent.setup();
    const words = 'Someone else has changed this decision since you opened the page.';
    const sent = stubApi({
      ...pageReads(),
      [api.record(cafe.submissionId)]: (body) =>
        'first' in (body as object) ? problem(409, words) : ok(decision('declined')),
    });
    await openPage();
    await user.click(
      screen.getByRole('button', { name: action('Record decision', 'Riverside Repair Cafe') }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Record decision' });
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    const save = within(dialog).getByRole('button', { name: 'Record decision' });
    await user.click(save);
    expect(await within(dialog).findByText(words)).toBeTruthy();
    await user.click(save);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    const bodies = sent.filter(({ key }) => key === api.record(cafe.submissionId));
    expect(bodies.map(({ body }) => body)).toEqual([
      { outcome: 'declined', first: true },
      { outcome: 'declined' },
    ]);
  });

  it('returns focus to the button that opened it when cancelled', async () => {
    const user = userEvent.setup();
    stubApi(pageReads());
    await openPage();

    const opener = screen.getByRole('button', {
      name: action('Record decision', 'Riverside Repair Cafe'),
    });
    await user.click(opener);
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });
});

describe('recording decisions for several submissions', () => {
  const choose = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('checkbox', { name: 'Select Riverside Repair Cafe' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Eastgate Music Trust' }));
    const bar = screen.getByRole('group', { name: 'Bulk actions' });
    expect(bar.textContent).toContain('2 submissions selected');
    await user.click(within(bar).getByRole('button', { name: 'Record decisions' }));
    return screen.findByRole('dialog', { name: 'Record decisions' });
  };

  it('records one outcome with an amount for each award, all at once', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...pageReads(), [api.recordMany]: ok({ recorded: 2 }) });
    await openPage();

    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    await user.type(within(dialog).getByLabelText('Riverside Repair Cafe'), '10000');
    await user.type(within(dialog).getByLabelText('Eastgate Music Trust'), '7,500.50');
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));

    const message = await screen.findByText('2 decisions recorded. Only staff can see them.');
    await waitFor(() => {
      expect(document.activeElement).toBe(message.closest('[role="status"]'));
    });
    expect(sent.find(({ key }) => key === api.recordMany)?.body).toEqual({
      decisions: [
        {
          submissionId: cafe.submissionId,
          decision: { outcome: 'accepted', amount: award(10_000) },
          readAt: null,
        },
        {
          submissionId: music.submissionId,
          decision: { outcome: 'accepted', amount: { amountMinor: 750_050, currency: 'GBP' } },
          readAt: null,
        },
      ],
    });
    expect(screen.getByRole('group', { name: 'Bulk actions' }).textContent).toContain(
      'Select submissions to act on several at once.',
    );
  });

  it('declines several with no amounts', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...pageReads(), [api.recordMany]: ok({ recorded: 2 }) });
    await openPage();

    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    expect(within(dialog).queryByText('Amount to award to each')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.recordMany)?.body).toMatchObject({
        decisions: [{ decision: { outcome: 'declined' } }, { decision: { outcome: 'declined' } }],
      });
    });
  });

  it('gives several the same reasons, and leaves feedback already written alone', async () => {
    const user = userEvent.setup();
    const written = row(4, { decision: decision('declined', { feedback: 'Written before.' }) });
    const sent = stubApi({
      ...pageReads(list([written, music])),
      [api.recordMany]: ok({ recorded: 2 }),
    });
    await openPage();

    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    await user.click(within(dialog).getByRole('checkbox', { name: /^Not enough money/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.recordMany)?.body).toEqual({
        decisions: [cafe, music].map(({ submissionId }) => ({
          submissionId,
          decision: { outcome: 'declined', reasons: ['money_ran_out'] },
          ...(submissionId === music.submissionId ? { readAt: null } : {}),
        })),
      });
    });
  });

  it('takes away feedback written for another outcome, after saying how many have some', async () => {
    const user = userEvent.setup();
    const written = row(4, { decision: decision('waitlisted', { feedback: 'On our list.' }) });
    const sent = stubApi({
      ...pageReads(list([written, music])),
      [api.recordMany]: ok({ recorded: 2 }),
    });
    await openPage();

    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('radio', { name: 'Waitlisted' }));
    expect(within(dialog).queryByText('Feedback written for another outcome')).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    expect(within(dialog).getByText(/^One of these has feedback written for/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.recordMany)?.body).toEqual({
        decisions: [
          {
            submissionId: written.submissionId,
            decision: { outcome: 'declined', feedback: '' },
          },
          { submissionId: music.submissionId, decision: { outcome: 'declined' }, readAt: null },
        ],
      });
    });
  });

  it('names each award that is missing or outside the range, and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = stubApi(pageReads());
    await openPage();

    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));
    expect(within(dialog).getAllByText('Choose an outcome.').length).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    await user.type(within(dialog).getByLabelText('Riverside Repair Cafe'), '1000');
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));
    const summary = within(dialog).getByRole('alert');
    expect(summary.textContent).toContain(
      'Riverside Repair Cafe: Enter an amount between £5,000 and £25,000.',
    );
    expect(summary.textContent).toContain(
      'Eastgate Music Trust: Enter the amount to award, in pounds.',
    );
    expect(sent.filter(({ key }) => key.startsWith('POST'))).toEqual([]);
  });

  it('sends when it read each one, and names whose a colleague has changed since', async () => {
    const user = userEvent.setup();
    const updatedAt = '2026-11-20T10:00:00.000Z';
    const read = row(4, { decision: decision('declined', { updatedAt }) });
    const sent = stubApi({
      ...pageReads(list([read, music])),
      [api.recordMany]: problem(409, 'No decisions were recorded.', [
        { field: 'body.decisions.0.decision', message: 'Someone else has changed this decision.' },
      ]),
    });
    await openPage();
    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('radio', { name: 'Declined' }));
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));
    expect(
      await within(dialog).findByText(
        'Riverside Repair Cafe: Someone else has changed this decision.',
      ),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === api.recordMany)?.body).toMatchObject({
      decisions: [{ readAt: updatedAt }, { readAt: null }],
    });
  });

  it('puts the server’s refusal beside the award it names', async () => {
    const user = userEvent.setup();
    stubApi({
      ...pageReads(),
      [api.recordMany]: problem(400, 'Fix the fields listed and try again.', [
        {
          field: 'body.decisions.1.decision.amount',
          message: 'Enter an amount between £5,000 and £25,000.',
        },
      ]),
    });
    await openPage();

    const dialog = await choose(user);
    await user.click(within(dialog).getByRole('radio', { name: /^Accepted/ }));
    await user.type(within(dialog).getByLabelText('Riverside Repair Cafe'), '10000');
    await user.type(within(dialog).getByLabelText('Eastgate Music Trust'), '10000');
    await user.click(within(dialog).getByRole('button', { name: 'Record 2 decisions' }));

    const field = within(dialog).getByLabelText('Eastgate Music Trust');
    await waitFor(() => {
      expect(field.getAttribute('aria-invalid')).toBe('true');
    });
    expect(
      within(dialog).getByLabelText('Riverside Repair Cafe').getAttribute('aria-invalid'),
    ).toBe(null);
  });

  it('leaves released decisions as they are', async () => {
    const user = userEvent.setup();
    const released = row(4, {
      decision: decision('declined', { releasedAt: '2026-11-25T09:00:00.000Z' }),
    });
    const sent = stubApi({
      ...pageReads(list([rows[0] ?? cafe, released, music])),
      [api.recordMany]: ok({ recorded: 1 }),
    });
    await openPage();

    await user.click(screen.getByRole('checkbox', { name: 'Select Riverside Repair Cafe' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Eastgate Music Trust' }));
    await user.click(screen.getByRole('button', { name: 'Record decisions' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record decisions' });
    expect(dialog.textContent).toContain('One chosen decision is already released');
    await user.click(within(dialog).getByRole('radio', { name: 'Waitlisted' }));
    await user.click(within(dialog).getByRole('button', { name: 'Record 1 decision' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === api.recordMany)?.body).toEqual({
        decisions: [
          { submissionId: music.submissionId, decision: { outcome: 'waitlisted' }, readAt: null },
        ],
      });
    });
  });
});

describe('previewing the email', () => {
  it('shows the subject and body the applicant will get, and sends nothing', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...pageReads(),
      [api.email(rows[0]?.submissionId ?? '')]: ok({
        subject: 'Community Spaces Fund: we are offering you a grant',
        body: 'Dear Sam,\n\nWe are pleased to offer you £12,500.',
      }),
    });
    await openPage();

    const opener = screen.getByRole('button', {
      name: action('Preview email', 'Harbourside Youth Project'),
    });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', {
      name: 'Email for Harbourside Youth Project',
    });
    expect(
      await within(dialog).findByText('Dear Sam, We are pleased to offer you £12,500.', {
        normalizer: (text) => text.replace(/\s+/g, ' ').trim(),
      }),
    ).toBeTruthy();
    expect(dialog.textContent).toContain('Community Spaces Fund: we are offering you a grant');
    expect(dialog.textContent).toContain('Nothing is sent now.');
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it('says why the email could not be shown', async () => {
    const user = userEvent.setup();
    stubApi({
      ...pageReads(),
      [api.email(rows[0]?.submissionId ?? '')]: problem(
        409,
        'This template has changed. Open the outcome emails and save it again.',
      ),
    });
    await openPage();

    await user.click(
      screen.getByRole('button', { name: action('Preview email', 'Harbourside Youth Project') }),
    );
    expect(
      await screen.findByText(
        'This template has changed. Open the outcome emails and save it again.',
      ),
    ).toBeTruthy();
  });
});
