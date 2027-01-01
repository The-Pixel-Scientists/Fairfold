// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The registers of risks, policies and incidents, trustees' access and what
// a member is asked to do themselves (#394).

import type { Risk } from '@pixel-scientists/governance/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { STEP_UP_NEEDED } from '../platform/team/change.ts';
import { openedAts } from '../platform/settings/testing.ts';
import { ok } from '../programme/fixtures.ts';
import { consoleSession, problem, stale, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import {
  choices,
  incident,
  incidentList,
  policy,
  policyList,
  risk,
  riskList,
  trustees,
  uuid,
} from './registers.fixtures.ts';

setUpConsoleTests();

const admin = consoleSession({ modules: ['grants', 'governance'], roles: ['tenant_admin'] });
const session = { 'GET /auth/session': ok(admin) };
const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

const riskPage = (reply: Risk = risk) => ({
  ...session,
  [`GET /console/board-risks/${risk.id}`]: ok(reply),
  [`GET /console/board-risks/${risk.id}/tasks`]: ok({ tasks: [] }),
  [`GET /console/board-risks/${risk.id}/history`]: ok({ events: [], next: null }),
});

describe('the register of risks', () => {
  it('shows what needs doing, and keeps a filter in the address', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session,
      'GET /console/board-risks': ok({ ...riskList, levelsChangedOn: '2026-12-10' }),
      'GET /console/board-risks?need=no_owner': ok({
        ...riskList,
        risks: [],
        total: 0,
      }),
    });
    openConsole('/northfield/governance/risks');

    const table = await screen.findByRole('table', { name: 'Open risks, highest first' });
    expect(within(table).getByRole('link', { name: risk.title }).getAttribute('href')).toBe(
      `/northfield/governance/risks/${risk.id}`,
    );
    expect(
      screen.getByText(
        /What counts as a high or medium risk last changed on 10 December 2026\. Each month uses what counted at the time\./,
      ),
    ).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Needs doing'), 'no_owner');
    await waitFor(() => {
      expect(window.location.search).toBe('?need=no_owner');
    });
  });

  it('adds a risk, rated in the organisation’s own words', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...riskPage(),
      'GET /console/board-risks': ok(riskList),
      'GET /console/board-risk-choices': ok(choices),
      'POST /console/board-risks': { status: 201, body: risk },
    });
    openConsole('/northfield/governance/risks');

    await user.click(await screen.findByRole('button', { name: 'Add a risk' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Add a risk' }));
    await user.click(dialog.getByRole('button', { name: 'Add risk' }));
    expect(await dialog.findByRole('alert')).toBeTruthy();
    await user.type(dialog.getByLabelText('What could go wrong'), risk.title);
    await user.selectOptions(dialog.getByLabelText('Category'), 'Financial');
    await user.selectOptions(dialog.getByLabelText('How likely'), '4. Likely');
    await user.selectOptions(dialog.getByLabelText('How serious'), '4. High');
    expect(dialog.getByText('Score 16 of 25: high.')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Add risk' }));

    expect(await heading(risk.title)).toBeTruthy();
    expect(sent.findLast(({ key }) => key === 'POST /console/board-risks')?.body).toMatchObject({
      title: risk.title,
      category: 'Financial',
      likelihood: 4,
      impact: 4,
    });
  });

  it('reviews a risk, and keeps how it was judged before', async () => {
    const user = userEvent.setup();
    const [before] = risk.ratings;
    const after: Risk = {
      ...risk,
      impact: 2,
      score: 8,
      band: 'medium',
      overdue: false,
      ratings: [
        {
          id: uuid(32),
          on: '2026-12-22',
          likelihood: 4,
          impact: 2,
          score: 8,
          band: 'medium',
          note: 'A second donor has signed.',
          by: 'Maeve Robson',
        },
        ...(before === undefined ? [] : [before]),
      ],
    };
    const sent = stubApi({
      ...riskPage(),
      [`POST /console/board-risks/${risk.id}/review`]: ok(after),
    });
    openConsole(`/northfield/governance/risks/${risk.id}`);

    expect(await screen.findByText('Its review is overdue')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Review this risk' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Review this risk' }));
    await user.selectOptions(dialog.getByLabelText('How serious'), '2. Low');
    await user.type(dialog.getByLabelText(/What has changed/), 'A second donor has signed.');
    await user.click(dialog.getByRole('button', { name: 'Save review' }));

    const judged = await screen.findByRole('table', {
      name: 'Each time this risk was judged, latest first',
    });
    await waitFor(() => {
      expect(within(judged).getAllByRole('row')).toHaveLength(3);
    });
    expect(screen.queryByText('Its review is overdue')).toBeNull();
    expect(sent.find(({ key }) => key.endsWith('/review'))?.body).toMatchObject({
      likelihood: 4,
      impact: 2,
      note: 'A second donor has signed.',
    });
    expect(openedAts('POST')).toEqual([risk.updatedAt]);
  });
});

