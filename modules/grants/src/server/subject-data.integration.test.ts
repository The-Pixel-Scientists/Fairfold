// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's subject access contribution against the test database,
// as app_worker (the role the export job runs as) in a tenant's transaction:
// a person's applications with each answer under its stable field id and the
// class the pinned form version gives it, their decision emails, and the
// eligibility results, first stage entry, file links and released
// decisions that join to their applications, nothing of anyone else, and
// nothing of another tenant. It carries no score, no reviewer, no unreleased
// decision and no later stage move (rule 8). It reads the same with the module
// switched off.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addFile,
  addParts,
  applicationRow,
  submit,
} from '../../../../packages/db/test/grants/application-fixtures.ts';
import {
  assignmentRow,
  reviewerRow,
  scoreRow,
} from '../../../../packages/db/test/grants/assessment-fixtures.ts';
import {
  addReleased,
  addSubmission,
  decisionRow,
  emailRow,
  release,
} from '../../../../packages/db/test/grants/decision-fixtures.ts';
import { addCriterion } from '../../../../packages/db/test/grants/fixtures.ts';
import {
  addThread,
  applicantMessage,
  MESSAGE_TEXT,
  noteRow,
  NOTE_TEXT,
  staffMessage,
} from '../../../../packages/db/test/notes/fixtures.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  addReminderTemplates,
  draftReminder,
  reviewReminder,
} from '../../../../packages/db/test/reminders/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './programme/tables.ts';
import { grantsSubjectData } from './subject-data.ts';

const FORM = {
  sections: [
    {
      id: 's_about',
      title: 'About the applicant',
      fields: [
        { id: 'f_name', type: 'short_text', label: 'Project name', classification: 'public' },
        {
          id: 'f_health',
          type: 'long_text',
          label: 'Any access needs',
          classification: 'special_category',
          audiences: 'aggregate_only',
        },
        { id: 'f_files', type: 'file', label: 'Supporting files' },
      ],
    },
  ],
};

