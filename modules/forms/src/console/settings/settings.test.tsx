// SPDX-License-Identifier: AGPL-3.0-or-later

import { staleProblem } from '@pixel-scientists/domain/api';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { form, formId } from '../fixtures.test.ts';
import { id, ok, openForms, problem, setUpFormsTests, stale, stubApi } from '../harness.test.tsx';

setUpFormsTests();

const base = `/console/forms/${formId}`;

describe('the settings page', () => {
  it('shows times in UK time and sends them as UTC', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`GET ${base}`]: ok({ ...form, closesAt: '2027-03-28T01:30:00Z' }),
      [`PUT ${base}/settings`]: (body) => ok({ ...form, ...(body as object) }),
    });
    openForms(`/forms/${formId}/settings`);

    const closes = await screen.findByLabelText<HTMLInputElement>(/^Closes/);
    expect(closes.value).toBe('2027-03-28T02:30');
    fireEvent.change(screen.getByLabelText(/^Opens/), { target: { value: '2027-03-01T09:00' } });
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `PUT ${base}/settings`)?.body).toMatchObject({
      title: 'Drop-in feedback',
      opensAt: '2027-03-01T09:00:00Z',
      closesAt: '2027-03-28T01:30:00Z',
    });
  });

  it("says what is wrong in the catalogue's words and links the summary to the field", async () => {
    const user = userEvent.setup();
    stubApi({ [`GET ${base}`]: ok(form) });
    openForms(`/forms/${formId}/settings`);

    const title = await screen.findByLabelText('Title');
    await user.clear(title);
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Enter a title for the form.');
    expect(alert.querySelector('a')?.getAttribute('href')).toBe('#settings-title');
  });

  it('sends places, one response each, the closed message, receipts and follow-up', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`GET ${base}`]: ok(form),
      [`PUT ${base}/settings`]: (body) => ok({ ...form, ...(body as object) }),
    });
    openForms(`/forms/${formId}/settings`);

    const places = await screen.findByLabelText(/^Places/);
    await user.type(places, 'forty');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Enter a whole number.');
    expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);

    await user.clear(places);
    expect(screen.queryByLabelText(/^Keep a waiting list/)).toBeNull();
    await user.type(places, '40');
    await user.click(screen.getByLabelText(/^Keep a waiting list/));
    await user.click(screen.getByLabelText('Take one response from each person'));
    await user.type(screen.getByLabelText(/^Message once the form/), 'Join the waiting list.');
    await user.click(screen.getByLabelText(/^Email people to say/));
    await user.click(screen.getByLabelText('Follow up each response'));
    await user.click(screen.getByRole('button', { name: 'Save settings' }));

    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toMatchObject({
      responseLimit: 40,
      waitingList: true,
      oneEach: true,
      closedMessage: 'Join the waiting list.',
      sendReceipt: true,
      followUp: true,
    });

    // Anyone can answer now, so nobody knows who has.
    await user.click(screen.getByRole('radio', { name: 'Anyone, without signing in' }));
    expect(screen.queryByLabelText('Take one response from each person')).toBeNull();
    expect(screen.queryByLabelText(/^Email people to say/)).toBeNull();
    expect(screen.queryByLabelText(/^Keep a waiting list/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => {
      expect(sent.filter(({ key }) => key.startsWith('PUT')).at(-1)?.body).toMatchObject({
        respondents: 'anonymous',
        waitingList: false,
        oneEach: false,
      });
    });
  });

  it('says when somebody else has changed the form, keeps what was typed, and then saves it', async () => {
    const user = userEvent.setup();
    const save = `PUT ${base}/settings`;
    const sent = stubApi({
      [`GET ${base}`]: ok(form),
      [save]: (body, all) =>
        all.filter(({ key }) => key === save).length === 1
          ? stale
          : ok({ ...form, ...(body as object), updatedAt: '2027-02-01T09:00:00Z' }),
      [`PUT ${base}/retention`]: (body) => ok({ ...form, ...(body as object) }),
    });
    openForms(`/forms/${formId}/settings`);

    const title = await screen.findByLabelText<HTMLInputElement>('Title');
    await user.clear(title);
    await user.type(title, 'Feedback after a session');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
    expect(title.value).toBe('Feedback after a session');

    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    // One form holds both, so the other box goes on from this save.
    await user.click(screen.getByRole('button', { name: 'Change retention' }));
    expect(await screen.findByText(/^Responses are kept for/)).toBeTruthy();
    expect(sent.filter(({ key }) => key.startsWith('PUT')).map(({ openedAt }) => openedAt)).toEqual(
      [form.updatedAt, null, '2027-02-01T09:00:00Z'],
    );
  });

  it('says that the link changes with whether people must sign in', async () => {
    const user = userEvent.setup();
    stubApi({ [`GET ${base}`]: ok(form) });
    openForms(`/forms/${formId}/settings`);

    await user.click(await screen.findByLabelText('Anyone, without signing in'));
    expect(screen.getByText('The form’s link will change')).toBeTruthy();
    expect(screen.getByText(/To keep a waiting list, let only people who sign in/)).toBeTruthy();

    await user.click(screen.getByLabelText('People who sign in'));
    expect(screen.queryByText('The form’s link will change')).toBeNull();
  });

  it('closes a form only after asking, and shows the time it closed', async () => {
    const user = userEvent.setup();
    const open = { ...form, status: 'published', latestVersion: 1 };
    const sent = stubApi({
      [`GET ${base}`]: ok(open),
      [`POST ${base}/close`]: ok({ ...open, closesAt: '2026-01-05T09:00:00Z' }),
    });
    openForms(`/forms/${formId}/settings`);

    await user.click(await screen.findByRole('button', { name: 'Close form now' }));
    const dialog = await screen.findByRole('dialog', { name: 'Close this form now?' });
    expect(sent.some(({ key }) => key.startsWith('POST'))).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Close form' }));

    expect(await screen.findByText('The form is closed.')).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/^Closes/).value).toBe('2026-01-05T09:00');
    expect(screen.queryByRole('button', { name: 'Close form now' })).toBeNull();
  });

  it('archives a form, takes its settings away and brings it back', async () => {
    const user = userEvent.setup();
    stubApi({
      [`GET ${base}`]: ok(form),
      [`POST ${base}/archive`]: ok({ ...form, archivedAt: '2027-02-01T09:00:00Z' }),
      [`POST ${base}/restore`]: ok(form),
    });
    openForms(`/forms/${formId}/settings`);

    await user.click(await screen.findByRole('button', { name: 'Archive form' }));
    const dialog = await screen.findByRole('dialog', { name: 'Archive this form?' });
    await user.click(within(dialog).getByRole('button', { name: 'Archive form' }));

    expect(await screen.findByText('This form is archived')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Bring this form back' }));
    expect(await screen.findByRole('button', { name: 'Save settings' })).toBeTruthy();
  });

  it('copies a form under a title of its own, and opens the copy', async () => {
    const user = userEvent.setup();
    const copy = { ...form, id: id(2), title: 'Next year' };
    const sent = stubApi({
      [`GET ${base}`]: ok(form),
      [`POST ${base}/copy`]: { status: 201, body: copy },
      [`GET /console/forms/${id(2)}*`]: problem(404, 'Not found.'),
    });
    openForms(`/forms/${formId}/settings`);

    await user.click(await screen.findByRole('button', { name: 'Copy form' }));
    const dialog = await screen.findByRole('dialog', { name: 'Copy this form' });
    const title = within(dialog).getByLabelText<HTMLInputElement>('Title of the copy');
    expect(title.value).toBe('Copy of Drop-in feedback');
    await user.clear(title);
    await user.type(title, 'Next year');
    await user.click(within(dialog).getByRole('button', { name: 'Copy form' }));

    await waitFor(() => {
      expect(window.location.pathname).toBe(`/forms/${id(2)}`);
    });
    const sentCopy = sent.find(({ key }) => key === `POST ${base}/copy`);
    expect(sentCopy?.body).toEqual({ title: 'Next year' });
    expect(sentCopy?.idempotencyKey).toBeTruthy();
  });

  it('changes retention after confirming it is the member, and keeps within the range', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [`GET ${base}`]: ok(form),
      [`PUT ${base}/retention`]: (body) => ok({ ...form, ...(body as object) }),
    });
    openForms(`/forms/${formId}/settings`);

    const months = await screen.findByLabelText(/^Months to keep responses/);
    await user.clear(months);
    await user.type(months, '0');
    await user.click(screen.getByRole('button', { name: 'Change retention' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(sent.some(({ key }) => key.endsWith('/retention'))).toBe(false);

    await user.clear(months);
    await user.type(months, '24');
    await user.click(screen.getByRole('button', { name: 'Change retention' }));
    expect(await screen.findByText('Responses are kept for 24 months.')).toBeTruthy();
  });

  it('tells someone who cannot change retention how long responses are kept, with no box', async () => {
    stubApi({ [`GET ${base}`]: ok({ ...form, retentionMonths: 1 }) });
    openForms(`/forms/${formId}/settings`, ['forms.forms.manage']);

    expect(await screen.findByText('Responses are kept for 1 month, then deleted.')).toBeTruthy();
    expect(screen.queryByLabelText(/^Months to keep responses/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change retention' })).toBeNull();
  });

  it('shows the not-found page for a form in another funder', async () => {
    stubApi({ [`GET ${base}`]: problem(404, 'We could not find that.') });
    openForms(`/forms/${formId}/settings`);

    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  });
});
