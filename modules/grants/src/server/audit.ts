// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party the module's audit events are about (ADR 0027): the applicant,
// from the application row, in the request's tenant transaction, so
// row-level security applies. See the party module's audit.ts for the rules
// the platform applies. Configuration events have no subject, and neither
// does a reviewer's pool: a reviewer is the actor of what they do, found
// through `actor_id`.

import { idSchema } from '@pixel-scientists/domain';
import type { SubjectRule } from '@pixel-scientists/party/server';

import type { GrantsAuditAction } from '../contracts/index.ts';
import type { Tx } from './programme/tables.ts';

type SubjectTables = {
  'grants.application': { id: string; applicant_person_id: string };
  'grants.assignment': { id: string; application_id: string };
  'grants.decision': { id: string; application_id: string };
  'grants.decision_email': { id: string; recipient_person_id: string };
  'grants.adjustment': { id: string; organisation_id: string };
  'grants.named_referee': { id: string; application_id: string };
  'grants.reference': { id: string; application_id: string };
};

const subjectDb = (tx: Tx) => tx.$extendTables<SubjectTables>();

async function applicantOf(tx: Tx, applicationId: string): Promise<string | null> {
  const row = await subjectDb(tx)
    .selectFrom('grants.application')
    .select('applicant_person_id')
    .where('id', '=', applicationId)
    .executeTakeFirst();
  return row?.applicant_person_id ?? null;
}

const application: SubjectRule = {
  subject: (tx, { entityId }) => applicantOf(tx, entityId),
};

const assignment: SubjectRule = {
  subject: async (tx, { entityId }) => {
    const row = await subjectDb(tx)
      .selectFrom('grants.assignment')
      .select('application_id')
      .where('id', '=', entityId)
      .executeTakeFirst();
    return row === undefined ? null : applicantOf(tx, row.application_id);
  },
};

/** The assignment is already deleted: its application is in the event's own changes. */
const removedAssignment: SubjectRule = {
  subject: (tx, { changes }) => {
    const before = changes?.['grants.assignment.application_id']?.before;
    const applicationId = idSchema.safeParse(before);
    return applicationId.success ? applicantOf(tx, applicationId.data) : Promise.resolve(null);
  },
};

const decision: SubjectRule = {
  subject: async (tx, { entityId }) => {
    const row = await subjectDb(tx)
      .selectFrom('grants.decision')
      .select('application_id')
      .where('id', '=', entityId)
      .executeTakeFirst();
    return row === undefined ? null : applicantOf(tx, row.application_id);
  },
};

/**
 * A referee somebody named, or a reference: about the applicant, and never about the referee. A
 * removal is recorded before the row goes, so its applicant is still found.
 */
const refereeOf = (table: 'grants.named_referee' | 'grants.reference'): SubjectRule => ({
  subject: async (tx, { entityId }) => {
    const row = await subjectDb(tx)
      .selectFrom(table)
      .select('application_id')
      .where('id', '=', entityId)
      .executeTakeFirst();
    return row === undefined ? null : applicantOf(tx, row.application_id);
  },
});
const namedReferee = refereeOf('grants.named_referee');
const reference = refereeOf('grants.reference');

const decisionEmail: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await subjectDb(tx)
        .selectFrom('grants.decision_email')
        .select('recipient_person_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.recipient_person_id ?? null,
};

/** An adjustment is for an organisation; it is revoked, never deleted. */
const adjustment: SubjectRule = {
  subject: async (tx, { entityId }) =>
    (
      await subjectDb(tx)
        .selectFrom('grants.adjustment')
        .select('organisation_id')
        .where('id', '=', entityId)
        .executeTakeFirst()
    )?.organisation_id ?? null,
};

const configuration: SubjectRule = { none: 'Programme, round or form configuration.' };
const reviewerPool: SubjectRule = { none: 'A reviewer is the actor, found through actor_id.' };
const aggregate: SubjectRule = { none: 'Covers a whole round or the funder, not one person.' };
const ownView: SubjectRule = { none: "A member's own saved view, not about an applicant." };
const documents: SubjectRule = {
  none: 'A document link or historic file on a programme, grant or organisation, by host or state.',
};
const history: SubjectRule = {
  none: 'A page of a whole history import, by row numbers and counts; each application it loads is its own record.',
};
const vote: SubjectRule = {
  none: 'A vote on a shortlist. A voter is no party, and a ballot names nobody (ADR 0068).',
};
const testSend: SubjectRule = { none: 'A template test sent to the member who asked for it.' };