interface Fixture {
  readonly tenant: TestTenant;
  readonly person: string;
  readonly bystander: string;
  readonly member: string;
  readonly applications: readonly string[];
  /** A submitted application with an unreleased decision, a score and a stage move (transition row and update). */
  readonly pending: {
    readonly decision: string;
    readonly reviewer: string;
    readonly mover: string;
  };
  /** Ids of the rows that join to the person's applications, by table. */
  readonly joined: Readonly<Record<string, string>>;
  /** The notes and messages on the person's application, and a note on the bystander's. */
  readonly talk: {
    readonly note: string;
    readonly otherNote: string;
    readonly messages: readonly string[];
    readonly notification: string;
  };
  /** Reminders to the person: one about a draft, one about a review. */
  readonly reminders: { readonly draft: string; readonly review: string };
}

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const released = await addReleased(client, tenant, 'A clear plan for the hall.');
    const { parts } = released;
    const form = await insertRow(client, 'grants.form_version', {
      tenant_id: tenant.id,
      round_id: parts.round,
      version: 2,
      status: 'published',
      definition: FORM,
      published_at: new Date(),
      published_by: parts.member,
    });
    const apply = (person: string, change: Record<string, unknown>) =>
      addOrganisation(client, tenant).then((organisation_id) =>
        insertRow(
          client,
          'grants.application',
          applicationRow(tenant, { ...parts, person }, { organisation_id, ...change }),
        ),
      );
    const bystander = await addPerson(client, tenant);
    const applications = [
      released.application,
      await apply(parts.person, {
        form_version_id: form,
        answers: JSON.stringify({
          f_name: 'Hall roof',
          f_health: 'Step-free access needed',
          f_files: [randomUUID()],
          f_removed: 'An answer the pinned version no longer asks',
        }),
      }),
      await apply(parts.person, { answers: JSON.stringify({ f_name: 'First draft' }) }),
    ];
    const otherApplication = await apply(bystander, {
      form_version_id: form,
      answers: JSON.stringify({ f_name: 'Other' }),
    });
    await insertRow(
      client,
      'grants.decision_email',
      emailRow(tenant, released, { recipient_person_id: parts.person }),
    );
    const reviewer = await addMember(client, tenant, ['reviewer']);
    await insertRow(
      client,
      'grants.reviewer',
      reviewerRow(tenant, parts.round, reviewer, parts.member),
    );
    const criterion = await addCriterion(client, tenant, parts.stages[1], { position: 1 });
    const review = {
      parts,
      application: released.application,
      reviewer,
      criteria: [criterion, criterion, criterion],
    } as const;
    const assignment = await insertRow(client, 'grants.assignment', assignmentRow(tenant, review));
    await insertRow(client, 'grants.score', scoreRow(tenant, review, assignment));
    const pendingId = await apply(parts.person, {});
    await submit(client, pendingId, parts.stages[1]);
    const unreleased = await insertRow(
      client,
      'grants.decision',
      decisionRow(
        tenant,
        { ...released, application: pendingId },
        { outcome: 'declined', amount_minor: null, currency: null },
      ),
    );
    await insertRow(client, 'grants.decision_feedback', {
      tenant_id: tenant.id,
      decision_id: unreleased,
      feedback: 'Weak case, and not released yet.',
      created_by: parts.member,
      updated_by: parts.member,
    });
    const pendingReview = { ...review, application: pendingId };
    const pendingAssignment = await insertRow(
      client,
      'grants.assignment',
      assignmentRow(tenant, pendingReview, {
        created_by: reviewer,
        updated_by: reviewer,
      }),
    );
    await insertRow(
      client,
      'grants.score',
      scoreRow(tenant, pendingReview, pendingAssignment, {
        comment: 'Weak case for a second hall.',
      }),
    );
    const mover = await addMember(client, tenant, ['reviewer']);
    await insertRow(client, 'grants.stage_transition', {
      tenant_id: tenant.id,
      round_id: parts.round,
      application_id: pendingId,
      from_stage_id: parts.stages[0],
      to_stage_id: parts.stages[1],
      moved_by: mover,
    });
    await client.query(
      'UPDATE grants.application SET stage_id = $2, updated_by = $3 WHERE id = $1',
      [pendingId, parts.stages[0], mover],
    );
    const fellowship = await insertRow(client, 'grants.fellowship', {
      tenant_id: tenant.id,
      application_id: released.application,
      starts_on: '2027-01-01',
      first_ends_on: '2028-01-01',
      ends_on: '2028-01-01',
      cohort: '2027',
      created_by: parts.member,
      updated_by: parts.member,
    });
    const joined = {
      'grants.feedback_correction': await insertRow(client, 'grants.feedback_correction', {
        tenant_id: tenant.id,
        decision_id: released.decision,
        why: 'They asked what we meant.',
        corrected_by: parts.member,
      }),
      'grants.fellowship': fellowship,
      'grants.fellowship_review': await insertRow(client, 'grants.fellowship_review', {
        tenant_id: tenant.id,
        fellowship_id: fellowship,
        title: 'First review',
        due_on: '2027-06-01',
        created_by: parts.member,
      }),
      'grants.rating_by_hand': await insertRow(client, 'grants.rating_by_hand', {
        tenant_id: tenant.id,
        application_id: released.application,
        rating: 'amber',
        explanation: 'The lead has left.',
        until_on: '2027-06-01',
        created_by: parts.member,
      }),
      'grants.decision': released.decision,
      'grants.eligibility_result': await insertRow(client, 'grants.eligibility_result', {
        tenant_id: tenant.id,
        application_id: released.application,
        form_version_id: parts.formVersion,
        outcome: 'eligible',
        checked_by: parts.member,
      }),
      'grants.stage_transition': await insertRow(client, 'grants.stage_transition', {
        tenant_id: tenant.id,
        round_id: parts.round,
        application_id: released.application,
        to_stage_id: parts.stages[0],
        moved_by: parts.member,
      }),
      'grants.application_file': await insertRow(client, 'grants.application_file', {
        tenant_id: tenant.id,
        application_id: applications[1],
        file_id: await addFile(client, tenant, parts.member),
        field_id: 'f_files',
        created_by: parts.member,
      }),
    };
    const noteOn = async (application: string, body: string) => {
      const note = await insertRow(client, 'app.note', noteRow(tenant, parts.member, { body }));
      await insertRow(client, 'grants.application_note', {
        tenant_id: tenant.id,
        note_id: note,
        application_id: application,
      });
      return note;
    };
    const note = await noteOn(released.application, NOTE_TEXT);
    const otherNote = await noteOn(otherApplication, `${NOTE_TEXT} about someone else`);
    const thread = await addThread(client, tenant);
    await insertRow(client, 'grants.application_message', {
      tenant_id: tenant.id,
      application_id: released.application,
      thread_id: thread,
    });
    const funder = await insertRow(
      client,
      'app.message',
      staffMessage(tenant, thread, parts.member),
    );
    const reply = await insertRow(
      client,
      'app.message',
      applicantMessage(tenant, thread, parts.person),
    );
    const notification = await insertRow(client, 'grants.message_notification', {
      tenant_id: tenant.id,
      message_id: funder,
      recipient_person_id: parts.person,
      template_version_id: released.template,
    });
    const reminded = {
      application: released.application,
      assignment,
      person: parts.person,
      ...(await addReminderTemplates(client, tenant, released.programme)),
    };
    const reminders = {
      draft: await insertRow(client, 'grants.reminder_email', draftReminder(tenant, reminded)),
      review: await insertRow(client, 'grants.reminder_email', reviewReminder(tenant, reminded)),
    };
    // Sent back, and what it said before they changed it (migration 0610).
    const revision = await insertRow(client, 'grants.application_revision', {
      tenant_id: tenant.id,
      application_id: released.application,
      message_id: funder,
      answers_version_before: 1,
      requested_by: parts.member,
    });
    await insertRow(client, 'grants.submitted_answers', {
      tenant_id: tenant.id,
      application_id: released.application,
      revision_id: revision,
      answers_version: 1,
      answers: JSON.stringify({ f_name: 'The first hall roof' }),
    });
    return {
      tenant,
      person: parts.person,
      bystander,
      member: parts.member,
      applications: [...applications, pendingId],
      pending: { decision: unreleased, reviewer, mover },
      joined,
      talk: { note, otherNote, messages: [funder, reply], notification },
      reminders,
    };
  });
}

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_worker', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 60_000);