describe('the register of policies', () => {
  it('counts who has read each one', async () => {
    stubApi({ ...session, 'GET /console/policies': ok(policyList) });
    openConsole('/northfield/governance/policies');

    const table = await screen.findByRole('table', { name: 'Policies, by title' });
    expect(within(table).getByRole('row', { name: /Reserves/ }).textContent).toContain('1 of 2');
  });

  it('records the approval of the draft', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...session,
      [`GET /console/policies/${policy.id}`]: ok(policy),
      [`GET /console/policies/${policy.id}/decisions`]: ok({ decisions: [] }),
      [`GET /console/policies/${policy.id}/history`]: ok({ events: [], next: null }),
      [`POST /console/policies/${policy.id}/approve`]: ok({
        ...policy,
        draft: null,
        reviewDue: false,
      }),
    });
    openConsole(`/northfield/governance/policies/${policy.id}`);

    expect(await heading('Reserves')).toBeTruthy();
    const readers = screen.getByRole('table', {
      name: 'People asked to read the version in force',
    });
    expect(within(readers).getByRole('row', { name: /Tom Okafor/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /approval/i }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'Record the approval of version 2' }),
    );
    await user.click(dialog.getByRole('button', { name: 'Record approval' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(sent.find(({ key }) => key.endsWith('/approve'))?.body).toEqual({
      approvedOn: policy.today,
      effectiveOn: policy.today,
      decisionId: null,
    });
  });

  it('shows what the draft says now when somebody changed it, and approves nothing', async () => {
    const user = userEvent.setup();
    let approved = false;
    const [draft, ...rest] = policy.versions;
    if (draft === undefined) throw new Error('No draft.');
    const changed = { ...policy, versions: [{ ...draft, body: 'Answer in 90 days.' }, ...rest] };
    stubApi({
      ...session,
      [`GET /console/policies/${policy.id}`]: () => ok(approved ? changed : policy),
      [`GET /console/policies/${policy.id}/decisions`]: ok({ decisions: [] }),
      [`POST /console/policies/${policy.id}/approve`]: () => {
        approved = true;
        return stale;
      },
    });
    openConsole(`/northfield/governance/policies/${policy.id}`);

    await user.click(await screen.findByRole('button', { name: /approval/i }));
    await user.click(await screen.findByRole('button', { name: 'Record approval' }));

    expect(await screen.findByText(/its approval is not recorded/)).toBeTruthy();
    expect(screen.getByText('Answer in 90 days.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the register of incidents', () => {
  it('says why an incident cannot be closed yet', async () => {
    const user = userEvent.setup();
    stubApi({
      ...session,
      'GET /console/incidents': ok(incidentList),
      [`GET /console/incidents/${incident.id}`]: ok(incident),
      [`GET /console/incidents/${incident.id}/tasks`]: ok({ tasks: [] }),
      [`GET /console/incidents/${incident.id}/history`]: ok({ events: [], next: null }),
      [`POST /console/incidents/${incident.id}/close`]: problem(
        409,
        'Say what was done about it first.',
      ),
    });
    openConsole('/northfield/governance/incidents');

    await user.click(await screen.findByRole('link', { name: incident.title }));
    await user.click(await screen.findByRole('button', { name: 'Close incident' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Close incident' }));
    expect(await dialog.findByText('Say what was done about it first.')).toBeTruthy();
  });
});

describe('trustee access', () => {
  it('invites someone who holds a seat, once the member confirms it is them', async () => {
    const user = userEvent.setup();
    let asks = 0;
    const [first, ...rest] = trustees.people;
    const sent = stubApi({
      ...session,
      'GET /console/trustee-access': ok(trustees),
      'POST /console/trustee-access': () => {
        asks += 1;
        return asks === 1
          ? problem(403, STEP_UP_NEEDED)
          : ok({
              ...trustees,
              people: [
                {
                  ...first,
                  accessId: uuid(83),
                  status: 'invited',
                  expiresAt: '2027-01-05T09:00:00.000Z',
                },
                ...rest,
              ],
            });
      },
      'POST /auth/step-up': ok(admin),
    });
    openConsole('/northfield/governance/trustees');

    await user.click(await screen.findByRole('button', { name: /^Invite.*Aileen Forsyth/ }));
    const invite = within(await screen.findByRole('dialog', { name: 'Invite Aileen Forsyth' }));
    await user.click(invite.getByRole('button', { name: 'Send invitation' }));
    const step = within(await screen.findByRole('dialog', { name: 'Confirm it is you' }));
    await user.type(step.getByLabelText('Password'), 'correct horse battery');
    await user.type(step.getByLabelText(/Code from your authenticator app/), '123456');
    await user.click(step.getByRole('button', { name: 'Confirm it is you' }));

    expect(await screen.findByText('The invitation to Aileen Forsyth is on its way.')).toBeTruthy();
    expect(screen.getByText('Runs out 5 January 2027')).toBeTruthy();
    expect(
      sent.filter(({ key }) => key === 'POST /console/trustee-access').map(({ body }) => body),
    ).toEqual([1, 2].map(() => ({ personId: uuid(80), email: 'aileen@example.org' })));
  });
});

describe('governance for a reviewer', () => {
  it('says what is asked of them, and shows no records', async () => {
    stubApi({
      'GET /auth/session': ok(
        consoleSession({ modules: ['grants', 'governance'], roles: ['reviewer'] }),
      ),
      'GET /console/policy-library': ok({
        policies: [
          {
            id: policy.id,
            title: policy.title,
            summary: policy.summary,
            category: policy.category,
            versionId: uuid(51),
            number: 1,
            effectiveOn: '2025-12-01',
            asked: true,
            readAt: null,
          },
        ],
      }),
      'GET /console/own-interests': ok({
        today: '2026-12-22',
        interests: [],
        confirmedOn: null,
        dueOn: null,
      }),
    });
    openConsole('/northfield/governance');

    expect(await screen.findByText('1 policy for you to read')).toBeTruthy();
    expect(await screen.findByText('Confirm your interests')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Risks' })).toBeNull();
  });

  it('shows the day a policy was read where the organisation is, not the UTC day', async () => {
    stubApi({
      'GET /auth/session': ok(
        consoleSession({ modules: ['grants', 'governance'], roles: ['reviewer'] }),
      ),
      'GET /console/policy-library': ok({
        policies: [
          {
            id: policy.id,
            title: policy.title,
            summary: policy.summary,
            category: policy.category,
            versionId: uuid(51),
            number: 1,
            effectiveOn: '2025-12-01',
            asked: true,
            // Half past midnight on 2 June in London.
            readAt: '2027-06-01T23:30:00.000Z',
          },
        ],
      }),
    });
    openConsole('/northfield/governance/library');

    expect(await screen.findByText('Read 2 June 2027')).toBeTruthy();
    expect(screen.queryByText('Read 1 June 2027')).toBeNull();
  });
});

describe('my interests', () => {
  it('says once that they are confirmed, in the notice that asked', async () => {
    const interests = { today: '2026-12-22', interests: [], confirmedOn: null, dueOn: null };
    stubApi({
      'GET /auth/session': ok(
        consoleSession({ modules: ['grants', 'governance'], roles: ['reviewer'] }),
      ),
      'GET /console/own-interests': ok(interests),
      'POST /console/own-interests/confirm': ok({
        ...interests,
        confirmedOn: '2026-12-22',
        dueOn: '2027-12-22',
      }),
    });
    openConsole('/northfield/governance/my-interests');
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm I have none' }));
    expect(await screen.findByText('Confirmed on 22 December 2026')).toBeTruthy();
    // One green notice, not two: the thanks is read out, not shown above it.
    expect(screen.queryByText('Confirmed. Thank you.', { selector: 'main *' })).toBeNull();
  });
});
