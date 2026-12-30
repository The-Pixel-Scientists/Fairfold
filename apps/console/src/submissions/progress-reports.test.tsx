// SPDX-License-Identifier: AGPL-3.0-or-later

import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { reportMessages } from '@pixel-scientists/grants/contracts';

import { stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, detail, manager, ok, page, programmes, stages, summary, uuid } from './fixtures.ts';

setUpConsoleTests();

const one = detail();
const PATH = `/northfield/submissions/${one.id}`;
const REPORTS = `/console/submissions/${one.id}/progress-reports`;

const report = (n: number, change: object = {}) => ({
  id: uuid(800 + n),
  title: `Year ${String(n)} report`,
  dueOn: '2027-06-30',
  state: 'due',
  step: 'upcoming',
  submittedAt: null,
  opensOn: '2027-06-16',
  writable: false,
  returnNotes: [],
  covers: null,
  daysLate: -30,
  body: null,
  definition: null,
  answers: {},
  reviewedAt: null,
  reminders: 0,
  remindedAt: null,
  ...change,
});

const sent = report(1, {
  state: 'submitted',
  step: 'to_review',
  submittedAt: '2027-06-20T09:00:00.000Z',
  daysLate: -10,
  body: 'Progress report: Year 1 report\n\nSynthetic report: the hall roof is mended',
});

const reads = (more: Record<string, unknown> = {}) =>
  stubApi({
    ...manager(),
    [api.programmes]: ok(programmes),
    [api.stages]: ok({ stages }),
    [api.one(one.id)]: ok(one),
    [api.files(one.id)]: ok({ attachments: [] }),
    [api.assignments(one.id)]: ok({ assignments: [] }),
    [api.list()]: ok(page([summary(1)])),
    [`GET ${REPORTS}`]: ok({
      awarded: true,
      reports: [sent, report(2, { daysLate: 5, step: 'overdue' })],
    }),
    ...more,
  });

async function openTab() {
  const user = userEvent.setup();
  openConsole(PATH);
  await screen.findByRole('tabpanel', { name: 'Application' });
  await user.click(screen.getByRole('tab', { name: 'Progress reports' }));
  return { user, panel: within(screen.getByRole('tabpanel', { name: 'Progress reports' })) };
}