afterAll(async () => {
  await db.destroy();
});

const read = (tenant: TestTenant, subject: string) =>
  withTenant(db, trustedTenantId(tenant.id), (tx: Tx) =>
    grantsSubjectData.subjectData(tx, subject),
  );

describe('grantsSubjectData', { timeout: 30_000 }, () => {
  it("returns the person's applications with each answer by field id and class", async () => {
    const rows = (await read(a.tenant, a.person))['grants.application'] ?? [];
    expect(rows.map((row) => row['grants.application.id']?.value).sort()).toEqual(
      [...a.applications].sort(),
    );
    const pinned = rows.find((row) => 'f_health' in row);
    expect(pinned?.['f_name']).toEqual({
      value: 'Hall roof',
      sensitivity: 'public',
      question: 'Project name',
    });
    expect(pinned?.['f_health']?.sensitivity).toBe('special_category');
    expect(pinned?.['f_files']?.value).toHaveLength(1);
    expect(pinned?.['grants.application.applicant_person_id']).toEqual({
      value: a.person,
      sensitivity: 'internal',
    });
  });

  it('leaves out an answer the pinned version does not ask, and the raw answers column', async () => {
    const rows = (await read(a.tenant, a.person))['grants.application'] ?? [];
    for (const row of rows) {
      expect(Object.keys(row)).not.toContain('f_removed');
      expect(Object.keys(row)).not.toContain('grants.application.answers');
    }
    expect(JSON.stringify(rows)).not.toContain('no longer asks');
  });

  it("returns the person's decision emails and no one else's applications", async () => {
    const data = await read(a.tenant, a.person);
    expect(data['grants.decision_email']).toHaveLength(1);
    const other = await read(a.tenant, a.bystander);
    expect(other['grants.application']).toHaveLength(1);
    expect(other['grants.decision_email']).toEqual([]);
  });

  it("returns every table that joins to the person's applications, with its classes", async () => {
    const data = await read(a.tenant, a.person);
    for (const [table, id] of Object.entries(a.joined)) {
      expect(
        data[table]?.map((row) => row[`${table}.id`]?.value),
        table,
      ).toContain(id);
    }
    expect(data['grants.decision']?.[0]?.['grants.decision.outcome']?.value).toBe('accepted');
    expect(
      data['grants.decision_feedback']?.map((row) => row['grants.decision_feedback.feedback']),
    ).toEqual([{ value: 'A clear plan for the hall.', sensitivity: 'personal' }]);
    expect(data['grants.feedback_correction']?.[0]).toMatchObject({
      'grants.feedback_correction.feedback_before': {
        value: 'A clear plan for the hall.',
        sensitivity: 'personal',
      },
      'grants.feedback_correction.why': { value: 'They asked what we meant.' },
    });
  });

  it('gives what an application said before it was changed', async () => {
    const [row] = (await read(a.tenant, a.person))['grants.submitted_answers'] ?? [];
    expect(row?.['grants.submitted_answers.answers']).toMatchObject({
      value: { f_name: 'The first hall roof' },
      sensitivity: 'special_category',
      shown: expect.anything() as unknown,
    });
    expect((await read(a.tenant, a.bystander))['grants.submitted_answers']).toEqual([]);
  });

  it('gives a person the grant made to them, and none made to an organisation (#827)', async () => {
    const tenant = await createTestTenant();
    const made = await asMigratorIn(tenant.id, async (client) => {
      const add = async (own: boolean, told: boolean) => {
        const parts = await addParts(client, tenant);
        const application = await insertRow(
          client,
          'grants.application',
          applicationRow(
            tenant,
            parts,
            own ? { applicant_kind: 'individual', organisation_id: null } : {},
          ),
        );
        await submit(client, application, parts.stages[1]);
        const decided = { parts, application, programme: '', manager: parts.member };
        const decision = await insertRow(client, 'grants.decision', decisionRow(tenant, decided));
        if (told) await release(client, decision, parts.member);
        const by = { tenant_id: tenant.id, application_id: application, created_by: parts.member };
        const row = (table: string, values: Record<string, unknown>) =>
          insertRow(client, `grants.${table}`, { ...by, ...values });
        const payment = await row('payment', {
          due_on: '2027-01-31',
          amount_minor: 250_000,
          basis: 'liability',
          position: 1,
        });
        await row('award_condition', {
          title: 'Send your contract',
          payment_id: payment,
          position: 1,
        });
        await row('grant_dates', {
          starts_on: '2027-01-01',
          ends_on: '2027-12-31',
          updated_by: parts.member,
        });
        await row('repayment', { amount_minor: 1_000, received_on: '2027-02-01' });
        await row('agreement', { terms: 'Spend it well.', updated_by: parts.member });
        return { person: parts.person, application, member: parts.member };
      };
      return {
        own: await add(true, true),
        organisation: await add(false, true),
        untold: await add(true, false),
      };
    });
    const tables = ['payment', 'award_condition', 'grant_dates', 'repayment'];
    const counts = async (person: string) => {
      const data = await read(tenant, person);
      return tables.map((table) => data[`grants.${table}`]?.length);
    };
    expect(await counts(made.own.person)).toEqual([1, 1, 1, 1]);
    expect(await counts(made.organisation.person)).toEqual([0, 0, 0, 0]);
    // Nothing says a grant is coming before its decision is released.
    expect(await counts(made.untold.person)).toEqual([0, 0, 0, 0]);

    const agreements = async () => (await read(tenant, made.own.person))['grants.agreement'];
    expect(await agreements()).toEqual([]);
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE grants.agreement SET state = 'offered', offered_at = now(), offered_by = $2
          WHERE application_id = $1`,
        [made.own.application, made.own.member],
      ),
    );
    expect(await agreements()).toMatchObject([
      { 'grants.agreement.terms': { value: 'Spend it well.', sensitivity: 'internal' } },
    ]);
  });

  it('gives the reasons for a decision by the names the organisation gives them', async () => {
    const { tenant } = b;
    const person = await asMigratorIn(tenant.id, async (client) => {
      const submission = await addSubmission(client, tenant);
      const member = submission.manager;
      const label = { key: 'kept_by_us', label: 'Too far from the river', about: '', used: true };
      await insertRow(client, 'grants.decision_reason_setting', {
        tenant_id: tenant.id,
        reasons: JSON.stringify([label]),
        updated_by: member,
      });
      const decision = await insertRow(
        client,
        'grants.decision',
        decisionRow(tenant, submission, {
          outcome: 'declined',
          amount_minor: null,
          currency: null,
        }),
      );
      await insertRow(client, 'grants.decision_feedback', {
        tenant_id: tenant.id,
        decision_id: decision,
        reasons: ['kept_by_us'],
        created_by: member,
        updated_by: member,
      });
      await release(client, decision, member);
      return submission.parts.person;
    });
    const data = await read(tenant, person);
    expect(
      data['grants.decision_feedback']?.map((row) => row['grants.decision_feedback.reasons']),
    ).toEqual([
      { value: ['kept_by_us'], sensitivity: 'internal', shown: ['Too far from the river'] },
    ]);
  });

  it('returns the messages on their applications, bodies included, and their notifications', async () => {
    const data = await read(a.tenant, a.person);
    const ids = (table: string) => data[table]?.map((row) => row[`${table}.id`]?.value);

    expect(ids('app.message')?.slice().sort()).toEqual([...a.talk.messages].sort());
    expect(data['app.message']?.[0]?.['app.message.body']?.sensitivity).toBe('personal');
    expect(JSON.stringify(data['app.message'])).toContain(MESSAGE_TEXT);
    expect(ids('grants.application_message')).toHaveLength(1);
    expect(ids('grants.message_notification')).toEqual([a.talk.notification]);
  });

  it('returns no one else’s messages and nothing of another tenant’s, and no staff note', async () => {
    const other = await read(a.tenant, a.bystander);
    expect(other['app.message']).toEqual([]);
    expect(other['grants.message_notification']).toEqual([]);

    const inB = await read(b.tenant, a.person);
    for (const table of ['app.message', 'grants.message_notification']) {
      expect(inB[table], table).toEqual([]);
    }
    expect(JSON.stringify(await read(a.tenant, a.person))).not.toContain(NOTE_TEXT);
  });

  it('returns reminders about a draft, but none about a review, and none for anyone else', async () => {
    const data = await read(a.tenant, a.person);
    const rows = data['grants.reminder_email'] ?? [];
    expect(rows.map((row) => row['grants.reminder_email.id']?.value)).toEqual([a.reminders.draft]);
    expect(JSON.stringify(rows)).not.toContain(a.reminders.review);
    expect(rows[0]).not.toHaveProperty(['grants.reminder_email.assignment_id']);
    expect((await read(a.tenant, a.bystander))['grants.reminder_email']).toEqual([]);
    expect((await read(b.tenant, a.person))['grants.reminder_email']).toEqual([]);
  });

  it('leaves out who owns an application and the labels on it', async () => {
    const data = await read(a.tenant, a.person);
    expect(data['grants.application_owner']).toBeUndefined();
    expect(data['grants.application_label']).toBeUndefined();
  });

  it('carries no score, reviewer, unreleased decision or later stage move', async () => {
    const data = await read(a.tenant, a.person);
    expect(data['grants.score']).toBeUndefined();
    const text = JSON.stringify(data);
    for (const hidden of [
      a.pending.reviewer,
      a.pending.decision,
      a.pending.mover,
      'Weak case',
      'Clear evidence',
    ]) {
      expect(text).not.toContain(hidden);
    }
    expect(text).not.toContain('declined');
    expect(data['grants.decision']).toHaveLength(1);
    expect(data['grants.stage_transition']).toHaveLength(1);
    expect(data['grants.assignment']).toBeUndefined();
    expect(text).not.toContain('grants.assignment');
    for (const row of data['grants.application'] ?? []) {
      expect(row).not.toHaveProperty(['grants.application.stage_id']);
      expect(row).not.toHaveProperty(['grants.application.updated_at']);
      expect(row).not.toHaveProperty(['grants.application.updated_by']);
    }
  });

  it('returns none of those tables for a person with other applications only', async () => {
    const data = await read(a.tenant, a.bystander);
    for (const table of Object.keys(a.joined)) expect(data[table], table).toEqual([]);
  });

  it('reads the same when the tenant has switched grants off', async () => {
    await asMigratorIn(b.tenant.id, (client) =>
      insertRow(client, 'app.tenant_module', {
        tenant_id: b.tenant.id,
        module: 'grants',
        enabled: false,
        updated_by: b.member,
      }),
    );
    const data = await read(b.tenant, b.person);
    expect(data['grants.application']).toHaveLength(4);
    expect(data['grants.assignment']).toBeUndefined();
  });

  it("returns nothing of another tenant's person, in either direction", async () => {
    for (const [tenant, stranger] of [
      [a.tenant, b.person],
      [b.tenant, a.person],
    ] as const) {
      const data = await read(tenant, stranger);
      for (const rows of Object.values(data)) expect(rows).toEqual([]);
    }
  });
});
