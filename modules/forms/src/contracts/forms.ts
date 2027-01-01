// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Building and publishing forms (ADR 0004, ADR 0036), for staff in the
// console. The draft, preview and publish routes take the same shapes as
// grants' form versions, so the shared builder talks to both the same way.
//
// - `forms.forms.manage` lists, creates (`forms.form.created`), reads and
//   changes forms (`forms.form.updated`), and reads and saves the draft
//   (`forms.form_draft.saved`). Settings are configuration (rule 10): each
//   change writes `config_version` as `forms.form`, with config.ts's diff.
//   So do closing a form now (`forms.form.closed`), putting it away
//   (`forms.form.archived`) and bringing it back (`forms.form.restored`). An
//   archived form takes no change until it is back.
// - `forms.retention.manage` lists the forms with how long each keeps its
//   responses, and, with step-up, changes how long responses are
//   kept (`forms.form.retention_changed`). A new form keeps them for
//   DEFAULT_RETENTION_MONTHS; one anyone can answer, for at most
//   ANONYMOUS_RETENTION_MONTHS (ADR 0027), which the server checks on both
//   routes against the stored values.
// - `forms.forms.publish` publishes the draft as an immutable version with a
//   number the server sets (`forms.form_version.published`), recording the
//   form's respondents setting on it. The server refuses the publication
//   with publishProblems(), by field id only, against every earlier version.
//   No route changes or removes a published version.

import { defineRoute } from '@pixel-scientists/domain/api';
import {
  changedFieldTypes,
  fieldIdSchema,
  formDefinitionSchema,
  loweredClassifications,
  questionsOf,
  type FormDefinition,
} from '@pixel-scientists/domain/forms';
import { catalogueParams, type FieldProblem } from '@pixel-scientists/domain/platform';
import {
  auditEventPageSchema,
  recordHistoryQuerySchema,
} from '@pixel-scientists/domain/platform/audit-log';
import { z } from 'zod';

import { formsMessages as m, says } from './messages.ts';
import {
  choice,
  classified,
  cursorSchema,
  formStatuses,
  formViews,
  HIDDEN,
  HIDDEN_IN_TEXT,
  MAX_RESPONSE_LIMIT,
  idSchema,
  line,
  paragraphs,
  respondentOptions,
  formKinds,
  timestampSchema,
  type Respondents,
} from './schemas.ts';

export const RETENTION_MONTHS = { min: 1, max: 120 } as const;
export const DEFAULT_RETENTION_MONTHS = 12;
/** The cap for a form with no known subject, which anonymous responses are (ADR 0027, ADR 0036). */
export const ANONYMOUS_RETENTION_MONTHS = 12;

/** The largest definition: 256 KB, as the UTF-8 bytes of its compact JSON once parsed. */
export const FORM_DEFINITION_MAX_BYTES = 256 * 1024;

const settingsShape = {
  title: line(200, m.title),
  description: paragraphs(2000),
  respondents: choice(respondentOptions, m.respondents),
  /** What the form is for. Left out, a form is `other`. */
  kind: choice(formKinds, m.kind).default('other'),
  opensAt: timestampSchema.nullable(),
  closesAt: timestampSchema.nullable(),
  confirmationMessage: paragraphs(2000),
  /** Places: once this many responses are in, spam aside, the form takes no more. Null for no limit. */
  responseLimit: z.int().min(1).max(MAX_RESPONSE_LIMIT).nullable().default(null),
  /** Whether people who sign in may wait once the places are taken. */
  waitingList: z.boolean().default(false),
  /** One response from each person, which only a form people sign in to answer can keep to. */
  oneEach: z.boolean().default(false),
  /** What someone who comes too late reads. Empty means the page's own words. */
  closedMessage: paragraphs(2000).default(''),
  /** Whether someone who signs in to answer is emailed that their response is in. */
  sendReceipt: z.boolean().default(false),
  /** Whether staff work through the responses, each new, in hand or done. */
  followUp: z.boolean().default(false),
};

