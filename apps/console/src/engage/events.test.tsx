// SPDX-License-Identifier: AGPL-3.0-or-later

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ok } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const EVENT = uuid(1);
const PERSON = uuid(2);
const ORGANISATION = uuid(3);
const FORM = uuid(4);
const ATTENDEE = uuid(5);
const stamp = '2026-11-01T09:00:00.000Z';

const counts = (change: object = {}) => ({
  invited: 0,
  registered: 0,
  attended: 0,
  spoke: 0,
  didNotAttend: 0,
  total: 0,
  ...change,
});

const held = {
  id: EVENT,
  title: 'Grantee convening',
  kind: 'convening',
  startsOn: '2026-11-03',
  endsOn: '2026-11-04',
  place: 'Northfield Hall',
  capacity: 40,
  programme: { id: uuid(6), title: 'Community Spaces Fund' },
  cancelledAt: null,
  counts: counts({ attended: 1, total: 1 }),
  updatedAt: stamp,
};

const event = {
  ...held,
  description: 'A day for grantees to share what works.',
  programmeId: uuid(6),
  registrationFormId: FORM,
  registrationForm: { id: FORM, title: 'Convening sign-up' },
  createdAt: stamp,
  attendees: [
    {
      id: ATTENDEE,
      personId: PERSON,
      personName: 'Ada Synthetic',
      current: true,
      organisationId: ORGANISATION,
      organisationName: 'Harbour Trust',
      status: 'attended',
      source: 'staff',
      updatedAt: stamp,
    },
  ],
};

const api = {
  list: 'GET /console/events',
  read: `GET /console/events/${EVENT}`,
  change: `PUT /console/events/${EVENT}/attendees/${ATTENDEE}`,
  signUps: `POST /console/events/${EVENT}/registrations`,
};

const session = (roles: Parameters<typeof consoleSession>[0] = {}) => ({
  'GET /auth/session': ok(consoleSession({ modules: ['grants', 'engage'], ...roles })),
});

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the events list', () => {
  it('leads with the figures, then what is coming up and what was held', async () => {
    stubApi({
      ...session(),
      [api.list]: ok({
        figures: {
          upcoming: 2,
          heldLastYear: 5,
          attendedLastYear: 120,
          peopleLastYear: 96,
          turnoutPercent: 81,
        },
        events: [
          {
            ...held,
            id: uuid(9),
            title: 'Spring briefing',
            kind: 'briefing',
            startsOn: '2999-03-01',
            endsOn: null,
            counts: counts({ registered: 12, total: 12 }),
          },
          held,
        ],
      }),
    });
    openConsole('/northfield/communications/events');

    expect(await heading('Events')).toBeTruthy();
    const figures = await screen.findByRole('group', { name: 'Events at a glance' });
    expect(figures.textContent).toContain('96');
    expect(figures.textContent).toContain('81%');
    const coming = screen.getByRole('table', { name: 'Events coming up' });
    expect(within(coming).getAllByRole('row')[1]?.textContent).toContain('Spring briefing');
    expect(within(coming).getAllByRole('row')[1]?.textContent).toContain('12 of 40');
    const past = screen.getByRole('table', { name: 'Events held and cancelled' });
    expect(within(past).getAllByRole('row')[1]?.textContent).toContain('Grantee convening');
    expect(screen.getByRole('link', { name: 'New event' }).getAttribute('href')).toBe(
      '/northfield/communications/events/new',
    );
  });

  it('searches each list on its own', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [api.list]: ok({
        figures: {
          upcoming: 1,
          heldLastYear: 1,
          attendedLastYear: 1,
          peopleLastYear: 1,
          turnoutPercent: 100,
        },
        events: [
          { ...held, id: uuid(9), title: 'Spring briefing', startsOn: '2999-03-01', endsOn: null },
          held,
        ],
      }),
    });
    openConsole('/northfield/communications/events');
    expect(await heading('Events')).toBeTruthy();

    const search = await screen.findByRole('search', { name: 'Search events: coming up' });
    expect(screen.getByRole('search', { name: 'Search events: held and cancelled' })).toBeTruthy();
    await user.type(within(search).getByRole('searchbox'), 'nothing like it');
    await user.click(within(search).getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('0 of 1 event matches')).toBeTruthy();
    const past = screen.getByRole('table', { name: 'Events held and cancelled' });
    expect(within(past).getAllByRole('row')[1]?.textContent).toContain('Grantee convening');
  });

  it('says what to do when there are none, and hides the controls from a reader', async () => {
    stubApi({
      ...session({ roles: ['analyst'] }),
      [api.list]: ok({
        figures: {
          upcoming: 0,
          heldLastYear: 0,
          attendedLastYear: 0,
          peopleLastYear: 0,
          turnoutPercent: null,
        },
        events: [],
      }),
    });
    openConsole('/northfield/communications/events');

    expect(await screen.findByText('No events yet')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /(new|make an) event/i })).toBeNull();
  });
});

