// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports an award owes, through the whole API against the test
// database, as app_api: staff schedule them on an award, the applicant sends
// one as a message, staff send it back with a reason the applicant is
// emailed about, or accept it; the overdue ladder counts them by how late
// they are; and the audit log holds ids, never a report's text.

import { randomUUID } from 'node:crypto';

import { reportMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: MessagesApi;

beforeAll(async () => {
  t = await startMessagesApi('41143');
}, 60_000);

afterAll(async () => {
  // A report sent back queues the email to the applicant; no worker runs here.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

interface Report {
  id: string;
  title: string;
  dueOn: string;
  state: string;
  step: string;
  submittedAt: string | null;
  daysLate?: number;
  body?: string | null;
  reviewedAt?: string | null;
}

interface Ladder {
  reports: {
    id: string;
    submissionId: string;
    step: string;
    daysLate: number;
    reminders: number;
  }[];
  counts: Record<string, number>;
}

const staffPath = (id: string, tail = '') => `/console/submissions/${id}/progress-reports${tail}`;
const minePath = (id: string, tail = '') => `/portal/applications/${id}/progress-reports${tail}`;

/** `YYYY-MM-DD`, `days` from today in UTC. */
const fromToday = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

async function awarded() {
  const made = await t.submitted();
  await t.recorded(made.id, accepted(25_000));
  return made;
}

const schedule = (id: string, title: string, dueOn: string) =>
  answer<Report>(
    t.send(t.managerA, 'POST', staffPath(id), { title, dueOn }, 'console', null, randomUUID()),
    201,
  );

const submit = (id: string, reportId: string, body: string, member = t.ann) =>
  t.send(
    member,
    'POST',
    minePath(id, `/${reportId}/submission`),
    { body },
    'portal',
    null,
    randomUUID(),
  );

describe('a progress report', () => {
  it('is scheduled on an award, sent by the applicant, sent back, sent again and accepted', async () => {
    const { id } = await awarded();
    const report = await schedule(id, 'Year 1 report', fromToday(30));
    expect(report).toMatchObject({ title: 'Year 1 report', state: 'due', step: 'upcoming' });

    const mine = await answer<{ reports: Report[] }>(
      t.send(t.ann, 'GET', minePath(id), undefined, 'portal'),
    );
    expect(mine.reports.map(({ id: reportId, state }) => [reportId, state])).toEqual([
      [report.id, 'due'],
    ]);

    const sent = await answer<Report>(
      submit(id, report.id, 'Synthetic report: the hall roof is mended'),
    );
    expect(sent.state).toBe('submitted');
    const [listed] = (await answer<{ reports: Report[] }>(t.send(t.managerA, 'GET', staffPath(id))))
      .reports;
    expect(listed).toMatchObject({ state: 'submitted', step: 'to_review' });
    expect(listed?.body).toBe(
      'Progress report: Year 1 report\n\nSynthetic report: the hall roof is mended',
    );
    expect((await t.applicantThread(id)).messages).toHaveLength(1);

    // Sent once, a report cannot be sent again until the funder sends it back.
    const again = await submit(id, report.id, 'Synthetic report: more');
    expect(again.statusCode).toBe(409);
    expect(again.json<Problem>().detail).toBe(reportMessages.notOpen);

    const returned = await answer<Report>(
      t.send(
        t.managerA,
        'POST',
        staffPath(id, `/${report.id}/return`),
        { reason: 'Say how many people used the hall.' },
        'console',
        null,
        randomUUID(),
      ),
    );
    expect(returned).toMatchObject({ state: 'returned', step: 'upcoming' });
    const thread = await t.applicantThread(id);
    expect(thread.messages.at(-1)?.body).toContain('Say how many people used the hall.');
    expect(await t.waiting([id])).toHaveLength(1);

    await answer(submit(id, report.id, 'Synthetic report: 40 people used the hall'));
    const done = await answer<Report>(
      t.send(t.managerA, 'POST', staffPath(id, `/${report.id}/acceptance`)),
    );
    expect(done).toMatchObject({ state: 'accepted', step: 'accepted' });
    expect(done.body).toContain('40 people');

    const actions = await t.rows<{ action: string; changes: object }>(
      `SELECT action, changes FROM app.audit_event
        WHERE entity_id = $1 AND action LIKE 'grants.application.progress_report_%'
        ORDER BY occurred_at, id`,
      [id],
    );
    expect(
      actions.map(({ action }) => action.replace('grants.application.progress_report_', '')),
    ).toEqual(['scheduled', 'submitted', 'returned', 'submitted', 'accepted']);
    expect(JSON.stringify(actions)).not.toMatch(/hall|Synthetic/);
  });

  it('needs an award, and is removed only before it is sent', async () => {
    const { id } = await t.submitted();
    const refused = await t.send(
      t.managerA,
      'POST',
      staffPath(id),
      { title: 'Year 1 report', dueOn: '2031-01-01' },
      'console',
      null,
      randomUUID(),
    );
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toBe(reportMessages.notAwarded);

    await t.recorded(id, accepted(25_000));
    const kept = await schedule(id, 'Year 1 report', '2031-01-01');
    const gone = await schedule(id, 'Final report', '2032-01-01');
    expect((await t.send(t.managerA, 'DELETE', staffPath(id, `/${gone.id}`))).statusCode).toBe(204);
    await answer(submit(id, kept.id, 'Synthetic report'));
    const stays = await t.send(t.managerA, 'DELETE', staffPath(id, `/${kept.id}`));
    expect(stays.statusCode).toBe(409);
    expect(stays.json<Problem>().detail).toBe(reportMessages.alreadySent);
  });

  it('refuses an empty title, a missing date and an empty report', async () => {
    const { id } = await awarded();
    const response = await t.send(
      t.managerA,
      'POST',
      staffPath(id),
      { title: ' ', dueOn: 'soon' },
      'console',
      null,
      randomUUID(),
    );
    expect(response.statusCode).toBe(400);
    expect(response.json<Problem>().errors).toEqual([
      { field: 'body.title', message: reportMessages.title },
      { field: 'body.dueOn', message: 'Enter a valid date.' },
    ]);
    const report = await schedule(id, 'Year 1 report', '2031-01-01');
    const empty = await submit(id, report.id, '   ');
    expect(empty.statusCode).toBe(400);
    expect(empty.json<Problem>().errors).toEqual([
      { field: 'body.body', message: reportMessages.body },
    ]);
  });

  it('is reached only by staff of the tenant and the applicant who owns it', async () => {
    const { id } = await awarded();
    const report = await schedule(id, 'Year 1 report', '2031-01-01');
    const ben = await addMember(t.tenantA, 'portal', 'applicant');
    expectLooksMissing(
      await t.send(ben, 'GET', minePath(id), undefined, 'portal'),
      await t.send(t.ann, 'GET', minePath(randomUUID()), undefined, 'portal'),
    );
    expectLooksMissing(
      await t.send(t.managerB, 'GET', staffPath(id)),
      await t.send(t.managerA, 'GET', staffPath(randomUUID())),
    );
    const reviewer = await addMember(t.tenantA, 'console', 'reviewer');
    expect((await t.send(reviewer, 'DELETE', staffPath(id, `/${report.id}`))).statusCode).toBe(403);
  });
});

describe('a reminder', () => {
  it('chases a report not yet sent with a message and an email, and counts it', async () => {
    const { id } = await awarded();
    const report = await schedule(id, 'Year 1 report', fromToday(-3));
    const remind = (member = t.managerA) =>
      t.send(
        member,
        'POST',
        staffPath(id, `/${report.id}/reminder`),
        undefined,
        'console',
        null,
        randomUUID(),
      );
    const once = await answer<Report & { reminders: number; remindedAt: string | null }>(remind());
    expect(once.reminders).toBe(1);
    expect(once.remindedAt).not.toBeNull();
    const thread = await t.applicantThread(id);
    expect(thread.messages.at(-1)?.body).toMatch(
      /^A reminder about your progress report, Year 1 report: it was due on /,
    );
    expect(await t.waiting([id])).toHaveLength(1);

    const ladder = await answer<Ladder>(t.send(t.managerA, 'GET', '/console/progress-reports'));
    expect(ladder.reports.find((entry) => entry.id === report.id)?.reminders).toBe(1);

    await answer(submit(id, report.id, 'Synthetic report'));
    const refused = await remind();
    expect(refused.statusCode).toBe(409);
    expect(refused.json<Problem>().detail).toBe(reportMessages.nothingToChase);
    const [event] = await t.eventsOf<{ changes: object }>(
      'grants.application.progress_report_reminded',
      id,
    );
    expect(event?.changes).toEqual({
      'grants.progress_report.reminders': { before: 0, after: 1 },
    });
  });
});

describe('the overdue ladder', () => {
  it('puts each report not accepted on a step by how late it is', async () => {
    const { id } = await awarded();
    const steps = [
      ['upcoming', 30],
      ['due_soon', 3],
      ['overdue', -5],
      ['escalate', -40],
    ] as const;
    const made = [];
    for (const [title, days] of steps) made.push(await schedule(id, title, fromToday(days)));
    const ladder = await answer<Ladder>(t.send(t.managerA, 'GET', '/console/progress-reports'));
    const ours = ladder.reports.filter((entry) => entry.submissionId === id);
    expect(ours.map(({ step, daysLate }) => [step, daysLate])).toEqual([
      ['escalate', 40],
      ['overdue', 5],
      ['due_soon', -3],
      ['upcoming', -30],
    ]);
    expect(ladder.counts.escalate).toBeGreaterThanOrEqual(1);

    const escalated = await answer<Ladder>(
      t.send(t.managerA, 'GET', '/console/progress-reports?step=escalate'),
    );
    expect(escalated.reports.every(({ step }) => step === 'escalate')).toBe(true);
    expect(escalated.reports.map(({ id: reportId }) => reportId)).toContain(made[3]?.id);
    expect(
      (await t.send(t.managerA, 'GET', '/console/progress-reports?step=late')).statusCode,
    ).toBe(400);
  });
  it("follows the days the award's round sets", async () => {
    const { id } = await awarded();
    const upcoming = await schedule(id, 'Upcoming by default', fromToday(30));
    const overdue = await schedule(id, 'Overdue by default', fromToday(-5));
    const [round] = await t.rows<{ round_id: string; due: number; escalate: number }>(
      `SELECT o.id AS round_id, o.report_due_soon_days AS due,
              o.report_escalate_after_days AS escalate
         FROM grants.application a JOIN grants.round o ON o.id = a.round_id
        WHERE a.id = $1`,
      [id],
    );
    if (round === undefined) throw new Error('The award has no round.');
    expect([round.due, round.escalate]).toEqual([14, 28]);
    const setDays = (due: number, escalate: number) =>
      t.rows(
        `UPDATE grants.round SET report_due_soon_days = $2, report_escalate_after_days = $3
          WHERE id = $1`,
        [round.round_id, due, escalate],
      );
    await setDays(45, 3);
    try {
      const ladder = await answer<Ladder>(t.send(t.managerA, 'GET', '/console/progress-reports'));
      const stepOf = (reportId: string) =>
        ladder.reports.find((entry) => entry.id === reportId)?.step;
      expect([stepOf(upcoming.id), stepOf(overdue.id)]).toEqual(['due_soon', 'escalate']);
      const mine = await answer<{ reports: Report[] }>(
        t.send(t.ann, 'GET', minePath(id), undefined, 'portal'),
      );
      expect(mine.reports.map(({ step }) => step)).toEqual(['escalate', 'due_soon']);
    } finally {
      await setDays(14, 28);
    }
  });
});
