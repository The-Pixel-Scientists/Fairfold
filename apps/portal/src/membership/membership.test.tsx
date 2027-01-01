// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Membership on the portal, over answers captured from the demo funder
// (test/fixtures/membership), which apps/api checks against the contracts.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/membership/portal.json' with { type: 'json' };
import { applicantSession, problem, signedOut, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MINE = uuid(1);
const EVENING = uuid(44);
const FRIEND = uuid(10);
const DEN = uuid(142);
const OWN = '/portal/membership';

const all = answers[`GET ${OWN}`];
const [me, den] = all.memberships;
const year = answers[`GET ${OWN}/development`];

/** Every read the demo funder answered, for someone signed in, with whatever a test says instead. */
const stub = (more: Record<string, Reply | ((body: unknown) => Reply)> = {}) =>
  stubApi({
    'GET /auth/session': ok(applicantSession({ modules: ['grants', 'membership'] })),
    ...Object.fromEntries(Object.entries(answers).map(([key, body]) => [key, ok(body)])),
    ...more,
  });

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T16:30:00Z') });
});

describe('before signing in', () => {
  it('shows the grades and prices, and signs in on the way to join', async () => {
    stub({ 'GET /auth/session': signedOut });
    openPortal('/northfield/membership');
    await heading('Membership');
    expect(screen.getByText('£60 a year, and £15 to join')).toBeTruthy();
    const [join] = screen.getAllByRole('link', { name: /^Join/ });
    expect(decodeURIComponent((join as HTMLAnchorElement).href)).toContain(
      `/my-membership/join/${FRIEND}`,
    );
  });

  it('searches the directory in the body, never in an address', async () => {
    const user = userEvent.setup();
    const sent = stub({ 'GET /auth/session': signedOut });
    openPortal('/northfield/membership/directory');
    await user.type(await screen.findByLabelText('Find a member'), 'Abena');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(sent.at(-1)).toMatchObject({
        key: 'POST /public/tenants/northfield/membership/directory',
        body: { words: 'Abena' },
      });
    });
    expect(window.location.href).not.toContain('Abena');
  });
});

describe('a certificate', () => {
  it('is there for each membership that can have one', async () => {
    stub({
      [`GET ${OWN}`]: ok({
        ...all,
        memberships: [me, { ...den, certificate: false }],
      }),
    });
    openPortal('/northfield/my-membership');
    await heading('Your membership');
    const links = await screen.findAllByRole('link', { name: /^Download your certificate/ });
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      `/api${OWN}/${MINE}/certificate`,
    ]);
  });
});

describe('joining', () => {
  const apply = `POST ${OWN}/applications`;

  it('asks who it is for, and sends an organisation as itself', async () => {
    const user = userEvent.setup();
    const joining = answers[`GET ${OWN}/joining`];
    const organisation = joining.grades.find(({ who }) => who === 'organisation');
    const id = organisation?.id ?? '';
    const sent = stub({
      [`GET ${OWN}/joining`]: ok({
        ...joining,
        parties: joining.parties.map((party) =>
          party.organisationId === DEN ? { ...party, state: 'free', gradeId: null } : party,
        ),
      }),
      [`GET ${OWN}/grades/${id}`]: ok({ grade: organisation, formId: null, answered: false }),
      [apply]: ok(all),
    });
    openPortal(`/northfield/my-membership/join/${id}`);
    await heading('Join: Organisation');
    await user.type(
      screen.getByLabelText('Anything you would like us to know? (optional)'),
      'We run three rooms and a kitchen.',
    );
    await user.click(screen.getByRole('button', { name: 'Send application' }));
    await heading('Your membership');
    expect(sent.find(({ key }) => key === apply)?.body).toEqual({
      gradeId: id,
      organisationId: DEN,
      message: 'We run three rooms and a kitchen.',
    });
  });

  it('tells a member that it asks to change grade', async () => {
    stub();
    openPortal(`/northfield/my-membership/join/${FRIEND}`);
    await heading('Change grade: Friend');
    expect(
      screen.getByText('Your membership carries on as it is until we have answered.'),
    ).toBeTruthy();
  });
});

