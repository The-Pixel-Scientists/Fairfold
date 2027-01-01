// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's erasure contribution against the test database, as
// app_worker (the role the erasure job runs as) in a tenant's transaction:
// the personal and special category answers of an erased applicant's
// applications, cleared by stable field id against each application's pinned
// form version, with everything else kept, nothing of another person, and
// nothing across tenants. It runs the same with the module switched off.

import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addErasureRequest } from '../../../../packages/db/test/erasure/fixtures.ts';
import {
  addFile,
  addParts,
  applicationRow,
  submit,
} from '../../../../packages/db/test/grants/application-fixtures.ts';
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
} from '../../../../packages/db/test/reminders/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { signaturesOf } from './award/signatures.ts';
import { grantsErasure } from './erasure.ts';
import type { Tx } from './programme/tables.ts';

const FORM = {
  sections: [
    {
      id: 's_about',
      title: 'About the applicant',
      fields: [
        { id: 'f_name', type: 'short_text', label: 'Project name', classification: 'public' },
        { id: 'f_story', type: 'long_text', label: 'Your story', classification: 'personal' },
        { id: 'f_note', type: 'long_text', label: 'Anything else', classification: 'internal' },
        {
          id: 'f_health',
          type: 'long_text',
          label: 'Any access needs',
          classification: 'special_category',
          audiences: 'aggregate_only',
        },
      ],
    },
  ],
};
const ANSWERS = {
  f_name: 'Hall roof',
  f_story: 'Born in Leeds',
  f_note: 'Second round',
  f_health: 'Step-free access',
  f_removed: 'An answer the pinned version no longer asks',
};

interface Fixture {
  /** The applicant's signature on an agreement. */
  signature: string;
  readonly tenant: TestTenant;
  readonly member: string;
  readonly person: string;
  readonly bystander: string;
  readonly applications: readonly string[];
  readonly other: string;
  /** The person's linked file, and the bystander's. */
  readonly file: string;
  readonly otherFile: string;
  /** The notes and messages on the person's applications, and a note on the bystander's. */
  readonly notes: readonly string[];
  readonly otherNote: string;
  readonly messages: readonly string[];
  /** A reminder to the person about their application, and one to the bystander. */
  readonly reminder: string;
  readonly otherReminder: string;
  /** The person's monitoring answers, and the bystander's. */
  readonly monitoring: string;
  readonly otherMonitoring: string;
  /** A progress report the person wrote on their application, and one the bystander wrote. */
  readonly report: string;
  readonly otherReport: string;
  /** A held review of the person's fellowship, with staff's note, and one of the bystander's. */
  readonly review: string;
  readonly otherReview: string;
  readonly rated: string;
  readonly otherRated: string;
  /** What staff wrote for the person about a decision, and for the bystander. */
  readonly feedback: string;
  readonly otherFeedback: string;
}

