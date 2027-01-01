// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Sending a submitted application back to its applicant for changes (issue
// 181, migration 0300), through the whole API against the test database:
// the reason reaches the applicant as a message, their answers open again
// until they send their changes, the application keeps its stage and
// submission, and the audit names the request and the changed questions,
// never the reason or an answer.

import type {
  Application,
  AttachmentList,
  RevisionList,
  Submission,
} from '@pixel-scientists/grants/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { insertRow, asMigratorIn } from '../../../packages/db/test/tenants.ts';
import { addFile } from '../../../packages/db/test/grants/application-fixtures.ts';
import {
  accounts,
  complete,
  fields,
  startApplicationsApi,
  type ApplicationsApi,
} from './applications-api.ts';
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
    expect(resent.changesSentAt).toBe(list.revisions[0]?.closedAt);
    expect(list.revisions[0]?.changedFields.map(({ id }) => id)).toEqual(['f_title']);

    expect((await t.save(t.ann, resent, { f_title: 'Later' })).statusCode).toBe(409);
    const audited = await events(t.tenantA, 'grants.application.resubmitted');
    expect(JSON.stringify(audited)).not.toContain('Village hall');
    expect(JSON.stringify(await events(t.tenantA, 'grants.application.sent_back'))).not.toContain(
      'how many people',
    );
  });

  it('keeps what was submitted: staff read it while the applicant edits, and both versions after', async () => {
    const application = await submitted();
    const read = () =>
      answer<Submission>(t.send(t.managerA, 'GET', `/console/submissions/${application.id}`));
    await answer(
      t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Only the project name.' }),
    );
    await t.saved(t.ann, application, { ...complete, f_title: 'A new office' });
    const mine = await t.saved(
      t.ann,
      { ...application, answersVersion: application.answersVersion + 1 },
      { ...complete, f_title: 'A van', f_haveweb: true, f_web: 'https://example.org' },
    );

    const during = await read();
    expect(during.answers).toEqual({
      f_charity: true,
      f_title: 'Village hall roof',
      f_haveweb: false,
    });
    expect(during.answersChangedAt).toBeUndefined();
    const open = await answer<RevisionList>(t.send(t.managerA, 'GET', revisions(application.id)));
    expect(open.open?.answers).toBeUndefined();

    // A question put back as it was has not changed.
    const again = await t.saved(t.ann, mine, { ...complete, f_title: 'A van' });
    await answer(
      t.send(t.ann, 'POST', `/portal/applications/${application.id}/resubmit`, {
        basedOn: again.answersVersion,
      }),
    );
    const { revisions: made } = await answer<RevisionList>(
      t.send(t.managerA, 'GET', revisions(application.id)),
    );
    expect(made[0]?.changedFields.map(({ id }) => id)).toEqual(['f_title']);
    expect(made[0]?.answers).toEqual({
      before: { f_title: 'Village hall roof' },
      after: { f_title: 'A van' },
      files: [],
    });
    const after = await read();
    expect(after.answers).toMatchObject({ f_title: 'A van' });
    expect(after.answersChangedAt).toBe(made[0]?.closedAt);
    expect(after.history.map(({ event }) => event)).toEqual([
      'submitted',
      'stage_changed',
      'sent_back',
      'sent_again',
    ]);

    // Sent back a second time, the first request still says what it changed.
    await answer(t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Once more.' }));
    await t.saved(t.ann, again, { ...complete, f_title: 'A shed' });
    const twice = await answer<RevisionList>(t.send(t.managerA, 'GET', revisions(application.id)));
    expect(twice.revisions[1]?.answers?.after).toEqual({ f_title: 'A van' });
  });

  it('lists a replaced file as changed, and staff can still open it', async () => {
    const open = await t.openRound(t.managerA, [...fields, accounts]);
    const draft = await t.aDraft(t.ann, open.round.id);
    const link = (file: string) =>
      asMigratorIn(t.tenantA.id, (client) =>
        insertRow(client, 'grants.application_file', {
          tenant_id: t.tenantA.id,
          application_id: draft.id,
          file_id: file,
          field_id: 'f_accounts',
          created_by: t.ann.membershipId,
        }),
      );
    const [good, edited] = await asMigratorIn(t.tenantA.id, async (client) => [
      await addFile(client, t.tenantA, t.ann.membershipId),
      await addFile(client, t.tenantA, t.ann.membershipId),
    ]);
    await link(good);
    const application = await answer<Application>(
      t.submit(t.ann, await t.saved(t.ann, draft, complete)),
    );
    await answer(
      t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Only the wording.' }),
    );
    const removed = await t.send(t.ann, 'DELETE', t.path(application.id, `/files/${good}`));
    expect(removed.statusCode).toBe(204);
    await link(edited);

    const files = () =>
      answer<AttachmentList>(
        t.send(t.managerA, 'GET', `/console/submissions/${application.id}/files`),
      );
    expect((await files()).attachments.map(({ id }) => id)).toEqual([good]);
    const mine = await answer<AttachmentList>(
      t.send(t.ann, 'GET', t.path(application.id, '/files')),
    );
    expect(mine.attachments.map(({ id }) => id)).toEqual([edited]);

    await answer(
      t.send(t.ann, 'POST', `/portal/applications/${application.id}/resubmit`, {
        basedOn: application.answersVersion,
      }),
    );
    expect((await files()).attachments.map(({ id }) => id)).toEqual([edited]);
    const { revisions: made } = await answer<RevisionList>(
      t.send(t.managerA, 'GET', revisions(application.id)),
    );
    expect(made[0]?.changedFields.map(({ id }) => id)).toEqual(['f_accounts']);
    expect(made[0]?.answers?.before).toEqual({ f_accounts: [good] });
    expect(made[0]?.answers?.after).toEqual({ f_accounts: [edited] });
    expect(made[0]?.answers?.files.map(({ id }) => id).sort()).toEqual([good, edited].sort());
    const kept = await t.rows<{ released_at: Date | null }>(
      'SELECT released_at FROM app.file WHERE id = $1',
      [good],
    );
    expect(kept[0]?.released_at).toBeNull();
    const audited = (await events(t.tenantA, 'grants.application.resubmitted')).filter(
      (event) => event.entity_id === application.id,
    );
    expect(JSON.stringify(audited)).toContain('f_accounts');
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

  it('puts back what was last sent when a request is taken back, and keeps the unsent changes beside it', async () => {
    const open = await t.openRound(t.managerA, [...fields, accounts]);
    const draft = await t.aDraft(t.ann, open.round.id);
    const link = (file: string) =>
      asMigratorIn(t.tenantA.id, (client) =>
        insertRow(client, 'grants.application_file', {
          tenant_id: t.tenantA.id,
          application_id: draft.id,
          file_id: file,
          field_id: 'f_accounts',
          created_by: t.ann.membershipId,
        }),
      );
    const [good, edited] = await asMigratorIn(t.tenantA.id, async (client) => [
      await addFile(client, t.tenantA, t.ann.membershipId),
      await addFile(client, t.tenantA, t.ann.membershipId),
    ]);
    await link(good);
    const application = await answer<Application>(
      t.submit(t.ann, await t.saved(t.ann, draft, complete)),
    );
    const before = await stored(application.id);
    const sent = await answer<RevisionList>(
      t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Only the wording.' }),
    );
    // Required answers emptied and another project written in, a file swapped, and nothing sent.
    await t.saved(t.ann, application, { f_charity: false, f_title: 'Another project' });
    await answer(t.send(t.ann, 'POST', t.path(application.id, '/eligibility-check')));
    await t.send(t.ann, 'DELETE', t.path(application.id, `/files/${good}`));
    await link(edited);

    const taken = await answer<RevisionList>(
      t.send(t.managerA, 'POST', revisions(application.id, `/${sent.open?.id ?? ''}/cancel`)),
    );
    const after = await stored(application.id);
    expect(after?.answers).toEqual(before?.answers);
    expect(after?.version).toBeGreaterThan(before?.version ?? 0);
    const read = await answer<Submission>(
      t.send(t.managerA, 'GET', `/console/submissions/${application.id}`),
    );
    expect(read.answers).toMatchObject({ f_title: 'Village hall roof', f_accounts: [good] });
    expect(read.answersChangedAt).toBeUndefined();
    expect(read.eligibility).toBe('eligible');

    // The history has both, and staff can open the file that was never sent.
    const [item] = taken.revisions;
    expect(item).toMatchObject({ closing: 'cancelled', unsent: true });
    expect(item?.changedFields.map(({ id }) => id)).toEqual([
      'f_accounts',
      'f_charity',
      'f_haveweb',
      'f_title',
    ]);
    expect(item?.answers?.before).toMatchObject({
      f_title: 'Village hall roof',
      f_accounts: [good],
    });
    expect(item?.answers?.after).toMatchObject({
      f_title: 'Another project',
    });
    const files = await answer<AttachmentList>(
      t.send(t.managerA, 'GET', `/console/submissions/${application.id}/files`),
    );
    expect(files.attachments.map(({ id }) => id)).toEqual([good]);

    // So has the applicant, beside what was sent.
    const mine = await answer<Application>(
      t.send(t.ann, 'GET', `/portal/applications/${application.id}`),
    );
    expect(mine.answers).toMatchObject({ f_title: 'Village hall roof' });
    expect(mine.unsent?.answers).toMatchObject({ f_title: 'Another project' });
    expect(mine.unsent?.changed).toContain('f_title');
    const thread = await t.rows<{ body: string }>(
      `SELECT m.body FROM app.message m
         JOIN grants.application_message l ON l.thread_id = m.thread_id
        WHERE l.application_id = $1`,
      [application.id],
    );
    expect(thread.map(({ body }) => body).join('\n')).toContain('not sent your changes');

    // Sent back again and answered, the application is what they send then.
    await answer(t.send(t.managerA, 'POST', revisions(application.id), { reason: 'Once more.' }));
    const again = await t.saved(t.ann, mine, { ...complete, f_title: 'Village hall roof, again' });
    await answer(
      t.send(t.ann, 'POST', `/portal/applications/${application.id}/resubmit`, {
        basedOn: again.answersVersion,
      }),
    );
    const last = await answer<Application>(
      t.send(t.ann, 'GET', `/portal/applications/${application.id}`),
    );
    expect(last.unsent).toBeUndefined();
    const list = await answer<RevisionList>(t.send(t.managerA, 'GET', revisions(application.id)));
    expect(list.revisions[0]?.answers?.before).toEqual({ f_title: 'Village hall roof' });
    expect(list.revisions[1]?.answers?.after).toMatchObject({ f_title: 'Another project' });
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
