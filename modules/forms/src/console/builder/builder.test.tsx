// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saving and publishing a form's draft while a colleague works on it too.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { definition, draft, form, formId, version, versionSummary } from '../fixtures.test.ts';
import { ok, openForms, problem, setUpFormsTests, stubApi } from '../harness.test.tsx';

setUpFormsTests();

const base = `/console/forms/${formId}`;
const SAVE = `PUT ${base}/draft`;
const PUBLISH = `POST ${base}/versions`;
const stale = { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } };
const savedAt = '2027-01-05T09:30:00Z';

type Handlers = Parameters<typeof stubApi>[0];

async function openBuilder(more: Handlers = {}) {
  const sent = stubApi({
    [`GET ${base}`]: ok(form),
    [`GET ${base}/draft`]: ok(draft),
    [`GET ${base}/versions`]: ok({ versions: [versionSummary(1)] }),
    [`GET ${base}/versions/${version(1).id}`]: ok(version(1)),
    'GET /console/form-field-library': ok({ fields: [] }),
    [SAVE]: (body) =>
      ok({ formId, definition: (body as typeof draft).definition, updatedAt: savedAt }),
    ...more,
  });
  openForms(`/forms/${formId}`);
  await screen.findByRole('button', { name: 'Save draft' });
  return () => sent.map(({ key }) => key).filter((key) => key === SAVE || key === PUBLISH);
}

/** When the draft each save was made from had last changed, as the save says. */
const openedAts = () =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));

const press = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole('button', { name }));

const summary = () => screen.findByRole('alert', { name: 'There is a problem' });

describe('a draft a colleague has changed', () => {
  it('is not saved over until the person says so again, with their work kept', async () => {
    const user = userEvent.setup();
    let theirs = true;
    await openBuilder({
      [SAVE]: () => (theirs ? stale : ok({ formId, definition, updatedAt: savedAt })),
    });
    const question = screen.getByRole('textbox', { name: 'Question' });
    await user.type(question, '!');

    await press(user, 'Save draft');

    expect((await summary()).textContent).toContain(staleProblem.detail);
    expect(screen.queryByText(/Check your connection/)).toBeNull();
    expect(question).toHaveProperty('value', 'Did the session help?!');
    theirs = false;
    await press(user, 'Save draft');
    expect(await screen.findByText(/^Saved at /)).toBeTruthy();
    expect(openedAts()).toEqual([draft.updatedAt, null]);
  });

  it('is not published unseen by somebody who changed nothing', async () => {
    const user = userEvent.setup();
    const keys = await openBuilder({ [SAVE]: stale });

    await press(user, 'Publish form');

    expect((await summary()).textContent).toContain(staleProblem.detail);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(keys()).toEqual([SAVE]);
  });
});

describe('a form with no draft', () => {
  it('has nothing to publish, so does not offer to', async () => {
    await openBuilder({
      [`GET ${base}/draft`]: ok({ ...draft, updatedAt: versionSummary(1).publishedAt }),
    });
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Publish form' })).toBeNull();
  });

  it('that somebody else has just published says so', async () => {
    const user = userEvent.setup();
    const words = 'There is no draft to publish.';
    const keys = await openBuilder({
      [`GET ${base}/draft`]: ok(draft),
      [PUBLISH]: problem(409, words),
    });

    await press(user, 'Publish form');
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Publish form' }));

    expect((await within(dialog).findByRole('alert')).textContent).toContain(words);
    expect(keys()).toEqual([SAVE, PUBLISH]);
  });
});