describe('a submission’s progress reports', () => {
  it('shows each report with its step, and the text of a sent one without its title line', async () => {
    reads();
    const { panel } = await openTab();

    expect(await panel.findByRole('heading', { name: 'Year 1 report' })).toBeTruthy();
    expect(panel.getByText('Synthetic report: the hall roof is mended')).toBeTruthy();
    expect(panel.queryByText(/Progress report: Year 1/)).toBeNull();
    expect(panel.getByText('Due 30 June 2027. 5 days late.')).toBeTruthy();
    expect(panel.getByText('Overdue')).toBeTruthy();
  });

  it('shows the answers of a report sent on its form', async () => {
    const onForm = report(3, {
      state: 'submitted',
      step: 'to_review',
      submittedAt: '2027-06-20T09:00:00.000Z',
      definition: {
        sections: [
          {
            id: 's_reach',
            title: 'Reach',
            conditions: [],
            fields: [
              {
                id: 'f_people',
                type: 'number',
                label: 'How many people took part?',
                required: true,
                identity: false,
                audiences: ['applicant', 'staff', 'reviewer'],
                conditions: [],
                wholeNumber: true,
              },
            ],
          },
        ],
      },
      answers: { f_people: 40 },
    });
    reads({ [`GET ${REPORTS}`]: ok({ awarded: true, reports: [onForm] }) });
    const { panel } = await openTab();

    expect(await panel.findByText('How many people took part?')).toBeTruthy();
    expect(panel.getByText('40')).toBeTruthy();
  });

  it('moves the due date of a report not yet sent, with a reason', async () => {
    const late = report(2, { daysLate: 5, step: 'overdue' });
    const url = `PUT ${REPORTS}/${late.id}/due-date`;
    const calls = reads({ [url]: ok({ ...late, dueOn: '2027-07-31', step: 'upcoming' }) });
    const { user, panel } = await openTab();
    await panel.findByRole('heading', { name: 'Year 2 report' });
    // One already sent does not move.
    await user.click(panel.getByRole('button', { name: /^Change the due date/ }));
    fireEvent.change(panel.getByLabelText(/^New due date/), { target: { value: '2027-07-31' } });
    await user.click(panel.getByRole('button', { name: /^Move the due date/ }));
    expect(calls.some(({ key }) => key === url)).toBe(false);

    await user.type(panel.getByLabelText(/^Why it moves/), 'The evaluation runs late.');
    await user.click(panel.getByRole('button', { name: /^Move the due date/ }));
    expect(await panel.findByText('Year 2 report is now due on 31 July 2027.')).toBeTruthy();
    expect(calls.find(({ key }) => key === url)?.body).toEqual({
      dueOn: '2027-07-31',
      reason: 'The evaluation runs late.',
    });
  });

  it('offers no report to add before there is an award', async () => {
    reads({ [`GET ${REPORTS}`]: ok({ awarded: false, reports: [] }) });
    const { panel } = await openTab();

    expect(
      await panel.findByText('Reports can be added once an award is recorded in the decision.'),
    ).toBeTruthy();
    expect(panel.queryByRole('region', { name: 'Add a report' })).toBeNull();
    expect(panel.queryByRole('button', { name: /^Add/ })).toBeNull();
  });

  it('sends a report back with a reason, and says so', async () => {
    const calls = reads({
      [`POST ${REPORTS}/${sent.id}/return`]: ok({ ...sent, state: 'returned', step: 'due_soon' }),
    });
    const { user, panel } = await openTab();
    await user.type(
      await panel.findByRole('textbox', { name: /^Why it goes back/ }),
      'Say how many people used the hall.',
    );
    await user.click(panel.getByRole('button', { name: /^Send it back/ }));

    expect(await panel.findByText('Year 1 report sent back to the applicant.')).toBeTruthy();
    expect(calls.find(({ key }) => key === `POST ${REPORTS}/${sent.id}/return`)?.body).toEqual({
      reason: 'Say how many people used the hall.',
      sections: [],
    });
  });

  it('sends a report on its form back with a note on any section, beside it for the applicant', async () => {
    const onForm = report(3, {
      state: 'submitted',
      step: 'to_review',
      submittedAt: '2027-06-20T09:00:00.000Z',
      definition: {
        sections: [
          {
            id: 's_reach',
            title: 'Reach',
            conditions: [],
            fields: [
              {
                id: 'f_reach',
                type: 'long_text',
                label: 'Who came?',
                required: true,
                identity: false,
                audiences: ['applicant', 'staff', 'reviewer'],
                conditions: [],
                maxCharacters: 2000,
              },
            ],
          },
          {
            id: 's_money',
            title: 'Spending',
            conditions: [],
            fields: [
              {
                id: 'f_money',
                type: 'long_text',
                label: 'What did it cost?',
                required: true,
                identity: false,
                audiences: ['applicant', 'staff', 'reviewer'],
                conditions: [],
                maxCharacters: 2000,
              },
            ],
          },
        ],
      },
      answers: { f_reach: 'Forty people.', f_money: 'About £900.' },
    });
    const returned = {
      ...onForm,
      state: 'returned',
      step: 'due_soon',
      returnNotes: [{ sectionId: 's_money', section: 'Spending', note: 'Split the costs.' }],
    };
    const calls = reads({
      [`GET ${REPORTS}`]: ok({ awarded: true, reports: [onForm] }),
      [`POST ${REPORTS}/${onForm.id}/return`]: ok(returned),
    });
    const { user, panel } = await openTab();
    await user.type(
      await panel.findByRole('textbox', { name: /^Why it goes back/ }),
      'A little more on the money, please.',
    );
    expect(panel.getByRole('group', { name: 'What to change in each section' })).toBeTruthy();
    await user.type(panel.getByRole('textbox', { name: /^Spending/ }), 'Split the costs.');
    await user.click(panel.getByRole('button', { name: /^Send it back/ }));

    expect(await panel.findByText('Notes sent back on each section')).toBeTruthy();
    expect(panel.getByText('Split the costs.')).toBeTruthy();
    expect(calls.find(({ key }) => key === `POST ${REPORTS}/${onForm.id}/return`)?.body).toEqual({
      reason: 'A little more on the money, please.',
      sections: [{ sectionId: 's_money', note: 'Split the costs.' }],
    });
  });

  it('asks for a reason before sending a report back', async () => {
    const calls = reads();
    const { user, panel } = await openTab();
    await user.click(await panel.findByRole('button', { name: /^Send it back/ }));

    const summaryBox = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(summaryBox.textContent).toContain('Say what the applicant needs to change.');
    expect(calls.map(({ key }) => key)).not.toContain(`POST ${REPORTS}/${sent.id}/return`);
  });

  it('adds a report with a title and due date', async () => {
    const calls = reads({
      [`POST ${REPORTS}`]: () => ({
        status: 201,
        body: report(3, { title: 'Final report', dueOn: '2028-03-31' }),
      }),
    });
    const { user, panel } = await openTab();
    await user.type(await panel.findByRole('textbox', { name: /^Report title/ }), 'Final report');
    fireEvent.change(panel.getByLabelText('Due on'), {
      target: { value: '2028-03-31' },
    });
    await user.click(panel.getByRole('button', { name: 'Add the report' }));

    expect(await panel.findByText('Final report added.')).toBeTruthy();
    expect(calls.find(({ key }) => key === `POST ${REPORTS}`)?.body).toEqual({
      title: 'Final report',
      dueOn: '2028-03-31',
      covers: null,
    });
  });

  it('asks for both days of the period a report covers, or neither', async () => {
    const covers = { from: '2027-04-01', to: '2028-03-31' };
    const calls = reads({
      [`POST ${REPORTS}`]: () => ({
        status: 201,
        body: report(3, { title: 'Final report', dueOn: '2028-03-31', covers }),
      }),
    });
    const { user, panel } = await openTab();
    await user.type(await panel.findByRole('textbox', { name: /^Report title/ }), 'Final report');
    const date = (name: string, value: string) =>
      fireEvent.change(panel.getByLabelText(name), { target: { value } });
    date('Due on', '2028-03-31');
    date('First day', '2027-04-01');
    await user.click(panel.getByRole('button', { name: 'Add the report' }));
    expect(await panel.findAllByText(reportMessages.coversBoth)).not.toHaveLength(0);
    expect(calls.some(({ key }) => key === `POST ${REPORTS}`)).toBe(false);

    date('Last day', '2028-03-31');
    await user.click(panel.getByRole('button', { name: 'Add the report' }));
    expect(await panel.findByText('Final report added.')).toBeTruthy();
    expect(calls.find(({ key }) => key === `POST ${REPORTS}`)?.body).toMatchObject({ covers });
  });
});

