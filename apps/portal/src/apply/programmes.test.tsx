// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Finding a programme, reading about its round and starting an application.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import {
  APPLICATION_ID,
  ROUND_ID,
  application,
  openRoundList,
  round,
  roundDetail,
} from '../testing/apply.ts';
import {
  ORGANISATION_ID,
  OTHER_ORGANISATION_ID,
  created,
  ok,
  organisation,
  organisationList,
  signedIn,
} from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const heading = (name: string, level = 1) => screen.findByRole('heading', { level, name });

describe('programmes you can apply to', () => {
  it('lists each open round with its summary, closing time and award range', async () => {
    stubApi({ ...signedIn, 'GET /portal/rounds': openRoundList(round) });
    openPortal('/northfield/programmes');

    expect(await heading('Programmes you can apply to')).toBeTruthy();
    const card = (await heading('Community Spaces Fund', 2)).closest('li');
    if (card === null) throw new Error('The programme is not in a list.');
    expect(within(card).getByText('Spring 2027')).toBeTruthy();
    expect(
      within(card).getByText('Grants for community groups that bring people together.'),
    ).toBeTruthy();
    expect(within(card).getByText('5pm on 2 November 2026, UK time')).toBeTruthy();
    expect(within(card).getByText('£5,000 to £25,000')).toBeTruthy();
    expect(
      within(card).getByRole('link', { name: 'Read more and apply for Community Spaces Fund' }),
    ).toHaveProperty('pathname', `/northfield/programmes/${ROUND_ID}`);
    expect(document.title).toBe('Programmes you can apply to – Fairfold');
  });

  it('says to check back later when no programme is open', async () => {
    stubApi({ ...signedIn, 'GET /portal/rounds': openRoundList() });
    openPortal('/northfield/programmes');

    expect(await heading('No programmes are open at the moment', 2)).toBeTruthy();
    // The line that introduces the list would say programmes are open, straight above this.
    expect(screen.queryByText(/taking applications now/)).toBeNull();
    expect(screen.getByText(/^Check back later\./)).toBeTruthy();
  });

  it('offers to try again when the programmes cannot be read', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    stubApi({
      ...signedIn,
      'GET /portal/rounds': () => {
        attempts += 1;
        return attempts === 1 ? problem(503, 'Try later.') : openRoundList(round);
      },
    });
    openPortal('/northfield/programmes');

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await heading('Community Spaces Fund', 2)).toBeTruthy();
  });

  it('is reached from the start page', async () => {
    stubApi({
      ...signedIn,
      'GET /portal/profile': ok({
        givenName: 'Ada',
        familyName: 'Lovelace',
        email: 'ada@example.org',
        phone: null,
        consents: [],
        updatedAt: '1970-01-01T00:00:00.000Z',
      }),
      'GET /portal/organisations': organisationList(),
      'GET /portal/rounds': openRoundList(round),
    });
    openPortal('/northfield/');

    const link = await screen.findByRole('link', { name: 'Grants' });

    expect(link.getAttribute('href')).toBe('/northfield/applications');
  });
});

