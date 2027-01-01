// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's contribution to subject access (ADR 0016, ADR 0027):
// the person's applications, the decision emails and message notifications sent to
// them, the messages on their applications (bodies included, as the person is
// owed them), and every
// table that joins to an application by its subject path (eligibility
// results, the first stage entry, file links and released decisions), each
// classified column keyed by its field id with its sensitivity. Scores,
// assignments (which name reviewers and show review progress), unreleased
// decisions and how far an application has moved stay out until a check
// before release exists (rule 8; `withheld` says which and why). Each answer
// is its own cell keyed by its stable field id (rule 7) with the class its
// question has in the form version the application pinned; an answer that
// version does not ask is left out. The column lists below copy the
// classification map, which a module may not import; a test keeps them in
// step, and the platform checks every cell against the map again. Read in
// the caller's transaction, so row-level security leaves out any other
// tenant, and whether or not the tenant has the module switched on.

import { answerCells, answersShown, pinnedDefinitions } from '@pixel-scientists/db';
import { parseDefinition, type Answers } from '@pixel-scientists/domain/forms';
import type {
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';
import { addressInEmails } from '@pixel-scientists/party/server';

import { namesOf, readReasons } from './decisions/reasons.ts';
import { emailsFrom } from './messages/emails-from.ts';
import type { Tx } from './programme/tables.ts';

type Cell = SubjectDataRow[string];
type Sensitivity = Cell['sensitivity'];
type Columns = readonly (readonly [string, Sensitivity])[];

/** Rows are read only where `column` is (or is not) null, or holds one value. */
type RowFilter =
  readonly [column: string, 'is' | 'is not'] | readonly [column: string, '=', value: string];

const internal = (...names: string[]): Columns => names.map((name) => [name, 'internal']);

const created = internal('tenant_id', 'id', 'created_at', 'created_by');

const keyAndActors = [...created, ...internal('updated_at', 'updated_by')];

/**
 * Each table, its classified columns but for those in `withheld` (and an
 * application's `answers`, read apart, field by field), its subject path:
 * the column that holds the person's party id, or, with a `parent`, the
 * column that joins to it, and a filter on the rows read.
 */
export const subjectTables: Readonly<
  Record<
    string,
    {
      column: string;
      parent?: string;
      columns: Columns;
      only?: RowFilter;
      /**
       * A column that names the one person a row is for, or null for everyone's: rows for somebody
       * else are left out, and the person's own are read whoever the parent is about.
       */
      alone?: string;
      /** Read only for a grant made to the person themselves, once they have been told of it. */
      awarded?: true;
    }
  >
> = {
  'grants.application': {
    column: 'applicant_person_id',
    columns: [
      ...created,
      ...internal(
        'round_id',
        'form_version_id',
        'applicant_person_id',
        'organisation_id',
        'status',
        'answers_version',
        'submitted_at',
        'submitted_late',
        'withdrawn_at',
        'organisation_snapshot_id',
        'submission_route',
        'external_reference',
        'applicant_kind',
        'host_organisation_id',
      ),
    ],
  },
  'grants.decision_email': {
    column: 'recipient_person_id',
    columns: [
      ...keyAndActors,
      ...internal(
        'decision_id',
        'recipient_person_id',
        'template_version_id',
        'status',
        'error_code',
        'attempts',
        'last_attempt_at',
        'sent_at',
      ),
    ],
  },
  'grants.message_notification': {
    column: 'recipient_person_id',
    columns: [
      ...internal('tenant_id', 'id', 'message_id'),
      ['recipient_person_id', 'personal'],
      ...internal(
        'template_version_id',
        'status',
        'error_code',
        'sent_at',
        'created_at',
        'carries_text',
      ),
    ],
  },
  // The conversations on their applications (ADR 0096), but for those with one other person, and
  // the ones with them alone on somebody else's.
  'grants.application_message': {
    column: 'application_id',
    parent: 'grants.application',
    alone: 'audience_person_id',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'thread_id',
      'created_at',
      'audience_person_id',
      'about',
      'progress_report_id',
    ),
  },
  'grants.message_address': {
    column: 'person_id',
    columns: internal('tenant_id', 'id', 'thread_id', 'person_id', 'created_at'),
  },
  'grants.reminder_email': {
    column: 'recipient_person_id',
    only: ['assignment_id', 'is'],
    columns: internal(
      'tenant_id',
      'id',
      'kind',
      'application_id',
      'recipient_person_id',
      'template_version_id',
      'occurrence',
      'moved_to',
      'progress_report_id',
      'status',
      'outcome_code',
      'attempts',
      'last_attempt_at',
      'sent_at',
      'created_at',
    ),
  },
  'grants.eligibility_result': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'form_version_id',
      'outcome',
      'stopping_field_id',
      'checked_at',
      'checked_by',
    ),
  },
  'grants.stage_transition': {
    column: 'application_id',
    parent: 'grants.application',
    only: ['from_stage_id', 'is'],
    columns: internal(
      'tenant_id',
      'id',
      'round_id',
      'application_id',
      'from_stage_id',
      'to_stage_id',
      'moved_at',
      'moved_by',
    ),
  },
  'grants.application_revision': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'message_id',
      'answers_version_before',
      'requested_at',
      'requested_by',
      'changed_fields',
      'closing',
      'closed_at',
      'closed_by',
      'answers_version_after',
    ),
  },
  // Who worked on an application (migration 0381): the person's own places
  // as a colleague, whoever's application it is.
  'grants.application_colleague': {
    column: 'person_id',
    columns: [
      ...internal('tenant_id', 'id', 'application_id'),
      ['email', 'personal'],
      ...internal(
        'may_submit',
        'person_id',
        'invited_by',
        'invited_at',
        'accepted_at',
        'ending',
        'ended_at',
        'ended_by',
        'updated_at',
      ),
    ],
  },
  // The emails filed under somebody else that the person is in (ADR 0110).
  'grants.message_email_party': {
    column: 'person_id',
    columns: internal('tenant_id', 'id', 'email_id', 'person_id'),
  },
  // The grant agreements they signed for an organisation (migration 0540), whoever applied.
  'grants.agreement_signature': {
    column: 'person_id',
    columns: [
      ...internal('tenant_id', 'id', 'agreement_id', 'offer', 'person_id'),
      ['signer_name', 'personal'],
      ['role', 'personal'],
      ...internal('signed_at'),
    ],
  },
  'grants.application_handover': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'colleague_id',
      'state',
      'requested_by',
      'requested_at',
      'decided_by',
      'decided_at',
    ),
  },
  // Who they named to speak for them (ADR 0117), as they typed it.
  'grants.named_referee': {
    column: 'application_id',
    parent: 'grants.application',
    columns: [
      ...internal('tenant_id', 'id', 'application_id'),
      ['name', 'personal'],
      ['email', 'personal'],
      ['capacity', 'personal'],
      ...internal('ask_first', 'created_at', 'created_by'),
    ],
  },
  'grants.variation_request': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'kind',
      'proposed_end_on',
      'proposed_award_minor',
      'message_id',
      'requested_by',
      'requested_at',
      'state',
      'reply_message_id',
      'variation_id',
      'decided_by',
      'decided_at',
      'logged',
      'progress_report_id',
      'proposed_due_on',
      'moves',
      'summary',
      'report_date_change_id',
      'made',
    ),
  },
  'grants.finance_reference': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'reference',
      'created_at',
      'updated_at',
      'updated_by',
    ),
  },
  'grants.application_file': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'file_id',
      'field_id',
      'created_by',
      'created_at',
      'removed_at',
    ),
  },
  // What they had submitted before they changed it (migration 0610), and changes they never sent (0740).
  'grants.submitted_answers': {
    column: 'application_id',
    parent: 'grants.application',
    columns: [
      ...internal('tenant_id', 'id', 'application_id', 'revision_id', 'answers_version'),
      ['answers', 'special_category'],
      ...internal('kept_at', 'unsent'),
    ],
  },
  // A progress report's answers are the grantee's own words (migration 0231).
  'grants.progress_report': {
    column: 'application_id',
    parent: 'grants.application',
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'application_id',
        'title',
        'due_on',
        'covers_from',
        'covers_to',
        'state',
        'submitted_at',
        'first_submitted_at',
        'submitted_message_id',
        'reviewed_at',
        'created_at',
      ),
      ['answers', 'special_category'],
      ...internal('answers_saved_at', 'return_notes'),
    ],
  },
  // Where the person is a partner on an application (migration 0283).
  'grants.application_partner': {
    column: 'person_id',
    columns: [
      ...keyAndActors,
      ...internal('application_id', 'organisation_id', 'person_id', 'role', 'share_minor', 'note'),
    ],
  },
  // A person's own fellowship, and where they support someone else's (migration 0403).
  'grants.fellowship': {
    column: 'application_id',
    parent: 'grants.application',
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'host_organisation_id',
      'title',
      'starts_on',
      'first_ends_on',
      'ends_on',
      'time_percent',
      'cohort',
      'created_by',
      'created_at',
      'updated_by',
      'updated_at',
    ),
  },
  // A rating staff set by hand, with why (migration 0544).
  'grants.rating_by_hand': {
    column: 'application_id',
    parent: 'grants.application',
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'application_id',
        'rating',
        'until_on',
        'created_at',
        'created_by',
        'ended_at',
        'ended_by',
      ),
      ['explanation', 'personal'],
    ],
  },
  'grants.fellowship_review': {
    column: 'fellowship_id',
    parent: 'grants.fellowship',
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'fellowship_id',
        'title',
        'due_on',
        'held_on',
        'outcome',
        'recorded_by',
        'recorded_at',
        'created_by',
        'created_at',
      ),
      ['note', 'personal'],
    ],
  },
  'grants.fellowship_change': {
    column: 'fellowship_id',
    parent: 'grants.fellowship',
    columns: internal(
      'tenant_id',
      'id',
      'fellowship_id',
      'position',
      'kind',
      'reason',
      'effective_on',
      'expected_back_on',
      'ends_on_before',
      'ends_on_after',
      'created_by',
      'created_at',
    ),
  },
  'grants.fellowship_person': {
    column: 'person_id',
    columns: internal(
      'tenant_id',
      'id',
      'fellowship_id',
      'person_id',
      'role',
      'starts_on',
      'ends_on',
      'created_by',
      'created_at',
      'updated_by',
      'updated_at',
    ),
  },
  'grants.decision': {
    column: 'application_id',
    parent: 'grants.application',
    only: ['released_at', 'is not'],
    columns: [
      ...keyAndActors,
      ...internal(
        'application_id',
        'outcome',
        'amount_minor',
        'currency',
        'recorded_at',
        'recorded_by',
        'released_at',
        'released_by',
        'approval_request_id',
        'definition_key',
        'step_id',
        'board_decision_id',
      ),
    ],
  },
  'grants.decision_feedback': {
    column: 'decision_id',
    parent: 'grants.decision',
    columns: [
      ...internal(
        'tenant_id',
        'id',
        'decision_id',
        'reasons',
        'created_at',
        'created_by',
        'updated_at',
        'updated_by',
      ),
      ['feedback', 'personal'],
    ],
  },
  'grants.feedback_correction': {
    column: 'decision_id',
    parent: 'grants.decision',
    columns: [
      ...internal('tenant_id', 'id', 'decision_id', 'corrected_at', 'corrected_by'),
      ['feedback_before', 'personal'],
      ['why', 'personal'],
    ],
  },
  // The grant itself, where it was made to the person and not to an organisation (#827).
  'grants.payment': {
    column: 'application_id',
    parent: 'grants.application',
    awarded: true,
    columns: internal(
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
    ),
  },
  'grants.agreement': {
    column: 'application_id',
    parent: 'grants.application',
    awarded: true,
    only: ['offered_at', 'is not'],
    columns: internal(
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
    ),
  },
  'grants.agreement_offer': {
    column: 'agreement_id',
    parent: 'grants.agreement',
    columns: internal(
      'tenant_id',
      'id',
      'agreement_id',
      'offer',
      'terms',
      'signatures_needed',
      'offered_at',
      'offered_by',
    ),
  },
  'grants.award_condition': {
    column: 'application_id',
    parent: 'grants.application',
    awarded: true,
    columns: internal(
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
    ),
  },
  'grants.variation': {
    column: 'application_id',
    parent: 'grants.application',
    awarded: true,
    only: ['status', '=', 'applied'],
    columns: internal(
      'tenant_id',
      'id',
      'application_id',
      'reason',
      'award_before_minor',
      'award_after_minor',
      'payments',
      'status',
      'approval_request_id',
      'definition_key',
      'step_id',
      'settled_at',
      'settled_by',
      'created_at',
      'created_by',
      'kind',
      'starts_before',
      'starts_after',
      'ends_before',
      'ends_after',
    ),
  },
  'grants.grant_dates': {
    column: 'application_id',
    parent: 'grants.application',
    awarded: true,
    columns: internal(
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
    ),
  },
  'grants.repayment': {
    column: 'application_id',
    parent: 'grants.application',
    awarded: true,
    columns: internal(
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
    ),
  },
};