/** A form's settings, all replaced at once. Empty text means none. */
export const formSettingsInputSchema = z
  .strictObject(settingsShape)
  .refine(
    ({ opensAt, closesAt }) =>
      opensAt === null || closesAt === null || Date.parse(closesAt) > Date.parse(opensAt),
    { ...says(m.closesAfterOpens), path: ['closesAt'] },
  )
  .refine(({ oneEach, respondents }) => !oneEach || respondents === 'signed_in', {
    ...says(m.oneEach),
    path: ['oneEach'],
  })
  .refine(
    ({ waitingList, responseLimit, respondents }) =>
      !waitingList || (responseLimit !== null && respondents === 'signed_in'),
    { ...says(m.waitingList), path: ['waitingList'] },
  );

export type FormSettingsInput = z.infer<typeof formSettingsInputSchema>;

export const retentionInputSchema = z.strictObject({
  retentionMonths: z.int().min(RETENTION_MONTHS.min).max(RETENTION_MONTHS.max),
});

const LINE_KEYS = new Set(['title', 'label', 'rowNoun']);
const TEXT_KEYS = new Set(['introduction', 'hint', 'body', 'explanation']);

type Path = (string | number)[];

/** A copy of a definition with each text value replaced by what `visit` gives back. */
function mapTexts(
  value: unknown,
  path: Path,
  visit: (text: string, oneLine: boolean, path: Path) => string,
): unknown {
  if (Array.isArray(value)) return value.map((item, i) => mapTexts(item, [...path, i], visit));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      const at = [...path, key];
      const oneLine = LINE_KEYS.has(key);
      return typeof item === 'string' && (oneLine || TEXT_KEYS.has(key))
        ? [key, visit(item, oneLine, at)]
        : [key, mapTexts(item, at, visit)];
    }),
  );
}

function textMessage(text: string, oneLine: boolean): string | undefined {
  if (oneLine && HIDDEN.test(text)) return m.hiddenCharacters;
  if (!oneLine && HIDDEN_IN_TEXT.test(text)) return m.hiddenCharactersText;
  return text === '' ? m.blank : undefined;
}

/** A definition the form engine accepts (rules and definitionProblems()), with tidy text, within the size limit. */
export const formDefinitionInputSchema = formDefinitionSchema
  .overwrite(
    (definition) =>
      mapTexts(definition, [], (text, oneLine) =>
        (oneLine ? text : text.replace(/\r\n?/g, '\n')).trim(),
      ) as FormDefinition,
  )
  .superRefine((definition, context) => {
    mapTexts(definition, [], (text, oneLine, path) => {
      const message = textMessage(text, oneLine);
      if (message !== undefined) {
        context.addIssue({ code: 'custom', path, message, params: catalogueParams });
      }
      return text;
    });
  })
  .refine(
    (definition) =>
      new TextEncoder().encode(JSON.stringify(definition)).length <= FORM_DEFINITION_MAX_BYTES,
    says(m.definitionTooLarge),
  );

/** Saving the draft replaces its whole definition. Field ids come from the builder, never from staff. */
export const formDraftInputSchema = z.strictObject({ definition: formDefinitionInputSchema });

/**
 * Why a draft cannot be published, by field id (`f_…`, or `f_….c_…` for a
 * table column), against every earlier published version: an id that
 * changed type or was classified lower, and, for a form anyone can answer, a
 * file or aggregate-only question (ADR 0036).
 */
export function publishProblems(
  earlier: readonly FormDefinition[],
  next: FormDefinition,
  respondents: Respondents,
): FieldProblem[] {
  const problems: FieldProblem[] = [
    ...changedFieldTypes(earlier, next).map((field) => ({ field, message: m.typeChanged })),
    ...loweredClassifications(earlier, next).map((field) => ({
      field,
      message: m.classificationLowered,
    })),
  ];
  if (respondents === 'signed_in') return problems;
  for (const question of questionsOf(next)) {
    if (question.type === 'file') problems.push({ field: question.id, message: m.anonymousFile });
    else if (question.audiences === 'aggregate_only') {
      problems.push({ field: question.id, message: m.anonymousAggregate });
    }
  }
  return problems;
}