describe('a round', () => {
  const reads = { ...signedIn, [`GET /portal/rounds/${ROUND_ID}`]: roundDetail() };

  it('says what the fund is for, who it cannot help, how much, when it closes and what to have ready', async () => {
    stubApi(reads);
    openPortal(`/northfield/programmes/${ROUND_ID}`);

    expect(await heading('Community Spaces Fund')).toBeTruthy();
    expect(screen.getByText('5pm on 2 November 2026, UK time')).toBeTruthy();
    expect(screen.getByText('£5,000 to £25,000')).toBeTruthy();
    expect(screen.getByText('We pay for the everyday costs of a project.')).toBeTruthy();
    expect(screen.getByText('We fund halls, equipment and training.')).toBeTruthy();
    expect(screen.getByText('This programme is open to registered charities only.')).toBeTruthy();
    expect(screen.getByText(/^It takes about 15 minutes\./)).toBeTruthy();
    expect(screen.getByText('Your latest accounts')).toBeTruthy();
    expect(screen.getByText('Costs of the project')).toBeTruthy();
    // The address sits in its own element so that a long one can wrap on a phone.
    expect(screen.getByText(/^We save your answers to your account,/).textContent).toBe(
      'We save your answers to your account, ada@example.org.',
    );
    expect(screen.getByRole('link', { name: 'Start application' })).toHaveProperty(
      'pathname',
      `/northfield/programmes/${ROUND_ID}/start`,
    );
    await waitFor(() => {
      expect(document.title).toBe('Community Spaces Fund – Programme – Fairfold');
    });
  });

  it('keeps its heading while it loads, so focus is not lost', async () => {
    stubApi(reads);
    openPortal(`/northfield/programmes/${ROUND_ID}`);

    const loading = await heading('Programme');
    const loaded = await heading('Community Spaces Fund');

    expect(loaded).toBe(loading);
  });

  it('says a round that is not open cannot be found', async () => {
    stubApi({ ...signedIn, [`GET /portal/rounds/${ROUND_ID}`]: problem(404, 'Not found.') });
    openPortal(`/northfield/programmes/${ROUND_ID}`);

    expect(await screen.findByText(/^This programme is not taking applications\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See programmes you can apply to' })).toBeTruthy();
  });

  it('is not found at an address that is not a round’s id', async () => {
    stubApi(signedIn);
    openPortal('/northfield/programmes/not-an-id');

    expect(await heading('Page not found')).toBeTruthy();
  });
});

describe('who is applying', () => {
  const start = `/northfield/programmes/${ROUND_ID}/start`;
  const reads = { ...signedIn, [`GET /portal/rounds/${ROUND_ID}`]: roundDetail() };

  it('starts the application for the only organisation, without asking again', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...reads,
      'GET /portal/organisations': organisationList(organisation()),
      [`POST /portal/rounds/${ROUND_ID}/applications`]: created(application()),
      [`GET /portal/applications/${APPLICATION_ID}`]: ok(application()),
    });
    openPortal(start);

    const chosen = await screen.findByRole('radio', { name: /Eastmere Community Garden/ });
    expect(chosen).toHaveProperty('checked', true);
    await user.click(screen.getByRole('button', { name: 'Start application' }));

    expect(await heading('Your application')).toBeTruthy();
    expect(window.location.pathname).toBe(`/northfield/applications/${APPLICATION_ID}`);
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      organisationId: ORGANISATION_ID,
    });
  });

  it('asks which organisation when there are several, and says what to do if none is chosen', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...reads,
      'GET /portal/organisations': organisationList(
        organisation(),
        organisation({ id: OTHER_ORGANISATION_ID, name: 'Eastmere Youth Club' }),
      ),
      [`POST /portal/rounds/${ROUND_ID}/applications`]: created(application()),
      [`GET /portal/applications/${APPLICATION_ID}`]: ok(application()),
    });
    openPortal(start);

    await user.click(await screen.findByRole('button', { name: 'Start application' }));

    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getByText('Choose the organisation that is applying.')).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);

    await user.click(screen.getByRole('radio', { name: /Eastmere Youth Club/ }));
    await user.click(screen.getByRole('button', { name: 'Start application' }));

    await heading('Your application');
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      organisationId: OTHER_ORGANISATION_ID,
    });
  });

  it('links to add an organisation when there is none', async () => {
    stubApi({ ...reads, 'GET /portal/organisations': organisationList() });
    openPortal(start);

    expect(await heading('Add your organisation first', 2)).toBeTruthy();
    const add = screen.getByRole('link', { name: 'Add your organisation' });
    expect(add).toHaveProperty('pathname', '/northfield/organisations/new');
    // Saving the organisation comes back here (#235).
    expect(add).toHaveProperty('search', `?for=${ROUND_ID}`);
    expect(screen.queryByRole('button', { name: 'Start application' })).toBeNull();
  });

  it('says the organisation is added when the applicant comes back from adding it (#235)', async () => {
    stubApi({ ...reads, 'GET /portal/organisations': organisationList(organisation()) });
    openPortal(`${start}?saved=organisation-added`);

    expect(await screen.findByRole('radio', { name: /Eastmere Community Garden/ })).toBeTruthy();
    expect(screen.getByText('Your organisation is added.').getAttribute('role')).toBe('status');
    expect(screen.getByRole('link', { name: 'Add another organisation' })).toHaveProperty(
      'search',
      `?for=${ROUND_ID}`,
    );
  });

  it('shows the API’s words when the organisation already has an application', async () => {
    const user = userEvent.setup();
    stubApi({
      ...reads,
      'GET /portal/organisations': organisationList(organisation()),
      [`POST /portal/rounds/${ROUND_ID}/applications`]: problem(
        409,
        'This organisation has already started an application for this round.',
      ),
    });
    openPortal(start);

    await user.click(await screen.findByRole('button', { name: 'Start application' }));

    expect(
      await screen.findByText(
        'This organisation has already started an application for this round.',
      ),
    ).toBeTruthy();
    expect(window.location.pathname).toBe(start);
  });
});

