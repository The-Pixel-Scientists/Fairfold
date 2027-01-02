// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The privacy tool's screens as the console opens them: the request list and
// its clock in words, the breach countdown in the funder's time zone, the
// not-found page, and erasure, which waits for the typed name and sends once.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { consoleSession, problem, stale, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const person = { id: uid(900), givenName: 'Sam', familyName: 'Taylor' };
const stamps = { createdAt: '2027-01-02T09:00:00.000Z', updatedAt: '2027-01-02T09:00:00.000Z' };

const request = (changes: Record<string, unknown> = {}) => ({
  id: uid(2),
  kind: 'erasure',
  personId: person.id,
  receivedAt: '2026-12-12T09:00:00.000Z',
  receivedOn: '2026-12-12',
  channel: 'email',
  summary: 'Asked to be erased.',
  identityCheck: 'verified',
  clock: { state: 'overdue', dueOn: '2027-01-01' },
  clockEvents: [],
  exportRequestId: null,
  erasureRequestId: null,
  ...stamps,
  ...changes,
});

const listed = (row: ReturnType<typeof request>) => ({
  id: row.id,
  kind: row.kind,
  personId: row.personId,
  receivedOn: row.receivedOn,
  channel: row.channel,
  identityCheck: row.identityCheck,
  clock: row.clock,
});

const everything = [
  'privacy.overview.read',
  'privacy.requests.manage',
  'privacy.requests.export',
  'privacy.requests.erase',
  'privacy.breaches.manage',
];

/** A member of a funder with privacy switched on, holding these permissions. */
const member = (permissions: string[]) => ({
  'GET /auth/session': {
    status: 200,
    body: { ...consoleSession(), modules: ['grants', 'privacy'], permissions },
  },
  'GET /console/settings': {
    status: 200,
    body: { name: 'Northfield Foundation', timeZone: 'Europe/London', fiscalYearStartMonth: 4 },
  },
  'GET /console/team': problem(403, 'You cannot do this.'),
  [`GET /console/people/${person.id}`]: {
    status: 200,
    body: {
      ...person,
      email: 'sam@example.org',
      phone: null,
      organisations: [],
      consents: [],
      updatedAt: '2026-10-01T09:00:00.000Z',
    },
  },
  [`GET /console/people/${person.id}/same-person-records`]: {
    status: 200,
    body: { records: [], more: false },
  },
});

const detail = (changes: Record<string, unknown> = {}) => ({
  [`GET /console/rights-requests/${uid(2)}`]: { status: 200, body: request(changes) },
  [`GET /console/rights-requests/${uid(2)}/tasks`]: { status: 200, body: { tasks: [] } },
  [`GET /console/rights-requests/${uid(2)}/erasure-preview`]: {
    status: 200,
    body: { onHold: false, kept: [] },
  },
});