/**
 * The platform's messages (ADR 0030), read by the thread ids an application's join table holds,
 * since their own rows name no applicant, and the emails that brought some of them: the `from`
 * column of each `through` row is the record's `column`. With `own`, the rows that name the person
 * there are read as well, such as what they wrote as a colleague on somebody else's application.
 */
export const linkedTables: Readonly<
  Record<string, { through: string; from: string; column: string; own?: string; columns: Columns }>
> = {
  'app.message_thread': {
    through: 'grants.application_message',
    from: 'thread_id',
    column: 'id',
    columns: [
      ...internal('tenant_id', 'id'),
      ['subject', 'personal'],
      ...internal('applicant_read_at', 'staff_read_at', 'created_at'),
    ],
  },
  'app.message': {
    through: 'grants.application_message',
    from: 'thread_id',
    column: 'thread_id',
    own: 'author_person_id',
    columns: [
      ...internal('tenant_id', 'id', 'thread_id', 'side'),
      ['body', 'personal'],
      ...internal('author_membership_id', 'author_person_id', 'created_at'),
    ],
  },
  'grants.message_email': {
    through: 'grants.application_message',
    from: 'thread_id',
    column: 'thread_id',
    own: 'person_id',
    columns: [
      ...internal('tenant_id', 'id', 'thread_id', 'person_id', 'message_id'),
      ['header_message_id', 'personal'],
      ['from_name', 'personal'],
      ['from_address', 'personal'],
      ...internal('state', 'held_for'),
      ['body', 'personal'],
      ...internal('received_at', 'decided_by', 'decided_at', 'created_at'),
    ],
  },
  'grants.message_email_file': {
    through: 'grants.message_email',
    from: 'id',
    column: 'email_id',
    columns: [
      ...internal('tenant_id', 'id', 'email_id', 'position'),
      ['name', 'personal'],
      ...internal('file_id', 'refusal'),
    ],
  },
};

