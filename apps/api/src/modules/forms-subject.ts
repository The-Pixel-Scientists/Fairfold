// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's contributions to erasure and subject access (ADR 0016,
// ADR 0027), for the responses a signed-in person made. Both run in the
// caller's transaction, so row-level security leaves out any other tenant, and
// whether or not forms is switched on for it. An anonymous response holds no
// party and is never reached: its token is the only link to it.
//
// Erasure clears, through `forms.erase_subject()`, every answer the pinned
// version does not classify public or internal, and deletes the notes staff
// wrote about them; the responses themselves stay. A party
// this tenant does not have is skipped. Subject access gives each response
// the person made, drafts included, with its columns classed by the
// classification map and each answer under its field id, classed by the
// version the response pinned, then the notes staff wrote about them.

import { classifyAnswers, type Transaction } from '@pixel-scientists/db';
import { classification } from '@pixel-scientists/db/classification';
import { parseDefinition, type Answers } from '@pixel-scientists/domain/forms';
import type {
  ErasureContribution,
  SubjectData,
  SubjectDataContribution,
  SubjectDataRow,
} from '@pixel-scientists/domain/platform/subject-access';
import { partyErasureTarget } from '@pixel-scientists/party/server';

type Tx = Transaction<unknown>;

const TABLE = 'forms.response';
const NOTES = 'forms.response_note';

/** The columns a person's response gives them: everything but the anonymous route's hashes, which a signed-in response has none of. */
const COLUMNS = [
  'tenant_id',
  'id',
  'form_id',
  'form_version_id',
  'route',
  'respondent_person_id',
  'status',
  'submitted_at',
  'retain_until',
  'spam_reason',
  'place',
  'spam_marked_by',
  'spam_marked_at',
  'follow_up',
  'assigned_to',
  'followed_up_at',
  'followed_up_by',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
] as const;

/** A note staff wrote about the response is about the person too, so they are given it. */
const NOTE_COLUMNS = [
  'tenant_id',
  'id',
  'response_id',
  'body',
  'author_id',
  'retain_until',
  'created_at',
] as const;

export const formsErasure: ErasureContribution<'forms', Tx> = {
  module: 'forms',
  async erase(tx, subjects) {
    let [responses, notes] = [0, 0];
    for (const { partyId } of subjects) {
      if ((await partyErasureTarget(tx, partyId)) === null) continue;
      const { counts } = await tx
        .selectNoFrom((eb) =>
          eb.fn<Record<string, number>>('forms.erase_subject', [eb.val(partyId)]).as('counts'),
        )
        .executeTakeFirstOrThrow();
      responses += counts[TABLE] ?? 0;
      notes += counts[NOTES] ?? 0;
    }
    return { [TABLE]: responses, [NOTES]: notes };
  },
};

type Stored = Record<string, unknown> & { definition: unknown; answers: unknown };

/** The cell for a stored value; a timestamp is its ISO text. */
const cellValue = (value: unknown) =>
  (value instanceof Date
    ? value.toISOString()
    : (value ?? null)) as SubjectDataRow[string]['value'];

/** A row's columns, each classed by the classification map. */
const cells = (
  table: string,
  columns: readonly string[],
  row: Readonly<Record<string, unknown>>,
): SubjectDataRow =>
  Object.fromEntries(
    columns.map((column) => [
      `${table}.${column}`,
      {
        value: cellValue(row[column]),
        sensitivity: classification[table]?.[column]?.sensitivity ?? 'personal',
      },
    ]),
  );

export const formsSubjectData: SubjectDataContribution<'forms', Tx> = {
  module: 'forms',
  async subjectData(tx, subjectPartyId) {
    const rows = (await tx
      .$extendTables<{
        'forms.response': Record<string, unknown>;
        'forms.form_version': Record<string, unknown>;
      }>()
      .selectFrom('forms.response as r')
      .innerJoin('forms.form_version as v', 'v.id', 'r.form_version_id')
      .select([
        ...COLUMNS.map((column) => `r.${column} as ${column}` as const),
        'v.definition as definition',
        'r.answers as answers',
      ])
      .where('r.respondent_person_id', '=', subjectPartyId)
      .orderBy('r.id')
      .execute()) as Stored[];
    const notes = await tx
      .$extendTables<{
        'forms.response': Record<string, unknown>;
        'forms.response_note': Record<string, unknown>;
      }>()
      .selectFrom('forms.response_note as n')
      .innerJoin('forms.response as r', 'r.id', 'n.response_id')
      .select(NOTE_COLUMNS.map((column) => `n.${column} as ${column}` as const))
      .where('r.respondent_person_id', '=', subjectPartyId)
      .orderBy('n.id')
      .execute();
    const data: SubjectData = {
      [TABLE]: rows.map((row) => {
        const definition = parseDefinition(row.definition);
        if (!definition.success) throw new Error('A response has no readable pinned form version.');
        const answers = classifyAnswers(definition.data, row.answers as Answers);
        return {
          ...cells(TABLE, COLUMNS, row),
          ...Object.fromEntries(
            Object.entries(answers).flatMap(([id, answer]) =>
              'value' in answer
                ? [[id, { value: cellValue(answer.value), sensitivity: answer.classification }]]
                : [],
            ),
          ),
        };
      }),
      [NOTES]: notes.map((row) => cells(NOTES, NOTE_COLUMNS, row)),
    };
    return data;
  },
};