/** A report form with a public answer and a personal one. */
const REPORT_FORM = {
  sections: [
    {
      id: 's_report',
      title: 'Your progress report',
      fields: [
        { id: 'f_reach', type: 'short_text', label: 'People reached', classification: 'public' },
        { id: 'f_report', type: 'long_text', label: 'How is the work going?' },
      ],
    },
  ],
};
const REPORT_ANSWERS = { f_reach: '40', f_report: 'Synthetic report: the hall roof is mended' };

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addParts(client, tenant);
    const form = await insertRow(client, 'grants.form_version', {
      tenant_id: tenant.id,
      round_id: parts.round,
      version: 2,
      status: 'published',
      definition: FORM,
      published_at: new Date(),
      published_by: parts.member,
    });
    const apply = async (person: string, answers: object) =>
      insertRow(
        client,
        'grants.application',
        applicationRow(
          tenant,
          { ...parts, person },
          {
            organisation_id: await addOrganisation(client, tenant),
            form_version_id: form,
            answers: JSON.stringify(answers),
          },
        ),
      );
    const bystander = await addPerson(client, tenant);
    const applications = [
      await apply(parts.person, ANSWERS),
      await apply(parts.person, { f_name: 'Second', f_story: 'Another' }),
    ];
    const other = await apply(bystander, ANSWERS);
    const link = async (application: string) => {
      const file = await addFile(client, tenant, parts.member);
      await insertRow(client, 'grants.application_file', {
        tenant_id: tenant.id,
        application_id: application,
        file_id: file,
        field_id: 'f_accounts',
        created_by: parts.member,
      });
      return file;
    };
    const file = await link(applications[1] ?? '');
    const otherFile = await link(other);
    const noteOn = async (application: string, body: string) => {
      const note = await insertRow(client, 'app.note', noteRow(tenant, parts.member, { body }));
      await insertRow(client, 'grants.application_note', {
        tenant_id: tenant.id,
        note_id: note,
        application_id: application,
      });
      return note;
    };
    const notes = [
      await noteOn(applications[0] ?? '', NOTE_TEXT),
      await noteOn(applications[1] ?? '', NOTE_TEXT),
    ];
    const otherNote = await noteOn(other, NOTE_TEXT);
    const thread = await addThread(client, tenant);
    await insertRow(client, 'grants.application_message', {
      tenant_id: tenant.id,
      application_id: applications[1],
      thread_id: thread,
    });
    const messages = [
      await insertRow(client, 'app.message', staffMessage(tenant, thread, parts.member)),
      await insertRow(client, 'app.message', applicantMessage(tenant, thread, parts.person)),
    ];
    const { rows: rounds } = await client.query<{ programme_id: string }>(
      'SELECT programme_id FROM grants.round WHERE id = $1',
      [parts.round],
    );
    const { draftTemplate } = await addReminderTemplates(
      client,
      tenant,
      rounds[0]?.programme_id ?? '',
    );
    const remind = (application: string, person: string, occurrence: number) =>
      insertRow(
        client,
        'grants.reminder_email',
        draftReminder(tenant, { application, person, draftTemplate }, { occurrence }),
      );
    const reminder = await remind(applications[0] ?? '', parts.person, 7);
    const otherReminder = await remind(other, bystander, 7);
    const answer = (application: string) =>
      insertRow(client, 'grants.monitoring_response', {
        tenant_id: tenant.id,
        round_id: parts.round,
        application_id: application,
        form_version_id: form,
        answers: JSON.stringify({ f_health: 'Prefer not to say' }),
        privacy_notice_version: '2026-10',
      });
    const monitoring = await answer(applications[0] ?? '');
    const otherMonitoring = await answer(other);
    const write = (application: string, definition: unknown) =>
      insertRow(client, 'grants.progress_report', {
        tenant_id: tenant.id,
        application_id: application,
        title: 'Year 1 report',
        due_on: '2027-06-30',
        created_by: parts.member,
        definition: definition === null ? null : JSON.stringify(definition),
        answers: JSON.stringify(REPORT_ANSWERS),
      });
    const report = await write(applications[0] ?? '', REPORT_FORM);
    const otherReport = await write(other, null);
    const reviewed = async (application: string) => {
      const fellowship = await insertRow(client, 'grants.fellowship', {
        tenant_id: tenant.id,
        application_id: application,
        starts_on: '2027-01-01',
        first_ends_on: '2028-01-01',
        ends_on: '2028-01-01',
        cohort: '2027',
        created_by: parts.member,
        updated_by: parts.member,
      });
      return insertRow(client, 'grants.fellowship_review', {
        tenant_id: tenant.id,
        fellowship_id: fellowship,
        title: 'First review',
        due_on: '2027-06-01',
        held_on: '2027-06-02',
        outcome: 'on_track',
        note: NOTE_TEXT,
        recorded_by: parts.member,
        recorded_at: '2027-06-02T10:00:00Z',
        created_by: parts.member,
      });
    };
    const review = await reviewed(applications[0] ?? '');
    const otherReview = await reviewed(other);
    const rate = (application: string) =>
      insertRow(client, 'grants.rating_by_hand', {
        tenant_id: tenant.id,
        application_id: application,
        rating: 'red',
        explanation: NOTE_TEXT,
        until_on: '2027-06-01',
        created_by: parts.member,
      });
    const rated = await rate(applications[0] ?? '');
    const otherRated = await rate(other);
    const told = async (application: string) => {
      await submit(client, application, parts.stages[1]);
      const decision = await insertRow(client, 'grants.decision', {
        tenant_id: tenant.id,
        application_id: application,
        outcome: 'declined',
        recorded_by: parts.member,
        created_by: parts.member,
        updated_by: parts.member,
      });
      const feedback = await insertRow(client, 'grants.decision_feedback', {
        tenant_id: tenant.id,
        decision_id: decision,
        reasons: ['need_unclear'],
        feedback: NOTE_TEXT,
        created_by: parts.member,
        updated_by: parts.member,
      });
      // Released, then about to be put right, which keeps what it says now (migration 0587).
      await client.query('UPDATE grants.decision SET released_by = $2 WHERE id = $1', [
        decision,
        parts.member,
      ]);
      await insertRow(client, 'grants.feedback_correction', {
        tenant_id: tenant.id,
        decision_id: decision,
        why: 'We had their name wrong.',
        corrected_by: parts.member,
      });
      return feedback;
    };
    /** Someone the applicant named, who was asked and has answered. */
    const spokenFor = async (application: string) => {
      const referee = { name: 'Rowan Referee', email: 'rowan@example.org', capacity: 'A partner' };
      const row = { tenant_id: tenant.id, application_id: application, ...referee };
      await insertRow(client, 'grants.named_referee', {
        ...row,
        ask_first: false,
        created_by: parts.member,
      });
      const reference = await insertRow(client, 'grants.reference', {
        ...row,
        token_hash: randomBytes(32),
        created_by: parts.member,
        updated_by: parts.member,
      });
      await insertRow(client, 'grants.reference_answer', {
        tenant_id: tenant.id,
        reference_id: reference,
        position: 0,
        question: 'How do you know them?',
        answer: NOTE_TEXT,
      });
      await client.query(
        "UPDATE grants.reference SET status = 'given', token_hash = NULL, answered_at = now() WHERE id = $1",
        [reference],
      );
    };
    await spokenFor(applications[1] ?? '');
    await spokenFor(other);
    const feedback = await told(applications[1] ?? '');
    const otherFeedback = await told(other);
    // What the first application said before a change (migration 0610).
    const revision = await insertRow(client, 'grants.application_revision', {
      tenant_id: tenant.id,
      application_id: applications[1],
      message_id: messages[0],
      answers_version_before: 1,
      requested_by: parts.member,
    });
    await insertRow(client, 'grants.submitted_answers', {
      tenant_id: tenant.id,
      application_id: applications[1],
      revision_id: revision,
      answers_version: 1,
      answers: JSON.stringify(ANSWERS),
    });
    // They signed the agreement of their first application (migration 0540).
    const agreement = await insertRow(client, 'grants.agreement', {
      tenant_id: tenant.id,
      application_id: applications[0] ?? '',
      terms: 'Synthetic terms.',
      created_by: parts.member,
      updated_by: parts.member,
    });
    await client.query(
      `UPDATE grants.agreement SET state = 'offered', offered_at = now(), offered_by = $2
        WHERE id = $1`,
      [agreement, parts.member],
    );
    await client.query(`UPDATE party.person SET given_name = 'Ada' WHERE id = $1`, [parts.person]);
    const signature = await insertRow(client, 'grants.agreement_signature', {
      tenant_id: tenant.id,
      agreement_id: agreement,
      person_id: parts.person,
      role: 'Chair of trustees',
    });
    await addErasureRequest(client, tenant, parts.member, parts.person);
    return {
      signature,
      tenant,
      member: parts.member,
      person: parts.person,
      bystander,
      applications,
      other,
      file,
      otherFile,
      notes,
      otherNote,
      messages,
      reminder,
      otherReminder,
      monitoring,
      otherMonitoring,
      report,
      otherReport,
      review,
      otherReview,
      rated,
      otherRated,
      feedback,
      otherFeedback,
    };
  });
}

