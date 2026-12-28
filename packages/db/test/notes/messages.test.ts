// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.message_thread, app.message and grants.application_message (migrations
// 0052 and 0487): denied across tenants, the subject, body, side and
// applicant checks, read state moving forward only, one application per
// thread, who a conversation is with and what it is about.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addApplication } from '../grants/application-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import {
  addLinkedThread,
  addThread,
  applicantMessage,
  expectEveryRoleRefused,
  insertOutcome,
  staffMessage,
} from './fixtures.ts';

let tenant: TestTenant;
let member: string;
let thread: string;
let applicant: string;
let application: string;
let unlinkedThread: string;
let strangers: { member: string; person: string; thread: string; application: string };

beforeAll(async () => {
  tenant = await createTestTenant();
  const stranger = await createTestTenant();
  await asMigratorIn(tenant.id, async (client) => {
    member = await addMember(client, tenant, ['programme_manager']);
    const added = await addLinkedThread(client, tenant);
    thread = added.thread;
    application = added.application;
    applicant = added.parts.person;
    unlinkedThread = await addThread(client, tenant);
  });
  strangers = await asMigratorIn(stranger.id, async (client) => {
    const { thread: theirs, application: id, parts } = await addLinkedThread(client, stranger);
    return { member: parts.member, person: parts.person, thread: theirs, application: id };
  });
}, 60_000);

const insert = (row: Record<string, unknown>) =>
  insertOutcome('app_api', tenant, 'app.message', row);

describe('app.message_thread', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.message_thread', (_client, row) => ({
      tenant_id: row.id,
      subject: 'Synthetic',
    })));

  it.each([
    ['blank', ''],
    ['untrimmed', ' Synthetic'],
    ['over the limit', 'x'.repeat(201)],
    ['on two lines', 'Synthetic\nBcc: somebody'],
  ])('refuses a subject that is %s', async (_name, subject) => {
    expect(
      await insertOutcome('app_api', tenant, 'app.message_thread', {
        tenant_id: tenant.id,
        subject,
      }),
    ).toBe('23514');
  });

  it('sets a changed read time itself and leaves the other side alone', async () => {
    const id = await asMigratorIn(tenant.id, (client) => addThread(client, tenant));
    await asRoleIn('app_api', tenant.id, async (client) => {
      await client.query('UPDATE app.message_thread SET staff_read_at = $1 WHERE id = $2', [
        new Date(0),
        id,
      ]);
      const { rows } = await client.query<{ staff_read_at: Date; applicant_read_at: Date | null }>(
        'SELECT staff_read_at, applicant_read_at FROM app.message_thread WHERE id = $1',
        [id],
      );
      expect(rows[0]?.staff_read_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
      expect(rows[0]?.applicant_read_at).toBeNull();
    });
  });

  it('refuses any change outside the read columns', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(await outcome(client, 'UPDATE app.message_thread SET id = id')).toBe('42501');
    });
    await asMigratorIn(tenant.id, async (client) => {
      expect(
        await outcome(client, 'UPDATE app.message_thread SET created_at = $1 WHERE id = $2', [
          new Date(0),
          thread,
        ]),
      ).toBe('23514');
      expect(
        await outcome(client, "UPDATE app.message_thread SET subject = 'Another' WHERE id = $1", [
          thread,
        ]),
      ).toBe('23514');
    });
  });

  it('is not deleted by any app role', async () => {
    await expectEveryRoleRefused(tenant, 'DELETE FROM app.message_thread WHERE id = $1', [thread]);
  });
});

describe('app.message', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.message', async (client, row) =>
      staffMessage(row, await addThread(client, row), await addMember(client, row)),
    ));

  it.each([
    ['blank', '   '],
    ['untrimmed', 'Synthetic '],
    ['over the limit', 'x'.repeat(50_001)],
  ])('refuses a body that is %s', async (_name, body) => {
    expect(await insert(staffMessage(tenant, thread, member, { body }))).toBe('23514');
  });

  it('allows a body at the limit', async () => {
    expect(await insert(staffMessage(tenant, thread, member, { body: 'x'.repeat(50_000) }))).toBe(
      'ok',
    );
  });

  it('keeps the author in step with the side', async () => {
    // The funder's message with no author is one Fairfold sent.
    expect(await insert(staffMessage(tenant, thread, member, { author_membership_id: null }))).toBe(
      'ok',
    );
    expect(
      await insert(applicantMessage(tenant, thread, applicant, { author_person_id: null })),
    ).toBe('23514');
    expect(
      await insert(staffMessage(tenant, thread, member, { author_person_id: applicant })),
    ).toBe('23514');
    expect(
      await insert(applicantMessage(tenant, thread, applicant, { author_membership_id: member })),
    ).toBe('23514');
  });

  it("takes an applicant message only from the thread's application's own applicant", async () => {
    expect(await insert(applicantMessage(tenant, thread, applicant))).toBe('ok');
    const other = await asMigratorIn(tenant.id, (client) => addPerson(client, tenant));
    expect(await insert(applicantMessage(tenant, thread, other))).toBe('23514');
    expect(await insert(applicantMessage(tenant, unlinkedThread, applicant))).toBe('23514');
  });

  it("refuses another tenant's thread, member or person", async () => {
    expect(await insert(staffMessage(tenant, strangers.thread, member))).toBe('23503');
    expect(await insert(staffMessage(tenant, thread, strangers.member))).toBe('23503');
    // The applicant check runs first and sees no such person.
    expect(await insert(applicantMessage(tenant, thread, strangers.person))).toBe('23514');
  });

  it('is append-only for every app role', async () => {
    for (const statement of [
      "UPDATE app.message SET body = 'x' WHERE thread_id = $1",
      'DELETE FROM app.message WHERE thread_id = $1',
    ]) {
      await expectEveryRoleRefused(tenant, statement, [thread]);
    }
  });
});