describe('the privacy screens', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T10:00:00.000Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the request list, with the clock in words', async () => {
    stubApi({
      ...member(everything),
      'GET /console/rights-requests': {
        status: 200,
        body: {
          requests: [
            listed(request()),
            listed(request({ id: uid(3), clock: { state: 'running', dueOn: '2027-01-12' } })),
            listed(request({ id: uid(4), clock: { state: 'paused', dueOn: null } })),
          ],
          nextCursor: null,
        },
      },
    });
    openConsole('/northfield/privacy?view=requests');

    expect(await screen.findByText('Overdue by 3 days')).toBeTruthy();
    expect(screen.getByText('Due 12 January 2027 (8 days left)')).toBeTruthy();
    expect(screen.getByText(/the due date is not known until it restarts/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Data protection requests');
    // Rows of one kind are told apart in a list of links by the day each came.
    expect(
      screen.getAllByRole('link', { name: /^Erasure\s*request received 12 December 2026$/ }),
    ).toHaveLength(3);
  });

  it('lands on the overview: requests by days left, breaches by step, consent by month, and the next thing to do', async () => {
    stubApi({
      ...member(everything),
      'GET /console/privacy-overview/requests': {
        status: 200,
        body: {
          open: 3,
          overdue: 1,
          dueThisWeek: 1,
          dueThisMonth: 0,
          dueLater: 0,
          paused: 1,
          closedLast90Days: 4,
          awaitingReply: 0,
          awaitingFirst: null,
          holdsOpen: 0,
          holdsToReview: 0,
          soonest: [
            { id: uid(2), kind: 'erasure', dueOn: '2027-01-01', daysLeft: -3 },
            { id: uid(3), kind: 'access', dueOn: '2027-01-08', daysLeft: 4 },
          ],
        },
      },
      'GET /console/privacy-overview/breaches': {
        status: 200,
        body: {
          steps: { assess: 1, tell_ico: 0, tell_people: 0, done: 2 },
          clockRunning: [
            {
              id: uid(300),
              becameAwareAt: '2027-01-03T09:30:00.000Z',
              step: 'assess',
              hoursRemaining: 47,
            },
          ],
        },
      },
      'GET /console/privacy-overview/dpias': {
        status: 200,
        body: {
          statuses: { draft: 1, in_review: 0, signed_off: 2, review_due: 0 },
          reviews: [
            { id: uid(400), title: 'Monitoring form', reviewOn: '2027-01-20', daysLeft: 16 },
          ],
        },
      },
      'GET /console/privacy-overview/consent': {
        status: 200,
        body: {
          purpose: 'events',
          purposes: [
            { key: 'future_funding', label: 'Future funding opportunities', archived: false },
            { key: 'events', label: 'Events and workshops', archived: false },
            { key: 'newsletter', label: 'Newsletter', archived: true },
          ],
          months: [
            { month: '2026-12', started: 5, stopped: 1, holding: 40 },
            { month: '2027-01', started: 2, stopped: 0, holding: 42 },
          ],
          channels: { email: 42, sms: 0, phone: 3, post: 10 },
        },
      },
    });
    openConsole('/northfield/privacy');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Data protection overview' }),
    ).toBeTruthy();
    expect(
      await screen.findByRole('link', {
        name: 'Waiting for an assessment: the ICO must hear of a breach within 47 hours.',
      }),
    ).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Open requests by days left' }).textContent).toContain(
      'Overdue1',
    );
    // Each link carries its date, so two requests of one kind are not two links with one name.
    expect(screen.getByRole('link', { name: 'Erasure request, due 1 January 2027' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Access request, due 8 January 2027' })).toBeTruthy();
    // The date shows once, and is not read a second time.
    expect(screen.getAllByText('due 1 January 2027')).toHaveLength(1);
    expect(screen.getByText('3 days overdue')).toBeTruthy();
    expect(
      screen.getByRole('group', { name: 'Breaches by the step they wait for' }).textContent,
    ).toContain('Waiting for an assessment1');
    expect(screen.getByText('47 hours left to tell the ICO')).toBeTruthy();
    const months = screen.getByRole('table', {
      name: 'Consent for Events and workshops, month by month',
    });
    expect(months.textContent).toContain('Started');
    const purpose = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Purpose' });
    expect(purpose.value).toBe('events');
    expect(purpose.textContent).toContain('Newsletter (no longer offered)');
    expect(months.textContent).toContain('Jan 2027');
    expect(months.textContent).toContain('42');
    // The member works on requests and breaches, not DPIAs: those show, unlinked.
    expect(screen.getByRole('heading', { name: 'Impact assessments' })).toBeTruthy();
    expect(screen.getByText('Monitoring form')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Monitoring form' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Every DPIA' })).toBeNull();
  });

  it('shows a member who may only read the overview every part, linking nowhere', async () => {
    stubApi({
      ...member(['privacy.overview.read']),
      'GET /console/privacy-overview/requests': {
        status: 200,
        body: {
          open: 1,
          overdue: 0,
          dueThisWeek: 1,
          dueThisMonth: 0,
          dueLater: 0,
          paused: 0,
          closedLast90Days: 0,
          awaitingReply: 0,
          awaitingFirst: null,
          holdsOpen: 0,
          holdsToReview: 0,
          soonest: [{ id: uid(2), kind: 'erasure', dueOn: '2027-01-08', daysLeft: 4 }],
        },
      },
      'GET /console/privacy-overview/breaches': {
        status: 200,
        body: { steps: { assess: 0, tell_ico: 0, tell_people: 0, done: 1 }, clockRunning: [] },
      },
      'GET /console/privacy-overview/dpias': {
        status: 200,
        body: { statuses: { draft: 0, in_review: 0, signed_off: 1, review_due: 0 }, reviews: [] },
      },
      'GET /console/privacy-overview/consent': {
        status: 200,
        body: {
          purpose: 'future_funding',
          purposes: [
            { key: 'future_funding', label: 'Future funding opportunities', archived: false },
          ],
          months: [{ month: '2027-01', started: 1, stopped: 0, holding: 1 }],
          channels: { email: 1, sms: 0, phone: 0, post: 0 },
        },
      },
    });
    openConsole('/northfield/privacy');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Data protection overview' }),
    ).toBeTruthy();
    expect(await screen.findByText('Erasure request')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Erasure request/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Every request' })).toBeNull();
    expect(screen.queryByText(/^Next:/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Requests' })).toBeNull();
  });

  it('says how long ago an open breach passed its ICO deadline', async () => {
    stubApi({
      ...member(everything),
      'GET /console/breaches': {
        status: 200,
        body: {
          breaches: [
            {
              id: uid(300),
              becameAwareAt: '2026-12-06T15:15:00.000Z',
              dataCategories: ['contact'],
              specialCategory: false,
              clock: { deadline: '2026-12-09T15:15:00.000Z', hoursRemaining: 0, late: true },
              riskLevel: null,
              icoNeeded: null,
              icoNotified: false,
            },
          ],
          nextCursor: null,
        },
      },
    });
    openConsole('/northfield/privacy?view=breaches');

    expect(await screen.findByText('ICO deadline passed 25 days ago')).toBeTruthy();
  });

  it('calls the regulator what the organisation does', async () => {
    const signedIn = member(everything);
    const read = signedIn['GET /auth/session'];
    const wording = [{ key: 'regulator.short', text: 'Data Protection Commission' }];
    stubApi({
      ...signedIn,
      'GET /auth/session': { ...read, body: { ...(read.body as object), wording } },
      'GET /console/breaches': { status: 200, body: { breaches: [], nextCursor: null } },
    });
    openConsole('/northfield/privacy?view=breaches');
    expect(
      await screen.findByText(/The Data Protection Commission must be told within 72 hours/),
    ).toBeTruthy();
    const [record] = screen.getAllByRole('button', { name: 'Record breach' });
    if (record === undefined) throw new Error('There is no button to record a breach.');
    await userEvent.click(record);
    expect(await screen.findByText(/sent to the Data Protection Commission/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('ICO');
  });

  it('shows the not-found page for a screen the member may not use', async () => {
    stubApi(member(['privacy.requests.manage']));
    openConsole('/northfield/privacy?view=dpias');

    await screen.findByRole('heading', { level: 1, name: 'Page not found' });
  });

  it('shows what an assessment says now when somebody changed it, and signs nothing off', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    let dpoAdvice = '';
    const dpia = () => ({
      id: uid(70),
      title: 'Home visits',
      status: 'in_review',
      processingActivityIds: [],
      screening: {},
      risks: [],
      dpoAdvice,
      signOff: null,
      ...stamps,
    });
    stubApi({
      ...member(['privacy.dpias.manage']),
      [`GET /console/dpias/${uid(70)}`]: () => ({ status: 200, body: dpia() }),
      'GET /console/processing-activities': {
        status: 200,
        body: { activities: [], nextCursor: null },
      },
      [`POST /console/dpias/${uid(70)}/sign-off`]: () => {
        dpoAdvice = 'Do not go ahead.';
        return stale;
      },
    });
    openConsole(`/northfield/privacy?view=dpia&id=${uid(70)}`);

    await user.click(await screen.findByRole('button', { name: 'Sign off DPIA' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Review on'), '2028-01-01');
    await user.click(dialog.getByRole('button', { name: 'Sign off DPIA' }));

    expect(await screen.findByText(/so it is not signed off/)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: /^Advice/ })).toHaveProperty(
      'value',
      'Do not go ahead.',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the settings typed when somebody else has saved them, and saves on a second press', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const path = '/console/rights-request-settings';
    const setting = { takesRequests: true, staffCheck: false, introduction: '' };
    let tries = 0;
    const sent = stubApi({
      ...member(['privacy.requests.manage']),
      [`GET ${path}`]: { status: 200, body: { ...setting, updatedAt: stamps.updatedAt } },
      [`PUT ${path}`]: (body) => {
        tries += 1;
        return tries === 1
          ? stale
          : { status: 200, body: { ...(body as object), updatedAt: '2027-01-03T09:00:00.000Z' } };
      },
    });
    openConsole('/northfield/privacy?view=settings');
    const introduction = await screen.findByLabelText('Introduction (optional)');
    await user.type(introduction, 'Ask our data lead.');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(introduction).toHaveProperty('value', 'Ask our data lead.');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('PUT')).map(({ body }) => body)).toEqual(
      Array.from({ length: 2 }, () => ({ ...setting, introduction: 'Ask our data lead.' })),
    );
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader)),
    ).toEqual([stamps.updatedAt, null]);
  });

  it('asks before a request is closed as completed with nothing sent, and says when it was entered', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const close = `POST /console/rights-requests/${uid(2)}/closure`;
    const closed = request({
      clock: { state: 'closed', dueOn: '2026-12-01' },
      clockEvents: [
        {
          kind: 'closed',
          on: '2026-11-10',
          reason: 'completed',
          membershipId: uid(60),
          recordedAt: '2026-12-31T10:00:00.000Z',
        },
      ],
    });
    const sent = stubApi({
      ...member(['privacy.requests.manage']),
      ...detail(),
      'GET /console/rights-request-colleagues': {
        status: 200,
        body: { colleagues: [{ id: uid(60), name: 'Maeve Robson' }] },
      },
      [close]: { status: 200, body: closed },
    });
    openConsole(`/northfield/privacy?view=request&id=${uid(2)}`);

    await user.click(await screen.findByRole('button', { name: 'Close request' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(dialog.getByLabelText('How it ended'), 'completed');
    await user.click(dialog.getByRole('button', { name: 'Close request' }));
    expect(await dialog.findAllByText(/^Nothing has been exported/)).not.toEqual([]);
    expect(sent.some(({ key }) => key === close)).toBe(false);

    await user.click(dialog.getByLabelText('Close it as completed anyway'));
    await user.click(dialog.getByRole('button', { name: 'Close request' }));
    expect(
      await screen.findByText(
        'Recorded on 31 December 2026 by Maeve Robson, 30 days after the deadline.',
      ),
    ).toBeTruthy();
    expect(sent.filter(({ key }) => key === close)).toHaveLength(1);
  });

  it('shows the not-found page for an id that is not one', async () => {
    stubApi(member(everything));
    openConsole('/northfield/privacy?view=request&id=not-an-id');

    await screen.findByRole('heading', { level: 1, name: 'Page not found' });
  });

  it('asks whether an objection was to marketing before it closes', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const CLOSE = `POST /console/rights-requests/${uid(2)}/closure`;
    const sent = stubApi({
      ...member(everything),
      ...detail({ kind: 'objection' }),
      [CLOSE]: {
        status: 200,
        body: request({ kind: 'objection', clock: { state: 'closed', dueOn: '2027-01-01' } }),
      },
    });
    openConsole(`/northfield/privacy?view=request&id=${uid(2)}`);

    await user.click(await screen.findByRole('button', { name: 'Close request' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(
      within(dialog).getByLabelText('Did they object to marketing?'),
      'Yes, stop all marketing to them',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Close request' }));

    await waitFor(() => {
      expect(sent.find(({ key }) => key === CLOSE)?.body).toMatchObject({
        reason: 'completed',
        stopMarketing: true,
      });
    });
  });

  it('names another record that may be the same person before an erasure (#1227)', async () => {
    stubApi({
      ...member([...everything, 'crm.records.read']),
      ...detail(),
      [`GET /console/people/${person.id}/same-person-records`]: {
        status: 200,
        body: {
          records: [{ id: uid(9), name: 'S Patel', sameEmail: true, sameName: false }],
          more: false,
        },
      },
    });
    openConsole(`/northfield/privacy?view=request&id=${uid(2)}`);

    expect(await screen.findByText('They may have another record with you')).toBeTruthy();
    expect(screen.getByText(/An erasure reaches this record only/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'S Patel' }).getAttribute('href')).toBe(
      `/northfield/crm/people/${uid(9)}`,
    );
  });

  it('offers no erasure without the erasure permission', async () => {
    vi.useRealTimers();
    stubApi({ ...member(['privacy.requests.manage']), ...detail() });
    openConsole(`/northfield/privacy?view=request&id=${uid(2)}`);

    await screen.findByRole('heading', { level: 1, name: 'Erasure request' });
    expect(screen.queryByRole('button', { name: /Erase/ })).toBeNull();
  });

  it('erases only after the name is typed, sending confirm alone, once however often it is pressed', async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const sent = stubApi({
      ...member(everything),
      ...detail(),
      [`POST /console/rights-requests/${uid(2)}/erasure`]: {
        status: 202,
        body: { requestId: uid(701) },
      },
    });
    openConsole(`/northfield/privacy?view=request&id=${uid(2)}`);

    await screen.findByText('Sam Taylor');
    await user.click(screen.getByRole('button', { name: "Erase this person's data" }));
    await screen.findByRole('dialog', { name: "Erase this person's data" });
    const erase = screen.getByRole('button', { name: "Erase Sam Taylor's data" });
    const field = screen.getByLabelText(/Type Sam Taylor to confirm/);

    await user.type(field, 'Sam');
    await user.click(erase);
    expect(
      await screen.findAllByText('Type Sam Taylor exactly as shown to confirm.'),
    ).not.toHaveLength(0);
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);

    await user.clear(field);
    await user.type(field, 'Sam Taylor');
    await user.dblClick(erase);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: "Erase this person's data" })).toBeNull();
    });
    const posts = sent.filter(({ key }) => key.startsWith('POST'));
    expect(posts).toHaveLength(1);
    expect(posts[0]?.body).toEqual({ confirm: true });
  });

  describe('files for the person who sent a request from the portal', () => {
    const FILES = `/console/rights-requests/${uid(2)}/files`;
    const file = {
      id: uid(801),
      name: 'your-data.docx',
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: 240_000,
      uploadedAt: '2027-01-03T10:00:00.000Z',
      openedAt: '2027-01-03T18:30:00.000Z',
      until: '2027-04-02',
    };
    const fromPortal = (files: object[], changes: Record<string, unknown> = {}) => ({
      ...member(everything),
      ...detail({ kind: 'access', channel: 'portal', ...changes }),
      [`GET /console/rights-requests/${uid(2)}/messages`]: {
        status: 200,
        body: { portal: true, messages: [] },
      },
      [`GET ${FILES}`]: { status: 200, body: { files } },
    });
    const open = () => {
      vi.useRealTimers();
      openConsole(`/northfield/privacy?view=request&id=${uid(2)}`);
    };

    it('shows whether they have it, and takes it back', async () => {
      const user = userEvent.setup();
      const REMOVE = `DELETE ${FILES}/${file.id}`;
      const sent = stubApi({ ...fromPortal([file]), [REMOVE]: { status: 204 } });
      open();
      const link = await screen.findByRole('link', { name: 'your-data.docx' });
      expect(link.getAttribute('href')).toBe(`/api${FILES}/${file.id}`);
      await user.click(screen.getByRole('button', { name: 'Take back your-data.docx' }));
      const dialog = await screen.findByRole('dialog', { name: 'Take this file back?' });
      expect(dialog.textContent).toContain('They already have a copy');
      await user.click(screen.getByRole('button', { name: 'Take it back' }));
      expect(await screen.findByText('your-data.docx is deleted.')).toBeTruthy();
      expect(sent.some(({ key }) => key === REMOVE)).toBe(true);
      expect(screen.queryByRole('link', { name: 'your-data.docx' })).toBeNull();
    });

    it('hands nothing over until somebody has read it', async () => {
      const user = userEvent.setup();
      const sent = stubApi(fromPortal([]));
      open();
      await user.click(await screen.findByRole('button', { name: 'Hand over a file' }));
      await user.click(screen.getByRole('button', { name: 'Hand it over' }));
      expect(await screen.findAllByText('Choose the file to hand over.')).not.toHaveLength(0);
      expect(screen.getAllByText('Read the file first, then tick the box.')).not.toHaveLength(0);
      await user.upload(
        screen.getByLabelText('File'),
        new File(['%PDF-1.7'], 'your-data.pdf', { type: 'application/pdf' }),
      );
      await user.click(screen.getByRole('button', { name: 'Hand it over' }));
      expect(
        await screen.findAllByText('Read the file first, then tick the box.'),
      ).not.toHaveLength(0);
      expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
    });

    it('asks for the identity check first', async () => {
      stubApi(fromPortal([], { identityCheck: 'requested' }));
      open();
      expect(await screen.findByText(/^Check who they are and record it/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Hand over a file' })).toBeNull();
    });
  });
});
