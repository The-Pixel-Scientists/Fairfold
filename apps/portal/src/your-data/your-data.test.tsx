// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PortalRequest, PortalRequestList } from '@pixel-scientists/privacy/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { STEP_UP_NEEDED } from '../account/useStepUp.tsx';
import { applicantSession, problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';
import { rights, whatHappens, whenAnswered } from './words.ts';

setUpPortalTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown): Reply => ({ status: 200, body });
const FUNDER = 'Northfield Foundation';
const LIST = 'GET /portal/rights-requests';
const SEND = 'POST /portal/rights-requests';

const request: PortalRequest = {
  id: uuid(1),
  kind: 'access',
  receivedOn: '2026-12-16',
  summary: 'What the assessors wrote.',
  identityCheck: 'verified',
  clock: { state: 'running', dueOn: '2027-01-18' },
  clockEvents: [],
  messages: [
    { id: uuid(2), side: 'staff', body: 'Which one?', sentAt: '2026-12-17T10:00:00.000Z' },
  ],
  files: [],
};

const list = (setting: Partial<PortalRequestList['setting']> = {}, requests = [request]) =>
  ok({
    setting: { takesRequests: true, staffCheck: false, introduction: '', ...setting },
    requests: requests.map(({ id, kind, receivedOn, clock }) => ({ id, kind, receivedOn, clock })),
  });

const session = { 'GET /auth/session': ok(applicantSession({ modules: ['grants', 'privacy'] })) };
const own = `/portal/rights-requests/${uuid(1)}`;
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('asking about your own data', () => {
  it('lists what was sent, with when to expect an answer', async () => {
    stubApi({ ...session, [LIST]: list() });
    openPortal('/northfield/your-data');

    expect(await heading('Your data and your rights')).toBeTruthy();
    expect(
      (await screen.findByRole('link', { name: 'A copy of your data' })).getAttribute('href'),
    ).toBe(`/northfield/your-data/${uuid(1)}`);
    expect(screen.getByText('Expect an answer by 18 January 2027.')).toBeTruthy();
  });

  it('sends a request once the person confirms it is them, and opens it', async () => {
    const user = userEvent.setup();
    let confirmed = false;
    const sent = stubApi({
      ...session,
      [LIST]: list({}, []),
      [SEND]: () => (confirmed ? { status: 201, body: request } : problem(403, STEP_UP_NEEDED)),
      'POST /auth/step-up/password': () => {
        confirmed = true;
        return ok(applicantSession({ modules: ['grants', 'privacy'] }));
      },
      [`GET ${own}`]: ok(request),
    });
    openPortal('/northfield/your-data');

    await user.click(await screen.findByRole('radio', { name: /^Send me a copy of my data/ }));
    await user.type(screen.getByLabelText('Tell them more'), 'What the assessors wrote.');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/password/i), 'correct horse');
    await user.click(within(dialog).getByRole('button', { name: /confirm/i }));

    expect(await heading('A copy of your data')).toBeTruthy();
    expect(await screen.findByText('Your request has been sent')).toBeTruthy();
    const sends = sent.filter(({ key }) => key === SEND);
    expect(sends.map(({ body }) => body)).toEqual(
      Array.from({ length: 2 }, () => ({ kind: 'access', summary: 'What the assessors wrote.' })),
    );
  });

  it('asks for what is missing in plain words before anything is sent', async () => {
    const user = userEvent.setup();
    const sent = stubApi({ ...session, [LIST]: list({}, []) });
    openPortal('/northfield/your-data');
    await user.click(await screen.findByRole('button', { name: 'Send request' }));
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Choose what you want.' })).toBeTruthy();
    expect(
      within(summary).getByRole('link', { name: 'Say what you are asking for.' }),
    ).toBeTruthy();
    expect(sent.some(({ key }) => key === SEND)).toBe(false);
  });

  it('says how to ask when the funder takes none here, in the funder’s own words', async () => {
    stubApi({
      ...session,
      [LIST]: list({ takesRequests: false, introduction: 'Ask our data lead.' }, []),
    });
    openPortal('/northfield/your-data');
    expect(await screen.findByText('You cannot send a request here')).toBeTruthy();
    expect(screen.getByText('Ask our data lead.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send request' })).toBeNull();
  });

  it('is not there when the funder has the tool switched off', async () => {
    stubApi({ 'GET /auth/session': ok(applicantSession()) });
    openPortal('/northfield/your-data');
    expect(await heading('Page not found')).toBeTruthy();
  });
});