const GRANT_TO_ORGANISATION =
  "Included for a grant made to the person. On an organisation's grant it is about the organisation.";

/**
 * What a subject access export leaves out until a check before release
 * exists (rule 8: decisions are private until released), in plain words, by
 * table, column and rows.
 */
export const withheld = {
  tables: {
    'grants.score': 'Scores and comments stay private until a check before release exists.',
    'grants.review_answer':
      "Reviewers' answers in words stay private until a check before release exists.",
    'grants.reference':
      'A reference names someone else and was written about the person, so a member reads it before any of it is given (ADR 0117).',
    'grants.reference_answer':
      'A reference names someone else and was written about the person, so a member reads it before any of it is given (ADR 0117).',
    'grants.reply_inbox':
      'An emailed reply as it arrived, held only until the job that reads it a moment later. What it said is in the conversation.',
    'grants.assignment':
      'Who reviews an application, and how far their reviews have gone, stays private. The row can name the reviewer and show how far the application has moved.',
    'grants.application_note':
      'Staff notes about an application are not yet read for export: the export job cannot read them until the database grants it.',
    'grants.application_owner': 'Who owns an application is staff triage and names a staff member.',
    'grants.application_task':
      "Tasks on an application are staff's own work, not shown to applicants, and name a staff member.",
    'grants.application_label':
      'Labels on an application are staff triage, not shown to applicants.',
    'grants.vote_option':
      'Going on a ballot shows how far an application has moved, and what the vote came to stays private until every decision is released. The words voters read are on the public page.',
    'grants.vote_voter':
      "Voters are an address or a printed code, with no link to a person's record, and go within a year. Staff find and remove one by its address on the vote's own page.",
    'grants.adjustment':
      'Its reason codes are not shown to applicants, and it is about the organisation, not the person.',
    'grants.monitoring_response':
      'Monitoring responses are a separate output (ADR 0032), not part of this export.',
    'grants.budget_line':
      "The budget is the funder's own plan for the grant, kept for the organisation and not about the person.",
    'grants.application_country':
      'The countries where the work happens and who benefits describe the grant and the organisation, not the person.',
    'grants.original_terms':
      "What was first agreed is the funder's record of the organisation's grant, not about the person.",
    'grants.report_date_change':
      "Moving a report's due date is the funder's own change to the organisation's grant, not about the person.",
    'grants.stage_move':
      'A move waiting for sign-off shows how far the application has gone, which applicants are not told, and names staff.',
    'grants.closeout':
      "Closing a grant is the funder's own record of the organisation's grant, not about the person.",
    'grants.spend_report':
      "Spending reports are the organisation's account of what its grant has spent, not about the person.",
    'grants.grant_status':
      "A grant's lifecycle status is the funder's own record of the organisation's grant, not about the person.",
    'grants.grant_role': 'Roles on a grant are staff assignments and name staff members.',
    'grants.risk':
      "The risk register is the funder's own assessment of the work, not about the person.",
    'grants.risk_review':
      "Reviews of a risk are the funder's own assessment of the work, not about the person.",
    'grants.audit_sample_grant':
      "An audit of a grant is the funder's own check of the organisation's grant, not about the person.",
    'grants.round_invitation':
      'An invitation to a round is made to the organisation, not to the person.',
    'grants.document_link':
      "A link to a document in the funder's own store, held against a programme, grant or organisation.",
    'grants.history_row':
      'A row of a history import is its number, source reference and problem codes, not about the person.',
    'grants.history_payment':
      "A payment another system made is the funder's record of paying the organisation's grant, not about the person.",
    'grants.historic_file':
      "A file loaded from the funder's earlier system against a grant or organisation, not about the person.",
  },
  columns: {
    'grants.message_address.token':
      'It is part of the address replies are sent to. Whoever holds it can write to the conversation.',
    'grants.agreement_signature.agreed_sha256':
      'It is a check on what the agreement said, worked out from the terms, and says nothing about the person.',
    'grants.reminder_email.assignment_id':
      'It names a review assignment, which shows who reviews an application.',
    'grants.application.submitted_by':
      'It names the staff member who submitted the application for the applicant.',
    'grants.application.stage_id':
      'It shows how far the application has moved, which applicants are not told.',
    'grants.application.updated_at':
      'Once an application is submitted, a later change date shows that staff have moved it on, and when.',
    'grants.application.updated_by':
      'Once an application is submitted, it names the staff member who moved it on.',
    'grants.application.custom':
      "The funder's own fields describe the organisation's application or grant for its staff, not the person.",
    'grants.application.custom_changed_at':
      "It says when staff last changed the funder's own fields, which are left out.",
    'grants.progress_report.created_by': 'It names the staff member who asked for the report.',
    'grants.progress_report.reviewed_by': 'It names the staff member who reviewed the report.',
    'grants.progress_report.reminders':
      'How often staff chased the report is their own record of their work.',
    'grants.progress_report.reminded_at':
      'When staff last chased the report is their own record of their work.',
    'grants.progress_report.definition':
      "The report's form is the funder's own questions; the answers to them are included.",
  },
  rows: {
    'grants.application_message':
      'A conversation the funder has with one person is given to that person alone.',
    'grants.reminder_email':
      'Reminders about a draft or a progress report are included. Overdue review reminders show who reviews an application.',
    'grants.decision':
      'A decision is included only once it has been released, with its reasons and feedback.',
    'grants.payment': GRANT_TO_ORGANISATION,
    'grants.agreement': `${GRANT_TO_ORGANISATION} A draft that was never offered is left out.`,
    'grants.award_condition': GRANT_TO_ORGANISATION,
    'grants.variation': `${GRANT_TO_ORGANISATION} A change that was asked for and not made is left out.`,
    'grants.grant_dates': GRANT_TO_ORGANISATION,
    'grants.repayment': GRANT_TO_ORGANISATION,
    'grants.stage_transition':
      'Only the move into the first stage is included. Later moves show how far the application has gone.',
  },
} as const;

