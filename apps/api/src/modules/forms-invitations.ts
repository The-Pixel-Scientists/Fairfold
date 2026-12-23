// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms a mailing may ask people to answer (issue 187), read from the
// forms module's tables for the engage module (ADR 0016). Only a published
// form that takes signed-in answers, is not archived and has not closed
// qualifies, because only a signed-in answer says who answered. While forms
// is off for the funder, there are none and no one has answered anything.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/forms';
import {
  formDefinitionSchema,
  type Answers,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import type { FormInvitations } from '@pixel-scientists/engage/server';

type Tables = Pick<DB, 'forms.form' | 'forms.form_version' | 'forms.response'> & {
  'app.tenant_module': { module: string; enabled: boolean };
};

const SIGNED_IN = ['signed_in', 'both'];

/** People checked in one statement. */
const BATCH = 1000;

const db = (tx: Transaction<unknown>) => tx.$extendTables<Tables>();

async function formsOn(tx: Transaction<unknown>): Promise<boolean> {
  const row = await db(tx)
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', 'forms')
    .executeTakeFirst();
  return row?.enabled === true;
}

/** The forms that take signed-in answers now: their newest published version does too. */
const askable = (tx: Transaction<unknown>) =>
  db(tx)
    .selectFrom('forms.form as f')
    .select(['f.id', 'f.title'])
    .where('f.respondents', 'in', SIGNED_IN)
    .where('f.archived_at', 'is', null)
    .where((eb) =>
      eb.or([eb('f.closes_at', 'is', null), eb('f.closes_at', '>', eb.fn<Date>('now', []))]),
    )
    .where((eb) =>
      eb(
        eb
          .selectFrom('forms.form_version as v')
          .select('v.respondents')
          .whereRef('v.form_id', '=', 'f.id')
          .where('v.status', '=', 'published')
          .orderBy('v.version', 'desc')
          .limit(1),
        'in',
        SIGNED_IN,
      ),
    );

/** A person's latest answers to a form they sent signed in, by response id. */
export async function latestResponse(
  tx: Transaction<unknown>,
  formId: string,
  personId: string,
): Promise<string | null> {
  if (!(await formsOn(tx))) return null;
  const row = await db(tx)
    .selectFrom('forms.response')
    .select('id')
    .where('form_id', '=', formId)
    .where('respondent_person_id', '=', personId)
    .where('status', '=', 'submitted')
    .orderBy('submitted_at', 'desc')
    .orderBy('id')
    .limit(1)
    .executeTakeFirst();
  return row?.id ?? null;
}

/** A form's newest published questions, whether or not it still takes answers. */
export async function formQuestions(
  tx: Transaction<unknown>,
  formId: string,
): Promise<FormDefinition | null> {
  if (!(await formsOn(tx))) return null;
  const row = await db(tx)
    .selectFrom('forms.form_version')
    .select('definition')
    .where('form_id', '=', formId)
    .where('status', '=', 'published')
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined ? null : formDefinitionSchema.parse(row.definition);
}

/** One response's answers, with the questions as they were when it was sent. */
export async function formResponse(
  tx: Transaction<unknown>,
  responseId: string,
): Promise<{ readonly definition: FormDefinition; readonly answers: Answers } | null> {
  if (!(await formsOn(tx))) return null;
  const row = await db(tx)
    .selectFrom('forms.response as r')
    .innerJoin('forms.form_version as v', 'v.id', 'r.form_version_id')
    .select(['r.answers', 'v.definition'])
    .where('r.id', '=', responseId)
    .where('r.status', '=', 'submitted')
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        definition: formDefinitionSchema.parse(row.definition),
        answers: row.answers as Answers,
      };
}

export const formInvitations: FormInvitations = {
  async options(tx) {
    if (!(await formsOn(tx))) return [];
    const rows = await askable(tx).orderBy('f.title').orderBy('f.id').limit(500).execute();
    return rows.map((row) => ({ id: row.id, name: row.title }));
  },

  async takes(tx, formId) {
    if (!(await formsOn(tx))) return false;
    return (await askable(tx).where('f.id', '=', formId).executeTakeFirst()) !== undefined;
  },

  async title(tx, formId) {
    if (!(await formsOn(tx))) return null;
    const row = await db(tx)
      .selectFrom('forms.form')
      .select('title')
      .where('id', '=', formId)
      .executeTakeFirst();
    return row?.title ?? null;
  },

  async answered(tx, formId, personIds) {
    const found = new Set<string>();
    if (personIds.length === 0 || !(await formsOn(tx))) return found;
    for (let start = 0; start < personIds.length; start += BATCH) {
      const rows = await db(tx)
        .selectFrom('forms.response')
        .select('respondent_person_id')
        .distinct()
        .where('form_id', '=', formId)
        .where('status', '=', 'submitted')
        .where('respondent_person_id', 'in', personIds.slice(start, start + BATCH))
        .execute();
      for (const row of rows) {
        if (row.respondent_person_id !== null) found.add(row.respondent_person_id);
      }
    }
    return found;
  },
};