describe('my membership', () => {
  it('says what is owed and how to pay it, with the number to quote', async () => {
    stub();
    openPortal('/northfield/my-membership');
    await heading('Your membership');
    expect(await screen.findByText(/^Give your member number, H1001/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check your record and send it' })).toBeTruthy();
  });

  it('renews after asking, and says there is something to pay', async () => {
    const user = userEvent.setup();
    const due = { ...me, endsOn: '2027-01-04', renewal: { priceMinor: 6000 } };
    const renew = `POST ${OWN}/${MINE}/renewal`;
    const sent = stub({
      [`GET ${OWN}`]: ok({ ...all, memberships: [due] }),
      [renew]: ok({ ...all, memberships: [me] }),
    });
    openPortal('/northfield/my-membership');
    await user.click(await screen.findByRole('button', { name: /^Renew/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Renew Practitioner?' });
    expect(sent.some(({ key }) => key === renew)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Renew' }));
    expect(await screen.findByText('You have renewed. There is £60 to pay.')).toBeTruthy();
  });

  it('says what is paid ahead and booked before it ends', async () => {
    const user = userEvent.setup();
    const paid = { words: 'Practitioner subscription', coversFrom: '2027-05-01', paidMinor: 6000 };
    const places = [{ title: 'Spring workshop', startsOn: '2027-03-03', person: null }];
    stub({
      [`GET ${OWN}`]: ok({ ...all, memberships: [{ ...me, leaving: { paid: [paid], places } }] }),
    });
    openPortal('/northfield/my-membership');
    await user.click(await screen.findByRole('button', { name: /^Leave/ }));
    const dialog = within(await screen.findByRole('dialog', { name: 'End this membership?' }));
    expect(dialog.getByText(/^You have paid £60 for Practitioner subscription/)).toBeTruthy();
    expect(dialog.getByText('Spring workshop, 3 March 2027')).toBeTruthy();
  });

  it('leaves for an organisation without touching the person’s own', async () => {
    const user = userEvent.setup();
    const leave = `POST ${OWN}/${den?.id ?? ''}/leaving`;
    const sent = stub({ [leave]: ok({ ...all, memberships: [me] }) });
    openPortal('/northfield/my-membership');
    await user.click(await screen.findByRole('button', { name: 'Leave Brantmoor Digital Den' }));
    const dialog = await screen.findByRole('dialog', { name: 'End this membership?' });
    await user.click(within(dialog).getByRole('button', { name: 'End membership' }));
    expect(await screen.findByText('You have left Brantmoor Digital Den.')).toBeTruthy();
    expect(sent.find(({ key }) => key === leave)?.body).toEqual({ reasonId: null });
    expect(screen.queryByRole('button', { name: 'Leave Brantmoor Digital Den' })).toBeNull();
  });
});

describe('the directory entry', () => {
  it('stays with other members when the directory is opened, until they agree to more', async () => {
    const user = userEvent.setup();
    const save = `PUT ${OWN}/${MINE}/directory`;
    const mine = { ...me, directory: { ...me?.directory, forAnyone: false } };
    const sent = stub({
      [`GET ${OWN}`]: ok({ ...all, memberships: [mine] }),
      [save]: ok(all),
    });
    openPortal('/northfield/my-membership');
    expect(
      await screen.findByText(/^Other members can find you in the directory\. Anyone can now look/),
    ).toBeTruthy();
    await user.click(screen.getByRole('link', { name: /^Change what it says/ }));
    await heading('What the directory says');
    expect(await screen.findByText(/^Anyone, whether or not they are a member/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Your membership');
    expect(sent.find(({ key }) => key === save)?.body).toMatchObject({ forAnyone: true });
  });

  it('is kept and shown to nobody when they say no', async () => {
    const user = userEvent.setup();
    const save = `PUT ${OWN}/${MINE}/directory`;
    const sent = stub({ [save]: ok(all) });
    openPortal(`/northfield/my-membership/directory/${MINE}`);
    await heading('What the directory says');
    await user.click(await screen.findByRole('radio', { name: 'No' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await heading('Your membership');
    const entry = { ...me?.directory, updatedAt: undefined, shown: false };
    expect(sent.find(({ key }) => key === save)?.body).toEqual(entry);
  });
});

describe('events', () => {
  it('asks which membership a place is for when there is more than one', async () => {
    const user = userEvent.setup();
    const book = `POST ${OWN}/events/${EVENING}/place`;
    const sent = stub({ [book]: ok(answers[`GET ${OWN}/events`]) });
    openPortal('/northfield/my-membership/events');
    await user.click(await screen.findByRole('button', { name: /^Book a place/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: /^Brantmoor Digital Den/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Book my place' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === book)?.body).toEqual({ memberId: den?.id });
    });
  });

  it('says why a place could not be booked', async () => {
    const user = userEvent.setup();
    stub({ [`POST ${OWN}/events/${EVENING}/place`]: problem(409, 'The last place has gone.') });
    openPortal('/northfield/my-membership/events');
    await user.click(await screen.findByRole('button', { name: /^Book a place/ }));
    await user.click(await screen.findByRole('button', { name: 'Book my place' }));
    expect(await screen.findByText(/The last place has gone\./)).toBeTruthy();
  });
});

describe('professional development', () => {
  it('says when the plan was changed somewhere else, keeps the words, and saves them on a second press', async () => {
    const user = userEvent.setup();
    const save = `PUT ${OWN}/development/plan?year=${year.year.startsOn.slice(0, 4)}`;
    let tries = 0;
    stub({
      [save]: () => {
        tries += 1;
        return tries === 1
          ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } }
          : ok(year);
      },
    });
    openPortal('/northfield/my-membership/development');
    await user.click(await screen.findByRole('button', { name: 'Change your plan' }));
    const aims = screen.getByLabelText('What do you want to get better at this year?');
    await user.clear(aims);
    await user.type(aims, 'Listening.');
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect((aims as HTMLTextAreaElement).value).toBe('Listening.');
    await user.click(screen.getByRole('button', { name: 'Save plan' }));
    expect(await screen.findByText('Your plan is saved.')).toBeTruthy();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader)),
    ).toEqual([year.year.plan.updatedAt, null]);
  });

  const log = `POST ${OWN}/development/activities`;

  it('asks for the kind and a number before sending, then logs it', async () => {
    const user = userEvent.setup();
    const sent = stub({ [log]: ok(year) });
    openPortal('/northfield/my-membership/development');
    await user.click(await screen.findByRole('button', { name: 'Log something you did' }));
    await user.type(screen.getByLabelText('What did you do?'), 'Chaired a meeting');
    await user.click(screen.getByRole('button', { name: 'Log it' }));
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getAllByRole('link')).toHaveLength(2);
    expect(sent.some(({ key }) => key === log)).toBe(false);

    await user.selectOptions(screen.getByLabelText('What kind was it?'), 'Volunteering');
    await user.type(screen.getByLabelText('How many hours?'), '1.5');
    await user.click(screen.getByRole('button', { name: 'Log it' }));
    expect(await screen.findByText(/^Chaired a meeting is logged\./)).toBeTruthy();
    expect(sent.find(({ key }) => key === log)?.body).toEqual({
      doneOn: '2026-12-22',
      kindId: uuid(42),
      title: 'Chaired a meeting',
      amount: 1.5,
      learned: '',
      goalId: null,
      bookingId: null,
    });
  });

  it('sends the year picked for review, which then cannot be changed', async () => {
    const user = userEvent.setup();
    const { review } = all;
    const send = `POST ${OWN}/development/reviews/${review.id}`;
    stub({
      [`GET ${OWN}/development?year=2025`]: ok({
        ...year,
        year: { ...year.year, startsOn: '2025-04-01', endsOn: '2026-03-31' },
      }),
      [send]: ok({ ...all, review: { ...review, status: 'sent' } }),
    });
    openPortal('/northfield/my-membership/development?year=2025');
    await user.click(await screen.findByRole('button', { name: /^Send my record/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Send your record?' });
    await user.click(within(dialog).getByRole('button', { name: 'Send my record' }));
    expect(await screen.findByText('Your record is sent.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log something you did' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });
});