describe('a reminder', () => {
  it('chases a report not yet sent from its tab, and counts it', async () => {
    const due = report(2, { daysLate: 5, step: 'overdue' });
    const calls = reads({
      [`POST ${REPORTS}/${due.id}/reminder`]: ok({
        ...due,
        reminders: 1,
        remindedAt: '2027-07-05T09:00:00.000Z',
      }),
    });
    const { user, panel } = await openTab();
    await user.click(await panel.findByRole('button', { name: /^Send a reminder/ }));

    expect(
      await panel.findByText('Reminder about Year 2 report sent to the applicant.'),
    ).toBeTruthy();
    expect(panel.getByText('Reminders sent: 1, last on 5 July 2027.')).toBeTruthy();
    expect(calls.map(({ key }) => key)).toContain(`POST ${REPORTS}/${due.id}/reminder`);
  });
});

describe('the overdue ladder', () => {
  it('lists the reports not yet accepted, most urgent first, with a count for each step', async () => {
    stubApi({
      ...manager(),
      'GET /console/progress-reports': ok({
        reports: [
          {
            id: uuid(821),
            submissionId: one.id,
            organisation: { id: uuid(831), name: 'Larkspur Community Hall' },
            title: 'Year 1 report',
            dueOn: '2027-01-31',
            state: 'due',
            step: 'escalate',
            daysLate: 40,
            reminders: 2,
            remindedAt: '2027-03-01T10:00:00.000Z',
          },
          {
            id: uuid(822),
            submissionId: one.id,
            organisation: { id: uuid(831), name: 'Larkspur Community Hall' },
            title: 'Year 2 report',
            dueOn: '2028-01-31',
            state: 'submitted',
            step: 'to_review',
            daysLate: -320,
            reminders: 0,
            remindedAt: null,
          },
        ],
        counts: { escalate: 1, overdue: 0, due_soon: 0, to_review: 1, upcoming: 0, accepted: 0 },
      }),
    });
    const user = userEvent.setup();
    openConsole('/northfield/progress-reports');

    const table = await screen.findByRole('table', { name: 'Progress reports to chase' });
    const rows = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent);
    expect(rows()).toEqual([
      'Larkspur Community HallYear 1 report31 January 2027Escalate40 days late2, last on 1 March 2027Send a reminder about Year 1 report for Larkspur Community Hall',
      'Larkspur Community HallYear 2 report31 January 2028To reviewSentNoneReview Year 2 report from Larkspur Community Hall',
    ]);
    expect(screen.getByRole('group', { name: 'Reports by step' }).textContent).toContain(
      'Escalate1',
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'Step' }), 'to_review');
    expect(rows()).toEqual([
      'Larkspur Community HallYear 2 report31 January 2028To reviewSentNoneReview Year 2 report from Larkspur Community Hall',
    ]);
    expect(screen.getByText('1 of 2 reports matches')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^By month due/ }));
    const months = screen.getByRole('list', { name: 'Reports due by month' });
    expect(
      within(months)
        .getAllByRole('listitem')
        .filter((item) => item.parentElement === months)
        .map((item) => item.querySelector('summary')?.textContent),
    ).toEqual(['January 20271 reportEscalate: 1', 'January 20281 reportTo review: 1']);
    expect(
      within(months).getAllByRole('link', { name: 'Larkspur Community Hall', hidden: true }),
    ).toHaveLength(2);
  });

  it('searches, sorts and downloads what matches, recording the download first', async () => {
    const saved: string[] = [];
    const create = vi.fn((blob: Blob) => {
      void blob.text().then((text) => saved.push(text));
      return 'blob:list';
    });
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: vi.fn() }),
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const entry = (n: number, name: string, daysLate: number) => ({
      id: uuid(900 + n),
      submissionId: one.id,
      organisation: { id: uuid(930 + n), name },
      title: `Year ${String(n)} report`,
      dueOn: `2027-0${String(n)}-28`,
      state: 'due',
      step: 'overdue',
      daysLate,
      reminders: 0,
      remindedAt: null,
    });
    const calls = stubApi({
      ...manager(),
      'GET /console/progress-reports': ok({
        reports: [entry(1, 'Larkspur Community Hall', 5), entry(2, 'Brantmoor =Den', 9)],
        counts: { escalate: 0, overdue: 2, due_soon: 0, to_review: 0, upcoming: 0, accepted: 0 },
      }),
      'POST /console/list-downloads': ok({ id: uuid(999) }),
    });
    const user = userEvent.setup();
    openConsole('/northfield/progress-reports');
    const table = await screen.findByRole('table', { name: 'Progress reports to chase' });
    const names = () =>
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent);

    await user.click(within(table).getByRole('button', { name: /How late/ }));
    await user.click(within(table).getByRole('button', { name: /How late/ }));
    expect(names()).toEqual(['Brantmoor =Den', 'Larkspur Community Hall']);

    await user.type(screen.getByRole('searchbox', { name: 'Organisation or report' }), 'brant');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(names()).toEqual(['Brantmoor =Den']);

    await user.click(screen.getByRole('button', { name: 'Download CSV of 1 row' }));
    await vi.waitFor(() => {
      expect(saved).toHaveLength(1);
    });
    const recorded = calls.find(({ key }) => key === 'POST /console/list-downloads');
    expect(recorded?.body).toEqual({
      list: 'progress_reports',
      rows: 1,
      filters: [],
      searched: true,
    });
    // Reading the file back as UTF-8 drops its byte order mark.
    expect(saved[0]).toBe(
      'Organisation,Report,Due,Step,Days late,Reminders sent,Last reminded\r\n' +
        'Brantmoor =Den,Year 2 report,2027-02-28,Overdue,9,0,\r\n',
    );
    expect(click).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Clear the search and filters' }));
    expect(names()).toHaveLength(2);
    vi.unstubAllGlobals();
    click.mockRestore();
  });
});
