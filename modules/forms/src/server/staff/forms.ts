// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The form routes' handlers: list, create, read, and change settings and
// retention. The platform has already checked the session, the permission and
// that forms is on. Every change to a form's settings writes its
// configuration version (rule 10) and its audit event in the request's
// transaction, and a save that changes nothing writes neither. A change takes
// the form's row lock first, so two changes to one form never interleave.
// Audit events name the settings that changed and keep the values only of
// those that are not text someone typed.

import type { FormDefinition } from '@pixel-scientists/domain/forms';
import type { ConfigDiff } from '@pixel-scientists/domain/platform/settings';

import {
  ANONYMOUS_RETENTION_MONTHS,
  formsMessages,
  type Form,
  type FormKind,
  type FormSettingsInput,
} from '../../contracts/index.ts';
import { idSchema } from '../../contracts/schemas.ts';
import {
  staffRefusals,
  type After,
  type Args,
  type FormParams,
  type FormRow,
  type ResponseCounts,
  type StaffDependencies,
  type StaffStore,
} from './context.ts';

type Change = ConfigDiff<'forms.form'>[number];
type Field = Change['field'];

const PAGE_SIZE = 50;

/** The settings of a form that has none yet, so that its first diff lists every one it sets. */
const BLANK: FormSettingsInput = {
  title: '',
  description: '',
  respondents: 'signed_in',
  kind: 'other',
  opensAt: null,
  closesAt: null,
  confirmationMessage: '',
  responseLimit: null,
  waitingList: false,
  oneEach: false,
  closedMessage: '',
  sendReceipt: false,
  followUp: false,
};

const COLUMNS: Readonly<Record<Field, string>> = {
  title: 'forms.form.title',
  description: 'forms.form.description',
  respondents: 'forms.form.respondents',
  kind: 'forms.form.kind',
  opensAt: 'forms.form.opens_at',
  closesAt: 'forms.form.closes_at',
  confirmationMessage: 'forms.form.confirmation_message',
  responseLimit: 'forms.form.response_limit',
  waitingList: 'forms.form.waiting_list',
  oneEach: 'forms.form.one_each',
  closedMessage: 'forms.form.closed_message',
  sendReceipt: 'forms.form.send_receipt',
  followUp: 'forms.form.follow_up',
  archivedAt: 'forms.form.archived_at',
  retentionMonths: 'forms.form.retention_months',
};

/** Text a person typed: its change is named in the audit log, and its values are in the configuration version. */
const TYPED: ReadonlySet<Field> = new Set([
  'title',
  'description',
  'confirmationMessage',
  'closedMessage',
]);

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

