// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Mailing templates (#189): staff's reusable words, listed by name, made,
// changed and removed by members who write mailings. A name is unique for
// the funder, whatever its case. Audit events name the template and the
// fields changed, never a subject line or the message's words, as a
// mailing's do.

import {
  MAX_TEMPLATES,
  engageRefusals,
  type Template,
  type TemplateInput,
  type TemplateList,
} from '../contracts/index.ts';
import { engageDb, iso, type Args, type EngageDependencies, type Tx } from './context.ts';

const columns = ['id', 'name', 'subject', 'body', 'created_at', 'updated_at'] as const;

interface TemplateRow {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly body: string;
  readonly created_at: Date;
  readonly updated_at: Date;
}

const toTemplate = (row: TemplateRow): Template => ({
  id: row.id,
  name: row.name,
  subject: row.subject,
  body: row.body,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

/** One template, for replaying a create; undefined when the tenant has none with this id. */
export async function readTemplate(tx: Tx, templateId: string): Promise<Template | undefined> {
  const row = await engageDb(tx)
    .selectFrom('engage.mailing_template')
    .select(columns)
    .where('id', '=', templateId)
    .executeTakeFirst();
  return row === undefined ? undefined : toTemplate(row);
}

export interface TemplateParams {
  readonly params: { readonly templateId: string };
}

export function templateHandlers(deps: EngageDependencies) {
  const taken = () =>
    deps.refuse(409, engageRefusals.templateTaken, [
      { field: 'body.name', message: engageRefusals.templateTaken },
    ]);

  /** Whether another template already has the name, in any case. */
  async function nameTaken(tx: Tx, name: string, except?: string): Promise<boolean> {
    const found = await engageDb(tx)
      .selectFrom('engage.mailing_template')
      .select('id')
      .where((eb) => eb(eb.fn('lower', ['name']), '=', name.toLowerCase()))
      .$if(except !== undefined, (query) => query.where('id', '<>', except as string))
      .executeTakeFirst();
    return found !== undefined;
  }

  async function readRow(tx: Tx, templateId: string): Promise<TemplateRow> {
    const row = await engageDb(tx)
      .selectFrom('engage.mailing_template')
      .select(columns)
      .where('id', '=', templateId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function listTemplates({ tx }: Args<unknown>): Promise<TemplateList> {
    const rows = await engageDb(tx)
      .selectFrom('engage.mailing_template')
      .select(columns)
      .orderBy((eb) => eb.fn('lower', ['name']))
      .orderBy('id')
      .limit(MAX_TEMPLATES)
      .execute();
    return { templates: rows.map(toTemplate) };
  }

  async function createTemplate({
    tx,
    context,
    input,
  }: Args<{ body: TemplateInput }>): Promise<Template> {
    const { name, subject, body } = input.body;
    if (await nameTaken(tx, name)) throw taken();
    const row = await engageDb(tx)
      .insertInto('engage.mailing_template')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        name,
        subject,
        body,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning(columns)
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'engage.mailing_template.created', entityId: row.id });
    return toTemplate(row);
  }

  async function updateTemplate({
    tx,
    context,
    input,
  }: Args<TemplateParams & { body: TemplateInput }>): Promise<Template> {
    const { templateId } = input.params;
    const before = await readRow(tx, templateId);
    const { name, subject, body } = input.body;
    const changed = [
      before.name === name ? [] : ['name'],
      before.subject === subject ? [] : ['subject'],
      before.body === body ? [] : ['body'],
    ].flat();
    if (changed.length === 0) return toTemplate(before);
    if (before.name !== name && (await nameTaken(tx, name, templateId))) throw taken();
    const row = await engageDb(tx)
      .updateTable('engage.mailing_template')
      .set({ name, subject, body, updated_by: context.membership.id })
      .where('id', '=', templateId)
      .returning(columns)
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'engage.mailing_template.changed',
      entityId: templateId,
      changes: Object.fromEntries(changed.map((field) => [`engage.mailing_template.${field}`, {}])),
    });
    return toTemplate(row);
  }

  async function removeTemplate({ tx, context, input }: Args<TemplateParams>): Promise<undefined> {
    const { templateId } = input.params;
    await readRow(tx, templateId);
    await engageDb(tx).deleteFrom('engage.mailing_template').where('id', '=', templateId).execute();
    await context.audit.record({
      action: 'engage.mailing_template.removed',
      entityId: templateId,
    });
    return undefined;
  }

  return { listTemplates, createTemplate, updateTemplate, removeTemplate };
}
