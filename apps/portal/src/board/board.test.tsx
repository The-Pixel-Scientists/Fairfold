// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  OwnInterests,
  PolicyToRead,
  TrusteeDecision,
  TrusteeHome,
  TrusteeMeeting,
  TrusteeMeetingRow,
  TrusteeProposal,
} from '@pixel-scientists/governance/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { applicantSession, problem, signedOut, stubApi } from '../testing/api.ts';
import type { Reply } from '../testing/api.ts';
import { expectTitle, openPortal, setUpPortalTests } from '../testing/render.tsx';

setUpPortalTests();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ok = (body: unknown): Reply => ({ status: 200, body });

const board = { id: uuid(1), name: 'Board of trustees' };

const meetingRow: TrusteeMeetingRow = {
  id: uuid(2),
  board,
  title: 'Winter meeting',
  heldOn: '2027-01-15',
  location: 'Town hall',
  status: 'planned',
  minutesApproved: false,
  decisions: 0,
  attendance: null,
};

const decision: TrusteeDecision = {
  id: uuid(3),
  title: 'Reserves policy',
  text: 'To hold six months of costs.',
  outcome: 'Approved',
  decidedOn: '2026-10-08',
  votes: { for: 4, against: 0, abstained: 1 },
  board,
  meetingId: uuid(4),
};

const heldMeeting: TrusteeMeeting = {
  ...meetingRow,
  id: uuid(4),
  title: 'Autumn meeting',
  heldOn: '2026-10-08',
  status: 'held',
  attendance: 'present',
  decisions: 1,
  agenda: [{ title: 'Reserves', notes: 'The treasurer to speak.' }],
  minutes: null,
  recorded: [decision],
  comments: [],
  takesComments: true,
};

const home: TrusteeHome = {
  today: '2026-12-22',
  boards: [
    {
      ...board,
      kind: 'Board',
      description: 'They agree policy.',
      role: 'Chair',
      startedOn: '2022-12-23',
      termEndsOn: null,
      members: [{ name: 'Mary Somerville', role: 'Chair' }],
    },
  ],
  upcoming: [meetingRow],
  proposals: [
    { id: uuid(10), title: 'Renew the lease on the hall', board, closesOn: '2026-12-30' },
  ],
  policiesToRead: 1,
  interests: 1,
  confirmedOn: '2025-12-07',
  confirmationDue: true,
  held: 4,
  present: 3,
};

const policy: PolicyToRead = {
  id: uuid(5),
  title: 'Conflicts of interest',
  summary: 'What to declare.',
  category: 'Governance',
  versionId: uuid(6),
  number: 2,
  effectiveOn: '2026-11-01',
  asked: true,
  readAt: null,
  body: 'Say so before we talk about it.',
  file: null,
  changeNote: 'Gifts are now covered.',
};

const interests: OwnInterests = {
  today: '2026-12-22',
  interests: [
    {
      id: uuid(7),
      nature: 'Trusteeship',
      summary: 'Trustee of the sailing club.',
      declaredOn: '2024-07-05',
      endedOn: null,
      organisationName: null,
    },
  ],
  confirmedOn: '2025-12-07',
  dueOn: '2026-12-07',
};

const trustee = { modules: ['governance' as const], trustee: true };
const session = (options = {}) => ({
  'GET /auth/session': ok(applicantSession({ ...trustee, ...options })),
});
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

describe('the trustees’ first page', () => {
  it('says what is asked of them, what is next and who they sit with', async () => {
    stubApi({ ...session(), 'GET /portal/board': ok(home) });
    openPortal('/northfield/board');

    expect(await heading('Your board')).toBeTruthy();
    expect(await screen.findByText('You last confirmed them on 7 December 2025.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check them' }).getAttribute('href')).toBe(
      '/northfield/board/interests',
    );
    expect(
      screen.getByRole('link', { name: 'Answer Renew the lease on the hall' }).getAttribute('href'),
    ).toBe(`/northfield/board/proposals/${uuid(10)}`);
    expect(screen.getByText('1 policy for you to read')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Winter meeting' }).getAttribute('href')).toBe(
      `/northfield/board/meetings/${meetingRow.id}`,
    );
    expect(screen.getByText('In 24 days')).toBeTruthy();
    expect(screen.getByText('75% of them')).toBeTruthy();
    expect(screen.getByText('Mary Somerville')).toBeTruthy();
    // A decision's title is a name someone typed: one long unbroken word in it has to break.
    expect(
      screen
        .getByText('Decide: Renew the lease on the hall')
        .closest('[class*="[overflow-wrap:anywhere]"]'),
    ).not.toBeNull();
  });

  it('says so when nothing is asked of them and nothing is planned', async () => {
    stubApi({
      ...session(),
      'GET /portal/board': ok({
        ...home,
        upcoming: [],
        proposals: [],
        policiesToRead: 0,
        confirmationDue: false,
      }),
    });
    openPortal('/northfield/board');

    expect(await screen.findByText('Nothing is waiting for you')).toBeTruthy();
    expect(screen.getByText('No meetings are planned yet.')).toBeTruthy();
  });

  it('is not there for an applicant who has not been let in', async () => {
    stubApi(session({ trustee: false }));
    openPortal('/northfield/board');

    expect(await heading('Page not found')).toBeTruthy();
  });
});

