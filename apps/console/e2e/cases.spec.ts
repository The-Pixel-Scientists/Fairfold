// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management in a real browser (ADR 0081), with the API's answers
// stubbed (cases-api.ts): a referral taken in, someone put to work on it, a
// note written and the case closed; then a restricted case found and opened
// in an emergency, and that use of it checked by someone else.

import { expect as strictExpect, test } from '../../../scripts/e2e/fixtures.ts';

import {
  assessmentId,
  CASE_PAGE,
  caseId,
  CLIENT,
  grantId,
  outcomeId,
  responseId,
  SERVICE,
  stubCases,
} from './cases-api.ts';

const expect = strictExpect.configure({ timeout: 15_000 });

test('takes in a referral from a form, and starts work only once someone is chosen', async ({
  page,
}) => {
  const cases = await stubCases(page);
  await page.goto('/northfield/cases');
  await page.getByRole('link', { name: 'Look at them' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Rosalind Demo' })).toBeVisible();
  await page.getByRole('link', { name: 'Check and add Rosalind Demo' }).click();

  // The answers are in the boxes, for a person to check before anything is saved.
  await expect(page.getByLabel('First name')).toHaveValue('Rosalind');
  await page.getByLabel('First name').fill('Rosalind Ann');
  // A priority is a person's to give, so the form asks for one.
  await page.getByRole('button', { name: 'Add the referral' }).click();
  await expect(page.getByRole('link', { name: 'Choose a priority.' })).toBeVisible();
  await page.getByLabel('Priority').selectOption({ label: 'Normal' });
  await page.getByRole('button', { name: 'Add the referral' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rosalind Ann Demo' })).toBeVisible();
  const made = cases.sent.find(({ key }) => key === 'POST /console/cases');
  expect(made?.body).toMatchObject({
    formResponseId: responseId,
    client: { givenName: 'Rosalind Ann', familyName: 'Demo' },
    reason: 'I would like someone to help me with my letters.',
  });

  await page.getByRole('button', { name: 'Start working with them' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start working with them' });
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeFocused();
  expect(cases.sent.some(({ key }) => key.endsWith('/move'))).toBe(false);
  await dialog.getByLabel('Who will work with them').selectOption({ label: 'Ada Lovelace' });
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Close the case' })).toBeVisible();
});

test('writes a note, and closes a case only with an answer for each outcome', async ({ page }) => {
  const cases = await stubCases(page);
  await page.goto(CASE_PAGE);
  await expect(page.getByText('Serious: Risk of self-harm')).toBeVisible();
  await expect(page.getByText('Text only, and never leave a voicemail.').first()).toBeVisible();

  await page.getByRole('tab', { name: /^Notes/ }).click();
  await page.getByRole('button', { name: 'Add a note' }).click();
  const writing = page.getByRole('dialog', { name: 'Add a note' });
  await writing.getByLabel('Kind of contact').selectOption({ label: 'Phone call' });
  await writing.getByLabel('Note', { exact: true }).fill('She has a date for the move.');
  await writing.getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(writing).toBeHidden();
  await expect(page.getByText('She has a date for the move.')).toBeVisible();

  await page.getByRole('button', { name: 'Close the case' }).click();
  const closing = page.getByRole('dialog', { name: 'Close this case' });
  await expect(closing.getByText(/1 goal still being worked on/)).toBeVisible();
  await closing.getByRole('button', { name: 'Close the case' }).click();
  await expect(closing.getByRole('alert')).toBeFocused();
  await closing.getByLabel('Why it is ending').selectOption({ label: 'Got the help they wanted' });
  await closing.getByRole('radio', { name: 'Reached', exact: true }).check();
  await closing.getByLabel('Summary').fill('Moved, and settled.');
  await closing.getByRole('button', { name: 'Close the case' }).click();
  await expect(closing).toBeHidden();
  const closed = cases.sent.filter(({ key }) => key.endsWith('/close')).at(-1);
  expect(closed?.body).toMatchObject({
    reason: 'done',
    summary: 'Moved, and settled.',
    outcomes: [{ outcomeId, result: 'reached' }],
  });
  await expect(page.getByRole('button', { name: 'Open again' })).toBeVisible();
});

test('emails reminders only once the service is set to and the person has agreed', async ({
  page,
}) => {
  const cases = await stubCases(page);
  const last = (method: string) =>
    cases.sent.findLast(({ key }) => key.startsWith(method))?.body as Record<string, unknown>;

  // Whoever turns them on reads the email first, and is told what else to check.
  await page.goto('/northfield/cases/settings/services');
  await page.getByRole('button', { name: `Change ${SERVICE.name}` }).click();
  const settings = page.getByRole('dialog');
  const days = settings.getByLabel('Appointment reminders by email');
  await days.selectOption({ label: 'Send none' });
  await expect(settings.getByText('What they are sent')).toBeHidden();
  await days.selectOption({ label: 'Send 3 days before' });
  await expect(settings.getByText('Subject: Appointment reminder')).toBeVisible();
  await settings.getByRole('button', { name: 'Save service' }).click();
  await expect(settings).toBeHidden();
  expect(last('PUT')).toMatchObject({ reminderDays: 3 });

  await page.goto(CASE_PAGE);
  await expect(page.getByText('Agreed, emailed the day before')).toBeVisible();
  await page.getByRole('button', { name: 'Change their details' }).click();
  const details = page.getByRole('dialog');
  const agreed = details.getByLabel('They agreed to be emailed reminders');
  await expect(agreed).toBeChecked();
  // An agreement with nowhere to send to is refused beside the address.
  await details.getByLabel('Email', { exact: false }).first().fill('');
  await details.getByRole('button', { name: 'Save details' }).click();
  await expect(details.getByRole('alert')).toContainText('or untick reminders');
  await agreed.uncheck();
  await details.getByRole('button', { name: 'Save details' }).click();
  await expect(details).toBeHidden();
  expect(last('PUT')).toMatchObject({ email: '', emailReminders: false });
  await expect(page.getByText('Not agreed, so none are sent')).toBeVisible();

  await page.getByRole('tab', { name: /^Appointments/ }).click();
  await expect(page.getByText(/^Reminder sent /)).toBeVisible();
});

test('finishes an assessment once its questions are answered, and goes back to the case', async ({
  page,
}) => {
  const cases = await stubCases(page);
  await page.goto(`${CASE_PAGE}/assessments/${assessmentId}`);
  await page.getByRole('button', { name: 'Finish the assessment' }).click();
  await expect(page.getByRole('alert')).toBeFocused();
  await page.getByLabel('How are you sleeping?').fill('Better since the move.');
  await page.getByRole('button', { name: 'Finish the assessment' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Finish it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: CLIENT })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(cases.sent.find(({ key }) => key.startsWith('PUT '))?.body).toMatchObject({
    answers: { f_sleep: 'Better since the move.' },
    finish: true,
  });
});

test('opens a restricted case in an emergency, to read and not to change', async ({ page }) => {
  const cases = await stubCases(page);
  await page.goto('/northfield/cases/look-up');
  await page.getByLabel('First and family name').fill(CLIENT);
  await page.getByRole('button', { name: 'Look', exact: true }).click();
  await expect(page.getByText(/^1 restricted case matches\./)).toBeVisible();
  // The answer says there is a case and who has it, and never whose it is.
  await expect(page.getByRole('table')).not.toContainText(CLIENT);

  await page.getByRole('button', { name: 'Open K7F-2QM' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').selectOption({ label: 'Risk to life' });
  await dialog.getByRole('textbox').fill('A neighbour rang, and nobody on the case is answering.');
  await dialog.getByRole('button', { name: 'Open record in an emergency' }).click();
  await page.getByRole('dialog').getByRole('button').last().click();

  await expect(page.getByRole('heading', { level: 1, name: CLIENT })).toBeVisible();
  await expect(page.getByText(/You opened this in an emergency/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close the case' })).toHaveCount(0);
  const opened = cases.sent.find(({ key }) => key === 'POST /console/break-glass');
  expect(opened?.body).toMatchObject({ recordType: 'cases.case', recordId: caseId });
});

test('shows whoever checks an emergency why it was opened, and never which case', async ({
  page,
}) => {
  await stubCases(page, { permissions: ['platform.break_glass.review'] });
  await page.goto('/northfield/emergency-access');
  await page.getByRole('link', { name: 'Grace Hopper' }).click();
  await expect(page).toHaveURL(new RegExp(`/emergency-access/${grantId}$`));
  await expect(page.getByText('A neighbour rang, and nobody on the case')).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('K7F-2QM');
  expect(await page.content()).not.toContain(caseId);
  await page.getByRole('button', { name: 'Record your answer' }).click();
  await expect(page.getByRole('main').getByRole('alert').first()).toBeFocused();
});