describe('a request', () => {
  it('hands over a file once the person confirms it is them', async () => {
    const user = userEvent.setup();
    const file: PortalRequest['files'][number] = {
      id: uuid(7),
      name: 'your-data.docx',
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      bytes: 240_000,
      uploadedAt: '2026-12-18T10:00:00.000Z',
      openedAt: null,
      until: '2027-03-17',
    };
    let confirmed = false;
    stubApi({
      ...session,
      [`GET ${own}`]: ok({ ...request, files: [file] }),
      [`POST ${own}/files/${file.id}/opening`]: () =>
        confirmed ? { status: 204 } : problem(403, STEP_UP_NEEDED),
      'POST /auth/step-up/password': () => {
        confirmed = true;
        return ok(applicantSession({ modules: ['grants', 'privacy'] }));
      },
    });
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.getAttribute('href') ?? '');
    });
    openPortal(`/northfield/your-data/${uuid(1)}`);

    expect(
      await screen.findByText('Word document, 240 KB. Here until 17 March 2027.'),
    ).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Download your-data.docx' }));
    const dialog = await screen.findByRole('dialog');
    expect(saved).toEqual([]);
    await user.type(within(dialog).getByLabelText(/password/i), 'correct horse');
    await user.click(within(dialog).getByRole('button', { name: /confirm/i }));
    await waitFor(() => {
      expect(saved).toEqual([`/api${own}/files/${file.id}`]);
    });
    vi.restoreAllMocks();
  });

  it('sends a message, and names the funder but no member of staff', async () => {
    const user = userEvent.setup();
    const answer = {
      ...request,
      messages: [
        ...request.messages,
        { id: uuid(3), side: 'person', body: 'The last.', sentAt: '2026-12-18T10:00:00.000Z' },
      ],
    };
    const sent = stubApi({
      ...session,
      [`GET ${own}`]: ok(request),
      [`POST ${own}/messages`]: { status: 201, body: answer },
    });
    openPortal(`/northfield/your-data/${uuid(1)}`);

    expect(await screen.findByRole('heading', { level: 3, name: FUNDER })).toBeTruthy();
    await user.type(screen.getByLabelText(`Write to ${FUNDER}`), 'The last.');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByText('Message sent')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 3, name: 'You' })).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${own}/messages`)?.body).toEqual({
      body: 'The last.',
    });
  });

  it('is withdrawn only after a second yes, and then takes no more messages', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session,
      [`GET ${own}`]: ok(request),
      [`POST ${own}/withdrawal`]: ok({
        ...request,
        clock: { state: 'closed', dueOn: null },
        clockEvents: [{ kind: 'closed', on: '2026-12-22', reason: 'withdrawn' }],
      }),
    });
    openPortal(`/northfield/your-data/${uuid(1)}`);
    await user.click(await screen.findByRole('button', { name: 'Withdraw this request' }));
    expect(sent.some(({ key }) => key.endsWith('/withdrawal'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Withdraw request' }));
    expect(
      await screen.findByText(`${FUNDER} has stopped work on it, because you withdrew it.`),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull();
    });
  });

  it('says who to complain to once the answer is late', async () => {
    stubApi({
      ...session,
      [`GET ${own}`]: ok({ ...request, clock: { state: 'overdue', dueOn: '2026-12-01' } }),
    });
    openPortal(`/northfield/your-data/${uuid(1)}`);
    expect(await screen.findByText(/should have answered by 1 December 2026/)).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: 'complain to the Information Commissioner’s Office' })
        .getAttribute('href'),
    ).toMatch(/^https:\/\/ico\.org\.uk\//);
  });

  it('names the regulator the organisation answers to', async () => {
    const read = session['GET /auth/session'];
    const wording = [
      { key: 'regulator.name', text: 'Data Protection Commission' },
      { key: 'regulator.complaints', text: 'https://regulator.example.org/complain' },
    ];
    stubApi({
      ...session,
      'GET /auth/session': { ...read, body: { ...(read.body as object), wording } },
      [`GET ${own}`]: ok({ ...request, clock: { state: 'overdue', dueOn: '2026-12-01' } }),
    });
    openPortal(`/northfield/your-data/${uuid(1)}`);
    expect(
      (
        await screen.findByRole('link', { name: 'complain to the Data Protection Commission' })
      ).getAttribute('href'),
    ).toBe('https://regulator.example.org/complain');
    expect(screen.queryByText(/Information Commissioner/)).toBeNull();
  });

  it('that is not theirs is not found', async () => {
    stubApi({ ...session, [`GET ${own}`]: problem(404, 'Not found.') });
    openPortal(`/northfield/your-data/${uuid(1)}`);
    expect(await screen.findByRole('link', { name: 'See your requests' })).toBeTruthy();
  });
});

describe('what the clock says to the person', () => {
  const at = (clock: PortalRequest['clock'], events: PortalRequest['clockEvents'] = []) =>
    whatHappens({ ...request, clock, clockEvents: events }, FUNDER, 'Data Commission');

  it('tells them when the funder waits for them, and for what', () => {
    const text = at({ state: 'paused', dueOn: null }, [
      { kind: 'paused', on: '2026-12-20', reason: 'clarification' },
    ]);
    expect(text).toContain('needs to know more');
    expect(text).toContain('on hold');
    expect(whenAnswered({ state: 'paused', dueOn: null })).toBe('Waiting to hear from you');
  });

  it('gives the new date once extended, and never names a kind in legal words', () => {
    expect(at({ state: 'extended', dueOn: '2027-03-16' })).toBe(
      `${FUNDER} needs longer, and now has until 16 March 2027 to answer.`,
    );
    for (const { choice, title } of Object.values(rights)) {
      expect(`${choice} ${title}`).not.toMatch(/portability|rectif|erasure|restriction/i);
    }
  });
});