export function toForm(row: FormRow): Form {
  return {
    id: row.id,
    title: row.title,
    description: row.description ?? '',
    respondents: row.respondents,
    kind: row.kind,
    opensAt: iso(row.opensAt),
    closesAt: iso(row.closesAt),
    retentionMonths: row.retentionMonths,
    confirmationMessage: row.confirmationMessage,
    responseLimit: row.responseLimit,
    waitingList: row.waitingList,
    oneEach: row.oneEach,
    closedMessage: row.closedMessage,
    sendReceipt: row.sendReceipt,
    followUp: row.followUp,
    archivedAt: iso(row.archivedAt),
    status: row.latestVersion === null ? 'draft' : 'published',
    latestVersion: row.latestVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toSummary(row: FormRow, counts: ResponseCounts | undefined) {
  const form = toForm(row);
  return {
    id: form.id,
    title: form.title,
    respondents: form.respondents,
    kind: form.kind,
    opensAt: form.opensAt,
    closesAt: form.closesAt,
    responseLimit: form.responseLimit,
    status: form.status,
    archivedAt: form.archivedAt,
    latestVersion: form.latestVersion,
    updatedAt: form.updatedAt,
    responses: counts?.received ?? 0,
    toFollowUp: form.followUp ? (counts?.toFollowUp ?? 0) : null,
    placesTaken: counts?.placesTaken ?? 0,
    waiting: counts?.waiting ?? 0,
  };
}

export function settingsOf(row: FormRow): FormSettingsInput {
  return {
    title: row.title,
    description: row.description ?? '',
    respondents: row.respondents,
    kind: row.kind,
    opensAt: iso(row.opensAt),
    closesAt: iso(row.closesAt),
    confirmationMessage: row.confirmationMessage,
    responseLimit: row.responseLimit,
    waitingList: row.waitingList,
    oneEach: row.oneEach,
    closedMessage: row.closedMessage,
    sendReceipt: row.sendReceipt,
    followUp: row.followUp,
  };
}

const SETTINGS = [
  'title',
  'description',
  'respondents',
  'kind',
  'opensAt',
  'closesAt',
  'confirmationMessage',
  'responseLimit',
  'waitingList',
  'oneEach',
  'closedMessage',
  'sendReceipt',
  'followUp',
] as const;

/** What changed between two settings, as the configuration version records it. */
export function settingsDiff(before: FormSettingsInput, after: FormSettingsInput): Change[] {
  return SETTINGS.flatMap((field) => {
    const [from, to] = [before[field], after[field]];
    if (from === to) return [];
    const empty = field === 'description';
    return [
      { field, from: empty && from === '' ? null : from, to: empty && to === '' ? null : to },
    ] as Change[];
  });
}

/** The audit event's changes for a diff: values only where they are not typed text. */
export function auditChanges(diff: readonly Change[]) {
  return Object.fromEntries(
    diff.map(({ field, from, to }) => [
      COLUMNS[field],
      TYPED.has(field) ? {} : { before: from, after: to },
    ]),
  );
}

export function encodeCursor({ updatedAt, id }: After): string {
  return Buffer.from(`${updatedAt.toISOString()}|${id}`).toString('base64url');
}

/** Where a page's cursor says to start, or undefined if it is not one this server made. */
export function decodeCursor(cursor: string): After | undefined {
  const [at, id, ...rest] = Buffer.from(cursor, 'base64url').toString().split('|');
  const updatedAt = new Date(at ?? '');
  const found = idSchema.safeParse(id);
  if (rest.length > 0 || Number.isNaN(updatedAt.getTime()) || !found.success) return undefined;
  return updatedAt.toISOString() === at ? { updatedAt, id: found.data } : undefined;
}

/** What the form, version and template handlers share: reading a form, and making one. */
export function formCore<Tx>(deps: StaffDependencies<Tx>) {
  async function read(store: StaffStore, formId: string, lock = false): Promise<FormRow> {
    return (await store.find(formId, lock)) ?? Promise.reject(deps.notFound());
  }

  /** The form, locked, for a change: one that is archived takes none until it is back. */
  async function readToChange(store: StaffStore, formId: string): Promise<FormRow> {
    const found = await read(store, formId, true);
    if (found.archivedAt !== null) throw deps.refuse(409, staffRefusals.archived);
    return found;
  }

  /** Adds a form with its first draft, its configuration version and its audit event. */
  async function makeForm(
    { tx, context }: Pick<Args<Tx, unknown>, 'tx' | 'context'>,
    settings: FormSettingsInput,
    definition: FormDefinition | null,
  ): Promise<Form> {
    const store = deps.store(tx);
    const id = await store.insert(settings, definition, context.membership.id);
    const diff = settingsDiff(BLANK, settings);
    await context.config.record('forms.form', id, diff);
    await context.audit.record({
      action: 'forms.form.created',
      entityId: id,
      changes: auditChanges(diff),
    });
    return toForm(await read(store, id));
  }

  return { read, readToChange, makeForm };
}

export function formHandlers<Tx>(deps: StaffDependencies<Tx>) {
  const { read, readToChange, makeForm } = formCore(deps);
  const anonymousRetention = (field: string) =>
    deps.refuse(400, formsMessages.anonymousRetention, [
      { field, message: formsMessages.anonymousRetention },
    ]);

  async function listForms({
    tx,
    input,
  }: Args<
    Tx,
    { query: { status?: 'draft' | 'published' | 'archived'; kind?: FormKind; cursor?: string } }
  >) {
    const { status, kind, cursor } = input.query;
    const after = cursor === undefined ? null : decodeCursor(cursor);
    if (after === undefined) throw deps.refuse(400, staffRefusals.cursor);
    const store = deps.store(tx);
    const rows = await store.list({ status, kind, after, limit: PAGE_SIZE + 1 });
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    const counts = await store.responseCounts(page.map(({ id }) => id));
    return {
      forms: page.map((row) => toSummary(row, counts.get(row.id))),
      nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last) : null,
    };
  }

  const createForm = ({ tx, context, input }: Args<Tx, { body: FormSettingsInput }>) =>
    makeForm({ tx, context }, input.body, null);

  async function getForm({ tx, input }: Args<Tx, FormParams>): Promise<Form> {
    return toForm(await read(deps.store(tx), input.params.formId));
  }

  async function updateFormSettings({
    tx,
    context,
    input,
  }: Args<Tx, FormParams & { body: FormSettingsInput }>): Promise<Form> {
    const { formId } = input.params;
    const store = deps.store(tx);
    const found = await readToChange(store, formId);
    const diff = settingsDiff(settingsOf(found), input.body);
    if (diff.length === 0) return toForm(found);
    if (
      input.body.respondents !== 'signed_in' &&
      found.retentionMonths > ANONYMOUS_RETENTION_MONTHS
    ) {
      throw anonymousRetention('body.respondents');
    }
    // With no number of places nobody could be given one, or see that they wait.
    if (input.body.responseLimit === null && (await store.someoneWaits(formId))) {
      throw deps.refuse(409, formsMessages.someoneWaits);
    }
    await store.updateSettings(formId, input.body, context.membership.id);
    await context.config.record('forms.form', formId, diff);
    await context.audit.record({
      action: 'forms.form.updated',
      entityId: formId,
      changes: auditChanges(diff),
    });
    return toForm(await read(store, formId));
  }

  /**
   * A new draft form with the copied form's questions (its draft's, or its
   * latest version's) and settings, under its own title. Its dates are left
   * out: they belong to the form that was copied.
   */
  async function copyForm({
    tx,
    context,
    input,
  }: Args<Tx, FormParams & { body: { title: string } }>): Promise<Form> {
    const { formId } = input.params;
    const store = deps.store(tx);
    const found = await read(store, formId);
    const draft = await store.draft(formId);
    const definition = draft?.definition ?? (await store.published(formId)).at(-1)?.definition;
    return makeForm(
      { tx, context },
      { ...settingsOf(found), title: input.body.title, opensAt: null, closesAt: null },
      (definition ?? null) as FormDefinition | null,
    );
  }

  /** Writes one change to a form that is not a setting staff type, and reads it back. */
  async function changed(
    { context }: Pick<Args<Tx, unknown>, 'context'>,
    store: StaffStore,
    before: FormRow,
    action: 'forms.form.closed' | 'forms.form.archived' | 'forms.form.restored',
    field: 'closesAt' | 'archivedAt',
  ): Promise<Form> {
    const after = await read(store, before.id);
    const diff: Change[] = [{ field, from: iso(before[field]), to: iso(after[field]) }];
    await context.config.record('forms.form', before.id, diff);
    await context.audit.record({ action, entityId: before.id, changes: auditChanges(diff) });
    return toForm(after);
  }

  async function closeForm({ tx, context, input }: Args<Tx, FormParams>): Promise<Form> {
    const store = deps.store(tx);
    const found = await readToChange(store, input.params.formId);
    if (found.latestVersion === null) throw deps.refuse(409, staffRefusals.notPublished);
    const now = Date.now();
    if (found.closesAt !== null && found.closesAt.getTime() <= now) {
      throw deps.refuse(409, staffRefusals.alreadyClosed);
    }
    if (found.opensAt !== null && found.opensAt.getTime() >= now) {
      throw deps.refuse(409, staffRefusals.notOpen);
    }
    await store.close(found.id, context.membership.id);
    return changed({ context }, store, found, 'forms.form.closed', 'closesAt');
  }

  /** Archiving an archived form, or restoring one in use, changes nothing. */
  async function archive(
    { tx, context, input }: Args<Tx, FormParams>,
    archived: boolean,
  ): Promise<Form> {
    const store = deps.store(tx);
    const found = await read(store, input.params.formId, true);
    if ((found.archivedAt !== null) === archived) return toForm(found);
    await store.setArchived(found.id, archived, context.membership.id);
    const action = archived ? 'forms.form.archived' : 'forms.form.restored';
    return changed({ context }, store, found, action, 'archivedAt');
  }

  const archiveForm = (args: Args<Tx, FormParams>) => archive(args, true);
  const restoreForm = (args: Args<Tx, FormParams>) => archive(args, false);

  const toRetention = ({ id, title, respondents, status, retentionMonths, updatedAt }: Form) => ({
    id,
    title,
    respondents,
    status,
    retentionMonths,
    updatedAt,
  });

  async function listFormRetention({ tx, input }: Args<Tx, { query: { cursor?: string } }>) {
    const { cursor } = input.query;
    const after = cursor === undefined ? null : decodeCursor(cursor);
    if (after === undefined) throw deps.refuse(400, staffRefusals.cursor);
    const rows = await deps
      .store(tx)
      .list({ status: 'every', kind: undefined, after, limit: PAGE_SIZE + 1 });
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    return {
      forms: page.map((row) => toRetention(toForm(row))),
      nextCursor: rows.length > PAGE_SIZE && last !== undefined ? encodeCursor(last) : null,
    };
  }

  async function getFormRetention({ tx, input }: Args<Tx, FormParams>) {
    return toRetention(toForm(await read(deps.store(tx), input.params.formId)));
  }

  async function updateFormRetention({
    tx,
    context,
    input,
  }: Args<Tx, FormParams & { body: { retentionMonths: number } }>): Promise<Form> {
    const { formId } = input.params;
    const { retentionMonths } = input.body;
    const store = deps.store(tx);
    const found = await read(store, formId, true);
    if (found.retentionMonths === retentionMonths) return toForm(found);
    if (found.respondents !== 'signed_in' && retentionMonths > ANONYMOUS_RETENTION_MONTHS) {
      throw anonymousRetention('body.retentionMonths');
    }
    await store.updateRetention(formId, retentionMonths, context.membership.id);
    const diff: Change[] = [
      { field: 'retentionMonths', from: found.retentionMonths, to: retentionMonths },
    ];
    await context.config.record('forms.form', formId, diff);
    await context.audit.record({
      action: 'forms.form.retention_changed',
      entityId: formId,
      changes: auditChanges(diff),
    });
    return toForm(await read(store, formId));
  }

  return {
    listForms,
    createForm,
    getForm,
    updateFormSettings,
    copyForm,
    closeForm,
    archiveForm,
    restoreForm,
    listFormRetention,
    getFormRetention,
    updateFormRetention,
  };
}
