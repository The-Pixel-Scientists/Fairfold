// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Progress reports an award owes, through the whole API against the test
// database, as app_api: staff schedule them on an award, each asking its
// round's report form; the applicant writes one once it opens, saving a
// draft, and sends it; staff send it back with a reason the applicant is
// emailed about, or accept it, which meets a condition that waits for it;
// the overdue ladder counts them by how late they are; and the audit log
// holds ids, never a report's answers.

import { randomUUID } from 'node:crypto';

import { reportMessages } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { accepted } from './decisions-api.ts';
import { startMessagesApi, type MessagesApi } from './messages-api.ts';
import { answer, type Problem } from './programme-api.ts';
import { addMember } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';
import { expectOlderCopyRefused } from './submission-copies.ts';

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
  opensOn: string;
  writable: boolean;
  daysLate?: number;
  body?: string | null;
  definition?: { sections: { fields: { id: string; label: string }[] }[] } | null;
  answers?: Record<string, unknown>;
  savedAt?: string | null;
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

const submit = (
  id: string,
  reportId: string,
  body: string | Record<string, unknown>,
  member = t.ann,
) =>
  t.send(
    member,
    'POST',
    minePath(id, `/${reportId}/submission`),
    { answers: typeof body === 'string' ? { f_report: body } : body },
    'portal',
    null,
    randomUUID(),
  );

const saveDraft = (id: string, reportId: string, answers: Record<string, unknown>) =>
  t.send(t.ann, 'PUT', minePath(id, `/${reportId}/draft`), { answers }, 'portal');