type Tables = Record<string, Record<string, unknown>>;
type StoredRow = Record<string, unknown>;

/** What is read to make a row, and is not a cell of its own. */
const alsoRead: Readonly<Record<string, readonly string[]>> = {
  'grants.application': ['answers'],
  'grants.progress_report': ['definition'],
};

/** The cell for a stored value; a timestamp is its ISO text. */
function cellValue(value: unknown): Cell['value'] {
  if (value instanceof Date) return value.toISOString();
  // The driver reads these tables' other columns as strings, numbers, booleans or JSON.
  return (value ?? null) as Cell['value'];
}

function rowsOf(
  tx: Tx,
  table: string,
  column: string,
  columns: Columns,
  values: readonly string[],
  only?: RowFilter,
): Promise<StoredRow[]> {
  if (values.length === 0) return Promise.resolve([]);
  const read = columns.map(([name]) => name);
  const query = tx
    .$extendTables<Tables>()
    .selectFrom(table)
    .select([...read, ...(alsoRead[table] ?? [])])
    .where(column, 'in', values);
  return (only === undefined ? query : query.where(only[0], only[1], only[2] ?? null))
    .orderBy('id')
    .execute();
}

/** Both lists' rows, each once, by id. */
const together = (first: readonly StoredRow[], second: readonly StoredRow[]): StoredRow[] => [
  ...new Map([...first, ...second].map((row) => [row['id'], row])).values(),
];

