// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's audit action codes (architecture rule 4, ADR 0016).
// Events hold ids, codes and field ids, never personal values. Later grants
// contracts add their codes to this one list.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const grantsAuditActions = defineAuditActions('grants', [
  // Programme set-up (S04-01).
  'grants.programme.created',
  'grants.programme.updated',
  'grants.programme.email_templates_changed',
  'grants.round.created',
  'grants.round.updated',
  'grants.round.stages_changed',
  'grants.round.report_form_changed',
  'grants.round.task_templates_changed',
  'grants.round.flow_changed',
  'grants.stage.rubric_changed',
  'grants.stage.adjusted_scores_changed',
  'grants.review_kind.named',
  // Form versions (S05-06).
  'grants.form_version.created',
  'grants.form_version.updated',
  'grants.form_version.published',
  'grants.form_version.discarded',
  // Applications and submissions (S06-04). Autosaves of a draft are not
  // audited: they are the applicant's own unsubmitted work, and submitting
  // records the result. Each staff read of a submission is.
  'grants.application.created',
  'grants.application.eligibility_checked',
  'grants.application.submitted',
  // A member submitted it for the applicant through the alternative route
  // (S11-54), recorded beside `.submitted` with the member as the actor.
  'grants.application.submitted_on_behalf',
  // A member saved answers in an assisted draft (S11-54). Unlike an
  // autosave this is audited, as staff write in the applicant's name: the
  // answers version and changed field ids, never a value.
  'grants.application.answers_saved_on_behalf',
  'grants.application.withdrawn',
  // Sent back to the applicant for changes (migration 0300): the revision id
  // and the changed field ids, never the reason or an answer.
  'grants.application.sent_back',
  'grants.application.changes_request_withdrawn',
  'grants.application.resubmitted',
  'grants.application.stage_changed',
  'grants.application.viewed',
  // Assessment (S08-04). Saving draft scores is not audited, being the
  // reviewer's unsubmitted work; submitting is.
  'grants.reviewer.added',
  'grants.reviewer.removed',
  'grants.assignment.created',
  'grants.assignment.removed',
  'grants.assignment.conflict_declared',
  'grants.review.submitted',
  // Decisions and their emails (S08-04, ADR 0020).
  'grants.decision.recorded',
  'grants.decision.changed',
  'grants.decision.released',
  'grants.decision.feedback_corrected',
  'grants.decision.approval_asked',
  'grants.decision.board_decision_named',
  'grants.decision_email.sent',
  'grants.decision_email.failed',
  'grants.decision_email.resent',
  // Data out (S10-01): each 360Giving export, and each change to the
  // funder's publisher details.
  'grants.export.downloaded',
  'grants.publisher_setting.changed',
  'grants.change_setting.changed',
  'grants.decision_reason_setting.changed',
  // References for applicants (ADR 0117): that somebody was named, asked or
  // answered, never who they are or what they wrote.
  'grants.reference_setting.changed',
  'grants.named_referee.added',
  'grants.named_referee.removed',
  'grants.reference.asked',
  'grants.reference.asked_again',
  'grants.reference.reminded',
  'grants.reference.given',
  'grants.reference.declined',
  'grants.reference.removed',
  'grants.agreement_setting.changed',
  'grants.rating_setting.changed',
  // Reasonable adjustments (S11-54): ids and the kind only, never the reason
  // code, which is special category.
  'grants.adjustment.granted',
  'grants.adjustment.revoked',
  // Equality monitoring (ADR 0032): the response and application ids and the
  // privacy notice version only, never an answer or a field id. `read` is the
  // applicant viewing their own answers and `disclosed` a rights-request
  // read, both sensitive reads. Shown only to members who also hold
  // `grants.monitoring.disclose`.
  'grants.monitoring.saved',
  'grants.monitoring.read',
  'grants.monitoring.withdrawn',
  'grants.monitoring.disclosed',
  // A round's reminder setting (S11-54). Reminders sent are kept in their own
  // outbox, not the audit log.
  'grants.reminder_setting.updated',
  // Notes and messages (S12-02). The entity is the application, so the
  // subject is its applicant (ADR 0027); the note or message id, the side and
  // counts go in the changes, never a body or a name. `messages_viewed` is
  // each staff read of a thread, a sensitive read; the applicant's reads of
  // their own are not.
  'grants.application.note_added',
  // A budget or payment schedule replaced whole (v0.3.0), with no amounts.
  'grants.application.budget_changed',
  'grants.application.countries_changed',
  'grants.application.payments_changed',
  // An instalment sent to Payments to be paid, or taken back (ADR 0052). The
  // instalment's id goes in the changes, never its amount.
  'grants.application.payment_sent',
  'grants.application.payment_taken_back',
  // A progress report scheduled, removed, sent by the applicant, accepted or
  // sent back (v0.3.0). The report id goes in the changes; its text is a message.
  'grants.application.progress_report_scheduled',
  'grants.application.progress_report_removed',
  'grants.application.progress_report_submitted',
  'grants.application.progress_report_accepted',
  'grants.application.progress_report_returned',
  'grants.application.progress_report_reminded',
  // A report's due date moved (migration 0490): the dates, never the reason.
  'grants.application.progress_report_moved',
  // An award's agreement, conditions, variations and closeout (v0.5.0). Ids
  // and states go in the changes, never the terms, a reason or a note.
  'grants.application.agreement_saved',
  'grants.application.agreement_offered',
  'grants.application.agreement_taken_back',
  'grants.application.agreement_signed',
  'grants.application.agreement_accepted',
  'grants.application.conditions_changed',
  'grants.application.condition_decided',
  'grants.application.condition_reopened',
  'grants.application.variation_requested',
  'grants.application.variation_applied',
  'grants.application.variation_withdrawn',
  'grants.application.variation_rejected',
  // A grant's start and end, agreed or actual, recorded or changed, and what
  // was first agreed kept for good, with what fixed it (migration 0490).
  'grants.application.dates_changed',
  'grants.application.original_terms_kept',
  'grants.application.stage_move_requested',
  'grants.application.stage_move_withdrawn',
  'grants.application.stage_move_rejected',
  'grants.application.closed',
  // The grant's finance system reference set, changed or taken away (migration 0303).
  'grants.application.finance_reference_changed',
  // Money paid back on an award recorded, or voided as recorded in error (migration 0304).
  'grants.application.repayment_recorded',
  'grants.application.repayment_voided',
  // A task added to an application, by staff or by a round's template (migration 0305).
  'grants.application.task_added',
  'grants.application.spend_reported',
  'grants.application.status_changed',
  'grants.application.role_changed',
  'grants.application.fields_changed',
  'grants.application.message_sent',
  'grants.application.messages_viewed',
  // An email that came back to a conversation and waits for staff, then added to its conversation or set aside (ADR 0096).
  'grants.application.email_held',
  'grants.application.held_email_decided',
  // An email a member added to a conversation from a file (ADR 0110).
  'grants.application.email_added',
  // Triage, saved views, exports and test sends (S12-07). A bulk change
  // records one event per application. Changes hold ids, codes and counts
  // only: never a label's or view's name, a filter value, an address or a
  // file's contents.
  'grants.application.owner_changed',
  'grants.application.labels_changed',
  'grants.label.created',
  'grants.label.updated',
  'grants.label.archived',
  'grants.saved_view.created',
  'grants.saved_view.updated',
  'grants.saved_view.deleted',
  'grants.export.requested',
  'grants.board_pack.requested',
  'grants.email_template.test_sent',
  'grants.programme_config.exported',
  'grants.programme_config.imported',
  // The risk register (#198). Ids, keys, scores and dates only, never a
  // title, description or mitigation.
  'grants.application.risk_added',
  'grants.application.risk_changed',
  'grants.application.risk_reviewed',
  // A grant's rating set by hand, or taken back (migration 0544): the colour
  // and the day it runs to, never the reason.
  'grants.application.rating_set',
  'grants.application.rating_cleared',
  // Audit samples (#210). The seed and rules are configuration; an outcome's
  // note is never kept in the log.
  'grants.audit_sample.drawn',
  'grants.application.audit_recorded',
  // Partners (#195). Ids, roles and shares only, never the note.
  'grants.application.partner_added',
  'grants.application.partner_changed',
  'grants.application.partner_removed',
  // A programme's case (#208). Ids, the activity, budget and who sponsors
  // and holds it, never the words of the case.
  'grants.programme.area_changed',
  'grants.programme.terms_changed',
  'grants.programme.case_saved',
  'grants.programme.case_submitted',
  'grants.programme.case_approved',
  'grants.programme.case_rejected',
  'grants.programme.case_withdrawn',
  // Who may enter a round (#194). Ids, the access, the feeding round and the
  // months, never an invitation's note.
  'grants.round.entry_changed',
  'grants.round.organisation_invited',
  'grants.round.invitation_revoked',
  // Linked documents and historic files (#213). Ids, hosts, states and row
  // numbers, never an address's path, a label or a file's name.
  'grants.document.linked',
  'grants.document.unlinked',
  'grants.document.hosts_set',
  'grants.historic_import.started',
  'grants.historic_import.rows_added',
  'grants.historic_file.stored',
  'grants.historic_file.refused',
  // Grants history from another system (#215). Ids, kinds, row numbers and
  // counts, never a cell of the file.
  'grants.history_import.started',
  'grants.history_import.mapping_changed',
  'grants.history_import.checked',
  'grants.history_import.loaded',
  // Colleagues on an application and handing it over (#242). Ids and
  // states, never an invitation's address.
  'grants.application.colleague_invited',
  'grants.application.colleague_changed',
  'grants.application.colleague_removed',
  'grants.application.colleague_joined',
  'grants.application.colleague_declined',
  'grants.application.colleague_left',
  'grants.application.handover_asked',
  'grants.application.handover_withdrawn',
  'grants.application.handover_approved',
  'grants.application.handover_declined',
  'grants.application.applicant_moved',
  // A grantee's ask to change their grant (#242). Ids, kinds and states,
  // never the words of the ask or the reply.
  'grants.application.variation_asked',
  'grants.application.variation_ask_withdrawn',
  'grants.application.variation_ask_answered',
  // What a message asked to change, written down by a member, or taken back
  // as a mistake (migration 0492). Ids and kinds alone.
  'grants.application.change_logged',
  'grants.application.change_log_withdrawn',
  // A fellowship (#119). Ids, keys and dates only, never a review's note.
  'grants.application.fellowship_set',
  'grants.application.fellowship_person_added',
  'grants.application.fellowship_person_changed',
  'grants.application.fellowship_person_removed',
  'grants.application.fellowship_reviews_planned',
  'grants.application.fellowship_review_recorded',
  'grants.application.fellowship_review_removed',
  'grants.application.fellowship_changed',
  // A community vote (#119, ADR 0068). Ids, states and counts, never an
  // address, a code or a choice. `ballot_cast` names the vote and nothing else.
  'grants.vote.created',
  'grants.vote.changed',
  'grants.vote.moved',
  'grants.vote.option_added',
  'grants.vote.option_changed',
  'grants.vote.option_removed',
  'grants.vote.options_ordered',
  'grants.vote.voters_added',
  'grants.vote.codes_made',
  'grants.vote.voter_removed',
  'grants.vote.voter_details_removed',
  'grants.vote.voter_signed_up',
  'grants.vote.links_sent',
  'grants.vote.reminded',
  'grants.vote.ballot_cast',
  'grants.vote.counted',
  'grants.vote.confirmed',
  'grants.vote.published',
  'grants.vote.voters_deleted',
]);

export type GrantsAuditAction = (typeof grantsAuditActions)[number];
