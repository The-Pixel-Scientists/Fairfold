// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A submission's values for the funder's own fields (issue 180), matched
// with their contracts in apps/api/src/modules.ts. Definitions are the
// tenant's (app.tenant.custom_fields); values sit on grants.application.custom.
// A read answers the fields defined for applications and grants now; a
// change keeps every value it does not name, so a field taken away and put
// back finds its values again.

import { figureGroups } from '@pixel-scientists/db';
import {
  currencyOf,
  CustomValueError,
  customValueWords,
  fieldsFor,
  mergeCustomValues,
  readCustomFields,
  readCustomValues,
  shownCustomValues,
  type CustomFieldValues,
  type CustomValues,
} from '@pixel-scientists/domain/platform';

import { savedValues, type Answers, type FormDefinition } from '@pixel-scientists/domain/forms';
import { saveAnsweredFields } from '@pixel-scientists/party/server';

import type { ActingContext } from '../applications/context.ts';
import { fieldsChanged } from '../last-change.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { earlierWords } from '../changed-lines.ts';
import type { Tx } from '../programme/tables.ts';

type FieldTables = {
  'app.tenant': { id: string; custom_fields: unknown; base_currency: string };
  'grants.application': {
    id: string;
    status: string;
    organisation_id: string | null;
    custom: { __select__: unknown; __insert__: never; __update__: string };
  };
  'grants.programme': {
    id: string;
    custom: { __select__: unknown; __insert__: never; __update__: string };
    updated_at: Date;
  };
};

const fieldsDb = (tx: Tx) => tx.$extendTables<FieldTables>();

type Submission = { params: { submissionId: string } };
type Programme = { params: { programmeId: string } };
type ProgrammeView = Pick<CustomFieldValues, 'fields' | 'currency'> & { readonly stored: unknown };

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

/** The funder's base currency, which its money fields are in (#238). */
export async function baseCurrency(tx: Tx) {
  const row = await fieldsDb(tx)
    .selectFrom('app.tenant')
    .select('base_currency')
    .executeTakeFirst();
  return currencyOf(row?.base_currency ?? 'GBP');
}

/**
 * What the fields that change said, each on its own line, for the
 * application's own history alone (ADR 0141): the values are one column,
 * and the change writes over it.
 */
export async function earlierGrantFields(tx: Tx, stored: unknown, next: CustomValues) {
  const before = readCustomValues(stored);
  const currency = await baseCurrency(tx);
  const said = fieldsFor(await tenantFields(tx), 'grant').flatMap((field) => {
    const was = customValueWords(field, before[field.key], currency);
    return was === '' || was === customValueWords(field, next[field.key], currency)
      ? []
      : [`${field.label}: ${was}`];
  });
  return { 'grants.application.custom': said.join('\n') };
}

