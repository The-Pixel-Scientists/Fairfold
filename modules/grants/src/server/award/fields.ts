// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submission's values for the funder's own fields (issue 180), matched
// with their contracts in apps/api/src/modules.ts. Definitions are the
// tenant's (app.tenant.custom_fields); values sit on grants.application.custom.
// A read answers the fields defined for applications and grants now; a
// change keeps every value it does not name, so a field taken away and put
// back finds its values again.

import {
  CustomValueError,
  fieldsFor,
  mergeCustomValues,
  readCustomFields,
  shownCustomValues,
  type CustomFieldValues,
  type CustomValues,
} from '@pixel-scientists/domain/platform';

import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { MessageDependencies } from '../messages/context.ts';
import type { Tx } from '../programme/tables.ts';

type FieldTables = {
  'app.tenant': { id: string; custom_fields: unknown };
  'grants.application': {
    id: string;
    status: string;
    custom: { __select__: unknown; __insert__: never; __update__: string };
  };
};

const fieldsDb = (tx: Tx) => tx.$extendTables<FieldTables>();

type Submission = { params: { submissionId: string } };

/** The database keeps a withdrawn application exactly as it was. */
const WITHDRAWN = "This application was withdrawn, so its fields can't change.";

/** The tenant's own fields: the session's tenant is the one row the transaction sees. */
export async function tenantFields(tx: Tx) {
  const row = await fieldsDb(tx)
    .selectFrom('app.tenant')
    .select('custom_fields')
    .executeTakeFirst();
  return readCustomFields(row?.custom_fields);
}

export function submissionFieldHandlers(deps: Pick<MessageDependencies, 'notFound' | 'refuse'>) {
  async function stored(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    const row = await fieldsDb(tx)
      .selectFrom('grants.application')
      .select(['custom', 'status'])
      .where('id', '=', application.id)
      .executeTakeFirstOrThrow();
    return { id: application.id, custom: row.custom, withdrawn: row.status === 'withdrawn' };
  }

  async function view(tx: Tx, custom: unknown): Promise<CustomFieldValues> {
    const all = await tenantFields(tx);
    return { fields: fieldsFor(all, 'grant'), values: shownCustomValues(all, 'grant', custom) };
  }

  async function getSubmissionFields({ tx, input }: NoteArgs<Submission>) {
    return view(tx, (await stored(tx, input.params.submissionId)).custom);
  }

  async function updateSubmissionFields({
    tx,
    context,
    input,
  }: NoteArgs<Submission & { body: { values: CustomValues } }>): Promise<CustomFieldValues> {
    const application = await stored(tx, input.params.submissionId, true);
    if (application.withdrawn) throw deps.refuse(409, WITHDRAWN);
    let next: CustomValues;
    try {
      next = mergeCustomValues(
        await tenantFields(tx),
        'grant',
        application.custom,
        input.body.values,
      );
    } catch (error) {
      if (error instanceof CustomValueError) throw deps.refuse(400, error.message);
      throw error;
    }
    if (JSON.stringify(next) !== JSON.stringify(application.custom ?? {})) {
      await fieldsDb(tx)
        .updateTable('grants.application')
        .set({ custom: JSON.stringify(next) })
        .where('id', '=', application.id)
        .execute();
      await context.audit.record({
        action: 'grants.application.fields_changed',
        entityId: application.id,
        changes: { 'grants.application.custom': {} },
      });
    }
    return view(tx, next);
  }

  return { getSubmissionFields, updateSubmissionFields };
}