const toRow = (table: string, columns: Columns, row: StoredRow): SubjectDataRow =>
  Object.fromEntries(
    columns.map(([column, sensitivity]) => [
      `${table}.${column}`,
      { value: cellValue(row[column]), sensitivity },
    ]),
  );

/** Applications with each answer as a cell under its field id, classed by the pinned version. */
async function withAnswers(tx: Tx, columns: Columns, rows: StoredRow[]): Promise<SubjectDataRow[]> {
  const definitions = await pinnedDefinitions(
    tx,
    rows.map((row) => String(row['id'])),
  );
  return rows.map((row) => {
    const definition = definitions.get(String(row['id']));
    return {
      ...toRow('grants.application', columns, row),
      ...(definition === undefined ? {} : answerCells(definition, row['answers'] as Answers)),
    };
  });
}

const REPORT = 'grants.progress_report';
const REPORT_ANSWERS = 'grants.progress_report.answers';

/** Progress reports, whose answers are one cell: each shown under the question it answers. */
function withReportAnswers(columns: Columns, row: StoredRow): SubjectDataRow {
  const made = toRow(REPORT, columns, row);
  const cell = made[REPORT_ANSWERS];
  const definition = parseDefinition(row['definition']);
  if (cell === undefined || row['answers'] === null || !definition.success) return made;
  const shown = answersShown(definition.data, row['answers'] as Answers);
  return { ...made, [REPORT_ANSWERS]: { ...cell, shown } };
}