describe('a meeting', () => {
  it('offers its pack and what was decided, and says that the minutes are not agreed', async () => {
    stubApi({ ...session(), [`GET /portal/board/meetings/${uuid(4)}`]: ok(heldMeeting) });
    openPortal(`/northfield/board/meetings/${uuid(4)}`);

    expect(await heading('Autumn meeting')).toBeTruthy();
    // The tab says which meeting, so two open at once can be told apart.
    await expectTitle('Autumn meeting – Meeting – Fairfold');
    expect(screen.getByRole('link', { name: 'Download the pack (PDF)' }).getAttribute('href')).toBe(
      `/api/portal/board/meetings/${uuid(4)}/pack`,
    );
    expect(screen.getByText('You were there')).toBeTruthy();
    expect(screen.getByText('4 for, 0 against, 1 abstained')).toBeTruthy();
    expect(screen.getByText('The minutes appear here once they are agreed.')).toBeTruthy();
  });
});

describe('comments on a meeting', () => {
  const path = `/portal/board/meetings/${uuid(4)}`;
  const question = {
    id: uuid(20),
    name: 'Mary Somerville',
    staff: false,
    own: true,
    text: 'Does this include the hall?',
    at: '2026-12-21T10:00:00.000Z',
  };

  it('are sent to the group, and the page says so', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${path}`]: ok(heldMeeting),
      [`POST ${path}/comments`]: ok({ ...heldMeeting, comments: [question] }),
    });
    openPortal(`/northfield/board/meetings/${uuid(4)}`);

    const box = await screen.findByRole('textbox', { name: /Ask a question or say something/ });
    await user.type(box, question.text);
    await user.click(screen.getByRole('button', { name: 'Send it to the group' }));

    expect(await screen.findByText('Your comment is there for the group to read.')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.getByText(question.text)).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${path}/comments`)?.body).toEqual({
      text: question.text,
    });
  });

  it('are still read once the minutes are agreed, and no more are taken', async () => {
    stubApi({
      ...session(),
      [`GET ${path}`]: ok({ ...heldMeeting, comments: [question], takesComments: false }),
    });
    openPortal(`/northfield/board/meetings/${uuid(4)}`);

    expect(await screen.findByText(question.text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send it to the group' })).toBeNull();
  });
});

describe('decisions', () => {
  it('are searched, and turn page by page', async () => {
    const user = userEvent.setup();
    const list = { decisions: [decision], total: 30, page: 1, pages: 2, boards: [board] };
    stubApi({
      ...session(),
      'GET /portal/board/decisions': ok(list),
      'GET /portal/board/decisions?page=2': ok({ ...list, page: 2 }),
      'GET /portal/board/decisions?search=reserves': ok({
        ...list,
        decisions: [],
        total: 0,
        pages: 1,
      }),
    });
    openPortal('/northfield/board/decisions');

    expect(await screen.findByText('30 decisions')).toBeTruthy();
    await user.click(screen.getByRole('link', { name: 'Next page' }));
    expect(await screen.findByText('Page 2 of 2')).toBeTruthy();
    await user.type(screen.getByRole('searchbox', { name: 'Search decisions' }), 'reserves');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText(/^No decisions match/)).toBeTruthy();
    expect(window.location.search).toBe('?search=reserves');
  });
});