const formShape = {
  id: idSchema,
  title: z.string(),
  description: z.string(),
  respondents: z.enum(respondentOptions),
  kind: z.enum(formKinds),
  opensAt: timestampSchema.nullable(),
  closesAt: timestampSchema.nullable(),
  retentionMonths: z.int(),
  confirmationMessage: z.string(),
  responseLimit: z.int().nullable(),
  waitingList: z.boolean(),
  oneEach: z.boolean(),
  closedMessage: z.string(),
  sendReceipt: z.boolean(),
  followUp: z.boolean(),
  status: z.enum(formStatuses),
  /** When the form was put away; null for one in use. */
  archivedAt: timestampSchema.nullable(),
  /** The latest published version's number, from 1; null for a draft. */
  latestVersion: z.int().nullable(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
};

export const formSchema = classified(z.strictObject(formShape), {
  id: 'internal',
  title: 'internal',
  description: 'internal',
  respondents: 'internal',
  kind: 'internal',
  opensAt: 'internal',
  closesAt: 'internal',
  retentionMonths: 'internal',
  confirmationMessage: 'internal',
  responseLimit: 'internal',
  waitingList: 'internal',
  oneEach: 'internal',
  closedMessage: 'internal',
  sendReceipt: 'internal',
  followUp: 'internal',
  status: 'internal',
  archivedAt: 'internal',
  latestVersion: 'internal',
  createdAt: 'internal',
  updatedAt: 'internal',
});

export type Form = z.infer<typeof formSchema>;

const formSummarySchema = classified(
  z.strictObject({
    id: formShape.id,
    title: formShape.title,
    respondents: formShape.respondents,
    kind: formShape.kind,
    opensAt: formShape.opensAt,
    closesAt: formShape.closesAt,
    responseLimit: formShape.responseLimit,
    status: formShape.status,
    archivedAt: formShape.archivedAt,
    latestVersion: formShape.latestVersion,
    updatedAt: formShape.updatedAt,
    /** Responses submitted and not held as spam, as the form's responses page counts them. */
    responses: z.number().int().nonnegative(),
    /** Those of them staff have not finished with; null where the form is not followed up. */
    toFollowUp: z.number().int().nonnegative().nullable(),
    /** Those of them that take a place, and those waiting for one. */
    placesTaken: z.number().int().nonnegative(),
    waiting: z.number().int().nonnegative(),
  }),
  {
    id: 'internal',
    title: 'internal',
    respondents: 'internal',
    kind: 'internal',
    opensAt: 'internal',
    closesAt: 'internal',
    responseLimit: 'internal',
    status: 'internal',
    archivedAt: 'internal',
    latestVersion: 'internal',
    updatedAt: 'internal',
    responses: 'internal',
    toFollowUp: 'internal',
    placesTaken: 'internal',
    waiting: 'internal',
  },
);

/** The most recently changed first. */
export const formPageSchema = classified(
  z.strictObject({ forms: z.array(formSummarySchema), nextCursor: cursorSchema.nullable() }),
  { forms: 'internal', nextCursor: 'internal' },
);

/** What someone who sets retention sees of a form: enough to tell it apart, and how long its responses are kept. */
const formRetentionShape = {
  id: formShape.id,
  title: formShape.title,
  respondents: formShape.respondents,
  status: formShape.status,
  retentionMonths: formShape.retentionMonths,
  updatedAt: formShape.updatedAt,
};

export const formRetentionSchema = classified(z.strictObject(formRetentionShape), {
  id: 'internal',
  title: 'internal',
  respondents: 'internal',
  status: 'internal',
  retentionMonths: 'internal',
  updatedAt: 'internal',
});

export type FormRetention = z.infer<typeof formRetentionSchema>;

export const formRetentionPageSchema = classified(
  z.strictObject({ forms: z.array(formRetentionSchema), nextCursor: cursorSchema.nullable() }),
  { forms: 'internal', nextCursor: 'internal' },
);

export const formRetentionQuerySchema = z.strictObject({ cursor: cursorSchema.optional() });

export const formQuerySchema = z.strictObject({
  /** Left out, every form that is not archived. */
  status: z.enum(formViews).optional(),
  /** Only forms of this kind. */
  kind: z.enum(formKinds).optional(),
  cursor: cursorSchema.optional(),
});

/** The draft's definition, null until it is first saved. */
export const formDraftSchema = classified(
  z.strictObject({
    formId: idSchema,
    definition: formDefinitionSchema.nullable(),
    updatedAt: timestampSchema,
  }),
  { formId: 'internal', definition: 'internal', updatedAt: 'internal' },
);

/** Who a preview shows the draft to: anyone who answers, signed in or not, or staff reading responses. */
export const previewAudiences = ['respondent', 'staff'] as const;

export const previewQuerySchema = z.strictObject({
  audience: choice(previewAudiences, m.previewAudience),
});

/** The draft, and the ids of the fields `canSee()` shows the audience. Nothing is stored. */
export const formPreviewSchema = classified(
  z.strictObject({ definition: formDefinitionSchema, visibleFieldIds: z.array(fieldIdSchema) }),
  { definition: 'internal', visibleFieldIds: 'internal' },
);

const versionSummaryShape = {
  id: idSchema,
  /** Counts from 1 in the form, set by the server. */
  version: z.int(),
  /** The form's respondents setting when this version was published, fixed with it (ADR 0036). */
  respondents: z.enum(respondentOptions),
  publishedAt: timestampSchema,
};

const versionSummarySchema = classified(z.strictObject(versionSummaryShape), {
  id: 'internal',
  version: 'internal',
  respondents: 'internal',
  publishedAt: 'internal',
});

/** The newest first. */
export const formVersionListSchema = classified(
  z.strictObject({ versions: z.array(versionSummarySchema) }),
  { versions: 'internal' },
);

export const formVersionSchema = classified(
  z.strictObject({ ...versionSummaryShape, formId: idSchema, definition: formDefinitionSchema }),
  {
    id: 'internal',
    version: 'internal',
    respondents: 'internal',
    publishedAt: 'internal',
    formId: 'internal',
    definition: 'internal',
  },
);

export type FormVersion = z.infer<typeof formVersionSchema>;

const staff = { audience: 'console', module: 'forms', scope: 'tenant' } as const;
const manage = { ...staff, permission: 'forms.forms.manage' } as const;
const form = { params: z.strictObject({ formId: idSchema }) } as const;

export const listForms = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/forms',
  outside: { carries: 'internal', tool: 'list_forms' },
  summary: 'List forms, the most recently changed first, a page at a time',
  query: formQuerySchema,
  responses: { 200: formPageSchema },
});

