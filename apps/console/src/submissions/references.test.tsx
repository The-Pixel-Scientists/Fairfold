// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for an applicant (ADR 0117): the tab on a submission, and the
// questions a referee is asked. Every name is invented.

import { sessionSchema } from '@pixel-scientists/domain/auth';
import type { ApplicantReferenceList } from '@pixel-scientists/grants/contracts';
import { shippedReferenceQuestions } from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SESSION } from '../programme/fixtures.ts';
import { consoleSession, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import {
  api,
  detail,
  heading,
  manager,
  ok,
  page,
  programmes,
  stages,
  summary,
  uuid,
} from './fixtures.ts';
import type { Handlers } from './fixtures.ts';

setUpConsoleTests();

const submission = detail();
const PATH = `/northfield/submissions/${submission.id}`;
const at = `/console/submissions/${submission.id}/references`;

const given = {
  id: uuid(951),
  name: 'Bronwen Achebe',
  email: 'bronwen@example.org',
  capacity: 'A partner on their last project',
  state: 'given',
  askedAt: '2026-12-20T10:00:00.000Z',
  askedBy: 'Ada Reed',
  asks: 1,
  linkEndsAt: null,
  answeredAt: '2026-12-22T10:00:00.000Z',
  answers: [
    { question: 'How do you know them?', answer: 'We ran a project together.' },
    { question: 'Is there anything else we should know?', answer: '' },
  ],
} as const;
const list: ApplicantReferenceList = {
  open: true,
  wanted: 2,
  references: [{ ...given, answers: [...given.answers] }],
  named: [
    {
      id: uuid(952),
      name: 'Desmond Achterberg',
      email: 'desmond@example.org',
      capacity: 'Chair of a group we work with',
      askFirst: true,
    },
  ],
  questions: ['How do you know them?'],
};

const reads: Handlers = {
  ...manager(),
  [api.programmes]: ok(programmes),
  [api.stages]: ok({ stages }),
  [api.one(submission.id)]: ok(submission),
  [api.files(submission.id)]: ok({ attachments: [] }),
  [api.assignments(submission.id)]: ok({ assignments: [] }),
  [api.list()]: ok(page([summary(1)])),
  [`GET ${at}`]: ok(list),
};
const openTab = async (more: Handlers = {}) => {
  const user = userEvent.setup();
  const sent = stubApi({ ...reads, ...more });
  openConsole(PATH);
  await user.click(await screen.findByRole('tab', { name: 'References' }));
  return { user, sent };
};

describe('an application’s references', () => {
  it('shows what a referee said and left out, and who reads it', async () => {
    await openTab();
    expect(await screen.findByText('We ran a project together.')).toBeTruthy();
    expect(screen.getByText('They left this out.')).toBeTruthy();
    expect(screen.getByText(/Reviewers and the applicant do not see it here/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send a new link to Bronwen Achebe' })).toBeNull();
  });

  it('asks someone the applicant named, after saying they wanted to be told first', async () => {
    const { user, sent } = await openTab({ [`POST ${at}`]: { status: 201, body: list } });
    await user.click(
      await screen.findByRole('button', { name: 'Ask for a reference from Desmond Achterberg' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a reference' });
    expect(within(dialog).getByText('Tell the applicant first')).toBeTruthy();
    expect(within(dialog).getByText(/The email does not say who it is about/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Send the email' }));
    expect(await screen.findByText('We have emailed them a link.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${at}`)?.body).toEqual({
      name: 'Desmond Achterberg',
      email: 'desmond@example.org',
      capacity: 'Chair of a group we work with',
      namedRefereeId: uuid(952),
    });
  });

  it('leads to the questions where there are none to ask', async () => {
    await openTab({ [`GET ${at}`]: ok({ ...list, references: [], questions: [] }) });
    const link = await screen.findByRole('link', { name: /Reference questions/ });
    expect(link.getAttribute('href')).toBe('/northfield/reference-questions');
  });

  it('is not offered to someone who only reads applications', async () => {
    const session = consoleSession();
    const without = sessionSchema.parse({
      ...session,
      permissions: session.permissions.filter((item) => item !== 'grants.applications.triage'),
    });
    const sent = stubApi({ ...reads, [SESSION]: ok(without) });
    openConsole(PATH);
    expect(await screen.findByRole('tab', { name: 'Application' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'References' })).toBeNull();
    expect(sent.some(({ key }) => key === `GET ${at}`)).toBe(false);
  });
});

describe('the questions a referee is asked', () => {
  const questions = { questions: [...shippedReferenceQuestions], updatedAt: null };

  it('adds one, and refuses the same one twice', async () => {
    const user = userEvent.setup();
    const sent = stubApi({
      ...reads,
      'GET /console/reference-questions': ok(questions),
      'PUT /console/reference-questions': (body) =>
        ok({ ...(body as object), updatedAt: '2026-12-29T18:00:00.000Z' }),
    });
    openConsole('/northfield/reference-questions');
    await heading('Reference questions');
    await user.click(await screen.findByRole('button', { name: 'Add a question' }));
    const box = screen.getByRole('textbox', { name: 'Question 5' });
    await user.type(box, shippedReferenceQuestions[0] ?? '');
    await user.click(screen.getByRole('button', { name: 'Save the questions' }));
    expect(await screen.findByRole('link', { name: /You already ask this/ })).toBeTruthy();
    expect(sent.some(({ key }) => key.startsWith('PUT'))).toBe(false);

    await user.clear(box);
    await user.type(box, 'Would you fund them?');
    await user.click(screen.getByRole('button', { name: 'Save the questions' }));
    expect(await screen.findByText('Questions saved')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({
      questions: [...shippedReferenceQuestions, 'Would you fund them?'],
    });
  });
});