const KEPT = 'grants.submitted_answers';
const KEPT_ANSWERS = 'grants.submitted_answers.answers';

/** Answers from before a change, each shown under the question its application's form asks. */
async function withKeptAnswers(
  tx: Tx,
  columns: Columns,
  rows: StoredRow[],
): Promise<SubjectDataRow[]> {
  const definitions = await pinnedDefinitions(
    tx,
    rows.map((row) => String(row['application_id'])),
  );
  return rows.map((row) => {
    const made = toRow(KEPT, columns, row);
    const cell = made[KEPT_ANSWERS];
    const definition = definitions.get(String(row['application_id']));
    return cell === undefined || definition === undefined
      ? made
      : {
          ...made,
          [KEPT_ANSWERS]: { ...cell, shown: answersShown(definition, row['answers'] as Answers) },
        };
  });
}

/**
 * The emails filed under somebody else that the person is in, and the messages they became, by
 * table: those linked to them, and those from their address that were kept before they were in the
 * records.
 */
async function emailsPersonIsIn(
  tx: Tx,
  personId: string,
  linked: readonly string[],
): Promise<Readonly<Record<string, string[]>>> {
  const address = await addressInEmails(tx, personId);
  const emails = [...linked, ...(address === null ? [] : await emailsFrom(tx, personId, address))];
  if (emails.length === 0) return {};
  const rows = await tx
    .$extendTables<Tables>()
    .selectFrom('grants.message_email')
    .select('message_id')
    .where('id', 'in', emails)
    .where('message_id', 'is not', null)
    .execute();
  return {
    'grants.message_email': emails,
    'app.message': rows.map((row) => String(row['message_id'])),
  };
}

