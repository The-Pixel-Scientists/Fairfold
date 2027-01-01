// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Writing an assessment's questions while someone else has changed them.

import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';

setUpConsoleTests();

const ok = (body: unknown) => ({ status: 200, body });
const FORM = '00000000-0000-4000-8000-000000000001';
const STAMP = '2026-10-15T10:00:00.000Z';
const LATER = '2026-10-16T10:00:00.000Z';
const path = `/console/case-assessment-forms/${FORM}`;

const design = {
  id: FORM,
  name: 'Wellbeing',
  purpose: '',
  inUse: true,
  version: null,
  publishedAt: null,
  hasDraft: true,
  updatedAt: '2026-10-14T10:00:00.000Z',
  definition: {
    sections: [
      { id: 's_now', title: 'Now', fields: [{ id: 'f_now', type: 'long_text', label: 'How?' }] },
    ],
  },
  definitionUpdatedAt: STAMP,
};

it('keeps the questions typed when a draft is refused, and saves them on a second press', async () => {
  const user = userEvent.setup();
  let tries = 0;
  stubApi({
    'GET /auth/session': ok(consoleSession({ roles: ['tenant_admin'], modules: ['cases'] })),
    [`GET ${path}`]: ok(design),
    [`PUT ${path}/draft`]: (body) => {
      tries += 1;
      return tries === 1
        ? { status: staleProblem.status, body: { ...staleProblem, requestId: 'req_test' } }
        : ok({ ...design, ...(body as object), definitionUpdatedAt: LATER });
    },
    [`POST ${path}/publish`]: ok({ ...design, version: 1, definitionUpdatedAt: LATER }),
  });
  openConsole(`/northfield/cases/settings/assessments/${FORM}`);
  const question = await screen.findByLabelText('Question');
  await user.clear(question);
  await user.type(question, 'How are things?');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect((await screen.findAllByText(staleProblem.detail)).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('Question')).toHaveProperty('value', 'How are things?');
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Draft saved.')).toBeTruthy();
  const opened = vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.method === 'PUT')
    .map(([, init]) => new Headers(init?.headers).get(openedAtHeader));
  expect(opened).toEqual([STAMP, null]);
});