describe('grants.application_message', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('grants.application_message', async (client, row) => {
      const { id } = await addApplication(client, row);
      return {
        tenant_id: row.id,
        application_id: id,
        thread_id: await addThread(client, row),
      };
    }));

  it("refuses another tenant's thread or application, and a second application for a thread", async () => {
    const join = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'grants.application_message', {
        tenant_id: tenant.id,
        ...change,
      });
    const free = await asMigratorIn(tenant.id, async (client) => {
      const { id } = await addApplication(client, tenant);
      return { application: id, thread: await addThread(client, tenant) };
    });
    expect(await join({ application_id: free.application, thread_id: strangers.thread })).toBe(
      '23503',
    );
    expect(await join({ application_id: strangers.application, thread_id: free.thread })).toBe(
      '23503',
    );
    expect(await join({ application_id: application, thread_id: free.thread })).toBe('ok');
    expect(await join({ application_id: free.application, thread_id: thread })).toBe('23505');
  });

  it('keeps one conversation about the decision and one about the agreement', async () => {
    const join = async (about: string) =>
      insertOutcome('app_worker', tenant, 'grants.application_message', {
        tenant_id: tenant.id,
        application_id: application,
        thread_id: await asMigratorIn(tenant.id, (client) => addThread(client, tenant)),
        about,
      });
    expect(await join('decision')).toBe('ok');
    expect(await join('agreement')).toBe('ok');
    expect(await join('something else')).toBe('23514');
    await asMigratorIn(tenant.id, async (client) =>
      insertRow(client, 'grants.application_message', {
        tenant_id: tenant.id,
        application_id: application,
        about: 'decision',
        thread_id: await addThread(client, tenant),
      }),
    );
    expect(await join('decision')).toBe('23505');
    expect(await join('agreement')).toBe('ok');
  });

  it('is with one person only if they work on the application, and nobody else may write in it', async () => {
    const [free, other] = await asMigratorIn(tenant.id, async (client) => [
      await addThread(client, tenant),
      await addPerson(client, tenant),
    ]);
    const join = (change: Record<string, unknown>) =>
      insertOutcome('app_api', tenant, 'grants.application_message', {
        tenant_id: tenant.id,
        application_id: application,
        thread_id: free,
        ...change,
      });
    expect(await join({ audience_person_id: other })).toBe('23514');
    // What Fairfold writes about is everyone's.
    expect(await join({ audience_person_id: applicant, about: 'decision' })).toBe('23514');
    expect(await join({ audience_person_id: applicant })).toBe('ok');
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'grants.application_message', {
        tenant_id: tenant.id,
        application_id: application,
        thread_id: free,
        audience_person_id: applicant,
      }),
    );
    expect(await insert(applicantMessage(tenant, free, applicant))).toBe('ok');
    expect(await insert(applicantMessage(tenant, free, other))).toBe('23514');
  });

  it('never changes who it is with to everyone, or what it is about', async () => {
    const id = await asMigratorIn(tenant.id, async (client) =>
      insertRow(client, 'grants.application_message', {
        tenant_id: tenant.id,
        application_id: application,
        thread_id: await addThread(client, tenant),
        audience_person_id: applicant,
      }),
    );
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(
          client,
          'UPDATE grants.application_message SET audience_person_id = NULL WHERE id = $1',
          [id],
        ),
      ).toBe('55000');
    });
    for (const statement of [
      'UPDATE grants.application_message SET thread_id = thread_id WHERE application_id = $1',
      'UPDATE grants.application_message SET about = about WHERE application_id = $1',
      'DELETE FROM grants.application_message WHERE application_id = $1',
    ]) {
      await expectEveryRoleRefused(tenant, statement, [application]);
    }
  });
});

describe('app.message and its thread for app_worker', { timeout: 30_000 }, () => {
  it('can be read by the notification job', async () => {
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.message', staffMessage(tenant, thread, member)),
    );
    await asRoleIn('app_worker', tenant.id, async (client) => {
      expect(await outcome(client, 'SELECT id FROM app.message')).toBe('ok');
      expect(await outcome(client, 'SELECT id FROM app.message_thread')).toBe('ok');
      expect(await outcome(client, 'SELECT id FROM grants.application_message')).toBe('ok');
      expect(await outcome(client, "UPDATE app.message SET body = 'x'")).toBe('42501');
    });
  });
});
