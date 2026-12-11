// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's own warehouse tables (ADR 0016). A draft is the
// respondent's own unsaved work and a response marked as spam is not a real
// one, so neither is here: every response row was submitted and kept.
//
// Answers are classified question by question from the version a response
// pinned (ADR 0027), so they come one row per answer, and only for questions
// classified public or internal: personal answers wait for a tenant's
// opt-in, and special category and aggregate-only answers never leave.

import { answerColumn, column, nullable, type WarehouseTable } from './model.ts';

export const formsTables = {
  forms_form: {
    module: 'forms',
    rows: 'Every form, archived ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'forms.form.id'),
      title: column('text', 'forms.form.title'),
      respondents: column('text', 'forms.form.respondents'),
      opens_at: nullable('timestamptz', 'forms.form.opens_at'),
      closes_at: nullable('timestamptz', 'forms.form.closes_at'),
      archived_at: nullable('timestamptz', 'forms.form.archived_at'),
      created_at: column('timestamptz', 'forms.form.created_at'),
    },
  },
  forms_response: {
    module: 'forms',
    rows: 'Every submitted response not marked as spam, without its answers; drafts are left out.',
    key: 'id',
    columns: {
      id: column('uuid', 'forms.response.id'),
      form_id: column('uuid', 'forms.response.form_id'),
      form_version_id: column('uuid', 'forms.response.form_version_id'),
      route: column('text', 'forms.response.route'),
      // A signed-in response's person; null for an anonymous one.
      respondent_person_id: nullable('uuid', 'forms.response.respondent_person_id'),
      submitted_at: column('timestamptz', 'forms.response.submitted_at', 'forms.response.status'),
    },
  },
  forms_answer: {
    module: 'forms',
    rows: 'Each answer in a forms_response row to a question classified public or internal in the version it pinned; empty answers and content blocks are left out.',
    key: 'id',
    columns: {
      // The response's id and the question's, joined by a colon.
      id: column('text', 'forms.form_version.definition', 'forms.response.id'),
      response_id: column('uuid', 'forms.response.id'),
      form_id: column('uuid', 'forms.response.form_id'),
      field_id: column('text', 'forms.form_version.definition'),
      question: column('text', 'forms.form_version.definition'),
      // public or internal: the question's class in the pinned version.
      classification: column('text', 'forms.form_version.definition'),
      // Text as given; a number or yes/no as text; anything else as JSON.
      value: answerColumn('text', 'forms.response.answers', 'internal'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