describe('something to decide between meetings', () => {
  const proposal: TrusteeProposal = {
    id: uuid(10),
    title: 'Renew the lease on the hall',
    board,
    closesOn: '2026-12-30',
    status: 'open',
    answered: 1,
    asked: 3,
    decision: null,
    open: true,
    choice: null,
    today: '2026-12-22',
    text: 'Three more years at the same rent.',
    reading: 'as-first-put',
    subjects: ['Harbour Trust'],
    answeredAt: null,
    conflict: null,
    votes: null,
    comments: [],
  };
  const address = `/portal/board/proposals/${proposal.id}`;
  const page = `/northfield/board/proposals/${proposal.id}`;

  it('takes an answer, which can be changed, and a question for the group', async () => {
    const user = userEvent.setup();
    const answered: TrusteeProposal = {
      ...proposal,
      choice: 'for',
      answered: 2,
      answeredAt: '2026-12-22T10:00:00.000Z',
    };
    const sent = stubApi({
      ...session(),
      [`GET ${address}`]: ok(proposal),
      [`PUT ${address}/answer`]: ok(answered),
      [`POST ${address}/comments`]: ok({
        ...answered,
        comments: [
          {
            id: uuid(11),
            name: 'Ada',
            staff: false,
            own: true,
            text: 'Is there a break clause?',
            at: '2026-12-22T10:05:00.000Z',
          },
        ],
      }),
    });
    openPortal(page);

    expect(await heading('Renew the lease on the hall')).toBeTruthy();
    expect(screen.getByText(/^1 of 3 have answered/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Send your answer' }));
    // The problem is said once at the top, where focus goes, and once beside the choices.
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByRole('link', { name: 'Choose how you vote.' })).toHaveProperty(
      'hash',
      '#choice',
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(summary);
    });
    expect(screen.getAllByText('Choose how you vote.')).toHaveLength(2);
    expect(sent.some(({ key }) => key === `PUT ${address}/answer`)).toBe(false);

    await user.click(screen.getByRole('radio', { name: 'For' }));
    await user.click(screen.getByRole('button', { name: 'Send your answer' }));
    const said = await screen.findByText('Your answer is in. You voted for it.');
    await waitFor(() => {
      expect(document.activeElement).toBe(said);
    });
    expect(sent.at(-1)?.body).toEqual({
      choice: 'for',
      conflictConfirmed: false,
      reading: 'as-first-put',
    });
    expect(screen.getByRole('button', { name: 'Change your answer' })).toBeTruthy();

    await user.type(
      screen.getByLabelText('Ask a question or say something'),
      'Is there a break clause?',
    );
    await user.click(screen.getByRole('button', { name: 'Send it to the group' }));
    expect(await screen.findByText('Is there a break clause?')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({ text: 'Is there a break clause?' });
  });

  it('asks someone with an interest to say that they still mean to vote', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET ${address}`]: ok({ ...proposal, conflict: 'warn' }),
      [`PUT ${address}/answer`]: ok({ ...proposal, conflict: 'warn', choice: 'against' }),
    });
    openPortal(page);

    expect(await screen.findByText('You declared an interest in this')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Against' }));
    await user.click(screen.getByRole('checkbox', { name: /still want to vote/ }));
    await user.click(screen.getByRole('button', { name: 'Send your answer' }));
    expect(await screen.findByText('Your answer is in. You voted against it.')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({
      choice: 'against',
      conflictConfirmed: true,
      reading: 'as-first-put',
    });
  });

  it('offers only taking no part where the rule of the group is that they step back', async () => {
    stubApi({ ...session(), [`GET ${address}`]: ok({ ...proposal, conflict: 'stop' }) });
    openPortal(page);

    expect(await screen.findByRole('radio', { name: 'Take no part' })).toBeTruthy();
    expect(within(screen.getByRole('main')).getAllByRole('radio')).toHaveLength(1);
  });

  it('says what came of it, and takes no more', async () => {
    const decided: TrusteeProposal = {
      ...proposal,
      open: false,
      status: 'decided',
      choice: 'against',
      votes: { for: 2, against: 1, abstained: 0 },
      decision: { id: uuid(12), outcome: 'Approved', decidedOn: '2026-12-20' },
    };
    stubApi({
      ...session(),
      [`GET ${address}`]: ok(decided),
      'GET /portal/board/proposals': ok({
        today: '2026-12-22',
        proposals: [proposal, { ...decided, id: uuid(13), title: 'Renew the insurance' }],
        total: 2,
        page: 1,
        pages: 1,
      }),
    });
    openPortal(page);

    expect(await screen.findByText('Approved on 20 December 2026')).toBeTruthy();
    expect(screen.getByText('2 for, 1 against, 0 abstained. You voted against it.')).toBeTruthy();
    const main = within(screen.getByRole('main'));
    expect(main.queryByRole('radio')).toBeNull();
    expect(main.queryByRole('textbox')).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: 'Decisions between meetings' }));
    expect(await screen.findByText('You have not answered')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Closed' })).toBeTruthy();
  });
});

describe('a policy', () => {
  it('is read, and saying so names the version that was on the page', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session(),
      [`GET /portal/board/policies/${policy.id}`]: ok(policy),
      [`POST /portal/board/policies/${policy.id}/read`]: ok({
        ...policy,
        readAt: '2026-12-22T10:00:00.000Z',
      }),
    });
    openPortal(`/northfield/board/policies/${policy.id}`);

    expect(await screen.findByText('Gifts are now covered.')).toBeTruthy();
    await expectTitle(`${policy.title} – Policy – Fairfold`);
    await user.click(screen.getByRole('button', { name: 'I have read this policy' }));
    expect(await screen.findByText('You read this on 22 December 2026')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({ versionId: policy.versionId });
    expect(screen.queryByRole('button', { name: 'I have read this policy' })).toBeNull();
  });
});

describe('the policies', () => {
  it('break a long unbroken word in a title, so the page stays inside a phone', async () => {
    stubApi({ ...session(), 'GET /portal/board/policies': ok({ policies: [policy] }) });
    openPortal('/northfield/board/policies');

    const link = await screen.findByRole('link', { name: 'Conflicts of interest' });
    expect(link.className).toContain('[overflow-wrap:anywhere]');
  });
});

describe('interests', () => {
  it('are declared, ended and confirmed', async () => {
    const user = userEvent.setup();
    const [first] = interests.interests;
    const added = {
      id: uuid(8),
      nature: 'Paid work',
      summary: 'My firm audits them.',
      declaredOn: '2026-12-22',
      endedOn: null,
      organisationName: null,
    };
    const both = { ...interests, interests: [added, first] };
    const sent = stubApi({
      ...session(),
      'GET /portal/board/interests': ok(interests),
      'POST /portal/board/interests': ok(both),
      [`POST /portal/board/interests/${uuid(7)}/end`]: ok({
        ...both,
        interests: [added, { ...first, endedOn: '2026-12-22' }],
      }),
      'POST /portal/board/interests/confirm': ok({
        ...interests,
        confirmedOn: '2026-12-22',
        dueOn: '2027-12-22',
      }),
    });
    openPortal('/northfield/board/interests');

    await user.type(await screen.findByLabelText('Kind of interest'), 'Paid work');
    await user.type(screen.getByLabelText('What the interest is'), 'My firm audits them.');
    await user.click(screen.getByRole('button', { name: 'Declare this interest' }));
    const said = await screen.findByText('Your interest is on the register.');
    await waitFor(() => {
      expect(document.activeElement).toBe(said);
    });
    expect(sent.at(-1)?.body).toEqual({ nature: 'Paid work', summary: 'My firm audits them.' });

    await user.click(screen.getByRole('button', { name: /no longer holds.*Trusteeship/ }));
    const dialog = await screen.findByRole('dialog', { name: 'End this interest?' });
    await user.click(within(dialog).getByRole('button', { name: 'End it' }));
    expect(await screen.findByText('Ended 22 December 2026')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Confirm these are right' }));
    expect(await screen.findByText('We will ask you again on 22 December 2027.')).toBeTruthy();
  });
});

describe('an invitation', () => {
  const TOKEN = 'a'.repeat(43);

  it('lets the signed-in person in, and takes them to their pages', async () => {
    const user = userEvent.setup();
    let joined = false;
    const sent = stubApi({
      'GET /auth/session': () => ok(applicantSession({ ...trustee, trustee: joined })),
      'POST /portal/board/join': () => {
        joined = true;
        return ok({ joined: true });
      },
      'GET /portal/board': ok(home),
    });
    openPortal(`/northfield/board/join#token=${TOKEN}`);

    expect(await screen.findByText('ada@example.org', { selector: 'strong' })).toBeTruthy();
    expect(window.location.hash).toBe('');
    await user.click(screen.getByRole('button', { name: 'Join with this account' }));
    expect(await heading('Your board')).toBeTruthy();
    expect(sent.find(({ key }) => key === 'POST /portal/board/join')?.body).toEqual({
      token: TOKEN,
    });
  });

  it('says why a link no longer works', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session({ trustee: false }),
      'POST /portal/board/join': problem(404, 'This invitation has run out.'),
    });
    openPortal(`/northfield/board/join#token=${TOKEN}`);

    await user.click(await screen.findByRole('button', { name: 'Join with this account' }));
    expect(await screen.findByText('This invitation has run out.')).toBeTruthy();
  });

  it('asks someone signed out to sign in and open the link again', async () => {
    stubApi({ 'GET /auth/session': signedOut });
    openPortal(`/northfield/board/join#token=${TOKEN}`);

    expect(await screen.findByRole('link', { name: 'Create an account' })).toBeTruthy();
    expect(screen.getByText(/open the link in your invitation once more/)).toBeTruthy();
  });

  it('sends someone who is already in to their pages', async () => {
    stubApi(session());
    openPortal('/northfield/board/join');

    expect(await screen.findByRole('link', { name: 'Go to your board' })).toBeTruthy();
  });
});
