// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Volunteering on the portal, over answers captured from the demo funder
// (test/fixtures/volunteers), which apps/api checks against the contracts.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/volunteers/portal.json' with { type: 'json' };
import { applicantSession, problem, signedOut, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { ok } from '../testing/party.ts';
import { openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ROLE = uuid(1);
const PUBLIC_ROLE = `GET /public/tenants/northfield/volunteering/${ROLE}`;
const APPLICATION = `/portal/volunteering/roles/${ROLE}/application`;
const mine = answers['GET /portal/volunteering'];

/** Every read the demo funder answered, for someone signed in, with whatever a test says instead. */
const stub = (more: Record<string, Reply | ((body: unknown) => Reply)> = {}) =>
  stubApi({
    'GET /auth/session': ok(applicantSession({ modules: ['grants', 'volunteers'] })),
    ...Object.fromEntries(Object.entries(answers).map(([key, body]) => [key, ok(body)])),
    ...more,
  });

const heading = (name: string, level = 1) => screen.findByRole('heading', { level, name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T11:30:00Z') });
});

describe('open roles', () => {
  it('can be read by anyone, who signs in to apply and comes back to it', async () => {
    const user = userEvent.setup();
    stub({ 'GET /auth/session': signedOut });
    openPortal('/northfield/volunteer');

    await user.click(await screen.findByRole('link', { name: /Digital buddy/ }));
    await heading('Digital buddy');
    const signIn = screen.getByRole('link', { name: 'Sign in to apply' });
    expect(decodeURIComponent((signIn as HTMLAnchorElement).search)).toContain(
      `/volunteering/apply/${ROLE}`,
    );
  });

  it('finds a role whichever apostrophe or accent its words were written with (#725)', async () => {
    const user = userEvent.setup();
    const listed = answers['GET /public/tenants/northfield/volunteering'];
    const [first] = listed.roles;
    if (first === undefined) throw new Error('The fixture has no roles.');
    const roles = Array.from({ length: 9 }, (_, n) => ({
      ...first,
      id: uuid(200 + n),
      title: n === 0 ? 'Women’s café helper' : `Helper ${String(n)}`,
    }));
    stub({
      'GET /auth/session': signedOut,
      'GET /public/tenants/northfield/volunteering': ok({ ...listed, roles }),
    });
    openPortal('/northfield/volunteer');

    await user.type(await screen.findByRole('searchbox', { name: /Find a role/ }), "women's cafe");
    expect(await screen.findByText('1 of 9 roles')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Women’s café helper/ })).toBeTruthy();
  });

  it('says so when nothing is open, and not that the page is missing', async () => {
    stub({
      'GET /auth/session': signedOut,
      'GET /public/tenants/northfield/volunteering': problem(404, 'Not found.'),
    });
    openPortal('/northfield/volunteer');
    expect(await screen.findByText('No volunteer roles are open now')).toBeTruthy();
    expect(screen.queryByText('Page not found')).toBeNull();
  });

  it('says a role that is not there may have closed, and leads to the open ones', async () => {
    stub({ 'GET /auth/session': signedOut, [PUBLIC_ROLE]: problem(404, 'Not found.') });
    openPortal(`/northfield/volunteer/${ROLE}`);
    expect(await heading('Volunteering role')).toBeTruthy();
    expect(
      screen.getByText('This volunteering role is not open now. It may have closed.'),
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'See the volunteer roles open now' }).getAttribute('href'),
    ).toBe('/northfield/volunteer');
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull();
  });
});