const inTenant = <T>(fixture: Fixture, work: (tx: Tx) => Promise<T>) =>
  withTenant(db, trustedTenantId(fixture.tenant.id), work);

const reportAnswersOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ answers: object }>(
      'SELECT answers FROM grants.progress_report WHERE id = $1',
      [id],
    );
    return rows[0]?.answers;
  });

/** What a decision says: its reasons, and the applicant's feedback. */
const feedbackOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ reasons: string[]; feedback: string }>(
      'SELECT reasons, feedback FROM grants.decision_feedback WHERE id = $1',
      [id],
    );
    return rows[0];
  });

/** What the corrections to that feedback keep. */
const correctionsOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ feedback_before: string; why: string }>(
      `SELECT c.feedback_before, c.why FROM grants.feedback_correction c
         JOIN grants.decision_feedback f ON f.decision_id = c.decision_id WHERE f.id = $1`,
      [id],
    );
    return rows;
  });

/** How many people are named on an application, and how many have been asked. */
const referencesOn = (fixture: Fixture, application: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ named: number; references: number }>(
      `SELECT (SELECT count(*)::int FROM grants.named_referee WHERE application_id = $1) AS named,
              (SELECT count(*)::int FROM grants.reference WHERE application_id = $1) AS references`,
      [application],
    );
    return rows[0];
  });

