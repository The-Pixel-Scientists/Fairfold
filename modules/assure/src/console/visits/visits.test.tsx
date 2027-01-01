// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { id, open, session, stubFetch, stubUploads } from '../harness.test.tsx';

const VISIT = id(5);
const ORGANISATION = id(1);
const stamp = '2026-12-01T10:00:00.000Z';

const record = {
  id: VISIT,
  organisationId: ORGANISATION,
  organisationName: 'Riverside Lunch Club',
  applicationId: null,
  visitedOn: '2026-11-30',
  planned: false,
  type: 'in_person',
};
const MEMBER = id(50);
const CHECKLIST = id(60);
const HALL = id(61);
const PHOTO = id(62);
const checklist = {
  id: CHECKLIST,
  version: {
    id: id(63),
    number: 1,
    name: 'Site visit',
    description: '',
    items: [
      { id: HALL, label: 'Is the hall in use?', help: '', kind: 'yes_no', required: true },
      { id: PHOTO, label: 'A photo of the hall', help: '', kind: 'file', required: false },
    ],
    publishedAt: stamp,
  },
};
/** What every visit form reads: who may go, and the checklists. */
const choices = {
  'GET /console/visit-choices': {
    status: 200,
    body: { members: [{ membershipId: MEMBER, name: 'Tom Test' }], checklists: [checklist] },
  },
};
const plain = { members: [], checklist: null, checklistAnswers: {} };
const summary = { ...record, openFollowUps: 2 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('visit list', () => {
  it('stacks visits with their open follow-ups in words', async () => {
    stubFetch({
      'GET /console/visits': { status: 200, body: { visits: [summary], nextCursor: null } },
    });
    open('/assure/visits');
    expect(
      await screen.findByRole('link', { name: 'Riverside Lunch Club, 30 November 2026' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Registry details for Riverside Lunch Club' }),
    ).toBeTruthy();
    expect(screen.getByText('2 open follow-ups')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('leads with booked visits, soonest first, and says how far off they are (#312)', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z'), toFake: ['Date'] });
    stubFetch({
      'GET /console/visits': {
        status: 200,
        body: {
          visits: [
            { ...summary, id: id(30), visitedOn: '2027-01-13', planned: true, openFollowUps: 0 },
            { ...summary, id: id(31), visitedOn: '2026-12-30', planned: true, openFollowUps: 0 },
            summary,
          ],
          nextCursor: null,
        },
      },
    });
    open('/assure/visits');
    const coming = await screen.findByRole('region', { name: 'Coming up' });
    const booked = within(coming).getAllByRole('listitem');
    expect(booked.map((item) => item.textContent)).toEqual([
      expect.stringContaining('30 December 2026'),
      expect.stringContaining('13 January 2027'),
    ]);
    expect(within(coming).getByText('In 9 days')).toBeTruthy();
    expect(within(coming).queryByText(/follow-up/)).toBeNull();
    const made = screen.getByRole('region', { name: 'Made' });
    expect(within(made).getByText('2 open follow-ups')).toBeTruthy();
    vi.useRealTimers();
  });

  it('opens the calendar on the month it is where the organisation is', async () => {
    // Half past midnight on 1 July in London, still 30 June in UTC.
    vi.useFakeTimers({ now: new Date('2026-06-30T23:30:00Z'), toFake: ['Date'] });
    stubFetch({ 'GET /console/visits': { status: 200, body: { visits: [], nextCursor: null } } });
    open('/assure/visits/calendar');
    expect(await screen.findByRole('heading', { name: 'July 2026' })).toBeTruthy();
    const grid = await screen.findByRole('region', { name: 'Visits in July 2026' });
    expect(grid.querySelector('[aria-current="date"]')?.textContent).toContain('1');
    vi.useRealTimers();
  });

  it('links to the other due diligence lists and marks this one as the current page', async () => {
    stubFetch({ 'GET /console/visits': { status: 200, body: { visits: [], nextCursor: null } } });
    open('/assure/visits');
    const sections = within(
      await screen.findByRole('navigation', { name: 'Due diligence sections' }),
    );
    expect(sections.getByRole('link', { name: 'Visits' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(
      sections.getByRole('link', { name: 'Checklists' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  it('tells a member with no visits how to record one', async () => {
    stubFetch({ 'GET /console/visits': { status: 200, body: { visits: [], nextCursor: null } } });
    open('/assure/visits');
    expect(await screen.findByText('No visits recorded yet')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Record a visit' }).length).toBeGreaterThan(0);
  });
});

describe('visit form', () => {
  it('records a visit with a chosen organisation and sends no member or tenant', async () => {
    const user = userEvent.setup();
    const sent = stubFetch({
      ...choices,
      'POST /console/party-search': {
        status: 200,
        body: {
          audience: 'staff',
          groups: [
            {
              module: 'party',
              more: false,
              results: [
                { kind: 'party.organisation', id: ORGANISATION, label: 'Riverside Lunch Club' },
              ],
            },
          ],
        },
      },
      'POST /console/visits': {
        status: 201,
        body: {
          ...record,
          attendeePersonIds: [],
          attendees: [],
          findings: 'Records in order.',
          followUps: [],
          evidence: [],
          ...plain,
          recordedAt: stamp,
          updatedAt: stamp,
        },
      },
    });
    open('/assure/visits/new');

    await user.type(await screen.findByRole('combobox', { name: /Organisation/ }), 'Riverside');
    await user.click(await screen.findByRole('option', { name: /Riverside Lunch Club/ }));
    await user.type(screen.getByLabelText('Day'), '30');
    await user.type(screen.getByLabelText('Month'), '11');
    await user.type(screen.getByLabelText('Year'), '2026');
    await user.click(screen.getByLabelText('In person'));
    await user.type(screen.getByRole('textbox', { name: /^Findings/ }), 'Records in order.');
    await user.click(screen.getByRole('button', { name: 'Record visit' }));

    expect(await screen.findByText('Visit recorded')).toBeTruthy();
    // The form has gone, so the same visit cannot be recorded twice.
    expect(screen.queryByRole('button', { name: 'Record visit' })).toBeNull();
    const body = sent.find(({ key }) => key === 'POST /console/visits')?.body;
    expect(body).toEqual({
      organisationId: ORGANISATION,
      applicationId: null,
      visitedOn: '2026-11-30',
      planned: false,
      type: 'in_person',
      attendeePersonIds: [],
      findings: 'Records in order.',
      followUps: [],
      evidence: [],
      goingIds: [],
      checklistId: null,
      checklistAnswers: {},
    });
  });

  it('names the people who were at a visit (#311)', async () => {
    const person = id(40);
    const gone = id(41);
    stubFetch({
      ...choices,
      [`GET /console/visits/${VISIT}`]: {
        status: 200,
        body: {
          ...record,
          attendeePersonIds: [person, gone],
          attendees: [
            { id: person, name: 'Ada Example' },
            { id: gone, name: null },
          ],
          findings: '',
          followUps: [],
          evidence: [],
          ...plain,
          recordedAt: stamp,
          updatedAt: stamp,
        },
      },
    });
    open(`/assure/visits/${VISIT}`);
    expect(await screen.findByText('Ada Example')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Ada Example' })).toBeTruthy();
    expect(screen.getByText('Attendee 2, no longer on record')).toBeTruthy();
  });

  it('links to the fields when the organisation and the type are missing', async () => {
    const user = userEvent.setup();
    stubFetch(choices);
    open('/assure/visits/new');
    await user.click(await screen.findByRole('button', { name: 'Record visit' }));
    expect(
      await screen.findByRole('link', { name: /Choose how the visit took place/ }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Choose the organisation you visited.' })).toBeTruthy();
  });

  it('adds a file to the evidence with a caption from its name, and saves both files', async () => {
    const user = userEvent.setup();
    const held = id(20);
    const added = id(21);
    const saved = {
      ...record,
      attendeePersonIds: [],
      attendees: [],
      findings: 'Records in order.',
      followUps: [],
      evidence: [{ fileId: held, caption: 'The hall', itemId: null, name: 'hall.jpg' }],
      ...plain,
      recordedAt: stamp,
      updatedAt: stamp,
    };
    const sent = stubFetch({
      ...choices,
      [`GET /console/visits/${VISIT}`]: { status: 200, body: saved },
      [`PUT /console/visits/${VISIT}`]: {
        status: 200,
        body: {
          ...saved,
          evidence: [
            ...saved.evidence,
            { fileId: added, caption: 'Signed note', itemId: null, name: 'Signed note.pdf' },
          ],
        },
      },
    });
    const uploads = stubUploads({
      status: 201,
      body: {
        id: added,
        name: 'Signed note.pdf',
        type: 'application/pdf',
        bytes: 1024,
        uploadedAt: stamp,
      },
    });
    open(`/assure/visits/${VISIT}`);

    const link = await screen.findByRole('link', { name: 'hall.jpg' });
    expect(link.getAttribute('href')).toBe(`/api/console/visits/${VISIT}/evidence/${held}`);
    await user.upload(
      screen.getByLabelText('Add a file'),
      new File(['%PDF'], 'Signed note.pdf', { type: 'application/pdf' }),
    );
    expect(await screen.findByText('Signed note.pdf (not saved yet)')).toBeTruthy();
    expect(uploads.map(({ url }) => url)).toEqual(['/api/console/visit-files']);
    expect(screen.getByRole('textbox', { name: /Caption for file 2/ })).toHaveProperty(
      'value',
      'Signed note',
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Changes saved')).toBeTruthy();
    const body = sent.find(({ key }) => key === `PUT /console/visits/${VISIT}`)?.body;
    expect(body).toMatchObject({
      evidence: [
        { fileId: held, caption: 'The hall' },
        { fileId: added, caption: 'Signed note' },
      ],
    });
    expect(await screen.findByRole('link', { name: 'Signed note.pdf' })).toBeTruthy();
  });

  it('sends who is going, the checklist, its answers and the question a file answers', async () => {
    const user = userEvent.setup();
    const held = id(20);
    const saved = {
      ...record,
      ...plain,
      attendeePersonIds: [],
      attendees: [],
      findings: '',
      followUps: [],
      evidence: [{ fileId: held, caption: 'The hall', itemId: null, name: 'hall.jpg' }],
      recordedAt: stamp,
      updatedAt: stamp,
    };
    const sent = stubFetch({
      ...choices,
      [`GET /console/visits/${VISIT}`]: { status: 200, body: saved },
      [`PUT /console/visits/${VISIT}`]: { status: 200, body: { ...saved, checklist } },
    });
    open(`/assure/visits/${VISIT}`);
    await user.click(await screen.findByRole('checkbox', { name: 'Tom Test' }));
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Checklist (optional)' }),
      'Site visit',
    );
    await user.click(screen.getByRole('radio', { name: 'Yes' }));
    expect(screen.getByText(/add a file under Evidence/)).toBeTruthy();
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Question file 1 answers' }),
      'A photo of the hall',
    );
    expect(screen.getByText(/answered by a file under Evidence/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Changes saved')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT /console/visits/${VISIT}`)?.body).toMatchObject({
      goingIds: [MEMBER],
      checklistId: CHECKLIST,
      checklistAnswers: { [HALL]: { kind: 'yes_no', value: 'yes' } },
      evidence: [{ fileId: held, itemId: PHOTO }],
    });
  });

  it('says why a file was not added', async () => {
    const user = userEvent.setup();
    stubFetch(choices);
    stubUploads({
      status: 400,
      body: {
        type: 'about:blank',
        title: 'Bad Request',
        status: 400,
        detail: 'This type of file cannot be added.',
        requestId: id(30),
      },
    });
    open('/assure/visits/new');
    await user.upload(
      await screen.findByLabelText('Add a file'),
      new File(['a,b'], 'names.csv', { type: 'text/csv' }),
    );
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This type of file cannot be added.',
    );
  });

  it('shows not found without the visits permission', async () => {
    const sent = stubFetch({});
    open('/assure/visits/new', session(['assure.checklists.manage']));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Record visit' })).toBeNull();
    expect(sent).toEqual([]);
  });
});