export const grantsSubjectRules: Readonly<Record<GrantsAuditAction, SubjectRule>> = {
  'grants.programme.created': configuration,
  'grants.programme.updated': configuration,
  'grants.programme.email_templates_changed': configuration,
  'grants.round.created': configuration,
  'grants.round.updated': configuration,
  'grants.round.stages_changed': configuration,
  'grants.round.report_form_changed': configuration,
  'grants.round.task_templates_changed': configuration,
  'grants.round.flow_changed': configuration,
  'grants.stage.rubric_changed': configuration,
  'grants.stage.adjusted_scores_changed': configuration,
  'grants.review_kind.named': configuration,
  'grants.form_version.created': configuration,
  'grants.form_version.updated': configuration,
  'grants.form_version.published': configuration,
  'grants.form_version.discarded': configuration,
  'grants.application.created': application,
  'grants.application.eligibility_checked': application,
  'grants.application.submitted': application,
  'grants.application.submitted_on_behalf': application,
  'grants.application.answers_saved_on_behalf': application,
  'grants.application.withdrawn': application,
  'grants.application.sent_back': application,
  'grants.application.changes_request_withdrawn': application,
  'grants.application.resubmitted': application,
  'grants.application.stage_changed': application,
  'grants.application.viewed': application,
  'grants.application.note_added': application,
  'grants.application.budget_changed': application,
  'grants.application.countries_changed': application,
  'grants.application.payments_changed': application,
  'grants.application.payment_sent': application,
  'grants.application.payment_taken_back': application,
  'grants.application.progress_report_scheduled': application,
  'grants.application.progress_report_removed': application,
  'grants.application.progress_report_submitted': application,
  'grants.application.progress_report_accepted': application,
  'grants.application.progress_report_returned': application,
  'grants.application.progress_report_reminded': application,
  'grants.application.progress_report_moved': application,
  'grants.application.agreement_saved': application,
  'grants.application.agreement_offered': application,
  'grants.application.agreement_taken_back': application,
  'grants.application.agreement_signed': application,
  'grants.application.agreement_accepted': application,
  'grants.application.conditions_changed': application,
  'grants.application.condition_decided': application,
  'grants.application.condition_reopened': application,
  'grants.application.variation_requested': application,
  'grants.application.variation_applied': application,
  'grants.application.variation_withdrawn': application,
  'grants.application.variation_rejected': application,
  'grants.application.dates_changed': application,
  'grants.application.original_terms_kept': application,
  'grants.application.stage_move_requested': application,
  'grants.application.stage_move_withdrawn': application,
  'grants.application.stage_move_rejected': application,
  'grants.application.closed': application,
  'grants.application.finance_reference_changed': application,
  'grants.application.repayment_recorded': application,
  'grants.application.repayment_voided': application,
  'grants.application.task_added': application,
  'grants.application.spend_reported': application,
  'grants.application.status_changed': application,
  'grants.application.role_changed': application,
  'grants.application.fields_changed': application,
  'grants.application.message_sent': application,
  'grants.application.messages_viewed': application,
  'grants.application.email_held': application,
  'grants.application.held_email_decided': application,
  'grants.application.email_added': application,
  'grants.reviewer.added': reviewerPool,
  'grants.reviewer.removed': reviewerPool,
  'grants.assignment.created': assignment,
  'grants.assignment.removed': removedAssignment,
  'grants.assignment.conflict_declared': assignment,
  'grants.review.submitted': assignment,
  'grants.decision.recorded': decision,
  'grants.decision.changed': decision,
  'grants.decision.released': decision,
  'grants.decision.feedback_corrected': decision,
  'grants.decision.approval_asked': decision,
  'grants.decision.board_decision_named': decision,
  'grants.decision_email.sent': decisionEmail,
  'grants.decision_email.failed': decisionEmail,
  'grants.decision_email.resent': decisionEmail,
  'grants.export.downloaded': aggregate,
  'grants.publisher_setting.changed': configuration,
  'grants.change_setting.changed': configuration,
  'grants.decision_reason_setting.changed': configuration,
  'grants.reference_setting.changed': configuration,
  'grants.named_referee.added': namedReferee,
  'grants.named_referee.removed': namedReferee,
  'grants.reference.asked': reference,
  'grants.reference.asked_again': reference,
  'grants.reference.reminded': reference,
  'grants.reference.given': reference,
  'grants.reference.declined': reference,
  'grants.reference.removed': reference,
  'grants.agreement_setting.changed': configuration,
  'grants.rating_setting.changed': configuration,
  'grants.adjustment.granted': adjustment,
  'grants.adjustment.revoked': adjustment,
  // The entity is the application, since a withdrawal deletes the response;
  // the response id goes in the changes.
  'grants.monitoring.saved': application,
  'grants.monitoring.read': application,
  'grants.monitoring.withdrawn': application,
  'grants.monitoring.disclosed': application,
  'grants.reminder_setting.updated': configuration,
  'grants.application.owner_changed': application,
  'grants.application.labels_changed': application,
  'grants.label.created': configuration,
  'grants.label.updated': configuration,
  'grants.label.archived': configuration,
  'grants.saved_view.created': ownView,
  'grants.saved_view.updated': ownView,
  'grants.saved_view.deleted': ownView,
  'grants.export.requested': aggregate,
  'grants.board_pack.requested': aggregate,
  'grants.email_template.test_sent': testSend,
  'grants.programme_config.exported': configuration,
  'grants.programme_config.imported': configuration,
  'grants.application.risk_added': application,
  'grants.application.risk_changed': application,
  'grants.application.risk_reviewed': application,
  'grants.application.rating_set': application,
  'grants.application.rating_cleared': application,
  'grants.audit_sample.drawn': aggregate,
  'grants.application.audit_recorded': application,
  'grants.application.partner_added': application,
  'grants.application.partner_changed': application,
  'grants.application.partner_removed': application,
  'grants.programme.area_changed': configuration,
  'grants.programme.terms_changed': configuration,
  'grants.programme.case_saved': configuration,
  'grants.programme.case_submitted': configuration,
  'grants.programme.case_approved': configuration,
  'grants.programme.case_rejected': configuration,
  'grants.programme.case_withdrawn': configuration,
  'grants.round.entry_changed': configuration,
  'grants.round.organisation_invited': configuration,
  'grants.round.invitation_revoked': configuration,
  'grants.document.linked': documents,
  'grants.document.unlinked': documents,
  'grants.document.hosts_set': configuration,
  'grants.historic_import.started': documents,
  'grants.historic_import.rows_added': documents,
  'grants.historic_file.stored': documents,
  'grants.historic_file.refused': documents,
  'grants.history_import.started': history,
  'grants.history_import.mapping_changed': history,
  'grants.history_import.checked': history,
  'grants.history_import.loaded': history,
  // Colleagues, handovers and a grantee's variation asks: the entity is the
  // application, so the subject is its applicant.
  'grants.application.colleague_invited': application,
  'grants.application.colleague_changed': application,
  'grants.application.colleague_removed': application,
  'grants.application.colleague_joined': application,
  'grants.application.colleague_declined': application,
  'grants.application.colleague_left': application,
  'grants.application.handover_asked': application,
  'grants.application.handover_withdrawn': application,
  'grants.application.handover_approved': application,
  'grants.application.handover_declined': application,
  'grants.application.applicant_moved': application,
  'grants.application.variation_asked': application,
  'grants.application.variation_ask_withdrawn': application,
  'grants.application.variation_ask_answered': application,
  'grants.application.change_logged': application,
  'grants.application.change_log_withdrawn': application,
  // The subject is the fellow, who applied.
  'grants.application.fellowship_set': application,
  'grants.application.fellowship_person_added': application,
  'grants.application.fellowship_person_changed': application,
  'grants.application.fellowship_person_removed': application,
  'grants.application.fellowship_reviews_planned': application,
  'grants.application.fellowship_review_recorded': application,
  'grants.application.fellowship_review_removed': application,
  'grants.application.fellowship_changed': application,
  'grants.vote.created': vote,
  'grants.vote.changed': vote,
  'grants.vote.moved': vote,
  'grants.vote.option_added': vote,
  'grants.vote.option_changed': vote,
  'grants.vote.option_removed': vote,
  'grants.vote.options_ordered': vote,
  'grants.vote.voters_added': vote,
  'grants.vote.codes_made': vote,
  'grants.vote.voter_removed': vote,
  'grants.vote.voter_details_removed': vote,
  'grants.vote.voter_signed_up': vote,
  'grants.vote.links_sent': vote,
  'grants.vote.reminded': vote,
  'grants.vote.ballot_cast': vote,
  'grants.vote.counted': vote,
  'grants.vote.confirmed': vote,
  'grants.vote.published': vote,
  'grants.vote.voters_deleted': vote,
};
