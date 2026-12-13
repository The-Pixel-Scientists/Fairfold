// SPDX-License-Identifier: AGPL-3.0-or-later

import { defaultReminderEmails } from '@pixel-scientists/grants/contracts';
import type { ReminderSetting } from '@pixel-scientists/grants/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { problem, stubApi } from '../testing/api.ts';
import { openConsole, setUpConsoleTests } from '../testing/render.tsx';
import { api, heading, ids, manager, ok, reads } from './fixtures.ts';
import type { Handlers } from './fixtures.ts';

setUpConsoleTests();

const TEMPLATE = 'c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';

const saved: ReminderSetting = {
  draft: {
    enabled: true,
    daysBefore: [7, 1],
    templateId: TEMPLATE,
    email: { subject: 'Your draft closes soon', body: 'Dear {{given_name}}, finish it.' },
  },
  review: {
    enabled: false,
    overdueAfterDays: 14,
    repeatEveryDays: 7,
    templateId: null,
    email: defaultReminderEmails.review_overdue,
  },
  opening: {
    enabled: false,
    templateId: null,
    email: defaultReminderEmails.report_open,
  },
  report: {
    enabled: false,
    repeatEveryDays: 7,
    templateId: null,
    email: defaultReminderEmails.report_overdue,
  },
  escalation: {
    enabled: false,
    templateId: null,
    email: defaultReminderEmails.report_escalated,
  },
  version: 3,
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const answer = (setting: ReminderSetting | null) =>
  ok({ setting, defaults: defaultReminderEmails });

const open = async (more: Handlers = {}) => {
  const sent = stubApi({ ...manager(), ...reads, [api.reminders]: answer(saved), ...more });
  openConsole(`/northfield/rounds/${ids.round}/reminders`);
  await heading('Reminders');
  await screen.findByRole('button', { name: 'Save reminders' });
  return sent;
};

const panel = (name: string) => screen.getByRole('region', { name });
const box = (name: string, label: string | RegExp) =>
  within(panel(name)).getByRole<HTMLInputElement>('textbox', { name: label });

describe("a round's reminders", () => {
  it('shows the saved words of a reminder that is on, and only the switch of one that is off', async () => {
    await open();

    expect(box('Applications not yet submitted', 'Subject').value).toBe('Your draft closes soon');
    expect(box('Applications not yet submitted', 'First reminder').value).toBe('7');
    expect(box('Applications not yet submitted', /^Second reminder/).value).toBe('1');
    const reports = panel('Progress reports');
    expect(
      within(reports).getByRole<HTMLInputElement>('checkbox', {
        name: 'Remind grantees of overdue progress reports',
      }).checked,
    ).toBe(false);
    expect(within(reports).queryByRole('textbox')).toBeNull();
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(crumbs).getByRole('link', { name: 'Autumn 2026' })).toBeTruthy();
  });

  it('starts a reminder from its default words and lists the merge fields it may use', async () => {
    const user = userEvent.setup();
    await open();

    await user.click(
      screen.getByRole('checkbox', { name: 'Tell staff when a report is escalated' }),
    );

    expect(box('Escalated progress reports', 'Subject').value).toBe(
      defaultReminderEmails.report_escalated.subject,
    );
    const fields = within(
      within(panel('Escalated progress reports')).getByRole('group', { name: 'Merge fields' }),
    )
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(fields).toContain('How late the progress report is, like 28 days');
    expect(fields).not.toContain('Link to the applicant portal');
  });

  it('saves the switches, the days and the words of each reminder in use', async () => {
    const user = userEvent.setup();
    const sent = await open({
      [api.setReminders]: (body) => {
        const input = body as {
          report: { enabled: boolean; repeatEveryDays: number };
        };
        return ok({
          ...saved,
          report: { ...saved.report, ...input.report, templateId: TEMPLATE },
          version: 4,
        });
      },
    });

    await user.click(
      screen.getByRole('checkbox', { name: 'Remind grantees of overdue progress reports' }),
    );
    const every = box('Progress reports', /^Remind again every/);
    await user.clear(every);
    await user.type(every, '5');
    await user.click(screen.getByRole('button', { name: 'Save reminders' }));

    expect(await screen.findByText('Reminders saved.')).toBeTruthy();
    expect(sent.find(({ key }) => key === api.setReminders)?.body).toEqual({
      draft: {
        enabled: true,
        daysBefore: [7, 1],
        templateId: TEMPLATE,
        email: saved.draft.email,
      },
      review: { enabled: false, overdueAfterDays: 14, repeatEveryDays: 7, templateId: null },
      opening: { enabled: false, templateId: null },
      report: {
        enabled: true,
        repeatEveryDays: 5,
        templateId: null,
        email: defaultReminderEmails.report_overdue,
      },
      escalation: { enabled: false, templateId: null },
    });
  });

  it('puts the contract words beside the box the API refused', async () => {
    const user = userEvent.setup();
    const sent = await open({
      [api.setReminders]: problem(400, 'The request is not valid.', [
        {
          field: 'body.draft.email.body',
          message: 'Use only the merge fields listed for this email, written like {{given_name}}.',
        },
      ]),
    });

    await user.click(screen.getByRole('button', { name: 'Save reminders' }));

    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(within(summary).getByRole('link').getAttribute('href')).toBe('#draft-body');
    expect(
      within(panel('Applications not yet submitted'))
        .getByRole('textbox', { name: 'Text of the email' })
        .getAttribute('aria-invalid'),
    ).toBe('true');
    expect(sent.map(({ key }) => key)).toContain(api.setReminders);
  });

  it('offers the default words when the round has no setting yet', async () => {
    await open({ [api.reminders]: answer(null) });

    expect(
      screen.getByRole<HTMLInputElement>('checkbox', {
        name: 'Remind applicants before the round closes',
      }).checked,
    ).toBe(false);
    expect(screen.queryByRole('textbox', { name: 'Subject' })).toBeNull();
  });
});

describe("the round page's Reminders tab", () => {
  it('says in a line what each kind of reminder does now', async () => {
    const user = userEvent.setup();
    stubApi({ ...manager(), ...reads, [api.reminders]: answer(saved) });
    openConsole(`/northfield/rounds/${ids.round}`);
    await heading('Autumn 2026');

    await user.click(screen.getByRole('tab', { name: 'Reminders' }));

    expect(await screen.findByText('7 days, 1 day before the round closes')).toBeTruthy();
    expect(screen.getAllByText('Off')).toHaveLength(4);
    expect(screen.getByRole('link', { name: 'Edit reminders' }).getAttribute('href')).toBe(
      `/northfield/rounds/${ids.round}/reminders`,
    );
  });
});