describe('applying as yourself (#209)', () => {
  const start = `/northfield/programmes/${ROUND_ID}/start`;
  const individuals = (host: 'none' | 'optional' | 'required') => ({
    ...signedIn,
    [`GET /portal/rounds/${ROUND_ID}`]: ok({
      ...(roundDetail().body as object),
      applicants: 'individuals',
      host,
    }),
  });

  it('starts in the applicant’s own name when the round asks for no host', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...individuals('none'),
      'GET /portal/organisations': organisationList(organisation()),
      [`POST /portal/rounds/${ROUND_ID}/applications`]: created(application()),
      [`GET /portal/applications/${APPLICATION_ID}`]: ok(application()),
    });
    openPortal(start);

    expect(await heading('Apply as yourself')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: /Eastmere Community Garden/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Start application' }));

    await heading('Your application');
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({});
  });

  it('asks for the host organisation when the round requires one', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...individuals('required'),
      'GET /portal/organisations': organisationList(
        organisation(),
        organisation({ id: OTHER_ORGANISATION_ID, name: 'Eastmere Institute' }),
      ),
      [`POST /portal/rounds/${ROUND_ID}/applications`]: created(application()),
      [`GET /portal/applications/${APPLICATION_ID}`]: ok(application()),
    });
    openPortal(start);

    await user.click(await screen.findByRole('button', { name: 'Start application' }));
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getByText('Choose the organisation hosting your work.')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: /Eastmere Institute/ }));
    await user.click(screen.getByRole('button', { name: 'Start application' }));
    await heading('Your application');
    expect(sent.find(({ key }) => key.startsWith('POST'))?.body).toEqual({
      hostOrganisationId: OTHER_ORGANISATION_ID,
    });
  });
});

describe('every question of a round', () => {
  it('can be read before starting, with what each takes and who is asked', async () => {
    const user = userEvent.setup();
    stubApi({ ...signedIn, [`GET /portal/rounds/${ROUND_ID}`]: roundDetail() });
    openPortal(`/northfield/programmes/${ROUND_ID}`);
    await user.click(await screen.findByRole('link', { name: 'Read every question first' }));

    expect(await heading('Questions you will answer')).toBeTruthy();
    const first = await screen.findByRole('region', { name: 'Check you can apply' });
    expect(first.textContent).toContain('This programme is open to registered charities only.');
    const about = screen.getByRole('region', { name: 'About your organisation' });
    expect(
      within(about).getByText('Only if you answer “Yes” to “Do you have a website?”.'),
    ).toBeTruthy();
    expect(within(about).queryByText(/registered charity/)).toBeNull();
    const project = screen.getByRole('region', { name: 'Your project' });
    expect(within(project).getByText('Up to 50 words.')).toBeTruthy();
    expect(within(project).getByText('Say what you will do and who it is for.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Print or save as a PDF' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Start application' })).toHaveProperty(
      'pathname',
      `/northfield/programmes/${ROUND_ID}/start`,
    );
  });
});
