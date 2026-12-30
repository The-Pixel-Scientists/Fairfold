// SPDX-License-Identifier: AGPL-3.0-or-later
//
// References for an applicant (ADR 0117): the tab on a submission, and the
// questions a referee is asked. Every name is invented.

import { sessionSchema } from '@pixel-scientists/domain/auth';
import type { ApplicantReferenceList } from '@pixel-scientists/grants/contracts';
import { referenceRefusals, shippedReferenceQuestions } from '@pixel-scientists/grants/contracts';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SESSION } from '../programme/fixtures.ts';
import { consoleSession, problem, stubApi } from '../testing/api.ts';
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
    expect(within(dialog).getByText('The applicant asked to know first')).toBeTruthy();
    expect(within(dialog).getByText(/The email does not say who it is about/)).toBeTruthy();
    await user.click(within(dialog).getByRole('checkbox', { name: /I have told the applicant/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Send the email' }));
    expect(await screen.findByText('We have emailed them a link.')).toBeTruthy();
    expect(sent.find(({ key }) => key === `POST ${at}`)?.body).toEqual({
      name: 'Desmond Achterberg',
      email: 'desmond@example.org',
      capacity: 'Chair of a group we work with',
      project: '',
      namedRefereeId: uuid(952),
      applicantTold: true,
    });
  });

  it('asks for the same tick where the address is not the one the applicant gave', async () => {
    const [named] = list.named;
    const { user } = await openTab({
      [`GET ${at}`]: ok({ ...list, named: [{ ...named, askFirst: false }] }),
    });
    await user.click(
      await screen.findByRole('button', { name: 'Ask for a reference from Desmond Achterberg' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a reference' });
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    await user.type(within(dialog).getByRole('textbox', { name: /email/i }), '.uk');
    expect(within(dialog).getByText('The applicant did not give this address')).toBeTruthy();
    expect(
      within(dialog).getByRole('checkbox', { name: /I have told the applicant/ }),
    ).toBeTruthy();
  });

  it('asks someone they did not name only once the applicant knows', async () => {
    const told = referenceRefusals.told;
    const { user } = await openTab({
      [`POST ${at}`]: problem(400, told, [{ field: 'body.applicantTold', message: told }]),
    });
    await user.click(await screen.findByRole('button', { name: 'Ask for a reference' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask for a reference' });
    expect(within(dialog).getByText('The applicant did not name them')).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox', { name: /name/i }), 'Tegan Gill');
    await user.type(within(dialog).getByRole('textbox', { name: /email/i }), 'tegan@example.org');
    await user.type(within(dialog).getByRole('textbox', { name: /know/i }), 'A neighbour');
    await user.click(within(dialog).getByRole('button', { name: 'Send the email' }));
    expect(await within(dialog).findByRole('link', { name: told })).toBeTruthy();
  });

  describe('asking everyone named', () => {
    const [wary] = list.named;
    const second = {
      id: uuid(953),
      name: 'Tegan Gill',
      email: 'tegan@example.org',
      capacity: 'A neighbour',
      askFirst: false,
    };
    const both = {
      ...list,
      references: [{ ...given, project: 'A lunch club.' }],
      named: [second, ...(wary === undefined ? [] : [wary])],
    };
    const open = async (more: Handlers) => {
      const opened = await openTab({ [`GET ${at}`]: ok(both), ...more });
      const button = { name: 'Ask everyone they named' };
      await opened.user.click(await screen.findByRole('button', button));
      return { ...opened, dialog: await screen.findByRole('dialog', button) };
    };
    const left = (body: unknown) => ({
      ...both,
      named: both.named.filter(({ email }) => email !== (body as { email: string }).email),
    });

    it('emails each their own link once the applicant knows, with the same words', async () => {
      const { user, sent, dialog } = await open({
        [`POST ${at}`]: (body) => ({ status: 201, body: { ...left(body), named: [] } }),
      });
      const box = within(dialog).getByRole<HTMLInputElement>('textbox', { name: /project/ });
      expect(box.value).toBe('A lunch club.');
      const send = within(dialog).getByRole('button', { name: 'Send the emails' });
      await user.click(send);
      expect(await within(dialog).findByRole('link', { name: /^Tell the applicant/ })).toBeTruthy();
      expect(sent.some(({ key }) => key === `POST ${at}`)).toBe(false);

      await user.click(within(dialog).getByRole('checkbox', { name: /I have told/ }));
      await user.click(send);
      expect(
        await screen.findByText('We have emailed Tegan Gill and Desmond Achterberg a link each.'),
      ).toBeTruthy();
      const { capacity, id, name, email } = second;
      expect(sent.filter(({ key }) => key === `POST ${at}`).map(({ body }) => body)).toMatchObject([
        { name, email, capacity, project: 'A lunch club.', namedRefereeId: id },
        { name: 'Desmond Achterberg', project: 'A lunch club.', applicantTold: true },
      ]);
    });

    it('says who was asked when one of them could not be, and asks only the rest again', async () => {
      const { user, sent, dialog } = await open({
        [`POST ${at}`]: (body) =>
          (body as { email: string }).email === second.email
            ? { status: 201, body: left(body) }
            : problem(400, referenceRefusals.applying, [
                { field: 'body.email', message: referenceRefusals.applying },
              ]),
      });
      await user.click(within(dialog).getByRole('checkbox', { name: /I have told/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Send the emails' }));
      expect(
        await within(dialog).findByText(
          /We have asked Tegan Gill\. We could not ask Desmond Achterberg\. This is the address/,
        ),
      ).toBeTruthy();
      expect(within(dialog).queryByText(/tegan@example\.org/)).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Send the emails' }));
      await waitFor(() => {
        const asked = sent.filter(({ key }) => key === `POST ${at}`);
        expect(asked.map(({ body }) => (body as { name: string }).name)).toEqual([
          'Tegan Gill',
          'Desmond Achterberg',
          'Desmond Achterberg',
        ]);
      });
    });
  });

  it('shows what they read about the project and when they were reminded', async () => {
    const waiting = {
      ...given,
      state: 'asked' as const,
      project: 'A lunch club.',
      remindedAt: '2027-01-12T10:00:00.000Z',
      linkEndsAt: '2027-01-19T10:00:00.000Z',
      answeredAt: null,
      answers: [],
    };
    await openTab({ [`GET ${at}`]: ok({ ...list, references: [waiting] }) });
    expect(await screen.findByText('A lunch club.')).toBeTruthy();
    expect(screen.getByText('Reminded')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask everyone they named' })).toBeNull();
  });

  it('says when a reminder could not be delivered', async () => {
    const waiting = {
      ...given,
      state: 'asked' as const,
      remindedAt: '2027-01-12T10:00:00.000Z',
      reminderFailed: true,
      linkEndsAt: '2027-01-19T10:00:00.000Z',
      answeredAt: null,
      answers: [],
    };
    await openTab({ [`GET ${at}`]: ok({ ...list, references: [waiting] }) });
    expect(await screen.findByText(/could not be delivered\. Check the address/)).toBeTruthy();
  });

  it('says a link still out is not needed once the application is over', async () => {
    const waiting = {
      ...given,
      state: 'asked' as const,
      linkEndsAt: '2027-01-19T10:00:00.000Z',
      answeredAt: null,
      answers: [],
    };
    await openTab({ [`GET ${at}`]: ok({ ...list, open: false, references: [waiting] }) });
    expect(await screen.findByText('No longer needed')).toBeTruthy();
    expect(screen.queryByText(/Link works until/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Send a new link/ })).toBeNull();
    expect(screen.getByText(/asks each applicant to name 2 people/)).toBeTruthy();
  });

  it('takes out someone nobody has asked, after asking', async () => {
    const gone = `DELETE /console/submissions/${submission.id}/referees/${uuid(952)}`;
    const { user, sent } = await openTab({ [gone]: ok({ ...list, named: [] }) });
    await user.click(await screen.findByRole('button', { name: 'Take out Desmond Achterberg' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take out Desmond Achterberg?' });
    expect(within(dialog).getByText(/The applicant is not told/)).toBeTruthy();
    expect(sent.some(({ key }) => key === gone)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Take out' }));
    expect(await screen.findByText('Desmond Achterberg is taken out.')).toBeTruthy();
    expect(screen.queryByText('Named by the applicant')).toBeNull();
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
    expect(await screen.findByText('Questions saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key.startsWith('PUT'))?.body).toEqual({
      questions: [...shippedReferenceQuestions, 'Would you fund them?'],
    });
  });
});
