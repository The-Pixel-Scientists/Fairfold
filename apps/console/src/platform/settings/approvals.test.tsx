// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { STEP_UP_NEEDED } from '../team/change.ts';
import { SESSION, administrator, heading, ok } from './testing.ts';

setUpConsoleTests();

const SETTINGS = 'GET /console/settings/approvals';
const CHANGE = 'PUT /console/settings/approvals';
const STEP_UP = 'POST /auth/step-up';

const settings = (approvers: number, version = 1) => ({
  workflows: [
    {
      key: 'finance.payment_run',
      version,
      steps: [
        {
          id: 'approve_run',
          label: 'Approve a payment run',
          approvers,
          minApprovers: 1,
          maxApprovers: 5,
          shippedApprovers: 2,
          movesMoney: true,
        },
      ],
    },
  ],
});

async function openApprovals(handlers: Record<string, Parameters<typeof stubApi>[0][string]> = {}) {
  const sent = stubApi({
    [SESSION]: ok(administrator()),
    [SETTINGS]: ok(settings(2)),
    ...handlers,
  });
  openConsole('/northfield/settings/approvals');
  await heading('Approvals');
  return sent;
}

describe('the approvals settings page', () => {
  it('shows each step with its number, and offers from the fewest allowed to the most', async () => {
    await openApprovals();

    const select = await screen.findByRole('combobox', { name: /Approve a payment run/ });
    expect((select as HTMLSelectElement).value).toBe('2');
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['1 person', '2 people', '3 people', '4 people', '5 people']);
    expect(screen.getByText(/It came set to 2, and the fewest allowed is 1/)).toBeTruthy();
    // Two approvers are not enough to pay anybody whose bank details both of them approved (#1138).
    expect(screen.getByText(/give at least 3 people a role that approves payments/)).toBeTruthy();
  });

  it('warns when more must approve than hold the right to (#1161)', async () => {
    const user = userEvent.setup();
    const own = settings(2);
    const few = {
      workflows: own.workflows.map((workflow) => ({
        ...workflow,
        steps: workflow.steps.map((step) => ({ ...step, holders: 2 })),
      })),
    };
    await openApprovals({ [SETTINGS]: ok(few) });
    const select = await screen.findByRole('combobox', { name: /Approve a payment run/ });
    expect(screen.queryByText(/can never be approved/)).toBeNull();
    await user.selectOptions(select, '5');
    expect(
      screen.getByText(/^Only 2 people have a role .* needs 5 people can never be approved/),
    ).toBeTruthy();
  });

  it('says when a rule in Governance decides instead, and what it asks (#1154)', async () => {
    const own = settings(5);
    const governed = {
      workflows: own.workflows.map((workflow) => ({
        ...workflow,
        steps: workflow.steps.map((step) => ({
          ...step,
          authority: {
            currency: 'GBP',
            bands: [
              { upToMinor: 1_000_000, approvers: 2 },
              { upToMinor: 5_000_000, approvers: null },
            ],
          },
        })),
      })),
    };
    await openApprovals({ [SETTINGS]: ok(governed) });

    expect(await screen.findByText(/Set to 5 people\. It came set to 2/)).toBeTruthy();
    expect(
      screen.getByText(
        /Your delegated authority in Governance decides this, not the number here\. Up to £10,000 it needs 2 people\. Up to £50,000 it is a board’s decision, and the number here applies\. Nobody can approve more than £50,000\./,
      ),
    ).toBeTruthy();
  });

  it('says so when no tool that is on asks for approvals', async () => {
    await openApprovals({ [SETTINGS]: ok({ workflows: [] }) });

    expect(
      await screen.findByText('None of the tools you have switched on asks for approvals.'),
    ).toBeTruthy();
  });

  it('saves a new number once they confirm it is them', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const sent = await openApprovals({
      [CHANGE]: () => {
        calls += 1;
        return calls === 1 ? problem(403, STEP_UP_NEEDED) : ok(settings(1, 2));
      },
      [STEP_UP]: ok(administrator()),
    });

    await user.selectOptions(
      await screen.findByRole('combobox', { name: /Approve a payment run/ }),
      '1',
    );
    await user.click(screen.getByRole('button', { name: /^Save/ }));
    const step = within(await screen.findByRole('dialog', { name: 'Confirm it is you' }));
    await user.type(step.getByLabelText('Password'), 'correct horse battery');
    await user.type(step.getByLabelText(/Code from your authenticator app/), '123456');
    await user.click(step.getByRole('button', { name: 'Confirm it is you' }));

    expect(
      await screen.findByText('Saved. “Approve a payment run” now needs 1 person.'),
    ).toBeTruthy();
    expect(sent.filter(({ key }) => key === CHANGE).map(({ body }) => body)).toEqual([
      { key: 'finance.payment_run', stepId: 'approve_run', approvers: 1 },
      { key: 'finance.payment_run', stepId: 'approve_run', approvers: 1 },
    ]);
    expect(screen.getByText(/Needs 1 person now/)).toBeTruthy();
  });
});
