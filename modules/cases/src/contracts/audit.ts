// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Case Management's audit action codes (architecture rule 4, ADR 0081).
// Everything done to a case, or read from one, is an event about the case
// itself, so the audit log can leave all of it out for whoever cannot open
// that case. Events hold ids, codes and dates: never a name, a note or an
// answer. The database refuses an event about a case that does not name it.

import { defineAuditActions } from '@pixel-scientists/domain/platform';

export const caseAuditActions = defineAuditActions('cases', [
  'cases.setting.updated',
  'cases.service.created',
  'cases.service.updated',
  'cases.assessment_form.created',
  'cases.assessment_form.updated',
  'cases.assessment_form.published',
  // Reads. `listed` is a case shown as a row, `viewed` its own page.
  'cases.case.listed',
  'cases.case.viewed',
  'cases.case.notes_viewed',
  'cases.case.assessment_viewed',
  'cases.case.document_opened',
  'cases.case.history_viewed',
  'cases.case.copied',
  // A safeguarding lead asked whether it exists, before opening it in an emergency.
  'cases.case.looked_up',
  // Changes.
  'cases.case.created',
  'cases.case.updated',
  'cases.case.client_updated',
  'cases.case.moved',
  'cases.case.transferred',
  'cases.case.closed',
  'cases.case.person_added',
  'cases.case.person_removed',
  'cases.case.restricted',
  'cases.case.restriction_lifted',
  // Written by cases.hand_on_case().
  'cases.case.handed_on',
  'cases.case.note_added',
  'cases.case.goal_added',
  'cases.case.goal_updated',
  'cases.case.action_added',
  'cases.case.action_updated',
  'cases.case.appointment_added',
  'cases.case.appointment_updated',
  // Written by the worker: an email reminding them of one was handed to the mail server.
  'cases.case.reminder_sent',
  'cases.case.flag_added',
  'cases.case.flag_updated',
  'cases.case.assessment_started',
  'cases.case.assessment_saved',
  'cases.case.assessment_finished',
  'cases.case.document_added',
  'cases.case.document_removed',
  'cases.case.copy_released',
  'cases.case.copy_withheld',
  'cases.case.erased',
]);

export type CaseAuditAction = (typeof caseAuditActions)[number];
