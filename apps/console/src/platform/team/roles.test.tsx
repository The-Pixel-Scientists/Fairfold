// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { consoleSession, problem, stubApi } from '../../testing/api.ts';
import type { Reply } from '../../testing/api.ts';
import { expectTitle, openConsole, setUpConsoleTests } from '../../testing/render.tsx';
import { SESSION, administrator, heading, ok } from '../settings/testing.ts';
import { STEP_UP_NEEDED } from './change.ts';
import { STEP_UP } from './testing.ts';

setUpConsoleTests();

const ROLES = 'GET /console/team/roles';
const CREATE = 'POST /console/team/roles';
const SHIPPED = 'PUT /console/team/roles';
const OWN_ID = '5b0e6f1a-2c3d-4e5f-8a9b-0c1d2e3f4a5b';
const CHANGED_ID = '6c1f7a2b-3d4e-4f5a-9b0c-1d2e3f4a5b6c';
const OWN = `PUT /console/team/roles/${OWN_ID}`;
const REMOVE_OWN = `DELETE /console/team/roles/${OWN_ID}`;

const grantable = ['grants.applications.read', 'grants.reviews.score', 'platform.search.use'];

const shipped = (key: string, permissions: string[], extra: object = {}) => ({
  key,
  id: null,
  kind: 'shipped',
  name: null,
  description: '',
  permissions,
  holders: 0,
  ...extra,
});

const finance = {
  key: 'custom_finance_officer',
  id: OWN_ID,
  kind: 'own',
  name: 'Finance officer',
  description: 'Reads applications to check budgets.',
  permissions: ['grants.applications.read'],
  holders: 2,
};

const answer = (
  own: object[] = [finance],
  reviewer: object = {},
  given: readonly string[] = grantable,
) =>
  ok({
    roles: [
      shipped('tenant_admin', ['platform.members.manage'], { kind: 'fixed' }),
      shipped('reviewer', ['grants.reviews.score', 'platform.search.use'], reviewer),
      shipped('data_protection_lead', ['grants.monitoring.disclose'], { kind: 'fixed' }),
      ...own,
    ],
    grantable: given,
  });

type Handlers = Record<string, Reply | ((body: unknown) => Reply)>;

async function openRoles(more: Handlers = {}) {
  const sent = stubApi({ [SESSION]: ok(administrator()), [ROLES]: answer(), ...more });
  openConsole('/northfield/team/roles');
  await heading('Roles');
  await screen.findByRole('heading', { level: 2, name: 'Your own roles' });
  return sent;
}

const writes = (sent: { key: string }[]) =>
  sent.map(({ key }) => key).filter((key) => !key.startsWith('GET '));
const region = (name: string) => within(screen.getByRole('region', { name }));