export const createForm = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/forms',
  summary: 'Create a form with an empty draft',
  body: formSettingsInputSchema,
  responses: { 201: formSchema },
});

export const getForm = defineRoute({
  ...manage,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId',
  summary: "Read a form's settings",
  responses: { 200: formSchema },
});

/** Who made, changed and published a form, and when (#193). Responses are not in it. */
export const getFormHistory = defineRoute({
  ...manage,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/history',
  summary: 'Read the changes to a form and its versions, newest first',
  query: recordHistoryQuerySchema,
  responses: { 200: auditEventPageSchema },
});

export const updateFormSettings = defineRoute({
  ...manage,
  ...form,
  method: 'PUT',
  path: '/console/forms/:formId/settings',
  refusesStale: true,
  summary: "Replace a form's settings, recording a configuration version",
  body: formSettingsInputSchema,
  responses: { 200: formSchema },
});

/** The copy's own title. Everything else comes from the form copied. */
export const formCopyInputSchema = z.strictObject({ title: line(200, m.title) });

export const copyForm = defineRoute({
  ...manage,
  ...form,
  method: 'POST',
  idempotent: true,
  path: '/console/forms/:formId/copy',
  summary: "Make a new draft form from a form's questions and settings, without its dates",
  body: formCopyInputSchema,
  responses: { 201: formSchema },
});

