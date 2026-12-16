// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The governance screens in a real browser, with the API's answers stubbed
// (governance-tool-api.ts): a funder that keeps the group, meeting, decision and
// rule a member makes. Every spec also fails on a Content Security Policy
// violation, so the screens are checked under the production policy in
// console-production.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';

import { boardId, meetingId, personId, stubGovernance } from './governance-tool-api.ts';

/** Each page loads its code when it is first opened, which a busy machine or a development server's first compile can slow past five seconds. */
const expect = strictExpect.configure({ timeout: 15_000 });

test.describe('boards, meetings and decisions', () => {
  test('adds a group, plans a meeting, records a decision and approves the minutes', async ({
    page,
  }) => {
    const governance = await stubGovernance(page);
    await page.goto('/northfield/governance');

    await expect(page.getByText('No boards or groups yet')).toBeVisible();
    await page.getByRole('button', { name: 'Add a board or group' }).click();
    const boardDialog = page.getByRole('dialog', { name: 'Add a board or group' });
    await boardDialog.getByRole('button', { name: 'Add group' }).click();
    await expect(boardDialog.getByRole('alert')).toBeFocused();

    await boardDialog.getByLabel('Name', { exact: true }).fill('Grants circle');
    await boardDialog.getByLabel('Kind of group').fill('Circle');
    await boardDialog.getByRole('button', { name: 'Add group' }).click();

    await expect(page).toHaveURL(new RegExp(`/northfield/governance/${boardId}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Grants circle' })).toBeVisible();
    await expect(page.getByText('No meetings yet')).toBeVisible();

    await page.getByRole('button', { name: 'Plan a meeting' }).click();
    const meetingDialog = page.getByRole('dialog', { name: 'Plan a meeting' });
    await meetingDialog.getByLabel('Title').fill('Winter meeting');
    await meetingDialog.getByLabel('Date').fill('2026-12-01');
    await meetingDialog.getByRole('button', { name: 'Add an agenda item' }).click();
    await meetingDialog.getByLabel('Item 1', { exact: true }).fill('Awards over the limit');
    await meetingDialog.getByRole('button', { name: 'Plan meeting' }).click();

    await expect(page).toHaveURL(new RegExp(`/northfield/governance/meetings/${meetingId}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Winter meeting' })).toBeVisible();
    await expect(page.getByText('Awards over the limit')).toBeVisible();

    await page.getByRole('button', { name: 'Record a decision' }).click();
    const decisionDialog = page.getByRole('dialog', { name: 'Record a decision' });
    await decisionDialog.getByLabel('What was decided').fill('Award to the lunch club');
    await decisionDialog.getByLabel('Outcome').fill('Carried');
    await decisionDialog.getByRole('button', { name: 'Record decision' }).click();
    await expect(decisionDialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Award to the lunch club' })).toBeVisible();

    await page.getByRole('button', { name: 'Write the minutes' }).click();
    const minutesDialog = page.getByRole('dialog', { name: 'Minutes' });
    await minutesDialog.getByLabel('Minutes').fill('All awards approved.');
    await minutesDialog.getByRole('button', { name: 'Save minutes' }).click();
    await expect(minutesDialog).toBeHidden();

    await page.getByRole('button', { name: 'Approve the minutes' }).click();
    await page
      .getByRole('dialog', { name: 'Approve these minutes?' })
      .getByRole('button', { name: 'Approve minutes' })
      .click();
    await expect(page.getByText('The minutes are approved')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record a decision' })).toHaveCount(0);

    expect(governance.sent.find(({ key }) => key === 'POST /console/boards')?.body).toMatchObject({
      name: 'Grants circle',
      kind: 'Circle',
    });
    expect(
      governance.sent.find(({ key }) => key === 'POST /console/board-decisions')?.body,
    ).toMatchObject({ boardId, meetingId, outcome: 'Carried', votes: null });
  });

  test('gives a member who only reads no controls to change anything', async ({ page }) => {
    await stubGovernance(page, { permissions: ['governance.records.read'] });
    await page.goto('/northfield/governance');

    await expect(page.getByText('No boards or groups yet')).toBeVisible();
    await expect(page.getByRole('button', { name: /board|group/i })).toHaveCount(0);
  });
});

test.describe('the people in governance', () => {
  test('seats a member, names their vote and records an interest they declared', async ({
    page,
  }) => {
    const governance = await stubGovernance(page);
    await page.goto('/northfield/governance');
    await page.getByRole('button', { name: 'Add a board or group' }).click();
    const boardDialog = page.getByRole('dialog', { name: 'Add a board or group' });
    await boardDialog.getByLabel('Name', { exact: true }).fill('Grants circle');
    await boardDialog.getByRole('button', { name: 'Add group' }).click();
    await expect(page.getByText('No members yet')).toBeVisible();

    await page.getByRole('button', { name: 'Add a member' }).click();
    const memberDialog = page.getByRole('dialog', { name: 'Add a member' });
    await memberDialog.getByRole('combobox', { name: /Person/ }).fill('Somerville');
    await page.getByRole('option', { name: /Mary Somerville/ }).click();
    await memberDialog.getByLabel('Role on this group').fill('Convenor');
    await memberDialog.getByLabel(/From/).fill('2026-01-01');
    await memberDialog.getByRole('button', { name: 'Add member' }).click();
    await expect(memberDialog).toBeHidden();
    const seat = page
      .getByRole('table', { name: 'Members of this group' })
      .getByRole('row', { name: /Mary Somerville/ });
    await expect(seat).toContainText('Convenor');

    await page.getByRole('button', { name: 'Record a decision' }).click();
    const decisionDialog = page.getByRole('dialog', { name: 'Record a decision' });
    await decisionDialog.getByLabel('What was decided').fill('Award to the lunch club');
    await decisionDialog.getByLabel('Outcome').fill('Carried');
    await decisionDialog.getByLabel('Date').fill('2026-12-01');
    await decisionDialog.getByLabel('Mary Somerville').selectOption('recused');
    await decisionDialog.getByRole('button', { name: 'Record decision' }).click();
    await expect(decisionDialog).toBeHidden();
    await expect(page.getByText('Took no part: Mary Somerville')).toBeVisible();

    await page.goto('/northfield/governance/interests');
    await expect(page.getByText('No interests declared yet')).toBeVisible();
    await page.getByRole('button', { name: 'Record an interest' }).click();
    const interestDialog = page.getByRole('dialog', { name: 'Record an interest' });
    await interestDialog.getByRole('combobox', { name: /Person/ }).fill('Somerville');
    await page.getByRole('option', { name: /Mary Somerville/ }).click();
    await interestDialog.getByLabel('Kind of interest').fill('Kinship');
    await interestDialog.getByLabel('What the interest is').fill('Sister of an applicant.');
    await interestDialog.getByLabel('Declared on').fill('2026-12-01');
    await interestDialog.getByRole('button', { name: 'Record interest' }).click();
    await expect(interestDialog).toBeHidden();
    await expect(
      page.getByRole('table', { name: 'Declared interests' }).getByRole('row', { name: /Kinship/ }),
    ).toContainText('Mary Somerville');

    expect(
      governance.sent.find(({ key }) => key === `POST /console/boards/${boardId}/members`)?.body,
    ).toEqual({
      personId,
      role: 'Convenor',
      startedOn: '2026-01-01',
      endedOn: null,
      termEndsOn: null,
    });
    expect(
      governance.sent.find(({ key }) => key === 'POST /console/board-decisions')?.body,
    ).toMatchObject({ votes: null, namedVotes: [{ personId, choice: 'recused' }] });
    expect(
      governance.sent.find(({ key }) => key === 'POST /console/declared-interests')?.body,
    ).toMatchObject({ personId, nature: 'Kinship', endedOn: null });
  });

  test('keeps the register from a member without the permission', async ({ page }) => {
    await stubGovernance(page, { permissions: ['governance.records.read'] });
    await page.goto('/northfield/governance/interests');

    await expect(page.getByText('You cannot see the register of interests')).toBeVisible();
  });
});

test.describe('delegated authority', () => {
  test('writes a rule held by a team', async ({ page }) => {
    const governance = await stubGovernance(page);
    await page.goto('/northfield/governance/delegations');

    await expect(page.getByText('With no rule, an approval takes 2 people')).toBeVisible();
    await page.getByRole('button', { name: 'Add a rule' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a rule' });
    await dialog.getByLabel('What is approved').fill('Pay a supplier');
    await dialog.getByLabel('Applies to').selectOption('payment');
    await dialog.getByLabel(/Up to/).fill('25,000');
    await dialog.getByLabel('Held by').selectOption('team');
    await dialog.getByLabel('Which one').selectOption({ label: 'Finance team' });
    await dialog.getByRole('button', { name: 'Add rule' }).click();
    await expect(dialog).toBeHidden();

    const row = page
      .getByRole('table', { name: 'Delegation rules' })
      .getByRole('row', { name: /Pay a supplier/ });
    await expect(row).toContainText('Up to £25,000');
    await expect(row).toContainText('Finance team');
    expect(
      governance.sent.find(({ key }) => key === 'POST /console/delegation-rules')?.body,
    ).toMatchObject({ action: 'payment', ceilingMinor: 2_500_000, holderKind: 'team' });
  });
});