describe('applying', () => {
  const role = answers[`GET ${APPLICATION}` as never] as object;

  it('takes a message where the role has no form', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [`GET ${APPLICATION}`]: ok({ ...role, formId: null }),
      [`POST ${APPLICATION}`]: ok(mine),
    });
    openPortal(`/northfield/volunteering/apply/${ROLE}`);

    await user.type(await screen.findByLabelText(/Why would you like to help/), 'I am free.');
    await user.click(screen.getByRole('button', { name: 'Send application' }));
    expect(await screen.findByText(/Your application is sent/)).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${APPLICATION}`)?.body).toEqual({
      message: 'I am free.',
    });
  });

  it('sends answers given before, without asking for them again', async () => {
    const user = userEvent.setup();
    stub({
      [`GET ${APPLICATION}`]: ok({ ...role, answered: true }),
      [`POST ${APPLICATION}`]: problem(409, 'This role closed yesterday.'),
    });
    openPortal(`/northfield/volunteering/apply/${ROLE}`);

    await user.click(await screen.findByRole('button', { name: 'Send application' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'This role closed yesterday.',
    );
  });

  it('says so to someone who has already applied', async () => {
    stub({ [`GET ${APPLICATION}`]: ok({ ...role, already: true }) });
    openPortal(`/northfield/volunteering/apply/${ROLE}`);
    expect(await screen.findByRole('link', { name: 'See where you stand' })).toBeTruthy();
  });
});

describe('my volunteering', () => {
  const order = () =>
    screen.getAllByRole('heading', { level: 2 }).map(({ textContent }) => textContent);

  it('starts with the next shifts once everything asked for is in', async () => {
    stub();
    openPortal('/northfield/volunteering');
    await heading('Volunteering');
    expect((await waitFor(order))[0]).toBe('Your next shifts');
  });

  it('starts with what is still needed when something is', async () => {
    const [first, ...others] = mine.asked;
    stub({
      'GET /portal/volunteering': ok({
        ...mine,
        asked: [...others, { ...first, good: 1, met: false }],
      }),
    });
    openPortal('/northfield/volunteering');
    await screen.findByText('Still needed');
    expect(order()[0]).toBe('What your roles ask for');
    expect(screen.getByText('We have 1 of 2.')).toBeTruthy();
  });
});

describe('shifts', () => {
  const list = answers['GET /portal/volunteering/shifts'];
  const open = list.shifts.filter((shift) => !shift.mine);
  const target = open[0];
  if (target === undefined) throw new Error('The fixture has no shift to take.');
  const take = `POST /portal/volunteering/shifts/${target.id}/place`;

  it('takes a place at once when nothing overlaps', async () => {
    const user = userEvent.setup();
    const sent = stub({ [take]: ok(list) });
    openPortal('/northfield/volunteering/shifts');
    await user.click(
      (await screen.findAllByRole('button', { name: /^Take a place/ }))[0] as Element,
    );
    expect(await screen.findByText(/^You have a place on/)).toBeTruthy();
    expect(sent.find(({ key }) => key === take)?.body).toEqual({ goAhead: false });
  });

  it('asks first when it overlaps another of theirs', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [take]: ok(list),
      'GET /portal/volunteering/shifts': ok({ ...list, shifts: [{ ...target, clash: true }] }),
    });
    openPortal('/northfield/volunteering/shifts');
    await user.click(await screen.findByRole('button', { name: /^Take a place/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Take both shifts?' });
    expect(sent.some(({ key }) => key === take)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: /^Take a place/ }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === take)?.body).toEqual({ goAhead: true });
    });
  });
});

describe('shifts in a calendar', () => {
  const list = answers['GET /portal/volunteering/shifts'];
  const own = list.shifts.find((shift) => shift.mine);
  if (own === undefined) throw new Error('The fixture has no shift of theirs.');
  const page = '/northfield/volunteering/shifts';

  it('offers each shift they have, and all of them together', async () => {
    const second = { ...own, id: uuid(901), startsAt: '2027-02-02T14:00:00.000Z' };
    stub({
      'GET /portal/volunteering/shifts': ok({
        ...list,
        shifts: [{ ...own, cancelled: false }, second],
      }),
    });
    openPortal(page);
    expect(await screen.findAllByRole('button', { name: /^Add to your calendar: / })).toHaveLength(
      2,
    );
    expect(
      screen.getByRole('button', { name: 'Add all your shifts to your calendar' }),
    ).toBeTruthy();
  });

  it('does not offer a cancelled shift, or one they have no place on', async () => {
    stub({
      'GET /portal/volunteering/shifts': ok({
        ...list,
        shifts: [{ ...own, cancelled: true }, ...list.shifts.filter((shift) => !shift.mine)],
      }),
    });
    openPortal(page);
    expect(await screen.findByText('Cancelled')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /calendar/ })).toBeNull();
  });
});

describe('hours', () => {
  const hours = answers['GET /portal/volunteering/hours'];

  it('logs hours and minutes as one length of time', async () => {
    const user = userEvent.setup();
    const sent = stub({ 'POST /portal/volunteering/hours': ok(hours) });
    openPortal('/northfield/volunteering/hours');

    await user.click(await screen.findByRole('button', { name: 'Log hours' }));
    expect(await screen.findByRole('alert', { name: 'There is a problem' })).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);

    await user.selectOptions(screen.getByLabelText('Role'), 'Digital buddy');
    await user.type(screen.getByLabelText('Hours'), '1');
    await user.type(screen.getByLabelText('Minutes'), '30');
    await user.click(screen.getByRole('button', { name: 'Log hours' }));
    expect(await screen.findByText(/^1 hour 30 minutes on 22 December 2026 saved/)).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({
      roleId: ROLE,
      workedOn: '2026-12-22',
      minutes: 90,
      note: '',
    });
  });

  it('keeps a change when somebody else has changed the hours, and saves it on a second press', async () => {
    const user = userEvent.setup();
    const entry = hours.entries.find(({ status }) => status !== 'confirmed');
    if (entry === undefined) throw new Error('The fixture has no open hours.');
    const change = `PUT /portal/volunteering/hours/${entry.id}`;
    let tries = 0;
    stub({
      [change]: () => {
        tries += 1;
        return tries === 1
          ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } }
          : ok(hours);
      },
    });
    openPortal('/northfield/volunteering/hours');
    const [first] = await screen.findAllByRole('button', { name: /^Change / });
    if (first === undefined) throw new Error('No hours to change.');
    await user.click(first);
    const typed = await screen.findByLabelText('Hours');
    await user.clear(typed);
    await user.type(typed, '3');
    await user.click(screen.getByRole('button', { name: 'Save and send again' }));
    expect(await screen.findByText(staleProblem.detail)).toBeTruthy();
    expect(typed).toHaveProperty('value', '3');
    await user.click(screen.getByRole('button', { name: 'Save and send again' }));
    expect(await screen.findByText(/saved/)).toBeTruthy();
    expect(
      vi
        .mocked(fetch)
        .mock.calls.filter(([, init]) => init?.method === 'PUT')
        .map(([, init]) => new Headers(init?.headers).get(openedAtHeader)),
    ).toEqual([entry.updatedAt, null]);
  });

  it('offers changes only to hours that are not confirmed', async () => {
    stub();
    openPortal('/northfield/volunteering/hours');
    const open = hours.entries.filter(({ status }) => status !== 'confirmed');
    expect(await screen.findAllByRole('button', { name: /^Change / })).toHaveLength(open.length);
    expect(screen.getByText('Ten hours looks like a slip. Was it one hour?')).toBeTruthy();
  });
});

describe('expenses', () => {
  const claims = answers['GET /portal/volunteering/claims'];

  it('sends miles for the server to price, and shows what they come to', async () => {
    const user = userEvent.setup();
    const sent = stub({ 'POST /portal/volunteering/claims': ok(claims) });
    openPortal('/northfield/volunteering/expenses');

    await user.click(await screen.findByRole('button', { name: 'Make a claim' }));
    await user.selectOptions(
      await screen.findByLabelText('What it was for'),
      'Mileage (£0.45 a mile)',
    );
    await user.type(screen.getByLabelText(/^How many/), '12');
    expect(screen.getByText('Total: £5.40')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send claim' }));
    expect(await screen.findByText(/^Your claim is sent/)).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({
      note: '',
      items: [
        {
          kindId: claims.kinds[0]?.id,
          spentOn: '2026-12-22',
          detail: '',
          quantity: 12,
          amountMinor: null,
        },
      ],
    });
  });

  const [aClaim] = claims.claims;
  const receipt = {
    id: uuid(901),
    name: 'car-park.jpg',
    type: 'image/jpeg',
    bytes: 240_000,
    uploadedAt: '2026-12-21T10:00:00.000Z',
  };
  const REMOVE = `DELETE /portal/volunteering/claims/${aClaim?.id ?? ''}/receipts/${receipt.id}`;
  const withReceipt = (status: string) =>
    ok({ ...claims, claims: [{ ...aClaim, status, paidOn: null, receipts: [receipt] }] });

  it('keeps receipts with a claim, to add to and take out until it is checked', async () => {
    const user = userEvent.setup();
    const sent = stub({
      'GET /portal/volunteering/claims': withReceipt('claimed'),
      [REMOVE]: { status: 204, body: undefined },
    });
    openPortal('/northfield/volunteering/expenses');

    const link = await screen.findByRole('link', { name: /car-park\.jpg/ });
    expect(link.getAttribute('href')).toBe(
      `/api/portal/volunteering/claims/${aClaim?.id ?? ''}/receipts/${receipt.id}`,
    );
    expect(document.querySelector('input[type=file]')).not.toBeNull();
    await user.click(screen.getByRole('button', { name: /^Remove/ }));
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: /car-park\.jpg/ })).toBeNull();
    });
    expect(sent.some(({ key }) => key === REMOVE)).toBe(true);
  });

  it('only shows the receipts once the claim is being approved', async () => {
    stub({ 'GET /portal/volunteering/claims': withReceipt('asked') });
    openPortal('/northfield/volunteering/expenses');
    expect(await screen.findByRole('link', { name: /car-park\.jpg/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(document.querySelector('input[type=file]')).toBeNull();
  });
});
