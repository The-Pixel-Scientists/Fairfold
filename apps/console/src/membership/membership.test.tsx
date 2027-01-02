// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Membership screens, over answers captured from the demo funder
// (test/fixtures/membership), which apps/api checks against the contracts.

import { staleProblem } from '@pixel-scientists/domain/api';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import answers from '../../../../test/fixtures/membership/console.json' with { type: 'json' };
import { openedAts } from '../platform/settings/testing.ts';
import { consoleSession, problem, stale, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MEMBER = uuid(1);
const JOINING = uuid(3);
const EVENT = uuid(5);
const PAST_EVENT = uuid(6);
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
  it('leads from a review only to the pages its reader may open (#1193)', async () => {
    const member = consoleSession({ modules: ['grants', 'membership'] });
    stub({
      'GET /auth/session': ok({ ...member, permissions: ['membership.development.read'] }),
    });
    openConsole('/northfield/membership/reviews');
    await heading('Reviews of professional development');
    expect(screen.queryByRole('link', { name: 'What members logged' })).toBeNull();
  });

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

describe('bringing in the members there are already', () => {
  const CHECK = `POST ${BASE}/member-imports/check`;
  const BRING = `POST ${BASE}/member-imports`;
  const FILE = [
    'Member name,E-mail,Membership type,Joined,Expires',
    'Ada Morgan,ada@example.org,Practitioner,01/05/2019,31/03/2027',
    'Noor Haddad,noor@example.org,Standard,2020-02-01,2027-01-31',
    'Sam Okoro,,practitioner,2021-06-01,31/05/2027',
    'Lee Park,lee@example.org,Practitioner,2021-06-01,',
    'Ivy Chen,ivy@example.org,Practitioner,2018-01-01,2027-01-31',
  ].join('\n');
  const none = { party: null, by: 'none', held: null, numberTaken: false };
  const found = {
    rows: [
      { ...none, party: { id: uuid(901), name: 'Ada Morgan' }, by: 'email' },
      none,
      { ...none, party: { id: uuid(902), name: 'Sam Okoro' }, by: 'name' },
      { ...none, party: { id: uuid(903), name: 'Ivy Chen' }, by: 'email', held: 'member' },
    ],
  };
  const add = async (user: ReturnType<typeof userEvent.setup>) => {
    openConsole('/northfield/membership/members/import');
    await user.upload(
      await screen.findByLabelText('CSV file'),
      new File([FILE], 'members.csv', { type: 'text/csv' }),
    );
    await screen.findByText('Which column holds what?');
  };

  it('reads a file, asks what its words for grades mean, and adds those a person keeps', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [CHECK]: ok(found),
      [BRING]: { ...ok({ done: 3, skipped: 0 }), status: 201 },
    });
    await add(user);

    // A word that is a grade's own name is matched, and the other one is asked about.
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(await screen.findAllByText('Choose the grade it means.')).not.toHaveLength(0);
    await user.selectOptions(screen.getByLabelText(/“Standard” means/), 'Friend');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));

    const summary = await screen.findByText('3 members to add');
    // The button that checked the file has gone, so the keyboard goes to what was found.
    expect(document.activeElement?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement?.contains(summary)).toBe(true);
    expect(sent.find(({ key }) => key === CHECK)?.body).toEqual({
      kind: 'person',
      rows: [
        { name: 'Ada Morgan', email: 'ada@example.org', number: null },
        { name: 'Noor Haddad', email: 'noor@example.org', number: null },
        { name: 'Sam Okoro', email: '', number: null },
        { name: 'Ivy Chen', email: 'ivy@example.org', number: null },
      ],
    });
    expect(
      screen.getByText('Row 5: It has no last day, and Practitioner is not for life.'),
    ).toBeTruthy();
    expect(screen.getByText('A member already')).toBeTruthy();
    // The address in her row is somebody's already, so she cannot be added beside them.
    const choices = (line: string) =>
      within(screen.getByLabelText(`Row ${line}, add as`))
        .getAllByRole('option')
        .map(({ textContent }) => textContent);
    expect(choices('2')).toEqual(['Ada Morgan', 'Leave this row out']);
    expect(choices('4')).toEqual(['Sam Okoro', 'Add Sam Okoro to CRM', 'Leave this row out']);
    expect(screen.getByText(/1 person will be added to CRM.*1 row matched by name/)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Row 4, add as'), 'Leave this row out');
    await user.click(screen.getByRole('button', { name: 'Add 2 members' }));
    expect(await screen.findByText('3 members added from members.csv')).toBeTruthy();
    expect(sent.find(({ key }) => key === BRING)?.body).toEqual({
      kind: 'person',
      rows: [
        {
          partyId: uuid(901),
          newPerson: null,
          gradeId: PRACTITIONER,
          number: null,
          joinedOn: '2019-05-01',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
        },
        {
          partyId: null,
          newPerson: { firstName: 'Noor', lastName: 'Haddad', email: 'noor@example.org' },
          gradeId: uuid(10),
          number: null,
          joinedOn: '2020-02-01',
          startsOn: '2026-02-01',
          endsOn: '2027-01-31',
        },
      ],
    });
  });

  it('adds someone with no email address, unless others have their name, and sends a lost request again', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [CHECK]: ok({ rows: [{ ...none, by: 'several' }, none, none, found.rows[3]] }),
      [BRING]: problem(503, 'Try again.'),
    });
    openConsole('/northfield/membership/members/import');
    await user.upload(
      await screen.findByLabelText('CSV file'),
      new File([FILE.replace('ada@example.org', '')], 'members.csv', { type: 'text/csv' }),
    );
    await screen.findByText('Which column holds what?');
    await user.selectOptions(screen.getByLabelText(/“Standard” means/), 'Friend');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));

    expect(await screen.findByText('2 members to add')).toBeTruthy();
    expect(screen.getByText('More than one person has this name')).toBeTruthy();
    expect(screen.getByText(/Has no email address, so is not emailed$/)).toBeTruthy();

    const keys = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => (url as string).endsWith('/member-imports'))
        .map(([, init]) => new Headers(init?.headers).get('idempotency-key'));
    await user.click(screen.getByRole('button', { name: 'Add 2 members' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Add 2 members' }));
    await waitFor(() => {
      expect(sent.filter(({ key }) => key === BRING).length).toBeGreaterThan(1);
    });
    expect(new Set(keys()).size).toBe(1);
    await waitFor(() => {
      const button = screen.getByRole('button', { name: 'Add 2 members' });
      expect(button.getAttribute('aria-disabled')).toBeNull();
    });
    await user.selectOptions(screen.getByLabelText('Row 2, add as'), 'new');
    await user.click(screen.getByRole('button', { name: 'Add 3 members' }));
    await waitFor(() => {
      expect(new Set(keys()).size).toBe(2);
    });
  });

  it('leaves out people CRM does not have, for someone who cannot add them there', async () => {
    const user = userEvent.setup();
    stub({
      [`GET ${BASE}/choices`]: ok({ ...answer(`GET ${BASE}/choices`), mayAddPeople: false }),
      [CHECK]: ok(found),
    });
    await add(user);
    await user.selectOptions(screen.getByLabelText(/“Standard” means/), 'Friend');
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(await screen.findByText('2 members to add')).toBeTruthy();
    expect(screen.getByText('Not in CRM')).toBeTruthy();
    expect(
      screen.getByText(/1 person is not in CRM, and you cannot add people there/),
    ).toBeTruthy();
    expect(screen.queryByLabelText('Row 3, add as')).toBeNull();
  });

  it('asks for the columns and the grade a file of organisations leaves out', async () => {
    const user = userEvent.setup();
    const sent = stub({ [CHECK]: ok({ rows: [none] }) });
    openConsole('/northfield/membership/members/import');
    await user.selectOptions(await screen.findByLabelText('Who is in it'), 'Organisations');
    await user.upload(screen.getByLabelText('CSV file'), new File(['Works\nMill Lane'], 'w.csv'));
    await screen.findByText('Which column holds what?');
    expect(screen.queryByLabelText(/^Email address/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    expect(
      await screen.findAllByText('Choose the column that says who they are.'),
    ).not.toHaveLength(0);
    expect(sent.some(({ key }) => key === CHECK)).toBe(false);
  });
});

describe('matching a bank statement', () => {
  const CHECK = `POST ${BASE}/statements/check`;
  const RECORD = `POST ${BASE}/statements`;
  const FILE = [
    'Account:,Members',
    'Date,Description,Money out,Money in',
    '02/11/2026,ADA MORGAN HCF-0001,,60.00',
    '03/11/2026,RENT,300.00,',
    '03/11/2026,A HADDAD,,60.00',
    '04/11/2026,RAFFLE,,12.50',
    '05/11/2026,ADA MORGAN HCF-0001,,60.00',
    '05/11/2026,OKORO,,75.00',
  ].join('\n');
  const who = (n: number, name: string) => ({
    id: uuid(n),
    number: `HCF-000${String(n - 950)}`,
    party: { id: uuid(n + 10), kind: 'person', name, current: true },
  });
  const [ada, noor, sam] = [who(951, 'Ada Morgan'), who(952, 'Noor Haddad'), who(953, 'Sam Okoro')];
  const match = (member: typeof ada, by: string, amountMinor: number, leftMinor = 0) => ({
    member,
    by,
    owedMinor: 6000,
    pays:
      amountMinor === 0
        ? []
        : [
            {
              chargeId: uuid(970),
              kind: 'subscription',
              words: 'Practitioner, 2026',
              amountMinor,
              leftMinor,
            },
          ],
  });
  const found = {
    rows: [
      { matches: [match(ada, 'number', 6000)], suggested: ada.id, recorded: null },
      {
        matches: [match(noor, 'name', 6000), match(who(954, 'Amy Haddad'), 'name', 6000)],
        suggested: null,
        recorded: null,
      },
      { matches: [], suggested: null, recorded: null },
      { matches: [match(ada, 'number', 6000)], suggested: null, recorded: ada },
      { matches: [match(sam, 'name', 0)], suggested: null, recorded: null },
    ],
  };

  it('sends only what came in, and records what a person keeps', async () => {
    const user = userEvent.setup();
    const sent = stub({
      [CHECK]: ok(found),
      [RECORD]: { status: 201, body: { done: 2, skipped: 0 } },
    });
    openConsole('/northfield/membership/money');
    await user.click(await screen.findByRole('link', { name: 'Match a bank statement' }));
    await user.upload(
      await screen.findByLabelText('CSV file'),
      new File([FILE], 'november.csv', { type: 'text/csv' }),
    );
    await screen.findByText('Which column holds what?');
    await user.click(screen.getByRole('button', { name: 'Find who paid' }));

    expect(await screen.findByText('1 payment to record, £60 together')).toBeTruthy();
    expect(sent.find(({ key }) => key === CHECK)?.body).toEqual({
      rows: [
        { paidOn: '2026-11-02', amountMinor: 6000, words: 'ADA MORGAN HCF-0001' },
        { paidOn: '2026-11-03', amountMinor: 6000, words: 'A HADDAD' },
        { paidOn: '2026-11-04', amountMinor: 1250, words: 'RAFFLE' },
        { paidOn: '2026-11-05', amountMinor: 6000, words: 'ADA MORGAN HCF-0001' },
        { paidOn: '2026-11-05', amountMinor: 7500, words: 'OKORO' },
      ],
    });
    expect(screen.getByText('More than one member it could be')).toBeTruthy();
    expect(screen.getByText('Recorded already for Ada Morgan')).toBeTruthy();
    expect(screen.getByText('More than they owe')).toBeTruthy();
    expect(screen.queryByText('RAFFLE')).toBeNull();

    // A second payment would take Ada past what is owed, so it is refused before it is sent.
    await user.selectOptions(
      screen.getByLabelText('Line 7, record it for'),
      'Ada Morgan, HCF-0001',
    );
    await user.click(screen.getByRole('button', { name: 'Record 2 payments' }));
    expect(await screen.findByText(/Line 7 brings what is recorded for Ada Morgan/)).toBeTruthy();
    expect(sent.some(({ key }) => key === RECORD)).toBe(false);
    await user.selectOptions(
      screen.getByLabelText('Line 7, record it for'),
      'Leave this payment out',
    );

    await user.selectOptions(
      screen.getByLabelText('Line 5, record it for'),
      'Noor Haddad, HCF-0002',
    );
    await user.click(screen.getByRole('button', { name: 'Record 2 payments' }));
    expect(await screen.findByText('2 payments recorded from november.csv')).toBeTruthy();
    expect(sent.find(({ key }) => key === RECORD)?.body).toEqual({
      methodId: null,
      rows: [
        {
          memberId: ada.id,
          paidOn: '2026-11-02',
          amountMinor: 6000,
          reference: 'ADA MORGAN HCF-0001',
          owedMinor: 6000,
        },
        {
          memberId: noor.id,
          paidOn: '2026-11-03',
          amountMinor: 6000,
          reference: 'A HADDAD',
          owedMinor: 6000,
        },
      ],
    });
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
  it('is not recorded as leaving before anybody sees what is paid ahead and booked', async () => {
    const user = userEvent.setup();
    const at = `GET ${BASE}/members/${MEMBER}`;
    stub({
      [at]: ok({
        ...answer(at),
        leaving: {
          paid: [
            { words: 'Practitioner subscription', coversFrom: '2026-05-01', paidMinor: 5000 },
            { words: 'Practitioner subscription', coversFrom: '2027-05-01', paidMinor: 6000 },
          ],
          places: [{ title: 'Spring workshop', startsOn: '2027-03-03', person: null }],
        },
      }),
    });
    openConsole(`/northfield/membership/members/${MEMBER}`);
    await user.click(await screen.findByRole('button', { name: 'Record leaving' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(
      dialog.getByText(/^£60 has been paid for Practitioner subscription, for the term from 1 May/),
    ).toBeTruthy();
    // The term they are in is theirs already.
    expect(dialog.queryByText(/^£50/)).toBeNull();
    expect(dialog.getByText('Spring workshop, 3 March 2027')).toBeTruthy();
  });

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

describe('a certificate', () => {
  it('is offered on a member’s page only while one can be made', async () => {
    const page = `GET ${BASE}/members/${MEMBER}`;
    stub();
    openConsole(`/northfield/membership/members/${MEMBER}`);
    const link = await screen.findByRole('link', { name: 'Download certificate (PDF)' });
    expect(link.getAttribute('href')).toBe(`/api${BASE}/members/${MEMBER}/certificate`);
    cleanup();
    stub({ [page]: ok({ ...answer(page), certificate: false }) });
    openConsole(`/northfield/membership/members/${MEMBER}`);
    await screen.findByRole('tab', { name: 'Membership' });
    expect(screen.queryByRole('link', { name: 'Download certificate (PDF)' })).toBeNull();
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

  it('names the member in each link to what they were asked for', async () => {
    stub();
    openConsole('/northfield/membership/money');
    const table = await screen.findByRole('table');
    const links = within(table).getAllByRole('link', { name: / for \S/ });
    expect(links.length).toBe(within(table).getAllByRole('row').length - 1);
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

describe('who came, recorded by two people (#1213)', () => {
  it('says which copy it was made from, and is told once when that has changed', async () => {
    const user = userEvent.setup();
    const event = answer(`GET ${BASE}/events/${PAST_EVENT}`) as { attendanceUpdatedAt: string };
    stub({
      [`POST ${BASE}/events/${PAST_EVENT}/attendance`]: stale,
    });
    openConsole(`/northfield/membership/events/${PAST_EVENT}`);
    await user.click(await screen.findByRole('checkbox', { name: 'Select Chen Fraser' }));
    await user.click(screen.getByRole('button', { name: 'Record: Did not attend' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Record it' }));
    expect(await dialog.findByText(staleProblem.detail)).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Record it' }));
    await waitFor(() => {
      expect(openedAts('POST')).toEqual([event.attendanceUpdatedAt, null]);
    });
  });
});

describe('a review of development records', () => {
  it('shows what was asked and what has changed since, before anybody decides again', async () => {
    const user = userEvent.setup();
    const at = `GET ${BASE}/reviews/${REVIEW}`;
    const review = answer(at) as { members: { member: { id: string } }[] };
    stub({
      [at]: ok({
        ...review,
        members: review.members.map((row) =>
          row.member.id === uuid(9)
            ? {
                ...row,
                sentBack: {
                  at: '2026-12-10T10:00:00.000Z',
                  question: 'Where was First aid?',
                  changes: ['Removed: Course, 3 March 2026, 18 hours'],
                },
                pointedOut: ['999 hours logged for 4 March 2026'],
              }
            : row,
        ),
      }),
    });
    openConsole(`/northfield/membership/reviews/${REVIEW}`);
    await user.click(await screen.findByRole('button', { name: /^Decide.*Aisha Doyle/ }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Decide: Aisha Doyle' }));
    expect(dialog.getByText('It was sent back on 10 December 2026')).toBeTruthy();
    expect(dialog.getByText('Where was First aid?')).toBeTruthy();
    expect(dialog.getByText('Removed: Course, 3 March 2026, 18 hours')).toBeTruthy();
    expect(dialog.getByText('999 hours logged for 4 March 2026')).toBeTruthy();
  });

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
    // With the copy it was decided from, so a colleague's decision is not written over (#1213).
    expect(openedAts('POST')).toEqual(['2026-12-18T09:30:00.000Z']);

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

  it('say how many former members a shorter time clears, and save only once that is agreed', async () => {
    const user = userEvent.setup();
    const save = `PUT ${BASE}/settings`;
    const count = `GET ${BASE}/settings/keeping?years=6`;
    const sent = stub({
      [save]: ok(answer(`GET ${BASE}/settings`)),
      [count]: ok({ members: 3, unsettled: 1 }),
    });
    openConsole('/northfield/membership/settings');

    await user.type(await screen.findByLabelText(/^Years to keep/), '6');
    const press = () => user.click(screen.getByRole('button', { name: 'Save settings' }));
    await press();
    const dialog = await screen.findByRole('dialog', {
      name: 'Clear what 3 former members wrote?',
    });
    expect(within(dialog).getByText(/1 of them still owes something/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Go back' }));
    expect(sent.some(({ key }) => key === save)).toBe(false);

    await press();
    await user.click(await screen.findByRole('button', { name: 'Save and clear it' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === save)?.body).toMatchObject({ rules: { keepYears: 6 } });
    });
  });

  it('ask what a certificate says only when members can have one', async () => {
    const user = userEvent.setup();
    const save = `PUT ${BASE}/settings`;
    const sent = stub({ [save]: ok(answer(`GET ${BASE}/settings`)) });
    openConsole('/northfield/membership/settings');

    const from = await screen.findByLabelText('Who it is from (optional)');
    await user.clear(from);
    await user.type(from, 'Bronwen Achebe, Chair');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => {
      expect(sent.find(({ key }) => key === save)?.body).toMatchObject({
        rules: { certificates: true, certificateSigner: 'Bronwen Achebe, Chair' },
      });
    });
    await user.click(screen.getByRole('checkbox', { name: /^Members can download/ }));
    expect(screen.queryByLabelText('Who it is from (optional)')).toBeNull();
  });
});
