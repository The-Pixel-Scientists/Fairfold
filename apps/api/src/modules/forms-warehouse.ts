// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's contribution to the shared warehouse (ADR 0016), read in
// the caller's transaction under the tenant's row-level security. It is
// here, not in the module, whose manifest has no dependency on the db
// package. Every form, every submitted response not marked as spam, and,
// one row each, the answers in those responses to questions their pinned
// version classifies public or internal (ADR 0027). The snapshot leaves all
// three out for a tenant with forms switched off.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/forms';
import {
  answersUpTo,
  classificationOf,
  isNoAnswer,
  parseDefinition,
  questionsOf,
  type Answers,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

type Tx = Transaction<unknown>;
type Tables = Pick<DB, 'forms.form' | 'forms.form_version' | 'forms.response'>;

/** Text as given; a number or yes/no as text; anything else (choices, amounts, addresses, tables) as JSON. */
export function answerText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * One response's answers that may leave: to a question in the pinned
 * version, shown for these answers, classified public or internal, not
 * aggregate only, and not empty, in the version's question order.
 */
export function answersThatLeave(
  definition: FormDefinition,
  answers: Answers,
): { fieldId: string; question: string; classification: string; value: string }[] {
  const kept = answersUpTo(definition, answers, 'internal');
  return questionsOf(definition)
    .filter((field) => field.audiences !== 'aggregate_only' && Object.hasOwn(kept, field.id))
    .filter((field) => !isNoAnswer(field, kept[field.id]))
    .map((field) => ({
      fieldId: field.id,
      question: field.label,
      classification: classificationOf(field),
      value: answerText(kept[field.id]),
    }));
}

const iso = (value: Date | string): string => new Date(value).toISOString();
const isoOrNull = (value: Date | string | null): string | null =>
  value === null ? null : iso(value);

export const formsWarehouse: WarehouseContribution<'forms', Tx> = {
  module: 'forms',
  contractVersion: 1,
  tables: {
    async forms_form(tx) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom('forms.form')
        .select([
          'id',
          'title',
          'respondents',
          'opens_at',
          'closes_at',
          'archived_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        respondents: row.respondents,
        opens_at: isoOrNull(row.opens_at),
        closes_at: isoOrNull(row.closes_at),
        archived_at: isoOrNull(row.archived_at),
        created_at: iso(row.created_at),
      }));
    },

    async forms_response(tx) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom('forms.response')
        .select([
          'id',
          'form_id',
          'form_version_id',
          'route',
          'respondent_person_id',
          'submitted_at',
        ])
        .where('status', '=', 'submitted')
        .where('spam_marked_at', 'is', null)
        .where('submitted_at', 'is not', null)
        .orderBy('submitted_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        form_id: row.form_id,
        form_version_id: row.form_version_id,
        route: row.route,
        respondent_person_id: row.respondent_person_id,
        submitted_at: iso(row.submitted_at ?? new Date(0)),
      }));
    },

    async forms_answer(tx) {
      const db = tx.$extendTables<Tables>();
      const responses = await db
        .selectFrom('forms.response')
        .select(['id', 'form_id', 'form_version_id', 'answers'])
        .where('status', '=', 'submitted')
        .where('spam_marked_at', 'is', null)
        .where('submitted_at', 'is not', null)
        .orderBy('submitted_at')
        .orderBy('id')
        .execute();
      const versionIds = [...new Set(responses.map((row) => row.form_version_id))];
      const versions =
        versionIds.length === 0
          ? []
          : await db
              .selectFrom('forms.form_version')
              .select(['id', 'definition'])
              .where('id', 'in', versionIds)
              .execute();
      const definitions = new Map<string, FormDefinition | null>();
      for (const { id, definition } of versions) {
        const parsed = parseDefinition(definition);
        // A version that does not parse sends none of its answers.
        definitions.set(id, parsed.success ? parsed.data : null);
      }
      return responses.flatMap((row) => {
        const definition = definitions.get(row.form_version_id) ?? null;
        if (definition === null) return [];
        return answersThatLeave(definition, row.answers as Answers).map((answer) => ({
          id: `${row.id}:${answer.fieldId}`,
          response_id: row.id,
          form_id: row.form_id,
          field_id: answer.fieldId,
          question: answer.question,
          classification: answer.classification,
          value: answer.value,
        }));
      });
    },
  },
};
