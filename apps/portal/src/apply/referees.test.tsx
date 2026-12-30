// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who an applicant names to give a reference (ADR 0117): the task on the
// application, the page itself, what stops an application being sent, and
// what is left to do after. Every name is invented.

import type { MyReferees } from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import {
  APPLICATION_ID,
  application,
  applicationServer,
  attachment,
  completeAnswers,
} from '../testing/apply.ts';
import { ok, signedIn } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const home = `/northfield/applications/${APPLICATION_ID}`;
const route = `/portal/applications/${APPLICATION_ID}/referees`;
const NAME = `POST ${route}`;

const bronwen = {
  id: '00000000-0000-4000-8000-000000000b01',
  name: 'Bronwen Achebe',
  email: 'bronwen@example.org',
  capacity: 'A partner on our last project',
  askFirst: true,
  asked: false,
  answer: null,
};
const nobody: MyReferees = { wanted: 2, open: true, referees: [] };
const one: MyReferees = { ...nobody, referees: [bronwen] };

const open = (
  path: string,
  start = application(),
  more: Record<string, Reply | ((body: unknown) => Reply)> = {},
) => {
  const sent = stubApi({
    ...signedIn,
    ...applicationServer(start, [attachment()]).handlers,
    [`GET ${route}`]: ok(nobody),
    ...more,
  });
  openPortal(`${home}${path}`);
  return sent;
};
const h1 = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the people an applicant names', () => {
  it('names one, who is not emailed, and says how many are left', async () => {
    const user = userEvent.setup();
    const sent = open('/referees', application(), { [NAME]: ok(one) });
    await h1('Your referees');
    expect(await screen.findByText(/Adding them here does not email them/)).toBeTruthy();
    expect(screen.getByText('Name 2 people who can give you a reference.')).toBeTruthy();

    await user.type(screen.getByLabelText('Their name'), 'Bronwen Achebe');
    await user.type(screen.getByLabelText('Their email address'), 'bronwen@example.org');
    await user.type(screen.getByLabelText('How they know you'), 'A partner on our last project');
    await user.click(screen.getByRole('checkbox', { name: 'Tell me before you contact them' }));
    await user.click(screen.getByRole('button', { name: 'Add referee' }));

    expect(await screen.findByText('We have added your referee.')).toBeTruthy();
    expect(screen.getByText(/You have 1 left to name/)).toBeTruthy();
    expect(screen.getByText('We will tell you before we contact them.')).toBeTruthy();
    expect(sent.find(({ key }) => key === NAME)?.body).toEqual({
      name: 'Bronwen Achebe',
      email: 'bronwen@example.org',
      capacity: 'A partner on our last project',
      askFirst: true,
    });
  });

  it('puts a refusal beside the box it is about', async () => {
    const user = userEvent.setup();
    const detail = 'You have already named someone with this email address.';
    open('/referees', application(), {
      [NAME]: problem(409, detail, [{ field: 'body.email', message: detail }]),
    });
    await h1('Your referees');
    await user.type(await screen.findByLabelText('Their name'), 'Bronwen Achebe');
    await user.type(screen.getByLabelText('Their email address'), 'bronwen@example.org');
    await user.type(screen.getByLabelText('How they know you'), 'A partner');
    await user.click(screen.getByRole('button', { name: 'Add referee' }));
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getByRole('link', { name: detail }).getAttribute('href')).toBe(
      '#referee-email',
    );
  });

  it('takes one out after asking, but never one we have written to', async () => {
    const user = userEvent.setup();
    const asked = { ...bronwen, id: bronwen.id.replace('b01', 'b02'), name: 'Desmond Achterberg' };
    const both: MyReferees = { ...nobody, referees: [bronwen, { ...asked, asked: true }] };
    const gone = `DELETE ${route}/${bronwen.id}`;
    const sent = open('/referees', application(), {
      [`GET ${route}`]: ok(both),
      [gone]: ok({ ...both, referees: both.referees.slice(1) }),
    });
    await h1('Your referees');
    expect(await screen.findByText('We have asked them')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Take out.*Desmond Achterberg/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Take out.*Bronwen Achebe/ }));
    expect(sent.some(({ key }) => key === gone)).toBe(false);
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Take out Bronwen Achebe?' })).getByRole(
        'button',
        { name: 'Take out' },
      ),
    );
    expect(await screen.findByText(/no longer one of your referees/)).toBeTruthy();
  });

  it('says who has answered, never what they wrote, and lets one who said no go', async () => {
    const other = (last: string, name: string, change: object) => ({
      ...bronwen,
      id: bronwen.id.replace('b01', last),
      name,
      ...change,
    });
    const sentOff: MyReferees = {
      ...nobody,
      wanted: 3,
      referees: [
        bronwen,
        other('b02', 'Desmond Achterberg', { asked: true, answer: 'given' }),
        other('b03', 'Tegan Gill', { asked: true, answer: 'declined' }),
      ],
    };
    open('/referees', application({ status: 'submitted' }), { [`GET ${route}`]: ok(sentOff) });
    await h1('Your referees');
    expect(await screen.findByText('They have answered')).toBeTruthy();
    expect(screen.getByText('They cannot give a reference')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Take out.*Tegan Gill/ })).toBeTruthy();
    // The others stay: the round asks for all three, and the application has gone.
    expect(screen.queryByRole('button', { name: /Take out.*Bronwen Achebe/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Take out.*Desmond Achterberg/ })).toBeNull();
  });

  it('is a task that has to be done before the application can be sent', async () => {
    open('', application({ answers: completeAnswers, referees: { wanted: 2, named: 1 } }));
    const task = await screen.findByRole('link', { name: 'Referees' });
    expect(task.getAttribute('href')).toBe(`${home}/referees`);
  });

  it('is listed with what stops an application being sent', async () => {
    open('/check', application({ answers: completeAnswers, referees: { wanted: 2, named: 1 } }));
    const list = await screen.findByRole('region', {
      name: 'Before you can send your application',
    });
    expect(
      within(list).getByRole('link', {
        name: 'Referees: Name the people who can give you a reference.',
      }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Submit application' })).toBeNull();
  });

  it('says nothing about referees where the round asks for none', async () => {
    open('/referees', application(), { [`GET ${route}`]: ok({ ...nobody, wanted: 0 }) });
    expect(await screen.findByText('This application does not ask for referees.')).toBeTruthy();
  });
});
