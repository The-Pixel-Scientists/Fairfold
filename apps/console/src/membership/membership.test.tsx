// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Membership screens, over answers captured from the demo funder
// (test/fixtures/membership), which apps/api checks against the contracts.

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/membership/console.json' with { type: 'json' };
import { consoleSession, problem, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MEMBER = uuid(1);
const JOINING = uuid(3);
const EVENT = uuid(5);
const CHARGE = uuid(7);
const REVIEW = uuid(8);
const PRACTITIONER = uuid(11);
const BANK_TRANSFER = uuid(29);

const ok = (body: unknown): Reply => ({ status: 200, body });
const BASE = '/console/membership';
const answer = (key: string) => answers[key as never] as object;

type Roles = NonNullable<Parameters<typeof consoleSession>[0]>['roles'];

/** Every read the demo funder answered, with whatever a test says instead. */
function stub(
  more: Record<string, Reply | ((body: unknown) => Reply)> = {},
  roles: Roles = ['membership_manager'],
) {
  return stubApi({
    'GET /auth/session': ok(consoleSession({ modules: ['grants', 'membership'], roles })),
    ...Object.fromEntries(Object.entries(answers).map(([key, body]) => [key, ok(body)])),
    ...more,
  });
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

beforeEach(() => {
  // The day the answers were captured, so who is late and what is to come is as it was.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T16:30:00Z') });
});

describe('the overview', () => {
  it('counts what is waiting, each with a way to the list of them', async () => {
    stub();
    openConsole('/northfield/membership');
    await heading('Membership');
    const waiting = await screen.findByRole('link', { name: 'Applications to answer' });
    expect(within(waiting.closest('li') ?? waiting).getByText('5')).toBeTruthy();
    const late = screen.getByRole('link', { name: 'Time to renew has run out' });
    expect((late as HTMLAnchorElement).href).toContain('/membership/members?');
  });
});

describe('the list of members', () => {
  it('sends a name searched for in the body, and never puts it in an address', async () => {
    const user = userEvent.setup();
    const sent = stub();
    openConsole('/northfield/membership/members');

    await user.type(await screen.findByLabelText('Name or member number'), 'Coulthard');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => {
      expect(sent.at(-1)).toMatchObject({
        key: `POST ${BASE}/members/search`,
        body: { words: 'Coulthard' },
      });
    });
    expect(window.location.href).not.toContain('Coulthard');
    expect(sent.some(({ key }) => key.includes('Coulthard'))).toBe(false);
  });

  it('asks before letting several lapse, and says who was left alone', async () => {
    const user = userEvent.setup();
    const lapse = `POST ${BASE}/members/lapses`;
    const sent = stub({ [lapse]: ok({ done: 1, skipped: 1 }) });
    openConsole('/northfield/membership/members');

    const boxes = await screen.findAllByRole('checkbox', { name: /^Select / });
    await user.click(boxes.at(-1) as Element);
    await user.click(boxes.at(-2) as Element);
    await user.click(screen.getByRole('button', { name: 'Let membership lapse' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Let the membership of 2 members lapse?',
    });
    expect(sent.some(({ key }) => key === lapse)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Let it lapse' }));
    expect(
      await screen.findByText('1 member lapsed. 1 was left alone, because their term is not over.'),
    ).toBeTruthy();
    expect(
      (sent.find(({ key }) => key === lapse)?.body as { memberIds: string[] }).memberIds,
    ).toHaveLength(2);
  });
});

describe('a member', () => {
  it('leaves on the day given, with the reason', async () => {
    const user = userEvent.setup();
    const leaving = `POST ${BASE}/members/${MEMBER}/leaving`;
    const sent = stub({
      [leaving]: ok({
        ...answer(`GET ${BASE}/members/${MEMBER}`),
        status: 'left',
        standing: 'left',
        endedOn: '2026-12-22',
      }),
    });
    openConsole(`/northfield/membership/members/${MEMBER}`);

    await user.click(await screen.findByRole('button', { name: 'Record leaving' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Record that Jordan Heslop is leaving',
    });
    await user.selectOptions(within(dialog).getByLabelText('Why (optional)'), 'Cost');
    await user.click(within(dialog).getByRole('button', { name: 'Record leaving' }));
    expect(await screen.findByRole('link', { name: 'Bring them back' })).toBeTruthy();
    expect(sent.find(({ key }) => key === leaving)?.body).toEqual({
      leftOn: '2026-12-22',
      reasonId: uuid(22),
    });
  });

  it('is offered only grades they can hold', async () => {
    const user = userEvent.setup();
    stub();
    openConsole(`/northfield/membership/members/${MEMBER}`);
    await user.click(await screen.findByRole('button', { name: 'Change grade' }));
    const choices = within(await screen.findByLabelText('New grade'))
      .getAllByRole('option')
      .map(({ textContent }) => textContent);
    expect(choices).toContain('Friend');
    expect(choices).not.toContain('Practitioner');
    expect(choices).not.toContain('Organisation');
  });
});

describe('an application', () => {
  const read = `GET ${BASE}/applications/${JOINING}`;
  const decision = `POST ${BASE}/applications/${JOINING}/decision`;

  it('says what accepting asks them to pay, and sends the welcome', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [decision]: ok({
        ...answer(read),
        status: 'accepted',
        decidedAt: '2026-12-22T16:30:00.000Z',
        decidedBy: 'Callum Armstrong',
        decisionWords: 'Welcome aboard.',
      }),
    });
    openConsole(`/northfield/membership/applications/${JOINING}`);

    await user.click(await screen.findByRole('button', { name: 'Accept' }));
    const dialog = await screen.findByRole('dialog', { name: 'Accept Beatrix Coulthard?' });
    expect(within(dialog).getByText(/£60 \(Practitioner subscription\)/)).toBeTruthy();
    await user.type(
      within(dialog).getByLabelText('What they read with the answer (optional)'),
      'Welcome aboard.',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Accept' }));
    expect(await screen.findByText('Welcome aboard.')).toBeTruthy();
    expect(sent.find(({ key }) => key === decision)?.body).toEqual({
      outcome: 'accept',
      words: 'Welcome aboard.',
    });
  });

  it('is never decided by whoever asked a colleague to', async () => {
    stub(
      {
        [read]: ok({
          ...answer(read),
          status: 'asked',
          needsApproval: true,
          askedByMe: true,
          askedBy: 'Callum Armstrong',
        }),
      },
      ['membership_manager', 'tenant_admin'],
    );
    openConsole(`/northfield/membership/applications/${JOINING}`);
    expect(await screen.findByRole('button', { name: /^Take/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });
});

describe('money', () => {
  it('opens on what is still to pay, and shows everything when asked', async () => {
    const user = userEvent.setup();
    const sent = stub();
    openConsole('/northfield/membership/money');
    const stands = await screen.findByLabelText('Where it stands');
    const asked = () => sent.filter(({ key }) => key.startsWith(`POST ${BASE}/charges/search`));
    await waitFor(() => {
      expect(asked().at(-1)?.body).toMatchObject({ status: 'open' });
    });
    await user.selectOptions(stands, 'Everything');
    await waitFor(() => {
      expect(asked().at(-1)?.body).not.toHaveProperty('status');
    });
  });

  const pay = `POST ${BASE}/charges/${CHARGE}/payments`;

  it('calls a charge by its kind once its words were erased with the member', async () => {
    const at = `GET ${BASE}/charges/${CHARGE}`;
    const charge = answer(at) as { member: { party: object } };
    const member = { ...charge.member, party: { ...charge.member.party, name: null } };
    stub({ [at]: ok({ ...charge, kind: 'subscription', words: '', member }) });
    openConsole(`/northfield/membership/money/${CHARGE}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Subscription' })).toBeTruthy();
  });

  it('records part of what is owed, in pence, with how it came', async () => {
    const user = userEvent.setup();
    const charge = answer(`GET ${BASE}/charges/${CHARGE}`);
    const sent = stub({
      [pay]: { status: 201, body: { ...charge, paidMinor: 1750, owedMinor: 650 } },
    });
    openConsole(`/northfield/membership/money/${CHARGE}`);

    await user.click(await screen.findByRole('button', { name: 'Record a payment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a payment' });
    const amount = within(dialog).getByLabelText(/^Amount paid/);
    expect(amount).toHaveProperty('value', '12');
    await user.clear(amount);
    await user.type(amount, '5.50');
    await user.selectOptions(within(dialog).getByLabelText('How (optional)'), 'Bank transfer');
    await user.click(within(dialog).getByRole('button', { name: 'Record it' }));

    expect(await screen.findByText('£6.50')).toBeTruthy();
    expect(sent.find(({ key }) => key === pay)?.body).toEqual({
      amountMinor: 550,
      paidOn: '2026-12-22',
      methodId: BANK_TRANSFER,
      reference: '',
    });
  });

  it('offers a refund to take back before the payment it gave back', async () => {
    const at = `GET ${BASE}/charges/${CHARGE}`;
    const entry = {
      paidOn: '2026-12-01',
      method: null,
      reference: '',
      recordedAt: '2026-12-01T10:00:00.000Z',
      recordedBy: 'Ada Marlowe',
      takenBack: false,
    };
    const payments = [
      { ...entry, id: uuid(701), kind: 'payment', amountMinor: 1200 },
      { ...entry, id: uuid(702), kind: 'refund', amountMinor: -1200 },
    ];
    stub({ [at]: ok({ ...answer(at), paidMinor: 0, payments }) });
    openConsole(`/northfield/membership/money/${CHARGE}`);

    expect(await screen.findByRole('button', { name: /^Take back\s*refund/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Take back\s*payment/ })).toBeNull();
    expect(screen.getByText('Take back the refund first')).toBeTruthy();
  });

  it('puts a refused amount beside its box and keeps the dialog open', async () => {
    const user = userEvent.setup();
    stub({
      [pay]: problem(400, 'Check the amount.', [
        { field: 'body.amountMinor', message: 'That is more than they owe.' },
      ]),
    });
    openConsole(`/northfield/membership/money/${CHARGE}`);
    await user.click(await screen.findByRole('button', { name: 'Record a payment' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Record it' }));
    await waitFor(() => {
      expect(
        within(dialog)
          .getByLabelText(/^Amount paid/)
          .getAttribute('aria-invalid'),
      ).toBe('true');
    });
    expect(within(dialog).getAllByText('That is more than they owe.').length).toBeGreaterThan(0);
  });

  it('can be read, and not changed, by someone who only looks', async () => {
    const session = consoleSession({ modules: ['grants', 'membership'] });
    stub({ 'GET /auth/session': ok({ ...session, permissions: ['membership.records.read'] }) });
    openConsole(`/northfield/membership/money/${CHARGE}`);
    await heading('Friend subscription');
    expect(screen.queryByRole('button', { name: 'Record a payment' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Write off' })).toBeNull();
  });
});

describe('an event', () => {
  it('opens once a change is saved, without asking about changes that are safe', async () => {
    const user = userEvent.setup();
    const event = answer(`GET ${BASE}/events/${EVENT}`) as { title: string };
    stub({ [`PUT ${BASE}/events/${EVENT}`]: ok(event) });
    openConsole(`/northfield/membership/events/${EVENT}/edit`);

    await user.type(await screen.findByLabelText('Title'), ' for all');
    await user.click(screen.getByRole('button', { name: 'Save event' }));
    expect(await heading(event.title)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a review of development records', () => {
  it('leaves the decision to a person, and only excuses someone who sent nothing', async () => {
    const user = userEvent.setup();
    const decide = `POST ${BASE}/reviews/${REVIEW}/members/${uuid(9)}`;
    const sent = stub({ [decide]: ok(answer(`GET ${BASE}/reviews/${REVIEW}`)) });
    openConsole(`/northfield/membership/reviews/${REVIEW}`);

    await user.click(await screen.findByRole('button', { name: /^Decide.*Aisha Doyle/ }));
    let dialog = await screen.findByRole('dialog', { name: 'Decide: Aisha Doyle' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect((await within(dialog).findAllByText('Choose what you decided.')).length).toBeGreaterThan(
      0,
    );
    expect(sent.some(({ key }) => key === decide)).toBe(false);
    await user.selectOptions(within(dialog).getByLabelText('What you decided'), 'met');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key === decide)?.body).toMatchObject({ outcome: 'met' });

    await user.click(screen.getByRole('button', { name: /^Decide.*Jordan Heslop/ }));
    dialog = await screen.findByRole('dialog', { name: 'Decide: Jordan Heslop' });
    const offered = within(
      within(dialog).getByLabelText('What you decided'),
    ).getAllByRole<HTMLOptionElement>('option');
    expect(offered.map(({ value }) => value).filter((value) => value !== '')).toEqual(['excused']);
  });
});

describe('settings', () => {
  it('sends a new price in pence with the rest of the grade as it was', async () => {
    const user = userEvent.setup();
    const save = `PUT ${BASE}/settings`;
    const sent = stub({ [save]: ok(answer(`GET ${BASE}/settings`)) });
    openConsole('/northfield/membership/settings');

    await user.click(await screen.findByRole('button', { name: 'Change Practitioner' }));
    const price = screen.getByLabelText(/^Price of a term/);
    await user.clear(price);
    await user.type(price, '72');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => {
      expect(sent.some(({ key }) => key === save)).toBe(true);
    });
    const { grades } = sent.find(({ key }) => key === save)?.body as {
      grades: { id: string; priceMinor: number; joiningMinor: number }[];
    };
    expect(grades.find(({ id }) => id === PRACTITIONER)).toMatchObject({
      priceMinor: 7200,
      joiningMinor: 1500,
    });
  });
});
