// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Copying answers from another application: when it is offered, what it says
// would come across, and what is sent to be saved.

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import {
  APPLICATION_ID,
  OTHER_APPLICATION_ID,
  application,
  applicationList,
  applicationServer,
  completeAnswers,
  summary,
} from '../testing/apply.ts';
import type { Changes } from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const page = `${home}/copy-answers`;
const offer = 'Copy answers from another application';
const eligible: Changes = { answers: { f_charity: true }, eligibility: { status: 'eligible' } };

const sentLastYear = {
  id: OTHER_APPLICATION_ID,
  status: 'not_funded',
  submittedAt: '2025-10-20T10:36:00.000Z',
} as const;
const earlier = summary({
  ...sentLastYear,
  round: { ...summary().round, title: 'Spring 2026' },
});

function open(
  path: string,
  start: Changes,
  {
    others = [earlier],
    extra = {},
  }: { others?: (typeof earlier)[]; extra?: Record<string, Reply | (() => Reply)> } = {},
) {
  const server = applicationServer(application(start));
  stubApi({
    ...signedIn,
    ...server.handlers,
    'GET /portal/applications': applicationList(summary(), ...others),
    [`GET /portal/applications/${OTHER_APPLICATION_ID}`]: ok(
      application({ ...sentLastYear, answers: completeAnswers }),
    ),
    ...extra,
  });
  openPortal(path);
  return server;
}

describe('the offer to copy answers', () => {
  it('is on the page of an application being written, for somebody who has another', async () => {
    open(home, eligible);
    const link = await screen.findByRole('link', { name: offer });
    expect(link.getAttribute('href')).toBe(page);
  });

  it.each([
    ['they have no other', eligible, []],
    [
      'the other is for another organisation',
      eligible,
      [{ ...earlier, organisation: { id: OTHER_APPLICATION_ID, name: 'Another' } }],
    ],
    ['they have not checked they can apply', {}, [earlier]],
  ])('is not there when %s', async (_why, start, others) => {
    open(home, start, { others });
    expect(await screen.findByRole('list', { name: 'Application sections' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: offer })).toBeNull();
  });
});

describe('copying answers', () => {
  it('shows what would come across, copies it, and keeps what is already answered', async () => {
    const user = userEvent.setup();
    const server = open(page, {
      ...eligible,
      answers: { f_charity: true, f_name: 'Our new name' },
    });

    // The only other application is chosen for them.
    const found = await screen.findByRole('region', { name: '5 answers to copy' });
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Spring 2026/ }).checked).toBe(true);
    expect(screen.getByText('Sent on 20 October 2025')).toBeTruthy();
    expect(within(found).getByText('A weekly lunch for older people.')).toBeTruthy();
    expect(within(found).queryByText('Organisation name')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Copy 5 answers' }));

    const said = await screen.findByText('We copied 5 answers');
    expect(document.activeElement?.contains(said)).toBe(true);
    expect(server.saved).toEqual([
      { basedOn: 1, answers: { ...completeAnswers, f_name: 'Our new name' } },
    ]);
    expect(screen.getByRole('link', { name: 'Back to your application' })).toBeTruthy();
  });

  it('says when the one they chose has nothing to add', async () => {
    open(page, { ...eligible, answers: completeAnswers });
    expect(await screen.findByText('There is nothing to copy from this one')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
  });

  it('asks which one when there are several, and says when the save was refused', async () => {
    const user = userEvent.setup();
    const another = { ...earlier, id: '9e5f9b1c-7a51-4d3f-8b2e-5c6d7e8f9a0b' };
    open(page, eligible, {
      others: [earlier, another],
      extra: {
        [`PUT /portal/applications/${APPLICATION_ID}/answers`]: () =>
          problem(409, 'These answers have changed since you opened them.'),
      },
    });
    const [first] = await screen.findAllByRole('radio', { name: /Spring 2026/ });
    expect(screen.queryByRole('button', { name: /^Copy/ })).toBeNull();
    if (first === undefined) throw new Error('There is nothing to choose.');
    await user.click(first);
    await user.click(await screen.findByRole('button', { name: 'Copy 6 answers' }));
    expect((await screen.findByRole('alert')).textContent).toContain('saved somewhere else');
  });

  it('sends somebody who has not checked they can apply to do that first', async () => {
    open(page, {});
    expect(await screen.findByRole('heading', { name: 'Check you can apply first' })).toBeTruthy();
  });
});