describe('the permissions of a role', () => {
  const given = [
    'platform.search.use',
    'platform.approvals.decide',
    'grants.decisions.record',
    'grants.applications.read',
    'crm.lists.manage',
    'finance.payments.read',
    'finance.payment_runs.approve',
  ];
  const clerk = { ...finance, permissions: ['crm.lists.manage', 'finance.payments.read'] };

  async function openRole(name: string, button: string, own: object[] = [clerk]) {
    const user = userEvent.setup();
    const session = consoleSession({ roles: ['tenant_admin'], modules: ['grants', 'finance'] });
    const sent = await openRoles({
      [SESSION]: ok(session),
      [ROLES]: answer(own, {}, given),
      [CREATE]: { status: 201, body: { ...finance, key: 'custom_signatory', id: CHANGED_ID } },
      [OWN]: ok(clerk),
    });
    await user.click(screen.getAllByRole('button', { name: button })[0] as HTMLElement);
    return { user, sent, box: within(await screen.findByRole('dialog', { name })) };
  }
  const labels = (group: HTMLElement) =>
    within(group)
      .getAllByRole('checkbox')
      .map((each) => (each as HTMLInputElement).labels?.[0]?.textContent);

  it('are grouped by tool, with those that open the tool first (#1191)', async () => {
    const { box } = await openRole('Make a role', 'Make a role');

    expect(labels(box.getByRole('group', { name: 'Grants' }))).toEqual([
      'View applications',
      'Record decisions on applications',
    ]);
    expect(labels(box.getByRole('group', { name: 'Payments' }))).toEqual([
      'View payment requests and payment runs',
      'Approve payment runs',
    ]);
    expect(box.getByRole('heading', { level: 3, name: 'Across all tools' })).toBeTruthy();
    // The link in the summary of problems goes to the first box.
    expect(box.getAllByRole('checkbox')[0]?.id).toBe('permissions');
  });

  it('say what a ticked one still needs, and tick nothing themselves (#1190)', async () => {
    const { box, user, sent } = await openRole('Make a role', 'Make a role');
    const approve = box.getByRole('checkbox', { name: 'Approve payment runs' });
    const note = () =>
      document.getElementById(approve.getAttribute('aria-describedby') ?? '')?.textContent;
    expect(note()).toBeUndefined();

    await user.click(approve);
    const both =
      'To be of use, this also needs “View payment requests and payment runs” and “Approve or reject requests”.';
    expect(note()).toBe(both);
    expect(box.getByRole('status').textContent).toBe(`Approve payment runs. ${both}`);

    await user.click(box.getByRole('checkbox', { name: 'View payment requests and payment runs' }));
    expect(note()).toBe('To be of use, this also needs “Approve or reject requests”.');

    // The other may come from a second role, so this one is made as it is.
    await user.type(box.getByLabelText('Name'), 'Signatory');
    await user.click(box.getByRole('button', { name: 'Make role' }));
    await screen.findByText(/is ready to give to people/);
    expect(sent.find(({ key }) => key === CREATE)?.body).toMatchObject({
      permissions: ['finance.payments.read', 'finance.payment_runs.approve'],
    });
  });

  it('keep those of a tool that is switched off, apart from the rest (#1191)', async () => {
    const { box, user, sent } = await openRole('Change Finance officer', 'Change Finance officer');

    const off = box.getByText('Tools that are switched off (1), 1 ticked').closest('details');
    expect(labels(off as HTMLElement)).toEqual(['Make and change lists of contacts']);
    await user.click(box.getByRole('button', { name: 'Save role' }));
    await screen.findByText('Finance officer was saved.');
    expect(sent.find(({ key }) => key === OWN)?.body).toMatchObject({
      permissions: ['crm.lists.manage', 'finance.payments.read'],
    });
  });
});