export function submissionFieldHandlers(deps: Pick<MessageDependencies, 'notFound' | 'refuse'>) {
  async function stored(tx: Tx, submissionId: string, lock = false) {
    const application = await submittedApplication(tx, submissionId, { lock });
    if (application === undefined) throw deps.notFound();
    const row = await fieldsDb(tx)
      .selectFrom('grants.application')
      .select(['custom', 'status', 'organisation_id'])
      .where('id', '=', application.id)
      .executeTakeFirstOrThrow();
    return {
      id: application.id,
      organisationId: row.organisation_id,
      custom: row.custom,
      withdrawn: row.status === 'withdrawn',
    };
  }

  /** The figures its page shows are its own, then its organisation's (ADR 0130). */
  async function view(
    tx: Tx,
    application: { readonly id: string; readonly organisationId: string | null },
    custom: unknown,
  ): Promise<CustomFieldValues> {
    const all = await tenantFields(tx);
    const { id, organisationId } = application;
    return {
      fields: fieldsFor(all, 'grant'),
      values: shownCustomValues(all, 'grant', custom),
      currency: await baseCurrency(tx),
      figures: [
        ...(await figureGroups(tx, 'grant', id)),
        ...(organisationId === null ? [] : await figureGroups(tx, 'organisation', organisationId)),
      ],
      updatedAt: (await fieldsChanged(tx, id))?.toISOString(),
    };
  }

  async function getSubmissionFields({ tx, input }: NoteArgs<Submission>) {
    const application = await stored(tx, input.params.submissionId);
    return view(tx, application, application.custom);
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
        earlier: await earlierGrantFields(tx, application.custom, next),
      });
    }
    return view(tx, application, next);
  }

  async function programmeView(tx: Tx, programmeId: string, lock = false) {
    const query = fieldsDb(tx)
      .selectFrom('grants.programme')
      .select(['custom', 'updated_at'])
      .where('id', '=', programmeId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const all = await tenantFields(tx);
    return {
      stored: row.custom,
      fields: fieldsFor(all, 'programme'),
      values: shownCustomValues(all, 'programme', row.custom),
      currency: await baseCurrency(tx),
      figures: [],
      updatedAt: row.updated_at.toISOString(),
    };
  }

  /** What each field that changes said, as the values are one column that is written over. */
  function said({ fields, stored, currency }: ProgrammeView, next: CustomValues): string {
    const before = readCustomValues(stored);
    return fields
      .flatMap((field) => {
        const was = customValueWords(field, before[field.key], currency);
        return was === customValueWords(field, next[field.key], currency)
          ? []
          : [`${field.label}: ${was === '' ? 'Not recorded' : was}`];
      })
      .join('\n');
  }

  async function getProgrammeFields({
    tx,
    input,
  }: NoteArgs<Programme>): Promise<CustomFieldValues> {
    const current = await programmeView(tx, input.params.programmeId);
    const { fields, values, currency, figures, updatedAt } = current;
    return { fields, values, currency, figures, updatedAt };
  }

  async function updateProgrammeFields({
    tx,
    context,
    input,
  }: NoteArgs<Programme & { body: { values: CustomValues } }>): Promise<CustomFieldValues> {
    const { programmeId } = input.params;
    const current = await programmeView(tx, programmeId, true);
    let next: CustomValues;
    try {
      next = mergeCustomValues(current.fields, 'programme', current.stored, input.body.values);
    } catch (error) {
      if (error instanceof CustomValueError) throw deps.refuse(400, error.message);
      throw error;
    }
    if (JSON.stringify(next) !== JSON.stringify(current.stored ?? {})) {
      await fieldsDb(tx)
        .updateTable('grants.programme')
        .set({ custom: JSON.stringify(next) })
        .where('id', '=', programmeId)
        .execute();
      await context.audit.record({
        action: 'grants.programme.updated',
        entityId: programmeId,
        earlier: { 'grants.programme.custom': earlierWords(said(current, next)) },
      });
    }
    const saved = await programmeView(tx, programmeId);
    const { fields, values, currency, figures, updatedAt } = saved;
    return { fields, values, currency, figures, updatedAt };
  }

  async function getFormFieldLibrary({ tx }: NoteArgs<object>) {
    return { fields: await tenantFields(tx) };
  }

  return {
    getSubmissionFields,
    updateSubmissionFields,
    getProgrammeFields,
    updateProgrammeFields,
    getFormFieldLibrary,
  };
}

/** What saving a sent form's answers needs of the request. */
type SavingContext = Pick<ActingContext, 'audit'>;

/**
 * Saves the answers of a sent application or report form that are the
 * funder's own fields (forms/saves.ts) to the records they belong to: the
 * application or grant itself, the applicant organisation and, for an
 * application, the person who applied. Called in the transaction that sends
 * the form, so the record changes with it.
 */
export async function saveFormAnswers(
  tx: Tx,
  context: SavingContext,
  sent: {
    readonly definition: FormDefinition;
    readonly answers: Answers;
    readonly applicationId: string;
    /** The applicant organisation; read from the application when left out. */
    readonly organisationId?: string | null;
    readonly personId: string | null;
  },
): Promise<void> {
  const fields = await tenantFields(tx);
  if (fields.length === 0) return;
  const saved = savedValues(sent.definition, sent.answers, fields, await baseCurrency(tx));
  const organisationId =
    sent.organisationId !== undefined
      ? sent.organisationId
      : ((
          await fieldsDb(tx)
            .selectFrom('grants.application')
            .select('organisation_id')
            .where('id', '=', sent.applicationId)
            .executeTakeFirst()
        )?.organisation_id ?? null);
  if (Object.keys(saved.grant).length > 0) {
    const row = await fieldsDb(tx)
      .selectFrom('grants.application')
      .select('custom')
      .where('id', '=', sent.applicationId)
      .forUpdate()
      .executeTakeFirstOrThrow();
    const next = mergeCustomValues(fields, 'grant', row.custom, saved.grant);
    if (JSON.stringify(next) !== JSON.stringify(row.custom ?? {})) {
      await fieldsDb(tx)
        .updateTable('grants.application')
        .set({ custom: JSON.stringify(next) })
        .where('id', '=', sent.applicationId)
        .execute();
      await context.audit.record({
        action: 'grants.application.fields_changed',
        entityId: sent.applicationId,
        earlier: await earlierGrantFields(tx, row.custom, next),
      });
    }
  }
  if (organisationId !== null) {
    await saveAnsweredFields(
      { tx, audit: context.audit },
      'organisation',
      organisationId,
      saved.organisation,
    );
  }
  if (sent.personId !== null) {
    await saveAnsweredFields({ tx, audit: context.audit }, 'person', sent.personId, saved.person);
  }
}
