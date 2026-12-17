// SPDX-License-Identifier: AGPL-3.0-or-later

import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { heading, manager, ok } from '../../programme/fixtures.ts';
import { stubApi } from '../../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../../testing/render.tsx';

setUpConsoleTests();

const QUESTION = '0b6f3c1e-58a2-4d1b-9c47-2e8d5f1a7b30';
const ROUND = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const SURVEY = '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';

const venue = {
  id: 'f_venue',
  type: 'single_choice',
  label: 'Where do you meet?',
  required: true,
  identity: false,
  audiences: ['applicant', 'staff', 'reviewer'],
  conditions: [],
  options: [
    { value: 'hall', label: 'A village hall' },
    { value: 'outdoors', label: 'Outdoors' },
  ],
};

const banked = {
  id: QUESTION,
  question: venue,
  topic: 'About your group',
  version: 1,
  retired: false,
  updatedAt: '2026-12-14T10:00:00.000Z',
  uses: { applicationForms: 1, reportForms: 0, surveys: 1 },
};

const api = {
  bank: 'GET /console/question-bank',
  question: `GET /console/question-bank/${QUESTION}`,
  change: `PUT /console/question-bank/${QUESTION}`,
};

describe('the question bank', () => {
  it('leads with its figures and lists each question with where it is asked', async () => {
    stubApi({
      ...manager(),
      [api.bank]: ok({
        questions: [banked],
        topics: ['About your group'],
        figures: { saved: 1, inUse: 1, retired: 0, forms: 2 },
      }),
    });
    openConsole('/northfield/question-bank');
    await heading('Question bank');

    const figures = await screen.findByRole('group', { name: 'The question bank at a glance' });
    expect(within(figures).getByText('Forms using the bank')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Questions in the bank' });
    expect(
      within(table).getByRole('link', { name: 'Where do you meet?' }).getAttribute('href'),
    ).toBe(`/northfield/question-bank/${QUESTION}`);
    expect(within(table).getByText('1 application form and 1 survey')).toBeTruthy();
  });

  it('compares the answers across forms and saves new wording as a version', async () => {
    const sent = stubApi({
      ...manager(),
      [api.question]: ok({
        question: banked,
        usedIn: [
          {
            kind: 'application',
            id: ROUND,
            title: 'Autumn 2026',
            programme: 'Community grants',
            figures: true,
            answered: 4,
            options: [
              { value: 'hall', label: 'A village hall', count: 3 },
              { value: 'outdoors', label: 'Outdoors', count: 1 },
            ],
            total: null,
          },
          {
            kind: 'survey',
            id: SURVEY,
            title: 'Members survey',
            programme: null,
            figures: false,
            answered: 0,
            options: null,
            total: null,
          },
        ],
      }),
      [api.change]: ok({
        ...banked,
        version: 2,
        question: { ...venue, label: 'Where does your group meet?' },
      }),
    });
    const user = userEvent.setup();
    openConsole(`/northfield/question-bank/${QUESTION}`);
    await heading('Where do you meet?');

    const table = await screen.findByRole('table', { name: 'Answers compared across forms' });
    const round = within(table).getByRole('row', { name: /Autumn 2026/ });
    expect(within(round).getByText('75%')).toBeTruthy();
    const survey = within(table).getByRole('row', { name: /Members survey/ });
    expect(within(survey).getByText('You cannot read these answers')).toBeTruthy();

    const label = screen.getByRole('textbox', { name: 'Question' });
    await user.clear(label);
    await user.type(label, 'Where does your group meet?');
    await user.click(screen.getByRole('button', { name: 'Save wording' }));

    expect(await screen.findByText('Saved as version 2.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.change)?.body).toEqual({
      label: 'Where does your group meet?',
      hint: null,
      topic: 'About your group',
      version: 1,
    });
  });
});
