// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Jobs on the portal, over answers captured from the demo funder
// (test/fixtures/people), which apps/api checks against the contracts.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/people/portal.json' with { type: 'json' };
import { applicantSession, problem, signedOut, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const JOB = uuid(4);
const SHORTLISTING = uuid(9);
const INTERVIEWING = uuid(10);
const JOBS = 'GET /public/tenants/northfield/jobs';
const APPLY = `/portal/recruitment/jobs/${JOB}/application`;
const MINE = '/portal/recruitment/applications';

/** Every read the demo funder answered, for someone signed in, with whatever a test says instead. */
const stub = (more: Record<string, Reply | ((body: unknown) => Reply)> = {}) =>
  stubApi({
    'GET /auth/session': ok(applicantSession({ modules: ['grants', 'people'] })),
    ...Object.fromEntries(Object.entries(answers).map(([key, body]) => [key, ok(body)])),
    ...more,
  });

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T11:30:00Z') });
});

describe('the jobs open now', () => {
  it('can be read by anyone, who signs in to apply and comes back to the job', async () => {
    const user = userEvent.setup();
    stub({ 'GET /auth/session': signedOut });
    openPortal('/northfield/jobs');

    await user.click(await screen.findByRole('link', { name: /Finance assistant/ }));
    await heading('Finance assistant');
    expect(screen.getByText('£12.80 to £13.50 an hour')).toBeTruthy();
    const signIn = screen.getByRole('link', { name: 'Sign in to apply' });
    expect(decodeURIComponent((signIn as HTMLAnchorElement).search)).toContain(
      `/job-applications/apply/${JOB}`,
    );
  });

  it('says so when nothing is open, and not that the page is missing', async () => {
    stub({ 'GET /auth/session': signedOut, [JOBS]: problem(404, 'Not found.') });
    openPortal('/northfield/jobs');
    expect(await screen.findByText('No jobs are being advertised now')).toBeTruthy();
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  it('says a job that is not there may have closed, and leads to the open ones', async () => {
    stub({ 'GET /auth/session': signedOut, [JOBS]: ok({ ...answers[JOBS], jobs: [] }) });
    openPortal(`/northfield/jobs/${JOB}`);
    expect(await heading('Job')).toBeTruthy();
    expect(
      screen.getByText('This job is not being advertised now. It may have closed.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See the jobs open now' }).getAttribute('href')).toBe(
      '/northfield/jobs',
    );
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull();
  });
});

describe('applying', () => {
  const job = answers[`GET ${APPLY}` as never] as object;

  it('says who will not see a name, and sends the message', async () => {
    const user = userEvent.setup();
    const sent = stub({ [`POST ${APPLY}`]: ok(answers[`GET ${MINE}/${SHORTLISTING}` as never]) });
    openPortal(`/northfield/job-applications/apply/${JOB}`);

    const message = await screen.findByLabelText('Why are you applying for this job?');
    expect(screen.getByText(/shortlisting will not see your name/)).toBeTruthy();
    expect(screen.getByText('CV (optional)')).toBeTruthy();
    expect(screen.getByText(/2 people who can give you a reference/)).toBeTruthy();
    await user.type(message, 'I kept the books for a food bank.');
    await user.selectOptions(
      screen.getByLabelText('How did you hear about this job? (optional)'),
      'Our website',
    );
    await user.click(screen.getByRole('button', { name: 'Send application' }));

    await heading('Community grants officer');
    expect(sent.find(({ key }) => key === `POST ${APPLY}`)?.body).toEqual({
      message: 'I kept the books for a food bank.',
      heardId: uuid(13),
    });
  });

  it('sends answers given before, without asking for them again', async () => {
    const user = userEvent.setup();
    stub({
      [`GET ${APPLY}`]: ok({ ...job, formId: uuid(900), answered: true }),
      [`POST ${APPLY}`]: problem(409, 'This job closed yesterday.'),
    });
    openPortal(`/northfield/job-applications/apply/${JOB}`);

    await user.click(await screen.findByRole('button', { name: 'Send application' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'This job closed yesterday.',
    );
  });

  it('points someone who has applied to their application', async () => {
    stub({ [`GET ${APPLY}`]: ok({ ...job, applicationId: SHORTLISTING }) });
    openPortal(`/northfield/job-applications/apply/${JOB}`);
    expect(await screen.findByRole('link', { name: 'See your application' })).toHaveProperty(
      'pathname',
      `/northfield/job-applications/${SHORTLISTING}`,
    );
  });
});

describe('my applications', () => {
  it('says where each stands and what is waiting for them', async () => {
    stub();
    openPortal('/northfield/job-applications');
    await heading('Job applications');
    expect(await screen.findByText('We would like to interview you.')).toBeTruthy();
    expect(screen.getByText('Choose a time for your interview.')).toBeTruthy();
  });

  it('books the interview time they choose', async () => {
    const user = userEvent.setup();
    const before = answers[`GET ${MINE}/${INTERVIEWING}` as never] as { slots: { id: string }[] };
    const [slot] = before.slots;
    const choose = `POST ${MINE}/${INTERVIEWING}/interviews/${slot?.id ?? ''}`;
    const sent = stub({ [choose]: ok({ ...before, toDo: [], interview: slot }) });
    openPortal(`/northfield/job-applications/${INTERVIEWING}`);

    await user.click((await screen.findAllByRole('button', { name: /^Choose / }))[0] as Element);
    expect(await screen.findByText(/^Your interview is /)).toBeTruthy();
    expect(sent.some(({ key }) => key === choose)).toBe(true);
    expect(screen.getByRole('button', { name: 'Choose another time' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to your calendar' })).toBeTruthy();
  });

  it('asks before accepting an offer, and sends the answer with a note', async () => {
    const user = userEvent.setup();
    const application = {
      ...(answers[`GET ${MINE}/${INTERVIEWING}` as never] as object),
      kind: 'offer',
      slots: [],
      toDo: ['offer'],
      offer: {
        id: uuid(902),
        status: 'made',
        salaryMinor: 2_450_000,
        currency: 'GBP',
        salaryPer: 'year',
        startsOn: '2027-01-26',
        replyBy: '2026-12-29',
        terms: 'Subject to two references.',
        madeAt: '2026-12-19T12:00:00.000Z',
        answeredAt: null,
      },
    };
    const answer = `POST ${MINE}/${INTERVIEWING}/offer`;
    const sent = stub({
      [`GET ${MINE}/${INTERVIEWING}`]: ok(application),
      [answer]: ok({
        ...application,
        toDo: [],
        offer: { ...application.offer, status: 'accepted' },
      }),
    });
    openPortal(`/northfield/job-applications/${INTERVIEWING}`);

    await user.click(await screen.findByRole('button', { name: 'Accept the offer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Accept this offer?' });
    expect(sent.some(({ key }) => key === answer)).toBe(false);
    await user.type(within(dialog).getByLabelText('Anything to tell us (optional)'), 'Thank you.');
    await user.click(within(dialog).getByRole('button', { name: 'Accept the offer' }));

    expect(await screen.findByText('You accepted')).toBeTruthy();
    expect(sent.find(({ key }) => key === answer)?.body).toEqual({
      answer: 'accept',
      note: 'Thank you.',
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('names a referee without emailing them, and takes one out only once asked twice', async () => {
    const user = userEvent.setup();
    const referees = `${MINE}/${SHORTLISTING}/referees`;
    const before = answers[`GET ${MINE}/${SHORTLISTING}` as never] as {
      referees: { id: string }[];
    };
    const [first] = before.referees;
    const gone = `DELETE ${referees}/${first?.id ?? ''}`;
    let added = 0;
    const sent = stub({
      [`POST ${referees}`]: () => {
        added += 1;
        return added === 1
          ? problem(400, 'Check the form.', [
              { field: 'body.email', message: 'You have named this person already.' },
            ])
          : ok({
              ...before,
              toDo: [],
              referees: [...before.referees, { ...first, id: uuid(950), name: 'Ola Second' }],
            });
      },
      [gone]: ok({ ...before, referees: [] }),
    });
    openPortal(`/northfield/job-applications/${SHORTLISTING}`);

    expect(await screen.findByText(/Adding them here does not email them/)).toBeTruthy();
    expect(screen.getByText('We will tell you before we contact them.')).toBeTruthy();
    await user.type(screen.getByLabelText('Their name'), 'Ola Second');
    await user.type(screen.getByLabelText('Their email address'), 'ola@example.org');
    await user.type(screen.getByLabelText('How they know you'), 'A trustee');
    await user.click(screen.getByRole('button', { name: 'Add referee' }));
    expect(
      (
        await screen.findByRole('link', { name: 'You have named this person already.' })
      ).getAttribute('href'),
    ).toBe('#referee-email');
    await user.click(screen.getByRole('button', { name: 'Add referee' }));

    expect(await screen.findByText('We have added your referee.')).toBeTruthy();
    expect(sent.findLast(({ key }) => key === `POST ${referees}`)?.body).toEqual({
      name: 'Ola Second',
      email: 'ola@example.org',
      capacity: 'A trustee',
      askFirst: false,
    });
    // The job asked for two, so there is nobody left to name.
    expect(screen.queryByRole('button', { name: 'Add referee' })).toBeNull();

    await user.click(screen.getByRole('button', { name: /^Take out.*Bronwen Tallis/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Take out Bronwen Tallis?' });
    expect(sent.some(({ key }) => key === gone)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Take out' }));
    expect(
      await screen.findByText('Bronwen Tallis is no longer one of your referees.'),
    ).toBeTruthy();
  });

  it('leaves a referee who has been asked as they are', async () => {
    const before = answers[`GET ${MINE}/${SHORTLISTING}` as never] as { referees: object[] };
    stub({
      [`GET ${MINE}/${SHORTLISTING}`]: ok({
        ...before,
        referees: before.referees.map((referee) => ({ ...referee, asked: true })),
      }),
    });
    openPortal(`/northfield/job-applications/${SHORTLISTING}`);
    expect(await screen.findByText('We have asked them')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Take out/ })).toBeNull();
  });

  it('withdraws an application only once asked twice', async () => {
    const user = userEvent.setup();
    const withdraw = `POST ${MINE}/${SHORTLISTING}/withdraw`;
    const before = answers[`GET ${MINE}/${SHORTLISTING}` as never] as object;
    const sent = stub({
      [withdraw]: ok({ ...before, ended: true, canWithdraw: false, asksMonitoring: false }),
    });
    openPortal(`/northfield/job-applications/${SHORTLISTING}`);

    await user.click(await screen.findByRole('button', { name: /^Withdraw application/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Withdraw this application?' });
    expect(sent.some(({ key }) => key === withdraw)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw application' }));
    expect(await screen.findByText('Your application is withdrawn.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Equality monitoring questions' })).toBeNull();
  });
});