export const closeForm = defineRoute({
  ...manage,
  ...form,
  method: 'POST',
  path: '/console/forms/:formId/close',
  summary: 'Stop a form taking responses now, by setting its closing time',
  responses: { 200: formSchema },
});

export const archiveForm = defineRoute({
  ...manage,
  ...form,
  method: 'POST',
  path: '/console/forms/:formId/archive',
  summary: 'Put a form away: it takes no responses and leaves the list, and its responses stay',
  responses: { 200: formSchema },
});

export const restoreForm = defineRoute({
  ...manage,
  ...form,
  method: 'POST',
  path: '/console/forms/:formId/restore',
  summary: 'Bring an archived form back as it was',
  responses: { 200: formSchema },
});

const retention = { ...staff, permission: 'forms.retention.manage' } as const;

/**
 * The forms and how long each keeps its responses, for someone who sets
 * retention and may not build forms: a title and its settings, never a
 * question or a response.
 */
export const listFormRetention = defineRoute({
  ...retention,
  method: 'GET',
  path: '/console/form-retention',
  summary: 'List forms with how long each keeps its responses, a page at a time',
  query: formRetentionQuerySchema,
  responses: { 200: formRetentionPageSchema },
});

export const getFormRetention = defineRoute({
  ...retention,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/retention',
  summary: "Read how many months a form's responses are kept",
  responses: { 200: formRetentionSchema },
});

export const updateFormRetention = defineRoute({
  ...retention,
  ...form,
  stepUp: true,
  method: 'PUT',
  path: '/console/forms/:formId/retention',
  refusesStale: true,
  summary: "Change how many months a form's responses are kept",
  body: retentionInputSchema,
  responses: { 200: formSchema },
});

export const getFormDraft = defineRoute({
  ...manage,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/draft',
  summary: "Read a form's draft definition",
  responses: { 200: formDraftSchema },
});

export const saveFormDraft = defineRoute({
  ...manage,
  ...form,
  method: 'PUT',
  path: '/console/forms/:formId/draft',
  refusesStale: true,
  summary: "Replace a form's draft definition, checked by the form engine",
  body: formDraftInputSchema,
  responses: { 200: formDraftSchema },
});

export const previewFormDraft = defineRoute({
  ...manage,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/preview',
  summary: "Show a form's draft as a respondent or staff would see it, storing nothing",
  query: previewQuerySchema,
  responses: { 200: formPreviewSchema },
});

export const listFormVersions = defineRoute({
  ...manage,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/versions',
  summary: "List a form's published versions, the newest first",
  responses: { 200: formVersionListSchema },
});

export const getFormVersion = defineRoute({
  ...manage,
  params: z.strictObject({ formId: idSchema, formVersionId: idSchema }),
  method: 'GET',
  path: '/console/forms/:formId/versions/:formVersionId',
  summary: 'Read a published version with its definition',
  responses: { 200: formVersionSchema },
});

export const publishForm = defineRoute({
  ...staff,
  ...form,
  permission: 'forms.forms.publish',
  method: 'POST',
  idempotent: true,
  path: '/console/forms/:formId/versions',
  summary: "Publish a form's draft as a fixed version, refused by field id if it breaks a rule",
  responses: { 201: formVersionSchema },
});

export const formRoutes = {
  listForms,
  createForm,
  getForm,
  getFormHistory,
  updateFormSettings,
  copyForm,
  closeForm,
  archiveForm,
  restoreForm,
  listFormRetention,
  getFormRetention,
  updateFormRetention,
  getFormDraft,
  saveFormDraft,
  previewFormDraft,
  listFormVersions,
  getFormVersion,
  publishForm,
} as const;