describe('the roles page', () => {
  it('lists own, shipped and fixed roles, with who holds them', async () => {
    await openRoles();

    const own = region('Your own roles');
    expect(own.getByRole('heading', { level: 3, name: 'Finance officer' })).toBeTruthy();
    expect(own.getByText('Reads applications to check budgets.')).toBeTruthy();
    expect(own.getByText('2 people hold it, counting invitations.')).toBeTruthy();
    expect(region('Shipped roles').getByRole('heading', { name: 'Reviewer' })).toBeTruthy();
    const fixed = region('Roles that stay as shipped');
    expect(fixed.getByRole('heading', { name: 'Administrator' })).toBeTruthy();
    expect(fixed.queryAllByRole('button')).toEqual([]);
    await expectTitle('Roles – Fairfold console');
  });

  it('makes a role from chosen permissions', async () => {
    const user = userEvent.setup();
    const made = { ...finance, key: 'custom_panel_chair', id: CHANGED_ID, name: 'Panel chair' };
    const sent = await openRoles({ [CREATE]: { status: 201, body: made } });

    await user.click(screen.getAllByRole('button', { name: 'Make a role' })[0] as HTMLElement);
    const box = within(await screen.findByRole('dialog', { name: 'Make a role' }));
    await user.type(box.getByLabelText('Name'), 'Panel chair');
    await user.click(box.getByLabelText('Score assigned applications'));
    await user.click(box.getByRole('button', { name: 'Make role' }));

    expect(
      await screen.findByText('Panel chair is ready to give to people on the Team page.'),
    ).toBeTruthy();
    expect(sent.find(({ key }) => key === CREATE)?.body).toEqual({
      name: 'Panel chair',
      description: '',
      permissions: ['grants.reviews.score'],
    });
    expect(
      region('Your own roles').getByRole('heading', { level: 3, name: 'Panel chair' }),
    ).toBeTruthy();
  });

  it('says what to fix before sending a role with no permissions', async () => {
    const user = userEvent.setup();
    const sent = await openRoles();

    await user.click(screen.getAllByRole('button', { name: 'Make a role' })[0] as HTMLElement);
    const box = within(await screen.findByRole('dialog', { name: 'Make a role' }));
    await user.type(box.getByLabelText('Name'), 'Panel chair');
    await user.click(box.getByRole('button', { name: 'Make role' }));

    expect(
      (await box.findAllByText('Choose at least one thing the role lets people do.')).length,
    ).toBeGreaterThan(0);
    expect(writes(sent)).toEqual([]);
  });

  it('changes what a shipped role gives, after confirming it is them', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const sent = await openRoles({
      [SHIPPED]: () => {
        calls += 1;
        return calls === 1
          ? problem(403, STEP_UP_NEEDED)
          : ok(
              shipped('reviewer', ['grants.reviews.score'], {
                kind: 'changed',
                id: CHANGED_ID,
              }),
            );
      },
      [STEP_UP]: ok(administrator()),
    });

    await user.click(region('Shipped roles').getByRole('button', { name: 'Change Reviewer' }));
    const box = within(await screen.findByRole('dialog', { name: 'Change Reviewer' }));
    expect(box.queryByLabelText('Name')).toBeNull();
    await user.click(box.getByLabelText('Search across tools'));
    await user.click(box.getByRole('button', { name: 'Save role' }));

    const step = within(await screen.findByRole('dialog', { name: 'Confirm it is you' }));
    await user.type(step.getByLabelText('Password'), 'correct horse battery');
    await user.type(step.getByLabelText(/Code from your authenticator app/), '123456');
    await user.click(step.getByRole('button', { name: 'Confirm it is you' }));

    expect(await screen.findByText('Reviewer was saved.')).toBeTruthy();
    expect(writes(sent)).toEqual([SHIPPED, STEP_UP, SHIPPED]);
    expect(sent.filter(({ key }) => key === SHIPPED).at(-1)?.body).toEqual({
      key: 'reviewer',
      permissions: ['grants.reviews.score'],
    });
    expect(
      region('Shipped roles').getByRole('button', { name: 'Put back as shipped Reviewer' }),
    ).toBeTruthy();
  });

  it('renames a role of its own', async () => {
    const user = userEvent.setup();
    const sent = await openRoles({
      [OWN]: ok({ ...finance, name: 'Budget checker' }),
      [STEP_UP]: ok(administrator()),
    });

    await user.click(
      region('Your own roles').getByRole('button', { name: 'Change Finance officer' }),
    );
    const box = within(await screen.findByRole('dialog', { name: 'Change Finance officer' }));
    const name = box.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Budget checker');
    await user.click(box.getByRole('button', { name: 'Save role' }));

    expect(await screen.findByText('Budget checker was saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === OWN)?.body).toEqual({
      name: 'Budget checker',
      description: 'Reads applications to check budgets.',
      permissions: ['grants.applications.read'],
    });
  });

  it('says why a role someone holds cannot be removed', async () => {
    const user = userEvent.setup();
    await openRoles({
      [REMOVE_OWN]: problem(
        409,
        'Someone holds this role or has been invited with it. Change their roles first.',
      ),
    });

    await user.click(
      region('Your own roles').getByRole('button', { name: 'Remove Finance officer' }),
    );
    const box = within(await screen.findByRole('dialog', { name: 'Remove Finance officer?' }));
    await user.click(box.getByRole('button', { name: 'Remove Finance officer' }));

    expect(await box.findByRole('alert')).toHaveProperty(
      'textContent',
      'Someone holds this role or has been invited with it. Change their roles first.',
    );
  });

  it('removes a role nobody holds', async () => {
    const user = userEvent.setup();
    await openRoles({
      [ROLES]: answer([{ ...finance, holders: 0 }]),
      [REMOVE_OWN]: { status: 204 },
    });

    await user.click(
      region('Your own roles').getByRole('button', { name: 'Remove Finance officer' }),
    );
    const box = within(await screen.findByRole('dialog', { name: 'Remove Finance officer?' }));
    await user.click(box.getByRole('button', { name: 'Remove Finance officer' }));

    expect(await screen.findByText('Finance officer was removed.')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'No roles of your own yet' })).toBeTruthy();
    });
  });
});