const FEEDBACK = 'grants.decision_feedback';
const REASONS = 'grants.decision_feedback.reasons';

/** What was said of decisions, with each reason by the name the organisation gives it. */
async function withReasons(tx: Tx, columns: Columns, rows: StoredRow[]): Promise<SubjectDataRow[]> {
  if (rows.length === 0) return [];
  const named = namesOf((await readReasons(tx)).reasons);
  return rows.map((row) => {
    const made = toRow(FEEDBACK, columns, row);
    const cell = made[REASONS];
    return cell === undefined
      ? made
      : { ...made, [REASONS]: { ...cell, shown: named(row['reasons'] as string[]) } };
  });
}

export const grantsSubjectData: SubjectDataContribution<'grants', Tx> = {
  module: 'grants',
  async subjectData(tx, subjectPartyId) {
    const data: SubjectData = {};
    const read: Record<string, StoredRow[]> = {};
    /** The person's own grants: the tables that ask for them come after the released decisions. */
    const awarded = (): string[] => {
      const told = new Set(
        (read['grants.decision'] ?? [])
          .filter((row) => row['outcome'] === 'accepted')
          .map((row) => row['application_id']),
      );
      return (read['grants.application'] ?? [])
        .filter((row) => row['applicant_kind'] === 'individual' && told.has(row['id']))
        .map((row) => String(row['id']));
    };
    for (const [table, entry] of Object.entries(subjectTables)) {
      const { column, parent, columns, only, alone } = entry;
      const found = await rowsOf(
        tx,
        table,
        column,
        columns,
        entry.awarded === true
          ? awarded()
          : parent === undefined
            ? [subjectPartyId]
            : (read[parent] ?? []).map((row) => String(row['id'])),
        only,
      );
      const rows =
        alone === undefined
          ? found
          : together(
              found.filter((row) => row[alone] === null),
              await rowsOf(tx, table, alone, columns, [subjectPartyId]),
            );
      read[table] = rows;
      data[table] =
        table === 'grants.application'
          ? await withAnswers(tx, columns, rows)
          : table === FEEDBACK
            ? await withReasons(tx, columns, rows)
            : table === KEPT
              ? await withKeptAnswers(tx, columns, rows)
              : rows.map((row) =>
                  table === REPORT ? withReportAnswers(columns, row) : toRow(table, columns, row),
                );
    }
    const alsoIn = await emailsPersonIsIn(
      tx,
      subjectPartyId,
      (read['grants.message_email_party'] ?? []).map((row) => String(row['email_id'])),
    );
    for (const [table, { through, from, column, own, columns }] of Object.entries(linkedTables)) {
      const found = await rowsOf(
        tx,
        table,
        column,
        columns,
        (read[through] ?? []).map((row) => String(row[from])),
      );
      const theirs =
        own === undefined
          ? found
          : together(found, await rowsOf(tx, table, own, columns, [subjectPartyId]));
      const rows = together(theirs, await rowsOf(tx, table, 'id', columns, alsoIn[table] ?? []));
      read[table] = rows;
      data[table] = rows.map((row) => toRow(table, columns, row));
    }
    return data;
  },
};