describe('an event', () => {
  it('shows who came, with links to their records, and changes a person’s part', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [api.read]: ok(event),
      [api.change]: ok({
        ...event,
        counts: counts({ spoke: 1, total: 1 }),
        attendees: [{ ...event.attendees[0], status: 'spoke' }],
      }),
    });
    openConsole(`/northfield/communications/events/${EVENT}`);

    expect(await heading('Grantee convening')).toBeTruthy();
    expect(screen.getByText('3 November 2026 to 4 November 2026, Northfield Hall')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'People recorded against this event' });
    expect(within(table).getByRole('link', { name: 'Ada Synthetic' }).getAttribute('href')).toBe(
      `/northfield/crm/people/${PERSON}`,
    );
    expect(within(table).getByRole('link', { name: 'Harbour Trust' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Convening sign-up' }).getAttribute('href')).toBe(
      `/northfield/forms/${FORM}`,
    );

    await user.click(within(table).getByRole('button', { name: 'Change Ada Synthetic' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Their part'), 'spoke');
    await user.click(within(dialog).getByRole('button', { name: 'Save change' }));

    expect(await within(table).findByText('Spoke')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.change)?.body).toEqual({
      organisationId: ORGANISATION,
      status: 'spoke',
    });
  });

  it('says when a colleague has changed their part since, and saves it when asked to again', async () => {
    const user = userEvent.setup();
    const copies = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
    stubApi({
      ...session(),
      [api.read]: ok(event),
      [api.change]: () =>
        copies().length === 1
          ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'test' } }
          : ok({ ...event, attendees: [{ ...event.attendees[0], status: 'spoke' }] }),
    });
    openConsole(`/northfield/communications/events/${EVENT}`);

    await user.click(await screen.findByRole('button', { name: 'Change Ada Synthetic' }));
    const dialog = await screen.findByRole('dialog');
    const part = within(dialog).getByLabelText<HTMLSelectElement>('Their part');
    await user.selectOptions(part, 'spoke');
    await user.click(within(dialog).getByRole('button', { name: 'Save change' }));
    expect((await within(dialog).findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(part.value).toBe('spoke');

    await user.click(within(dialog).getByRole('button', { name: 'Save change' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(copies()).toEqual([stamp, null]);
  });

  it('takes in sign-ups from its registration form and says what happened', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session(),
      [api.read]: ok(event),
      [api.signUps]: ok({ event, added: 3, already: 1, anonymous: 2 }),
    });
    openConsole(`/northfield/communications/events/${EVENT}`);

    await user.click(await screen.findByRole('button', { name: 'Take in sign-ups' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Take in sign-ups' }));

    expect(await screen.findByText(/3 people added as registered/)).toBeTruthy();
    expect(screen.getByText(/2 sent the form without signing in/)).toBeTruthy();
  });

  it('gives a reader the figures and the people, and no way to change them', async () => {
    stubApi({ ...session({ roles: ['analyst'] }), [api.read]: ok(event) });
    openConsole(`/northfield/communications/events/${EVENT}`);

    expect(await heading('Grantee convening')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Who is coming and who came' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Add a person|Change|Take in/ })).toBeNull();
    // An analyst cannot open CRM records, so the names lead nowhere they would be turned away.
    const table = screen.getByRole('table', { name: 'People recorded against this event' });
    expect(within(table).getByText('Ada Synthetic')).toBeTruthy();
    expect(within(table).getByText('Harbour Trust')).toBeTruthy();
    expect(within(table).queryByRole('link')).toBeNull();
    // Nor the programme or the registration form, which are also closed to an analyst.
    expect(screen.getByText('Community Spaces Fund')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Community Spaces Fund' })).toBeNull();
    expect(screen.getByText('Convening sign-up')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Convening sign-up' })).toBeNull();
  });
});
