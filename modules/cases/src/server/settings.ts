// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation sets Case Management up (ADR 0081): its lists, its
// services and the assessments it designs. Every change appends a
// configuration version (architecture rule 10) and is audited in the same
// transaction. Nothing here reads a case.

import {
  definitionProblems,
  fieldsOf,
  formDefinitionSchema,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';

import {
  caseListNames,
  caseRefusals,
  defaultCaseLists,
  noFormFields,
  type AssessmentDesign,
  type AssessmentDraftInput,
  type AssessmentForm,
  type AssessmentFormInput,
  type CaseListName,
  type CaseLists,
  type CaseService,
  type CaseSettings,
  type CaseSettingsInput,
  type FormFields,
  type OpensTo,
  type ServiceInput,
  type SetUpChoices,
} from '../contracts/index.ts';
import {
  casesDb,
  changesOf,
  isoOrNull,
  isTaken,
  tenantId,
  type Args,
  type CaseContext,
  type CaseDependencies,
  type Tx,
} from './context.ts';

/** The organisation's lists, with the shipped ones for any it has not changed. */
export async function readLists(tx: Tx): Promise<CaseSettings & { readonly id: string | null }> {
  const row = await casesDb(tx)
    .selectFrom('cases.setting')
    .select(['id', 'lists', 'updated_at'])
    .executeTakeFirst();
  return {
    id: row?.id ?? null,
    lists: { ...defaultCaseLists, ...(row?.lists as Partial<CaseLists> | undefined) },
    updatedAt: isoOrNull(row?.updated_at ?? null),
  };
}

/** Whether a code is on a list and still offered, or is what the record already holds. */
export const offered = (
  lists: CaseLists,
  list: CaseListName,
  code: string,
  already?: string | null,
): boolean => code === already || lists[list].some((item) => item.code === code && item.inUse);

export interface ServiceRow {
  readonly id: string;
  readonly name: string;
  readonly opens_to: string;
  readonly intake_team_id: string | null;
  readonly wait_days: number;
  readonly contact_days: number;
  readonly review_days: number;
  readonly framework_id: string | null;
  readonly form_id: string | null;
  readonly archived_at: Date | null;
}

export async function readService(tx: Tx, id: string): Promise<ServiceRow | undefined> {
  return casesDb(tx)
    .selectFrom('cases.service')
    .select([
      'id',
      'name',
      'opens_to',
      'intake_team_id',
      'wait_days',
      'contact_days',
      'review_days',
      'framework_id',
      'form_id',
      'archived_at',
    ])
    .where('id', '=', id)
    .executeTakeFirst();
}

export const fieldsIn = (stored: unknown): FormFields => ({
  ...noFormFields,
  ...(stored as Partial<FormFields>),
});

/** A list as one line of the audit log: "priorities: High, Low (not in use)". */
const listWords = (name: CaseListName, items: CaseLists[CaseListName]): string =>
  `${name}: ${items.map((item) => (item.inUse ? item.label : `${item.label} (not in use)`)).join(', ')}`;

export function settingsHandlers<Context extends CaseContext>(deps: CaseDependencies<Context>) {
  const { notFound, refuse } = deps;

  async function getCaseLists({ tx }: Args<Context, unknown>): Promise<CaseSettings> {
    const { lists, updatedAt } = await readLists(tx);
    return { lists, updatedAt };
  }

  async function setCaseSettings({
    tx,
    context,
    input,
  }: Args<Context, { body: CaseSettingsInput }>): Promise<CaseSettings> {
    const before = await readLists(tx);
    const { lists } = input.body;
    // A code stays with every case that used it, and the totals read by it.
    for (const name of caseListNames) {
      const now = new Set(lists[name].map(({ code }) => code));
      if (!before.lists[name].every(({ code }) => now.has(code))) {
        throw refuse(409, caseRefusals.keepItems);
      }
    }
    const changed = caseListNames.filter(
      (name) => JSON.stringify(before.lists[name]) !== JSON.stringify(lists[name]),
    );
    if (changed.length === 0) return { lists: before.lists, updatedAt: before.updatedAt };
    const db = casesDb(tx);
    const values = { lists: JSON.stringify(lists), updated_by: context.membership.id };
    const { id } =
      before.id === null
        ? await db
            .insertInto('cases.setting')
            .values((eb) => ({ tenant_id: tenantId(eb), ...values }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable('cases.setting')
            .set(values)
            .where('id', '=', before.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    await deps.recordConfig(
      tx,
      context.membership.id,
      'cases.setting',
      id,
      changed.map((path) => ({ path, from: before.lists[path], to: lists[path] })),
    );
    await context.audit.record({
      action: 'cases.setting.updated',
      entityId: id,
      changes: {
        'cases.setting.lists': {
          before: changed.map((name) => listWords(name, before.lists[name])),
          after: changed.map((name) => listWords(name, lists[name])),
        },
      },
    });
    return getCaseLists({ tx, context, input: {} });
  }

  // --------------------------------------------------------------- services

  async function services(tx: Tx, id?: string): Promise<CaseService[]> {
    let query = casesDb(tx).selectFrom('cases.service').selectAll();
    if (id !== undefined) query = query.where('id', '=', id);
    const rows = await query
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .execute();
    const [teams, frameworks, forms] = await Promise.all([
      deps.teams(tx),
      deps.frameworks(tx),
      deps.forms(tx),
    ]);
    const named = (list: readonly { id: string; name: string }[], of: string | null) =>
      of === null ? null : { id: of, name: list.find((one) => one.id === of)?.name ?? null };
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      opensTo: row.opens_to as OpensTo,
      intakeTeam: named(teams, row.intake_team_id),
      intakeCount:
        teams.find((team) => team.id === row.intake_team_id && team.inUse)?.members.length ?? 0,
      waitDays: row.wait_days,
      contactDays: row.contact_days,
      reviewDays: row.review_days,
      keepMonths: row.keep_months,
      reminderDays: row.reminder_days,
      framework: named(frameworks, row.framework_id),
      form: named(forms, row.form_id),
      formFields: fieldsIn(row.form_fields),
      inUse: row.archived_at === null,
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  async function oneService(tx: Tx, id: string): Promise<CaseService> {
    const [service] = await services(tx, id);
    if (service === undefined) throw notFound();
    return service;
  }

  /** The columns a service is saved as, with everything it names checked. */
  async function serviceValues(tx: Tx, body: ServiceInput, before?: CaseService) {
    if (body.intakeTeamId !== null) {
      const team = (await deps.teams(tx)).find(({ id }) => id === body.intakeTeamId);
      if (team === undefined || (!team.inUse && team.id !== before?.intakeTeam?.id)) {
        throw refuse(409, caseRefusals.teamNeeded);
      }
    }
    if (body.frameworkId !== null && body.frameworkId !== before?.framework?.id) {
      const known = await deps.frameworks(tx);
      if (!known.some(({ id, inUse }) => inUse && id === body.frameworkId)) {
        throw refuse(409, caseRefusals.frameworkGone);
      }
    }
    if (body.formId === null) {
      if (Object.values(body.formFields).some((question) => question !== null)) {
        throw refuse(400, caseRefusals.questionGone);
      }
    } else {
      const form = (await deps.forms(tx)).find(({ id }) => id === body.formId);
      const same =
        body.formId === before?.form?.id &&
        JSON.stringify(body.formFields) === JSON.stringify(before.formFields);
      if (!same) {
        if (form === undefined) throw refuse(409, caseRefusals.formGone);
        const questions = new Set(form.questions.map(({ id }) => id));
        if (!Object.values(body.formFields).every((id) => id === null || questions.has(id))) {
          throw refuse(409, caseRefusals.questionGone);
        }
      }
    }
    return {
      name: body.name,
      description: body.description,
      opens_to: body.opensTo,
      intake_team_id: body.intakeTeamId,
      wait_days: body.waitDays,
      contact_days: body.contactDays,
      review_days: body.reviewDays,
      keep_months: body.keepMonths,
      reminder_days: body.reminderDays,
      framework_id: body.frameworkId,
      form_id: body.formId,
      form_fields: JSON.stringify(body.formFields),
    };
  }

  /** What a configuration version holds: the service as it was put in. */
  const asInput = (service: CaseService): ServiceInput => ({
    name: service.name,
    description: service.description,
    opensTo: service.opensTo,
    intakeTeamId: service.intakeTeam?.id ?? null,
    waitDays: service.waitDays,
    contactDays: service.contactDays,
    reviewDays: service.reviewDays,
    keepMonths: service.keepMonths,
    reminderDays: service.reminderDays,
    frameworkId: service.framework?.id ?? null,
    formId: service.form?.id ?? null,
    formFields: service.formFields,
    inUse: service.inUse,
  });

  const configChanges = (before: ServiceInput | null, after: ServiceInput) =>
    (Object.keys(after) as (keyof ServiceInput)[])
      .filter((path) => JSON.stringify(before?.[path]) !== JSON.stringify(after[path]))
      .map((path) => ({ path, from: before?.[path] ?? null, to: after[path] }));

  async function listCaseServices({ tx }: Args<Context, unknown>) {
    return { services: await services(tx) };
  }

  async function createCaseService({
    tx,
    context,
    input,
  }: Args<Context, { body: ServiceInput }>): Promise<CaseService> {
    const by = context.membership.id;
    const values = await serviceValues(tx, input.body);
    const { id } = await casesDb(tx)
      .insertInto('cases.service')
      .values((eb) => ({ tenant_id: tenantId(eb), ...values, created_by: by, updated_by: by }))
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        throw isTaken(error) ? refuse(409, caseRefusals.nameTaken) : error;
      });
    if (!input.body.inUse) await putAway(tx, id, by, false);
    const service = await oneService(tx, id);
    await deps.recordConfig(tx, by, 'cases.service', id, configChanges(null, asInput(service)));
    await context.audit.record({
      action: 'cases.service.created',
      entityId: id,
      changes: changesOf('cases.service', {}, { ...values, form_fields: undefined }),
    });
    return service;
  }

  const putAway = (tx: Tx, id: string, by: string, inUse: boolean) =>
    casesDb(tx)
      .updateTable('cases.service')
      .set((eb) => ({ archived_at: inUse ? null : eb.fn<Date>('now', []), updated_by: by }))
      .where('id', '=', id)
      .execute();

  async function updateCaseService({
    tx,
    context,
    input,
  }: Args<Context, { params: { serviceId: string }; body: ServiceInput }>): Promise<CaseService> {
    const id = input.params.serviceId;
    const by = context.membership.id;
    const locked = await casesDb(tx)
      .selectFrom('cases.service')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
    if (locked === undefined) throw notFound();
    const before = await oneService(tx, id);
    const changes = configChanges(asInput(before), input.body);
    if (changes.length === 0) return before;
    const values = await serviceValues(tx, input.body, before);
    await casesDb(tx)
      .updateTable('cases.service')
      .set((eb) => ({
        ...values,
        archived_at: input.body.inUse
          ? null
          : eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])),
        updated_by: by,
      }))
      .where('id', '=', id)
      .execute()
      .catch((error: unknown) => {
        throw isTaken(error) ? refuse(409, caseRefusals.nameTaken) : error;
      });
    await deps.recordConfig(tx, by, 'cases.service', id, changes);
    await context.audit.record({
      action: 'cases.service.updated',
      entityId: id,
      changes: changesOf(
        'cases.service',
        { ...locked, form_fields: JSON.stringify(before.formFields) },
        values,
      ),
    });
    return oneService(tx, id);
  }

  async function getCaseSetUpChoices({ tx }: Args<Context, unknown>): Promise<SetUpChoices> {
    const [teams, frameworks, forms] = await Promise.all([
      deps.teams(tx),
      deps.frameworks(tx),
      deps.forms(tx),
    ]);
    return {
      teams: teams
        .filter(({ inUse }) => inUse)
        .map(({ id, name, members }) => ({ id, name, count: members.length })),
      frameworks: frameworks.filter(({ inUse }) => inUse).map(({ id, name }) => ({ id, name })),
      forms: forms.map(({ id, name, questions }) => ({
        id,
        name,
        questions: questions.map((question) => ({ ...question })),
      })),
    };
  }

  // ------------------------------------------------------------ assessments

  async function forms(tx: Tx, id?: string): Promise<AssessmentForm[]> {
    let query = casesDb(tx)
      .selectFrom('cases.assessment_form as f')
      .select((eb) => [
        'f.id',
        'f.name',
        'f.purpose',
        'f.archived_at',
        'f.updated_at',
        eb
          .selectFrom('cases.assessment_version as v')
          .whereRef('v.form_id', '=', 'f.id')
          .where('v.published_at', 'is not', null)
          .select((v) => v.fn.max('v.version').as('version'))
          .as('version'),
        eb
          .selectFrom('cases.assessment_version as v')
          .whereRef('v.form_id', '=', 'f.id')
          .select((v) => v.fn.max('v.published_at').as('at'))
          .as('published_at'),
        eb
          .exists(
            eb
              .selectFrom('cases.assessment_version as v')
              .select('v.id')
              .whereRef('v.form_id', '=', 'f.id')
              .where('v.published_at', 'is', null),
          )
          .as('has_draft'),
      ]);
    if (id !== undefined) query = query.where('f.id', '=', id);
    const rows = await query
      .orderBy((eb) => eb.fn('lower', ['f.name']))
      .orderBy('f.id')
      .execute();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      purpose: row.purpose,
      inUse: row.archived_at === null,
      version: row.version,
      publishedAt: isoOrNull(row.published_at),
      hasDraft: Boolean(row.has_draft),
      updatedAt: row.updated_at.toISOString(),
    }));
  }

  /** The latest version, which is the draft where there is one. */
  const latest = (tx: Tx, formId: string) =>
    casesDb(tx)
      .selectFrom('cases.assessment_version')
      .select(['id', 'version', 'definition', 'published_at', 'updated_at'])
      .where('form_id', '=', formId)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow();

  async function design(tx: Tx, id: string): Promise<AssessmentDesign> {
    const [form] = await forms(tx, id);
    if (form === undefined) throw notFound();
    const last = await latest(tx, id);
    return {
      ...form,
      definition: last.definition as FormDefinition,
      definitionUpdatedAt: last.updated_at.toISOString(),
    };
  }

  const listAssessmentForms = async ({ tx }: Args<Context, unknown>) => ({
    forms: await forms(tx),
  });

  const getAssessmentForm = ({
    tx,
    input,
  }: Pick<Args<Context, { params: { formId: string } }>, 'tx' | 'input'>) =>
    design(tx, input.params.formId);

  async function createAssessmentForm({
    tx,
    context,
    input,
  }: Args<Context, { body: AssessmentFormInput }>): Promise<AssessmentDesign> {
    const by = context.membership.id;
    const db = casesDb(tx);
    const { id } = await db
      .insertInto('cases.assessment_form')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        name: input.body.name,
        purpose: input.body.purpose,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        throw isTaken(error) ? refuse(409, caseRefusals.nameTaken) : error;
      });
    // The editor starts from one section and one question, as every other form does.
    const definition = formDefinitionSchema.parse({
      sections: [
        {
          id: 's_start',
          title: input.body.name,
          fields: [{ id: 'f_summary', type: 'long_text', label: 'What did you find?' }],
        },
      ],
    });
    await db
      .insertInto('cases.assessment_version')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        form_id: id,
        version: 1,
        definition: JSON.stringify(definition),
        updated_by: by,
      }))
      .execute();
    await context.audit.record({
      action: 'cases.assessment_form.created',
      entityId: id,
      changes: { 'cases.assessment_form.name': { after: input.body.name } },
    });
    return design(tx, id);
  }

  async function updateAssessmentForm({
    tx,
    context,
    input,
  }: Args<
    Context,
    { params: { formId: string }; body: AssessmentFormInput }
  >): Promise<AssessmentForm> {
    const id = input.params.formId;
    const [before] = await forms(tx, id);
    if (before === undefined) throw notFound();
    const { name, purpose, inUse } = input.body;
    await casesDb(tx)
      .updateTable('cases.assessment_form')
      .set((eb) => ({
        name,
        purpose,
        archived_at: inUse ? null : eb.fn.coalesce('archived_at', eb.fn<Date>('now', [])),
        updated_by: context.membership.id,
      }))
      .where('id', '=', id)
      .execute()
      .catch((error: unknown) => {
        throw isTaken(error) ? refuse(409, caseRefusals.nameTaken) : error;
      });
    await context.audit.record({
      action: 'cases.assessment_form.updated',
      entityId: id,
      changes: {
        ...changesOf('cases.assessment_form', { ...before }, { name, purpose }),
        ...(inUse === before.inUse ? {} : { 'cases.assessment_form.archived_at': {} }),
      },
    });
    const [after] = await forms(tx, id);
    if (after === undefined) throw notFound();
    return after;
  }

  async function saveAssessmentDraft({
    tx,
    context,
    input,
  }: Args<
    Context,
    { params: { formId: string }; body: AssessmentDraftInput }
  >): Promise<AssessmentDesign> {
    const id = input.params.formId;
    const { definition } = input.body;
    if ((await forms(tx, id)).length === 0) throw notFound();
    // A file belongs with the case's documents, where it is scanned, listed and erased.
    if (fieldsOf(definition).some(({ type }) => type === 'file')) {
      throw refuse(400, caseRefusals.noFiles);
    }
    const db = casesDb(tx);
    const last = await latest(tx, id);
    const values = {
      definition: JSON.stringify(definition),
      updated_by: context.membership.id,
    };
    if (last.published_at === null) {
      const same = await db
        .selectFrom('cases.assessment_version')
        .select('id')
        .where('id', '=', last.id)
        .where((eb) => eb('definition', '=', eb.cast(eb.val(values.definition), 'jsonb')))
        .executeTakeFirst();
      await db
        .updateTable('cases.assessment_version')
        .set(values)
        .where('id', '=', last.id)
        .execute();
      // A published version stays as it was. A draft is written over, so what it said goes here.
      if (same === undefined) {
        await deps.recordConfig(tx, context.membership.id, 'cases.assessment_form', id, [
          { path: 'definition', from: last.definition, to: definition },
        ]);
      }
    } else {
      await db
        .insertInto('cases.assessment_version')
        .values((eb) => ({
          tenant_id: tenantId(eb),
          form_id: id,
          version: last.version + 1,
          ...values,
        }))
        .execute()
        .catch((error: unknown) => {
          throw isTaken(error) ? refuse(409, caseRefusals.changed) : error;
        });
    }
    await context.audit.record({
      action: 'cases.assessment_form.updated',
      entityId: id,
      changes: { 'cases.assessment_version.definition': {} },
    });
    return design(tx, id);
  }

  async function publishAssessmentForm({
    tx,
    context,
    input,
  }: Args<Context, { params: { formId: string } }>): Promise<AssessmentDesign> {
    const id = input.params.formId;
    if ((await forms(tx, id)).length === 0) throw notFound();
    const draft = await latest(tx, id);
    if (
      draft.published_at !== null ||
      definitionProblems(draft.definition as FormDefinition).length > 0
    ) {
      throw refuse(409, caseRefusals.noDraft);
    }
    await casesDb(tx)
      .updateTable('cases.assessment_version')
      .set((eb) => ({
        published_at: eb.fn<Date>('now', []),
        updated_by: context.membership.id,
      }))
      .where('id', '=', draft.id)
      .execute();
    await context.audit.record({
      action: 'cases.assessment_form.published',
      entityId: id,
      changes: { 'cases.assessment_version.version': { after: draft.version } },
    });
    return design(tx, id);
  }

  return {
    getCaseLists,
    listFigureLists: getCaseLists,
    getCaseSettings: getCaseLists,
    setCaseSettings,
    listCaseServices,
    createCaseService,
    updateCaseService,
    replayService: ({ tx, id }: { tx: Tx; id: string }) => oneService(tx, id),
    getCaseSetUpChoices,
    listAssessmentForms,
    getAssessmentForm,
    createAssessmentForm,
    updateAssessmentForm,
    saveAssessmentDraft,
    publishAssessmentForm,
    replayAssessmentForm: ({ tx, id }: { tx: Tx; id: string }) => design(tx, id),
  };
}
