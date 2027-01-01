// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The release email handler's rights (migrations 0029 and 0045) and the
// subject access export's reads (migrations 0044, 0046 and 0051): app_worker holds
// exactly these on the grants and party schemas, the audit table and the
// module switches, and, with one tenant set, reaches none of another
// tenant's rows. The score table and an assignment's updated_by are not
// among them (rule 8); the reviewer is readable only for the reminder jobs
// (migration 0061), and the export leaves it out. Audit event changes are
// the export's to filter. The board pack job reads a snapshot's tenant,
// id and name alone (migration 0107). The registry refresh job reads an
// organisation's legal form and its identifiers, without their actors
// (migration 0108). The import parse job also reads an organisation's
// postcode, for the duplicate check (migration 0119), and the warehouse feed
// the rest of its address, where the funder chose that (migration 0407). The publication job
// reads the tenant's time zone, the publisher details and a released
// award's round and programme, and erasure deletes monitoring answers by
// application (migration 0120, test/job-request/worker-publication-erasure.test.ts).
// It also reads which variation changed an award and each grant's status
// (migration 0555).
// The export reads a grant made to the person (migration 0595).
// The export reads a revision request, and its check runs as the worker
// when the worker changes an application (migration 0300).
// The cross-tenant tests of grants.decision, grants.decision_email,
// grants.email_template_version, party.person, party.relationship and
// app.audit_event run as every role with a grant, app_worker now included.

import { describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';
import { addReleased, type Released } from '../grants/decision-fixtures.ts';
import { addSnapshot } from '../party-snapshot/fixtures.ts';
import { heldRights } from '../privilege-lint.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';

const ACTORS = ['created_at', 'created_by', 'updated_at', 'updated_by'];

const SUBJECT_ACCESS_READS: Readonly<Record<string, readonly string[]>> = {
  'party.party': ['tenant_id', 'id', 'kind', 'status', 'merged_into', 'erased_at', ...ACTORS],
  'party.relationship': [
    'tenant_id',
    'id',
    ...ACTORS,
    'type',
    'subject_id',
    'subject_kind',
    'object_id',
    'object_kind',
    'starts_on',
    'ends_on',
  ],
  // Added by migration 0320: the person's own field values.
  'party.person': ['kind', 'family_name', 'phone', 'user_id', ...ACTORS, 'custom'],
  'party.consent': [
    'tenant_id',
    'id',
    'person_id',
    'purpose',
    'channel',
    'state',
    'privacy_notice_version',
    'source',
    'recorded_at',
    'recorded_by',
  ],
  'party.value_history': [
    'tenant_id',
    'id',
    'party_id',
    'party_kind',
    'field_id',
    'old_value',
    'new_value',
    'changed_by',
    'changed_at',
    'client_id',
    'by_import',
  ],
  'grants.application': [
    'tenant_id',
    'id',
    ...ACTORS,
    'round_id',
    'form_version_id',
    'applicant_person_id',
    'organisation_id',
    'status',
    'answers',
    'answers_version',
    'stage_id',
    'submitted_at',
    'submitted_late',
    'withdrawn_at',
    'organisation_snapshot_id',
    'submission_route',
    'external_reference',
    'applicant_kind',
    'host_organisation_id',
  ],
  // Migration 0126: the saved view CSV export finds a column's question.
  'grants.form_version': ['tenant_id', 'id', 'definition', 'round_id', 'status'],
  'grants.stage': ['tenant_id', 'id', 'name'],
  'grants.eligibility_result': [
    'tenant_id',
    'id',
    'application_id',
    'form_version_id',
    'outcome',
    'stopping_field_id',
    'checked_at',
    'checked_by',
  ],
  'grants.stage_transition': [
    'tenant_id',
    'id',
    'round_id',
    'application_id',
    'from_stage_id',
    'to_stage_id',
    'moved_at',
    'moved_by',
  ],
  // Migration 0555: the publication job counts an award as the grants
  // register shows it. Who recorded a status stays out.
  // The rest of a variation, and the tables after it, are migration 0595: a
  // person's export has the records of a grant made to them (#827).
  'grants.variation': [
    'tenant_id',
    'id',
    'application_id',
    'status',
    'award_after_minor',
    'settled_at',
    'reason',
    'award_before_minor',
    'payments',
    'approval_request_id',
    'definition_key',
    'step_id',
    'settled_by',
    'created_at',
    'created_by',
    'kind',
    'starts_before',
    'starts_after',
    'ends_before',
    'ends_after',
  ],
  'grants.payment': [
    'tenant_id',
    'id',
    'application_id',
    'due_on',
    'amount_minor',
    'basis',
    'condition',
    'paid_on',
    'position',
    'created_at',
    'created_by',
    'requested_at',
    'requested_by',
    'updated_at',
  ],
  'grants.agreement': [
    'tenant_id',
    'id',
    'application_id',
    'terms',
    'state',
    'offered_at',
    'offered_by',
    'accepted_at',
    'created_at',
    'created_by',
    'updated_at',
    'updated_by',
    'signatures_needed',
    'offer',
    'agreed',
  ],
  'grants.award_condition': [
    'tenant_id',
    'id',
    'application_id',
    'title',
    'payment_id',
    'report_id',
    'state',
    'decided_at',
    'decided_by',
    'position',
    'created_at',
    'created_by',
    'updated_at',
  ],
  'grants.grant_dates': [
    'tenant_id',
    'id',
    'application_id',
    'starts_on',
    'ends_on',
    'started_on',
    'ended_on',
    'created_at',
    'created_by',
    'updated_at',
    'updated_by',
  ],
  'grants.repayment': [
    'tenant_id',
    'id',
    'application_id',
    'amount_minor',
    'received_on',
    'reference',
    'note',
    'status',
    'voided_at',
    'voided_by',
    'created_at',
    'created_by',
  ],
  'grants.grant_status': [
    'tenant_id',
    'id',
    'application_id',
    'status',
    'effective_on',
    'created_at',
  ],
  'grants.application_file': [
    'tenant_id',
    'id',
    'application_id',
    'file_id',
    'field_id',
    'created_by',
    'created_at',
    'removed_at',
  ],
  'grants.application_partner': [
    'tenant_id',
    'id',
    'application_id',
    'organisation_id',
    'person_id',
    'role',
    'share_minor',
    'note',
    ...ACTORS,
  ],
  'grants.assignment': [
    'tenant_id',
    'id',
    'created_at',
    'created_by',
    'updated_at',
    'round_id',
    'application_id',
    'stage_id',
    'status',
    'submitted_at',
  ],
};

const RELEASE_EMAIL_RIGHTS = [
  'USAGE on schema grants',
  'USAGE on schema party',
  'SELECT on grants.decision',
  'SELECT on grants.email_template_version',
  'SELECT on grants.decision_email',
  'UPDATE on column grants.decision_email.status',
  'UPDATE on column grants.decision_email.error_code',
  ...['tenant_id', 'id', 'given_name', 'email'].map(
    (column) => `SELECT on column party.person.${column}`,
  ),
  'SELECT on app.audit_event',
  // Added by migration 0045: which module is on, and the names in the email.
  ...['tenant_id', 'id', 'module', 'enabled'].map(
    (column) => `SELECT on column app.tenant_module.${column}`,
  ),
  ...['tenant_id', 'id', 'programme_id', 'title'].map(
    (column) => `SELECT on column grants.round.${column}`,
  ),
  ...['tenant_id', 'id', 'title'].map((column) => `SELECT on column grants.programme.${column}`),
  ...['tenant_id', 'id', 'name'].map((column) => `SELECT on column party.organisation.${column}`),
  // The subject access export (migration 0044): every classified column of
  // the person's rows, and each pinned form definition. SELECT only.
  ...Object.entries(SUBJECT_ACCESS_READS).flatMap(([table, columns]) =>
    columns.map((column) => `SELECT on column ${table}.${column}`),
  ),
  // The erasure job's functions (migration 0033), its only other rights there.
  'EXECUTE on function grants.application_in_revision(uuid,uuid)',
  'EXECUTE on function grants.clear_answer_fields(uuid,text[])',
  'EXECUTE on function party.erase_party(uuid,uuid)',
  // The erased-party guards call it on the worker's writes (migration 0033).
  'EXECUTE on function party.is_erased(uuid,uuid)',
  // Recording an unsubscribe made at the funder's mailing service (migration 0565).
  'EXECUTE on function party.record_unsubscribe(uuid,uuid,text,text,bytea,integer,uuid)',
  // The message notification job (migration 0052).
  'SELECT on grants.application_message',
  // The subject access export reads a revision request (migration 0300)
  // and a grant's finance reference (migration 0303).
  'SELECT on grants.application_revision',
  // What an application said before a change, for the same export and erasure (migration 0610).
  'SELECT on grants.submitted_answers',
  'DELETE on grants.submitted_answers',
  'SELECT on grants.finance_reference',
  // And who worked on an application, handovers and a grantee's variation
  // requests (migration 0381).
  'SELECT on grants.application_colleague',
  // The agreements somebody signed, and clearing their role when they are erased (migration 0540).
  'SELECT on grants.agreement_signature',
  // The agreement a person was offered, each time it was (migration 0601).
  'SELECT on grants.agreement_offer',
  'UPDATE on column grants.agreement_signature.role',
  'UPDATE on column grants.agreement_signature.signer_name',
  'SELECT on grants.application_handover',
  'SELECT on grants.variation_request',
  // A fellow's subject data, and erasing what a review says of them (migration 0403).
  'SELECT on grants.fellowship',
  'SELECT on grants.fellowship_person',
  'SELECT on grants.fellowship_review',
  'SELECT on grants.fellowship_change',
  'UPDATE on column grants.fellowship_review.note',
  // The applicant's subject data, and erasing the feedback on a decision (migration 0530).
  'SELECT on grants.decision_feedback',
  'SELECT on grants.decision_reason_setting',
  'UPDATE on column grants.decision_feedback.feedback',
  // What it said before a correction, for the same two (migration 0587).
  'SELECT on grants.feedback_correction',
  'UPDATE on column grants.feedback_correction.feedback_before',
  'UPDATE on column grants.feedback_correction.why',
  // The people an applicant named, and erasing them with what they wrote (migration 0532), and
  // who to remind and when (migration 0589). It never reads what a referee said.
  'SELECT on grants.named_referee',
  'DELETE on grants.named_referee',
  ...[
    'tenant_id',
    'id',
    'application_id',
    'name',
    'email',
    'status',
    'asked_at',
    'expires_at',
    'reminded_at',
  ].map((name) => `SELECT on column grants.reference.${name}`),
  'UPDATE on column grants.reference.reminded_at',
  'UPDATE on column grants.reference.reminder_failed',
  'DELETE on grants.reference',
  ...['tenant_id', 'id', 'reference_id'].map(
    (name) => `SELECT on column grants.reference_answer.${name}`,
  ),
  'DELETE on grants.reference_answer',
  // And a rating set by hand on their grant, with why (migration 0544).
  'SELECT on grants.rating_by_hand',
  'UPDATE on column grants.rating_by_hand.explanation',
  // Emailing voters their links and reminders, and deleting a register once
  // its time is up (migration 0416). Never a ballot.
  'SELECT on grants.vote',
  'SELECT on grants.vote_mark',
  'SELECT on grants.vote_voter',
  'DELETE on grants.vote_voter',
  ...['key_hash', 'link_state', 'links_sent', 'link_sent_at'].map(
    (column) => `UPDATE on column grants.vote_voter.${column}`,
  ),
  'EXECUTE on function grants.works_on_application(uuid,uuid,uuid)',
  'SELECT on grants.message_notification',
  ...['status', 'error_code', 'sent_at'].map(
    (column) => `UPDATE on column grants.message_notification.${column}`,
  ),
  // An automatic email recorded as a conversation of its own, whom it went
  // to, each person's reply address, and the emails that came back, for the
  // export and erasure (migration 0491). Never the raw reply.
  ...['tenant_id', 'application_id', 'thread_id', 'about', 'progress_report_id'].map(
    (column) => `INSERT on column grants.application_message.${column}`,
  ),
  ...[
    'tenant_id',
    'message_id',
    'recipient_person_id',
    'template_version_id',
    'carries_text',
    'status',
    'error_code',
    'sent_at',
  ].map((column) => `INSERT on column grants.message_notification.${column}`),
  'SELECT on grants.message_address',
  ...['tenant_id', 'thread_id', 'person_id', 'token'].map(
    (column) => `INSERT on column grants.message_address.${column}`,
  ),
  'SELECT on grants.message_email',
  'SELECT on grants.message_email_file',
  // Whoever else an email is about, and those erasure finds by their address (migration 0586).
  'SELECT on grants.message_email_party',
  ...['tenant_id', 'email_id', 'person_id'].map(
    (column) => `INSERT on column grants.message_email_party.${column}`,
  ),
  // The saved view CSV export (migration 0059). SELECT only.
  'SELECT on grants.saved_view',
  'SELECT on grants.application_owner',
  'SELECT on grants.label',
  'SELECT on grants.application_label',
  // The reminder jobs (migrations 0060 to 0062): the setting, the outbox
  // they write and deal with, each draft's closing time, each assignment's
  // reviewer, and erasing a reminder's recipient.
  'SELECT on grants.reminder_setting',
  'SELECT on grants.reminder_email',
  ...[
    'tenant_id',
    'kind',
    'application_id',
    'assignment_id',
    'recipient_person_id',
    'template_version_id',
    'occurrence',
    // A progress report's reminders (migration 0198).
    'progress_report_id',
    // The date a report was moved to, so its reminders start again (0490).
    'moved_to',
  ].map((column) => `INSERT on column grants.reminder_email.${column}`),
  ...['status', 'outcome_code'].map((column) => `UPDATE on column grants.reminder_email.${column}`),
  'SELECT on column grants.round.closes_at',
  // The round's own time zone, for a reminder's closing time in words (0191).
  'SELECT on column grants.round.timezone',
  ...[
    'tenant_id',
    'id',
    'round_id',
    'organisation_id',
    'application_id',
    'kind',
    'closes_at',
    'revoked_at',
  ].map((column) => `SELECT on column grants.adjustment.${column}`),
  'SELECT on column grants.assignment.reviewer_membership_id',
  // Each report not yet accepted, and how late its round escalates (0198).
  ...['tenant_id', 'id', 'application_id', 'title', 'due_on', 'state', 'created_by'].map(
    (column) => `SELECT on column grants.progress_report.${column}`,
  ),
  'SELECT on column grants.round.report_escalate_after_days',
  // Whether a report's due date was ever moved, never why or by whom (0490).
  ...['tenant_id', 'report_id'].map(
    (column) => `SELECT on column grants.report_date_change.${column}`,
  ),
  // When a report opens, and what the export and erasure read and take
  // away of a report (0231).
  'SELECT on column grants.round.report_due_soon_days',
  ...[
    'definition',
    'answers',
    'answers_saved_at',
    'submitted_at',
    'submitted_message_id',
    'reviewed_at',
    'created_at',
  ].map((column) => `SELECT on column grants.progress_report.${column}`),
  'UPDATE on column grants.progress_report.answers',
  // The period a report covers, for the export (0431).
  'SELECT on column grants.progress_report.covers_from',
  'SELECT on column grants.progress_report.covers_to',
  // The notes on each section of a report sent back, for the export (0307).
  'SELECT on column grants.progress_report.return_notes',
  // And when it first came in (migration 0544).
  'SELECT on column grants.progress_report.first_submitted_at',
  // A funder's own name for a kind of review, in a decision email (0195).
  ...['tenant_id', 'id', 'key', 'name'].map(
    (column) => `SELECT on column grants.review_kind.${column}`,
  ),
  'EXECUTE on function grants.erase_reminders(uuid)',
  // The consent check and bounces in the sender, and subject access
  // (migration 0072).
  'SELECT on party.suppression',
  'SELECT on party.current_consent',
  ...[
    'tenant_id',
    'person_id',
    'channel',
    'purpose',
    'reason',
    'source',
    'address_hash',
    'hash_key_version',
    'recorded_by',
  ].map((column) => `INSERT on column party.suppression.${column}`),
  // The board pack job (migration 0107): the organisation as submitted.
  ...['tenant_id', 'id', 'name'].map(
    (column) => `SELECT on column party.organisation_snapshot.${column}`,
  ),
  // The registry refresh job (migration 0108): the legal form, and the
  // identifier an organisation claims with whether staff verified it.
  'SELECT on column party.organisation.legal_form',
  // The import parse job (migration 0119): the postcode, for the duplicate check.
  'SELECT on column party.organisation.address_postcode',
  // The rest of an address, for a funder that sends personal data to its warehouse (0407).
  ...['address_line1', 'address_line2', 'address_town', 'address_country_code'].map(
    (column) => `SELECT on column party.organisation.${column}`,
  ),
  ...['tenant_id', 'id', 'organisation_id', 'scheme', 'identifier', 'verified_at'].map(
    (column) => `SELECT on column party.organisation_identifier.${column}`,
  ),
  // The publication job (migration 0120): what the 360Giving build and the
  // committed figures read beyond the rights above.
  'SELECT on column app.tenant.timezone',
  // The funder's address, to finish the portal link in an email (0193).
  'SELECT on column app.tenant.slug',
  // The funder's name, for the operator's new first invitation (0388).
  'SELECT on column app.tenant.formats',
  // What an import row is compared with, and how its own fields are read (0455).
  ...['custom_fields', 'base_currency'].map((column) => `SELECT on column app.tenant.${column}`),
  ...['website', 'custom'].map((column) => `SELECT on column party.organisation.${column}`),
  // The currencies a payment read from a service may be in (0505).
  'SELECT on column app.tenant.award_currencies',
  'SELECT on column app.tenant.name',
  // What the organisation calls its regulator, in a breach's reminder (migration 0484).
  'SELECT on column app.tenant.wording',
  ...['funder_identifier', 'funder_name', 'identifier_prefix', 'updated_at'].map(
    (column) => `SELECT on column grants.publisher_setting.${column}`,
  ),
  'SELECT on column grants.round.updated_at',
  ...['summary', 'updated_at'].map((column) => `SELECT on column grants.programme.${column}`),
  // Erasure (migration 0120): a monitoring response's delete by application,
  // never its answers.
  'DELETE on grants.monitoring_response',
  ...['tenant_id', 'id', 'application_id'].map(
    (column) => `SELECT on column grants.monitoring_response.${column}`,
  ),
];

/** A released decision, with its applicant as a contact for its organisation, and a snapshot of it. */
async function addLinkedRelease(
  tenant: TestTenant,
): Promise<Released & { link: string; snapshot: string }> {
  return asMigratorIn(tenant.id, async (client) => {
    const released = await addReleased(client, tenant);
    const link = await insertRow(client, 'party.relationship', {
      tenant_id: tenant.id,
      type: 'contact_for',
      subject_id: released.parts.person,
      subject_kind: 'person',
      object_id: released.parts.organisation,
      object_kind: 'organisation',
    });
    const snapshot = await addSnapshot(client, released.parts.organisation, released.parts.member);
    return { ...released, link, snapshot };
  });
}

describe("app_worker's release email and subject access rights", { timeout: 60_000 }, () => {
  it('are exactly those the jobs need in grants, party and the audit table', () =>
    withClient('migrator', async (client) => {
      const held = (await heldRights(client, ['app_worker']))
        .filter(
          ({ schema, object }) =>
            schema === 'grants' ||
            schema === 'party' ||
            object === 'app.audit_event' ||
            object === 'app.tenant' ||
            object.startsWith('column app.tenant.') ||
            object.startsWith('column app.tenant_module.'),
        )
        .map(({ privilege, object }) => `${privilege} on ${object}`);
      expect(held.sort()).toEqual([...RELEASE_EMAIL_RIGHTS].sort());
    }));

  it("reach one tenant's release and none of another's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    const mine = await addLinkedRelease(tenant);
    const theirs = await addLinkedRelease(other);
    await asRoleIn('app_worker', tenant.id, async (client) => {
      const count = async (table: string, id: string) =>
        (await client.query(`SELECT FROM ${table} WHERE id = $1`, [id])).rowCount;
      expect(await count('grants.decision', mine.decision)).toBe(1);
      expect(await count('grants.decision', theirs.decision)).toBe(0);
      expect(await count('grants.email_template_version', theirs.template)).toBe(0);
      expect(await count('party.person', theirs.parts.person)).toBe(0);
      expect(await count('grants.application', mine.application)).toBe(1);
      expect(await count('grants.application', theirs.application)).toBe(0);
      expect(await count('party.party', theirs.parts.person)).toBe(0);
      expect(await count('app.membership', theirs.manager)).toBe(0);
      expect(await count('party.relationship', mine.link)).toBe(1);
      expect(await count('party.relationship', theirs.link)).toBe(0);
      const linksOf = async (column: string, id: string) =>
        (await client.query(`SELECT FROM party.relationship WHERE ${column} = $1`, [id])).rowCount;
      expect(await linksOf('subject_id', mine.parts.person)).toBe(1);
      expect(await linksOf('object_id', mine.parts.organisation)).toBe(1);
      expect(await linksOf('subject_id', theirs.parts.person)).toBe(0);
      expect(await linksOf('object_id', theirs.parts.organisation)).toBe(0);
      const snapshotName = async (id: string) =>
        (await client.query('SELECT name FROM party.organisation_snapshot WHERE id = $1', [id]))
          .rowCount;
      expect(await snapshotName(mine.snapshot)).toBe(1);
      expect(await snapshotName(theirs.snapshot)).toBe(0);
      for (const table of [
        'app.tenant_module',
        'party.organisation',
        'party.organisation_identifier',
      ]) {
        const seen = await client.query(`SELECT FROM ${table} WHERE tenant_id = $1`, [other.id]);
        expect(seen.rowCount, table).toBe(0);
      }
      expect(
        await outcome(client, 'SELECT * FROM party.organisation'),
        'columns it does not need',
      ).toBe('42501');
      expect(
        await outcome(client, 'UPDATE grants.decision SET outcome = outcome'),
        'a decision',
      ).toBe('42501');
      for (const statement of [
        'UPDATE grants.application SET status = status',
        'UPDATE party.person SET family_name = family_name',
        'UPDATE app.membership SET status = status',
        'SELECT token_hash FROM app.invitation',
        'SELECT address_postcode FROM party.organisation_snapshot',
        'UPDATE party.organisation_snapshot SET name = name',
        'SELECT verified_by FROM party.organisation_identifier',
        'UPDATE party.organisation_identifier SET verified_at = verified_at',
        'UPDATE party.organisation SET legal_form = legal_form',
      ]) {
        expect(await outcome(client, statement), statement).toBe('42501');
      }
    });
  });

  it('leave out the score table and who last changed an assignment, and keep the rest', async () => {
    const tenant = await createTestTenant();
    await asRoleIn('app_worker', tenant.id, async (client) => {
      for (const statement of [
        'SELECT score FROM grants.score',
        'SELECT comment FROM grants.score',
        'SELECT id FROM grants.score',
        'SELECT updated_by FROM grants.assignment',
      ]) {
        expect(await outcome(client, statement), statement).toBe('42501');
      }
      expect(await outcome(client, 'SELECT id, status FROM grants.assignment')).toBe('ok');
    });
  });
});
