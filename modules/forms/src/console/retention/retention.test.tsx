// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { form, formId } from '../fixtures.test.ts';
import { ok, openForms, problem, setUpFormsTests, stubApi } from '../harness.test.tsx';

setUpFormsTests();

/** Someone who sets retention and holds nothing else in Forms, as an administrator does. */
const setsRetention = ['forms.retention.manage'];

const kept = {
  id: formId,
  title: form.title,
  respondents: form.respondents,
  status: form.status,
  retentionMonths: form.retentionMonths,
  updatedAt: form.updatedAt,
};

const list = 'GET /console/form-retention';
const one = `GET /console/forms/${formId}/retention`;

describe('how long responses are kept', () => {
  it('opens in place of the forms list for someone who only sets retention', async () => {
    const sent = stubApi({ [list]: ok({ forms: [kept], nextCursor: null }) });
    openForms('/forms', setsRetention);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'How long responses are kept' }),
    ).toBeTruthy();
    const row = await screen.findByRole('row', { name: new RegExp(form.title) });
    expect(within(row).getByText(`${String(form.retentionMonths)} months`)).toBeTruthy();
    expect(
      within(row)
        .getByRole('link', { name: /^Change/ })
        .getAttribute('href'),
    ).toBe(`/forms/${formId}/retention`);
    // Nothing a form builder reads is asked for.
    expect(sent.map(({ key }) => key)).toEqual([list]);
  });

  it('links to the list from the forms list for someone who holds both', async () => {
    stubApi({ 'GET /console/forms': ok({ forms: [], nextCursor: null }) });
    openForms('/forms');

    const link = await screen.findByRole('link', { name: 'Retention' });
    expect(link.getAttribute('href')).toBe('/forms/retention');
  });

  it('changes one form after confirming it is the member', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      [one]: ok(kept),
      [`PUT /console/forms/${formId}/retention`]: (body) => ok({ ...form, ...(body as object) }),
    });
    openForms(`/forms/${formId}/retention`, setsRetention);

    const months = await screen.findByLabelText(/^Months to keep responses/);
    await user.clear(months);
    await user.type(months, '6');
    await user.click(screen.getByRole('button', { name: 'Change retention' }));

    expect(await screen.findByText('Responses are kept for 6 months.')).toBeTruthy();
    expect(sent.at(-1)?.body).toEqual({ retentionMonths: 6 });
  });

  it('is not there for someone who cannot set retention, or for a form in another funder', async () => {
    stubApi({ [one]: problem(404, 'We could not find that.') });
    const first = openForms('/forms/retention', ['forms.forms.manage']);
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
    first.unmount();

    openForms(`/forms/${formId}/retention`, setsRetention);
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy();
  });
});