describe('a progress report', () => {
  it('is scheduled on an award, sent by the applicant, sent back, sent again and accepted', async () => {
    const { id } = await awarded();
    const report = await schedule(id, 'Year 1 report', fromToday(10));
    expect(report).toMatchObject({ title: 'Year 1 report', state: 'due', step: 'due_soon' });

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
    expect(listed).toMatchObject({ state: 'submitted', step: 'to_review', body: null });
    expect(listed?.answers).toEqual({ f_report: 'Synthetic report: the hall roof is mended' });
    expect(listed?.definition?.sections[0]?.fields[0]?.id).toBe('f_report');
    const messages = await t.applicantMessages(id);
    expect(messages.map(({ body }) => body)).toEqual([
      'Progress report sent: Year 1 report. The funder reads it under Progress reports.',
    ]);

    // Sent once, a report cannot be sent again until the funder sends it back.
    const again = await submit(id, report.id, 'Synthetic report: more');
    expect(again.statusCode).toBe(409);
    expect(again.json<Problem>().detail).toBe(reportMessages.notOpen);

    const sendBack = (sections: object[]) =>
      t.send(
        t.managerA,
        'POST',
        staffPath(id, `/${report.id}/return`),
        { reason: 'Say how many people used the hall.', sections },
        'console',
        null,
        randomUUID(),
      );
    // A note must be about a section the report's form has.
    const unknown = await sendBack([{ sectionId: 's_nowhere', note: 'Count them.' }]);
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json<Problem>().detail).toBe(reportMessages.unknownSection);
    const returned = await answer<Report>(
      sendBack([{ sectionId: 's_report', note: 'Count the visitors on each day.' }]),
    );
    expect(returned).toMatchObject({
      state: 'returned',
      step: 'due_soon',
      returnNotes: [
        {
          sectionId: 's_report',
          section: 'Your progress report',
          note: 'Count the visitors on each day.',
        },
      ],
    });
    const thread = await t.applicantMessages(id);
    expect(thread.at(-1)?.body).toContain('Say how many people used the hall.');
    expect(thread.at(-1)?.body).toContain('There is a note on one section of the report');
    expect(await t.waiting([id])).toHaveLength(1);

    await answer(submit(id, report.id, 'Synthetic report: 40 people used the hall'));
    const done = await answer<Report>(
      t.send(t.managerA, 'POST', staffPath(id, `/${report.id}/acceptance`)),
    );
    expect(done).toMatchObject({ state: 'accepted', step: 'accepted' });
    expect(done.answers?.f_report).toContain('40 people');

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

  it('refuses a draft, or a new due date, made from an older copy', async () => {
    const { id } = await awarded();
    await answer(
      t.release(
        (
          await t.rows<{ round_id: string }>(
            'SELECT round_id FROM grants.application WHERE id = $1',
            [id],
          )
        )[0]?.round_id ?? '',
      ),
    );
    const { id: reportId } = await schedule(id, 'Year 1 report', fromToday(5));
    await expectOlderCopyRefused(t, {
      member: t.ann,
      url: minePath(id, `/${reportId}/draft`),
      read: minePath(id, `/${reportId}`),
      bodies: [
        { answers: { f_report: 'Synthetic: the roof is on.' } },
        { answers: { f_report: 'Synthetic: the roof is off.' } },
      ],
    });
    const moved = (days: number) => ({ dueOn: fromToday(days), reason: 'Synthetic reason.' });
    await expectOlderCopyRefused<{ reports: { updatedAt?: string }[] }, { updatedAt?: string }>(t, {
      member: t.managerA,
      url: staffPath(id, `/${reportId}/due-date`),
      read: staffPath(id),
      bodies: [moved(20), moved(30)],
      timeOf: ({ reports }) => reports[0]?.updatedAt,
      savedAt: ({ updatedAt }) => updatedAt,
    });
  });

  it('leaves the list of messages waiting once it is sent back or accepted, unless more was written', async () => {
    const { id } = await awarded();
    const review = (reportId: string, tail: string, body?: object) =>
      answer<Report>(
        t.send(
          t.managerA,
          'POST',
          staffPath(id, `/${reportId}/${tail}`),
          body,
          'console',
          null,
          randomUUID(),
        ),
      );
    const first = await schedule(id, 'Synthetic first report', fromToday(10));
    await answer(submit(id, first.id, 'Synthetic report: sent'));
    expect(await t.unopened(id)).toEqual(['Progress report: Synthetic first report']);

    // Whoever sends it back or accepts it has read it, so nobody is asked to open it again.
    await review(first.id, 'return', { reason: 'Synthetic: say more.', sections: [] });
    expect(await t.unopened(id)).toEqual([]);
    await answer(submit(id, first.id, 'Synthetic report: sent again'));
    expect(await t.unopened(id)).toEqual(['Progress report: Synthetic first report']);
    await review(first.id, 'acceptance');
    expect(await t.unopened(id)).toEqual([]);

    // Something else the grantee wrote beside it still waits to be opened.
    const second = await schedule(id, 'Synthetic second report', fromToday(9));
    await answer(submit(id, second.id, 'Synthetic report: the second'));
    const conversation = (await t.applicantList(id)).conversations.find(
      ({ subject }) => subject === 'Progress report: Synthetic second report',
    );
    await answer(t.sendApplicant(id, conversation?.id ?? ''), 201);
    await review(second.id, 'acceptance');
    expect(await t.unopened(id)).toEqual(['Progress report: Synthetic second report']);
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
    const list = () =>
      answer<{ awarded: boolean; reports: Report[] }>(t.send(t.managerA, 'GET', staffPath(id)));
    expect(await list()).toEqual({ awarded: false, reports: [] });

    await t.recorded(id, accepted(25_000));
    expect(await list()).toEqual({ awarded: true, reports: [] });
    const kept = await schedule(id, 'Year 1 report', fromToday(5));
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
      { field: 'body.dueOn', message: reportMessages.dueOn },
    ]);
    // A browser's date box makes the year 26 of a year typed short. Nothing is due then.
    for (const dueOn of ['0026-03-31', '0000-01-01', '2226-03-31']) {
      const slip = await t.send(
        t.managerA,
        'POST',
        staffPath(id),
        { title: 'Synthetic slip', dueOn },
        'console',
        null,
        randomUUID(),
      );
      expect(slip.statusCode, dueOn).toBe(400);
      expect(slip.json<Problem>().errors, dueOn).toEqual([
        { field: 'body.dueOn', message: reportMessages.dueOn },
      ]);
    }
    const report = await schedule(id, 'Year 1 report', fromToday(5));
    const empty = await submit(id, report.id, '   ');
    expect(empty.statusCode).toBe(400);
    expect(empty.json<Problem>().errors?.map(({ field }) => field)).toEqual(['f_report']);
    const stranger = await submit(id, report.id, { f_other: 'Synthetic' });
    expect(stranger.statusCode).toBe(400);
  });

  it('still reads a report kept before days were held to a range (#578)', async () => {
    const { id } = await awarded();
    const report = await schedule(id, 'Year 1 report', fromToday(30));
    const fine = await schedule(id, 'Year 2 report', fromToday(400));
    // What an earlier version kept when the year was typed short.
    await t.rows(
      `UPDATE grants.progress_report SET covers_from = '0025-04-01', covers_to = '0026-03-31'
        WHERE id = $1`,
      [report.id],
    );
    const kept = { covers: { from: '0025-04-01', to: '0026-03-31' } };

    const staff = await answer<{ reports: Report[] }>(t.send(t.managerA, 'GET', staffPath(id)));
    expect(staff.reports.map((listed) => listed.id).sort()).toEqual([report.id, fine.id].sort());
    expect(staff.reports.find((listed) => listed.id === report.id)).toMatchObject(kept);
    const mine = await answer<{ reports: Report[] }>(
      t.send(t.ann, 'GET', minePath(id), undefined, 'portal'),
    );
    expect(mine.reports.find((listed) => listed.id === report.id)).toMatchObject(kept);
    expect(
      await answer<Report>(
        t.send(t.ann, 'GET', minePath(id, `/${report.id}`), undefined, 'portal'),
      ),
    ).toMatchObject(kept);
    expect((await t.send(t.managerA, 'GET', '/console/progress-reports')).statusCode).toBe(200);
    // Staff put it right by taking it off and scheduling it again.
    expect((await t.send(t.managerA, 'DELETE', staffPath(id, `/${report.id}`))).statusCode).toBe(
      204,
    );
  });

  it('opens before it is due, keeps a draft, and is read back on its own', async () => {
    const { id } = await awarded();
    const later = await schedule(id, 'Year 2 report', fromToday(60));
    expect(later).toMatchObject({ writable: false, opensOn: fromToday(46) });
    const early = await saveDraft(id, later.id, { f_report: 'Synthetic early' });
    expect(early.statusCode).toBe(409);
    expect(early.json<Problem>().detail).toBe(reportMessages.notYetOpen);
    expect((await submit(id, later.id, 'Synthetic early')).statusCode).toBe(409);

    const now = await schedule(id, 'Year 1 report', fromToday(7));
    expect(now.writable).toBe(true);
    const saved = await answer<{ savedAt: string }>(
      saveDraft(id, now.id, { f_report: 'Synthetic draft' }),
    );
    expect(saved.savedAt).toEqual(expect.any(String));
    const read = await answer<Report>(
      t.send(t.ann, 'GET', minePath(id, `/${now.id}`), undefined, 'portal'),
    );
    expect(read).toMatchObject({
      state: 'due',
      writable: true,
      answers: { f_report: 'Synthetic draft' },
      savedAt: saved.savedAt,
    });
    // Staff see nothing of a draft.
    const staff = (await answer<{ reports: Report[] }>(t.send(t.managerA, 'GET', staffPath(id))))
      .reports;
    expect(staff.find((report) => report.id === now.id)).toMatchObject({
      answers: {},
      definition: null,
    });
    expect(
      (await t.send(t.ann, 'GET', minePath(id, `/${randomUUID()}`), undefined, 'portal'))
        .statusCode,
    ).toBe(404);
  });

  it('asks the form its round set when it was scheduled', async () => {
    const { id } = await awarded();
    const [round] = await t.rows<{ round_id: string }>(
      'SELECT round_id FROM grants.application WHERE id = $1',
      [id],
    );
    if (round === undefined) throw new Error('The award has no round.');
    const formPath = `/console/rounds/${round.round_id}/report-form`;
    const definition = {
      sections: [
        {
          id: 's_one',
          title: 'Reach',
          fields: [
            { id: 'f_people', type: 'number', label: 'How many people took part?', required: true },
            { id: 'f_story', type: 'long_text', label: 'Tell us one story', identity: true },
            // Copied from an application form: a report stops no one, so the rule goes.
            {
              id: 'f_going',
              type: 'yes_no',
              label: 'Is the work going ahead?',
              required: true,
              eligibility: { stopWhen: false, explanation: 'Synthetic: we fund work going ahead.' },
            },
          ],
        },
      ],
    };
    const withFile = {
      sections: [
        {
          id: 's_one',
          title: 'Reach',
          fields: [{ id: 'f_file', type: 'file', label: 'Photos' }],
        },
      ],
    };
    const refused = await t.send(t.managerA, 'PUT', formPath, { definition: withFile });
    expect(refused.statusCode).toBe(400);
    expect(JSON.stringify(refused.json())).toContain(reportMessages.noFiles);
    try {
      const set = await answer<{ definition: object | null }>(
        t.send(t.managerA, 'PUT', formPath, { definition }),
      );
      expect(set.definition).not.toBeNull();
      const kept = JSON.stringify(set.definition);
      expect(kept).not.toContain('eligibility');
      expect(kept).not.toContain('"identity":true');
      const report = await schedule(id, 'Year 1 report', fromToday(3));
      const missing = await submit(id, report.id, { f_story: 'Synthetic', f_going: true });
      expect(missing.json<Problem>().errors?.map(({ field }) => field)).toEqual(['f_people']);
      await answer(
        submit(id, report.id, { f_people: 40, f_story: 'Synthetic story', f_going: false }),
      );
      const history = await t.rows<{ diff: { changes: { path: string }[] } }>(
        `SELECT diff FROM app.config_version WHERE entity_id = $1 ORDER BY version DESC LIMIT 1`,
        [round.round_id],
      );
      expect(history[0]?.diff.changes.map(({ path }) => path)).toEqual(['reportForm']);
    } finally {
      await answer(t.send(t.managerA, 'PUT', formPath, { definition: null }));
    }
    // A report scheduled after goes back to the default.
    const after = await schedule(id, 'Year 2 report', fromToday(3));
    const read = await answer<Report>(
      t.send(t.ann, 'GET', minePath(id, `/${after.id}`), undefined, 'portal'),
    );
    expect(read.definition?.sections[0]?.fields[0]?.id).toBe('f_report');
  });

  it('meets a condition that waits for it when accepted, and cannot be removed while one does', async () => {
    const { id } = await awarded();
    const report = await schedule(id, 'Year 1 report', fromToday(5));
    const conditions = await answer<{
      conditions: { id: string; reportId: string | null; state: string }[];
    }>(
      t.send(t.managerA, 'PUT', `/console/submissions/${id}/conditions`, {
        conditions: [{ title: 'Year 1 report accepted', paymentId: null, reportId: report.id }],
      }),
    );
    expect(conditions.conditions).toMatchObject([{ reportId: report.id, state: 'open' }]);
    const held = await t.send(t.managerA, 'DELETE', staffPath(id, `/${report.id}`));
    expect(held.statusCode).toBe(409);
    expect(held.json<Problem>().detail).toBe(reportMessages.heldByCondition);
    const other = await awarded();
    const stray = await t.send(t.managerA, 'PUT', `/console/submissions/${other.id}/conditions`, {
      conditions: [{ title: 'Not this award', paymentId: null, reportId: report.id }],
    });
    expect(stray.statusCode).toBe(409);

    await answer(submit(id, report.id, 'Synthetic report'));
    await answer(t.send(t.managerA, 'POST', staffPath(id, `/${report.id}/acceptance`)));
    const award = await answer<{ conditions: { state: string }[] }>(
      t.send(t.managerA, 'GET', `/console/submissions/${id}/award`),
    );
    expect(award.conditions.map(({ state }) => state)).toEqual(['met']);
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
    const thread = await t.applicantMessages(id);
    expect(thread.at(-1)?.body).toMatch(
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