/** A rating set by hand, and why. */
const ratingOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ rating: string; explanation: string }>(
      'SELECT rating, explanation FROM grants.rating_by_hand WHERE id = $1',
      [id],
    );
    return rows[0];
  });

/** Staff's note on a fellowship review, and how the review went. */
const reviewOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ note: string; outcome: string }>(
      'SELECT note, outcome FROM grants.fellowship_review WHERE id = $1',
      [id],
    );
    return rows[0];
  });

const answersOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ answers: object }>(
      'SELECT answers FROM grants.application WHERE id = $1',
      [id],
    );
    return rows[0]?.answers;
  });

/** The ids of the monitoring answers that remain, as the migrator reads them. */
const monitoringIn = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM grants.monitoring_response ORDER BY id',
    );
    return rows.map((row) => row.id);
  });

const fileOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT f.name, f.sha256, f.storage_key, f.erased_at IS NOT NULL AS erased,
              (SELECT count(*) FROM grants.application_file l WHERE l.file_id = f.id)::int AS links
         FROM app.file f WHERE f.id = $1`,
      [id],
    );
    return rows[0];
  });

/** A reminder's recipient and status, as the migrator reads them. */
const recipientOf = (fixture: Fixture, id: string) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ recipient: string | null; status: string }>(
      'SELECT recipient_person_id AS recipient, status FROM grants.reminder_email WHERE id = $1',
      [id],
    );
    return rows[0] as { recipient: string | null; status: string };
  });

/** The body of each note and message in the tenant, by id. */
const bodiesOf = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string; body: string }>(
      'SELECT id, body FROM app.note UNION ALL SELECT id, body FROM app.message',
    );
    return new Map(rows.map((row) => [row.id, row.body]));
  });

const subjectsOf = (fixture: Fixture) => [
  { partyId: fixture.person, givenName: null, familyName: null, email: null, accountId: null },
];

/** What party's contribution does first: the applicant is erased, as the approved function requires. */
const eraseApplicant = (fixture: Fixture) =>
  asMigratorIn(fixture.tenant.id, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "SELECT id FROM app.job_request WHERE kind = 'erasure'",
    );
    return rows[0]?.id;
  }).then((request) =>
    inTenant(fixture, (tx) =>
      tx
        .selectNoFrom((eb) =>
          eb.fn('party.erase_party', [eb.val(fixture.person), eb.val(request ?? '')]).as('counts'),
        )
        .execute(),
    ),
  );

beforeAll(async () => {
  const settings = databaseSettings('app_worker', 4);
  db = createDatabase<unknown>({
    host: settings.host,
    port: settings.port,
    database: settings.database,
    password: settings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  a = await addFixture();
  b = await addFixture();
}, 60_000);

afterAll(async () => {
  await db.destroy();
});

describe('grantsErasure', () => {
  it('refuses while the applicant is not erased, and changes nothing', async () => {
    await expect(inTenant(a, (tx) => grantsErasure.erase(tx, subjectsOf(a)))).rejects.toThrow();
    expect(await answersOf(a, a.applications[0] ?? '')).toEqual(ANSWERS);
  });

  it('does nothing in tenant B for tenant A’s applicant', async () => {
    expect(await inTenant(b, (tx) => grantsErasure.erase(tx, subjectsOf(a)))).toEqual({
      'grants.application': 0,
      'grants.submitted_answers': 0,
      'app.file': 0,
      'grants.monitoring_response': 0,
      'grants.progress_report': 0,
      'grants.fellowship_review': 0,
      'grants.decision_feedback': 0,
      'grants.feedback_correction': 0,
      'grants.reference_answer': 0,
      'grants.reference': 0,
      'grants.named_referee': 0,
      'grants.agreement_signature': 0,
      'grants.rating_by_hand': 0,
      'grants.reminder_email': 0,
    });
    expect(await monitoringIn(a)).toContain(a.monitoring);
    expect(await monitoringIn(b)).toContain(b.monitoring);
    expect((await recipientOf(a, a.reminder)).recipient).toBe(a.person);
    expect((await fileOf(a, a.file))?.['erased']).toBe(false);
    expect(await answersOf(a, a.applications[0] ?? '')).toEqual(ANSWERS);
    expect(await answersOf(b, b.applications[0] ?? '')).toEqual(ANSWERS);
  });

  it('clears personal, special category and unknown answers by field id, keeps public and internal ones, and counts applications', async () => {
    await eraseApplicant(a);
    const counts = await inTenant(a, (tx) => grantsErasure.erase(tx, subjectsOf(a)));

    expect(counts).toEqual({
      'grants.application': 2,
      'grants.submitted_answers': 1,
      'app.file': 1,
      'grants.monitoring_response': 1,
      'grants.progress_report': 1,
      'grants.fellowship_review': 1,
      'grants.decision_feedback': 1,
      'grants.feedback_correction': 1,
      'grants.reference_answer': 1,
      'grants.reference': 1,
      'grants.named_referee': 1,
      'grants.agreement_signature': 1,
      'grants.rating_by_hand': 1,
      'app.note': 2,
      'app.message': 2,
      'app.message_thread': 1,
      'grants.message_notification': 0,
      'grants.message_email': 0,
      'grants.reminder_email': 1,
    });
    expect(await answersOf(a, a.applications[0] ?? '')).toEqual({
      f_name: 'Hall roof',
      f_note: 'Second round',
    });
    expect(await answersOf(a, a.applications[1] ?? '')).toEqual({ f_name: 'Second' });
    expect(await answersOf(a, a.other)).toEqual(ANSWERS);
    expect(await answersOf(b, b.applications[0] ?? '')).toEqual(ANSWERS);
  });

  it("clears a progress report's answers by its form, keeps a public one, and leaves a bystander's and tenant B's", async () => {
    expect(await reportAnswersOf(a, a.report)).toEqual({ f_reach: '40' });
    expect(await reportAnswersOf(a, a.otherReport)).toEqual(REPORT_ANSWERS);
    expect(await reportAnswersOf(b, b.report)).toEqual(REPORT_ANSWERS);
  });

  it("clears staff's note on a held fellowship review, keeps how it went, and leaves a bystander's and tenant B's", async () => {
    expect(await reviewOf(a, a.review)).toEqual({ note: '', outcome: 'on_track' });
    expect(await reviewOf(a, a.otherReview)).toEqual({ note: NOTE_TEXT, outcome: 'on_track' });
    expect(await reviewOf(b, b.review)).toEqual({ note: NOTE_TEXT, outcome: 'on_track' });
    expect(await ratingOf(a, a.rated)).toEqual({ rating: 'red', explanation: '' });
    expect(await ratingOf(a, a.otherRated)).toEqual({ rating: 'red', explanation: NOTE_TEXT });
    expect(await ratingOf(b, b.rated)).toEqual({ rating: 'red', explanation: NOTE_TEXT });
  });

  it('lets nobody write another reason on a grant of theirs', async () => {
    await asRoleIn('app_api', a.tenant.id, async (client) => {
      const rate = (application: string) => {
        const { text, values } = insertStatement(client, 'grants.rating_by_hand', {
          tenant_id: a.tenant.id,
          application_id: application,
          rating: 'amber',
          explanation: NOTE_TEXT,
          until_on: '2027-06-01',
          created_by: a.member,
        });
        return outcome(client, text, values);
      };
      expect(await rate(a.applications[1] ?? '')).toBe('55000');
      // The bystander's gets as far as the rule that a grant has one at a time.
      expect(await rate(a.other)).toBe('23505');
    });
  });

  it("deletes the person's monitoring answers, and leaves a bystander's and tenant B's", async () => {
    expect(await monitoringIn(a)).toEqual([a.otherMonitoring]);
    expect(await monitoringIn(b)).toEqual([b.monitoring, b.otherMonitoring].sort());
  });

  it('erases the files linked to the applications: name, hash and key go, the link stays, a bystander’s file is kept', async () => {
    expect(await fileOf(a, a.file)).toEqual({
      name: 'Erased file',
      sha256: null,
      storage_key: null,
      erased: true,
      links: 1,
    });
    expect(await fileOf(a, a.otherFile)).toMatchObject({
      name: 'Accounts 2025.pdf',
      erased: false,
      links: 1,
    });
    expect(await fileOf(b, b.file)).toMatchObject({ name: 'Accounts 2025.pdf', erased: false });
  });

  it('clears the notes and messages on the applications, keeps their ids, and leaves a bystander’s and tenant B’s', async () => {
    const bodies = await bodiesOf(a);

    for (const id of [...a.notes, ...a.messages]) expect(bodies.get(id), id).toBe('erased');
    expect(bodies.get(a.otherNote)).toBe(NOTE_TEXT);
    const inB = await bodiesOf(b);
    expect([...inB.values()]).not.toContain('erased');
    expect([...inB.values()]).toEqual(expect.arrayContaining([NOTE_TEXT, MESSAGE_TEXT]));
    expect([...bodies.values()].join()).not.toContain(MESSAGE_TEXT);
  });

  it('clears the recipient of the person’s reminders and keeps the rows, a bystander’s and tenant B’s', async () => {
    expect(await recipientOf(a, a.reminder)).toEqual({ recipient: null, status: 'pending' });
    expect((await recipientOf(a, a.otherReminder)).recipient).toBe(a.bystander);
    expect((await recipientOf(b, b.reminder)).recipient).toBe(b.person);
  });

  it('takes away the feedback on the person’s decision, keeps the reasons, and leaves a bystander’s', async () => {
    expect(await feedbackOf(a, a.feedback)).toEqual({ reasons: ['need_unclear'], feedback: '' });
    expect((await feedbackOf(a, a.otherFeedback))?.feedback).toBe(NOTE_TEXT);
    expect((await feedbackOf(b, b.feedback))?.feedback).toBe(NOTE_TEXT);
    // What it said before a correction goes too, and that there was one stays.
    expect(await correctionsOf(a, a.feedback)).toEqual([{ feedback_before: '', why: '' }]);
    const kept = [{ feedback_before: NOTE_TEXT, why: 'We had their name wrong.' }];
    expect(await correctionsOf(a, a.otherFeedback)).toEqual(kept);
    expect(await correctionsOf(b, b.feedback)).toEqual(kept);
  });

  it('deletes who the person named and what was written about them, and leaves a bystander’s', async () => {
    expect(await referencesOn(a, a.applications[1] ?? '')).toEqual({ named: 0, references: 0 });
    expect(await referencesOn(a, a.other)).toEqual({ named: 1, references: 1 });
    expect(await referencesOn(b, b.applications[1] ?? '')).toEqual({ named: 1, references: 1 });
  });

  it('clears the name and role they signed an agreement with and keeps the signature, and tenant B’s role', async () => {
    const signerOf = (fixture: Fixture) =>
      asMigratorIn(fixture.tenant.id, async (client) => {
        const { rows } = await client.query<{ role: string; named: boolean; person_id: string }>(
          "SELECT role, signer_name <> '' AS named, person_id FROM grants.agreement_signature WHERE id = $1",
          [fixture.signature],
        );
        return rows[0];
      });
    expect(await signerOf(a)).toEqual({ role: '', named: false, person_id: a.person });
    expect(await signerOf(b)).toEqual({
      role: 'Chair of trustees',
      named: true,
      person_id: b.person,
    });
  });

  it('shows no name for an erased signer, and not the address erasure leaves', async () => {
    const settings = databaseSettings('app_api', 1);
    const api = createDatabase<unknown>({
      host: settings.host,
      port: settings.port,
      database: settings.database,
      password: settings.password,
      role: 'app_api',
      maxConnections: 1,
      applicationName: 'tps-db-tests',
    });
    const shown = async (fixture: Fixture) => {
      const agreement = await asMigratorIn(fixture.tenant.id, async (client) => {
        const { rows } = await client.query<{ id: string; offer: number }>(
          'SELECT agreement_id AS id, offer FROM grants.agreement_signature WHERE id = $1',
          [fixture.signature],
        );
        return rows[0] ?? { id: '', offer: 0 };
      });
      const signatures = await withTenant(api, trustedTenantId(fixture.tenant.id), (tx: Tx) =>
        signaturesOf(tx, { ...agreement, state: 'offered' }),
      );
      return signatures.map(({ name }) => name);
    };
    try {
      expect(await shown(a)).toEqual([null]);
      expect(await shown(b)).toEqual([expect.stringContaining('Ada')]);
    } finally {
      await api.destroy();
    }
  });

  it('changes nothing the second time', async () => {
    expect(await inTenant(a, (tx) => grantsErasure.erase(tx, subjectsOf(a)))).toEqual({
      'grants.application': 0,
      'grants.submitted_answers': 0,
      'app.file': 0,
      'grants.monitoring_response': 0,
      'grants.progress_report': 0,
      'grants.fellowship_review': 0,
      'grants.decision_feedback': 0,
      'grants.feedback_correction': 0,
      'grants.reference_answer': 0,
      'grants.reference': 0,
      'grants.named_referee': 0,
      'grants.agreement_signature': 0,
      'grants.rating_by_hand': 0,
      'app.note': 0,
      'app.message': 0,
      'app.message_thread': 0,
      'grants.message_notification': 0,
      'grants.message_email': 0,
      'grants.reminder_email': 0,
    });
  });
});
