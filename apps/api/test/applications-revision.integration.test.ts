// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a submitted application back to its applicant for changes (issue
// 181, migration 0300), through the whole API against the test database:
// the reason reaches the applicant as a message, their answers open again
// until they send their changes, the application keeps its stage and
// submission, and the audit names the request and the changed questions,
// never the reason or an answer.

import type { Application, RevisionList } from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { complete, startApplicationsApi, type ApplicationsApi } from './applications-api.ts';
import { answer } from './programme-api.ts';
import { events } from './settings-api.ts';

vi.setConfig({ testTimeout: 30_000 });

let t: ApplicationsApi;

beforeAll(async () => {
  t = await startApplicationsApi('41301');
}, 60_000);

afterAll(async () => {
  // Sending back queues the message's email: leave no waiting job for a worker
  // started by a later test file to send.
  await t.rows("DELETE FROM pgboss.job WHERE name = 'grants.message_notification'");
  await t.close();
});

const revisions = (id: string, tail = '') => `/console/submissions/${id}/revisions${tail}`;

async function submitted() {
  const open = await t.openRound(t.managerA);
  const draft = await t.aDraft(t.ann, open.round.id);
  const saved = await t.saved(t.ann, draft, complete);
  return answer<Application>(t.submit(t.ann, saved));
}

const stored = async (id: string) =>
  (
    await t.rows<{ status: string; stage: string; at: Date; answers: object; version: number }>(
      `SELECT status, stage_id AS stage, submitted_at AS at, answers, answers_version AS version
         FROM grants.application WHERE id = $1`,
      [id],
    )
  )[0];

describe('sending an application back for changes', () => {
  it('opens the answers to the applicant until they send their changes, keeping the stage and submission', async () => {
    const application = await submitted();
    const before = await stored(application.id);
    expect((await t.save(t.ann, { ...application }, { f_title: 'Too soon' })).statusCode).toBe(409);

    const sent = await answer<RevisionList>(
      t.send(t.managerA, 'POST', revisions(application.id), {
        reason: 'Please say how many people the roof will serve.',
      }),
    );
    expect(sent.open).not.toBeNull();
    expect(sent.open?.message).toContain('how many people');
    expect(sent.revisions).toHaveLength(1);

    const mine = await answer<Application>(
      t.send(t.ann, 'GET', `/portal/applications/${application.id}`),
    );
    expect(mine.status).toBe('changes_requested');
    expect(mine.revision?.requestedAt).toBeTruthy();
    const thread = await t.rows<{ body: string }>(
      `SELECT m.body FROM app.message m
         JOIN grants.application_message l ON l.thread_id = m.thread_id
        WHERE l.application_id = $1`,
      [application.id],
    );
    expect(thread.map(({ body }) => body).join('\n')).toContain('how many people');

    const again = await t.send(t.managerA, 'POST', revisions(application.id), {
      reason: 'Twice',
    });
    expect(again.statusCode).toBe(409);

    const saved = await t.saved(t.ann, mine, { ...complete, f_title: 'Village hall roof for 200' });
    const resent = await answer<Application>(
      t.send(t.ann, 'POST', `/portal/applications/${application.id}/resubmit`, {
        basedOn: saved.answersVersion,
      }),
    );
    expect(resent.status).not.toBe('changes_requested');
    const after = await stored(application.id);
    expect(after?.status).toBe('submitted');
    expect(after?.stage).toBe(before?.stage);
    expect(after?.at.toISOString()).toBe(before?.at.toISOString());
    expect(after?.answers).toMatchObject({ f_title: 'Village hall roof for 200' });

    const list = await answer<RevisionList>(t.send(t.managerA, 'GET', revisions(application.id)));
    expect(list.open).toBeNull();
    expect(list.revisions[0]?.closing).toBe('resubmitted');
    expect(list.revisions[0]?.changedFields.map(({ id }) => id)).toEqual(['f_title']);

    expect((await t.save(t.ann, resent, { f_title: 'Later' })).statusCode).toBe(409);
    const audited = await events(t.tenantA, 'grants.application.resubmitted');
    expect(JSON.stringify(audited)).not.toContain('Village hall');
    expect(JSON.stringify(await events(t.tenantA, 'grants.application.sent_back'))).not.toContain(
      'how many people',
    );
  });

  it('lets staff take a request back, and refuses to send changes nobody asked for', async () => {
    const application = await submitted();
    const sent = await answer<RevisionList>(
      t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Add your accounts.' }),
    );
    const id = sent.open?.id ?? '';
    const taken = await answer<RevisionList>(
      t.send(t.managerA, 'POST', revisions(application.id, `/${id}/cancel`)),
    );
    expect(taken.open).toBeNull();
    expect(taken.revisions[0]?.closing).toBe('cancelled');
    const refused = await t.send(t.ann, 'POST', `/portal/applications/${application.id}/resubmit`, {
      basedOn: application.answersVersion,
    });
    expect(refused.statusCode).toBe(409);
    expect(
      (await t.send(t.managerA, 'POST', revisions(application.id, `/${id}/cancel`))).statusCode,
    ).toBe(409);
  });

  it('refuses to submit it a second time, and changes nothing', async () => {
    const application = await submitted();
    await answer(
      t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Add your accounts.' }),
    );
    const before = await stored(application.id);

    const again = await t.submit(t.ann, application);
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain('sent back for changes');
    expect(await stored(application.id)).toEqual(before);
  });

  it('refuses a blank reason, and an applicant sending an application back', async () => {
    const application = await submitted();
    expect(
      (await t.send(t.managerA, 'POST', revisions(application.id), { reason: '  ' })).statusCode,
    ).toBe(400);
    expect(
      (await t.send(t.ann, 'POST', revisions(application.id), { reason: 'Mine' })).statusCode,
    ).toBe(403);
  });
});
