// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What engage's events read from the forms module: the funder's
// registration forms, and who sent one. Each read runs in the request's
// transaction, so row-level security keeps it in the caller's tenant, and
// none returns an answer: only ids, titles and a count. A response made
// without signing in names no one, so it is only counted.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/forms';

type Tx = Transaction<unknown>;

const formsDb = (tx: Tx) => tx.$extendTables<Pick<DB, 'forms.form' | 'forms.response'>>();

/** The most registration forms an event can choose from. */
const FORMS_LISTED = 500;

/** The funder's registration forms by title, archived ones too, so a linked one still shows. */
export async function registrationForms(
  tx: Tx,
): Promise<{ id: string; title: string; archived: boolean }[]> {
  const rows = await formsDb(tx)
    .selectFrom('forms.form')
    .select(['id', 'title', 'archived_at'])
    .where('kind', '=', 'registration')
    .orderBy((eb) => eb.fn('lower', ['title']))
    .orderBy('id')
    .limit(FORMS_LISTED)
    .execute();
  return rows.map(({ id, title, archived_at }) => ({ id, title, archived: archived_at !== null }));
}

/** Everyone with a place who signed in and submitted the form, each once, and how many submitted without signing in. */
export async function registrants(
  tx: Tx,
  formId: string,
): Promise<{ people: string[]; anonymous: number }> {
  const signedIn = await formsDb(tx)
    .selectFrom('forms.response')
    .select('respondent_person_id')
    .distinct()
    .where('form_id', '=', formId)
    .where('status', '=', 'submitted')
    .where('spam_reason', 'is', null)
    .where('place', '=', 'held')
    .where('respondent_person_id', 'is not', null)
    .execute();
  const { n } = await formsDb(tx)
    .selectFrom('forms.response')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('form_id', '=', formId)
    .where('status', '=', 'submitted')
    .where('spam_reason', 'is', null)
    .where('place', '=', 'held')
    .where('respondent_person_id', 'is', null)
    .executeTakeFirstOrThrow();
  return {
    people: signedIn.flatMap(({ respondent_person_id }) =>
      respondent_person_id === null ? [] : [respondent_person_id],
    ),
    anonymous: Number(n),
  };
}
