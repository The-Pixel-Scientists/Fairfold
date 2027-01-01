// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The fields a tenant defines for its organisations and grants (migration
// 0261). The settings page sends the definitions whole. A change writes a
// `platform.tenant` configuration version and `platform.tenant.updated` with
// the definitions that changed: definitions are configuration, never
// personal data. Values stay on the records, so a removed field's values
// wait, unread, for the field to come back.

import { customChoicesHeld } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/app';
import {
  customFieldRecords,
  customFieldTypes,
  readCustomFields,
  isListed,
  readFigures,
  type CustomField,
  type CustomFieldsResponse,
} from '@pixel-scientists/domain/platform';
import type {
  ConfigDiff,
  getCustomFields,
  updateCustomFields,
} from '@pixel-scientists/domain/platform/settings';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import { settingsTables } from './tables.ts';

/** The most changed entries one audit event lists (the audit writer keeps 20). */
const MAX_AUDIT_ENTRIES = 20;

async function readRow(tx: TenantTransaction, tenant: string, lock = false) {
  const query = settingsTables(tx)
    .selectFrom('app.tenant')
    .select(['custom_fields', 'updated_at'])
    .where('id', '=', tenant);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirstOrThrow();
  return { fields: readCustomFields(row.custom_fields), updatedAt: row.updated_at };
}

/** The tenant's own fields as stored, or none where they do not pass. */
export const readStored = async (tx: TenantTransaction, tenant: string, lock = false) =>
  (await readRow(tx, tenant, lock)).fields;

/** A definition in one line: `field key: Label (type, records, classification[, choices])`. */
function line(field: CustomField): string {
  const records = field.records.map((record) => customFieldRecords[record].toLowerCase());
  const retired = field.options.filter((option) => option.retired === true).length;
  const choices =
    field.options.length === 0
      ? ''
      : `, ${String(field.options.length)} choices${retired === 0 ? '' : `, ${String(retired)} no longer offered`}`;
  const words = `${field.label} (${customFieldTypes[field.type].toLowerCase()}, ${records.join(' and ')}, ${field.classification}${choices})`;
  return `field ${field.key}: ${words.slice(0, 160)}`;
}

/**
 * A segment or a saved filter finds a field by its key, so a new field never
 * takes the key of a figure from the funder's warehouse (ADR 0130).
 */
async function refuseFigureKeys(
  tx: TenantTransaction,
  was: readonly CustomField[],
  now: readonly CustomField[],
): Promise<void> {
  const held = new Set(was.map(({ key }) => key));
  const added = now.filter(({ key }) => !held.has(key));
  if (added.length === 0) return;
  const sources = await tx
    .$extendTables<Pick<DB, 'app.warehouse_source'>>()
    .selectFrom('app.warehouse_source')
    .select('figures')
    .where('archived_at', 'is', null)
    .execute();
  const taken = new Set(
    sources.flatMap(({ figures }) => readFigures(figures).map(({ key }) => key)),
  );
  const clash = added.find(({ key }) => taken.has(key));
  if (clash !== undefined) {
    throw new ApiError(
      409,
      `A figure from your warehouse uses the key ${clash.key}. Give ${clash.label} another key.`,
      { reason: 'figure_key' },
    );
  }
}

const fingerprint = (field: CustomField) => JSON.stringify(field);

/**
 * How many records have each choice of the list fields, counted in the
 * database and kept to the tenant by row-level security. Records merged into
 * another are not counted. A key the page made up itself (`choice_3`) is
 * counted after its choice has gone too, so that a new choice never takes it
 * and turns up on old records.
 */
async function choicesInUse(
  tx: TenantTransaction,
  fields: readonly CustomField[],
): Promise<NonNullable<CustomFieldsResponse['inUse']>> {
  const listed = fields.filter(({ type }) => isListed(type));
  if (listed.length === 0) return [];
  const rows = await customChoicesHeld(
    tx,
    listed.map(({ key }) => key),
  );
  const known = new Set(
    listed.flatMap(({ key, options }) => options.map((option) => `${key} ${option.key}`)),
  );
  return rows.filter(
    ({ field, option }) => known.has(`${field} ${option}`) || /^choice_\d+$/.test(option),
  );
}

const answered = async (
  tx: TenantTransaction,
  fields: CustomField[],
  updatedAt: Date,
): Promise<CustomFieldsResponse> => ({
  fields,
  inUse: await choicesInUse(tx, fields),
  updatedAt: updatedAt.toISOString(),
});

export const getCustomFieldsHandler: Handler<typeof getCustomFields> = async ({ tx, context }) => {
  const { fields, updatedAt } = await readRow(tx, context.session.tenant);
  return answered(tx, fields, updatedAt);
};

export const updateCustomFieldsHandler: Handler<typeof updateCustomFields> = async ({
  tx,
  context,
  input,
}) => {
  const tenant = context.session.tenant;
  const { fields: was, updatedAt } = await readRow(tx, tenant, true);
  const now = input.body.fields;
  await refuseFigureKeys(tx, was, now);
  const before = new Map(was.map((field) => [field.key, field]));
  const after = new Map(now.map((field) => [field.key, field]));
  const removed = was
    .filter(
      (field) =>
        after.get(field.key) === undefined ||
        fingerprint(after.get(field.key) as CustomField) !== fingerprint(field),
    )
    .map(line);
  const added = now
    .filter(
      (field) =>
        before.get(field.key) === undefined ||
        fingerprint(before.get(field.key) as CustomField) !== fingerprint(field),
    )
    .map(line);
  const order = (fields: readonly CustomField[]) => fields.map(({ key }) => key).join(',');
  if (removed.length === 0 && added.length === 0 && order(was) === order(now)) {
    return answered(tx, was, updatedAt);
  }

  const diff: ConfigDiff<'platform.tenant'> = [
    { field: 'customFields', from: was.map(line).slice(0, 40), to: now.map(line).slice(0, 40) },
  ];
  const { updated_at: at } = await settingsTables(tx)
    .updateTable('app.tenant')
    .set({ custom_fields: JSON.stringify({ fields: now }) })
    .where('id', '=', tenant)
    .returning('updated_at')
    .executeTakeFirstOrThrow();
  await context.config.record('platform.tenant', tenant, diff);
  await context.audit.record({
    action: 'platform.tenant.updated',
    entityId: tenant,
    changes: {
      'app.tenant.custom_fields': {
        before: removed.slice(0, MAX_AUDIT_ENTRIES),
        after: added.slice(0, MAX_AUDIT_ENTRIES),
      },
    },
  });
  return answered(tx, now, at);
};

/** Adds fields after those the tenant has, for a set-up file that brings some (#405). The caller checks who may. */
export async function addCustomFields(
  tx: TenantTransaction,
  context: Parameters<typeof updateCustomFieldsHandler>[0]['context'],
  added: readonly CustomField[],
): Promise<void> {
  const fields = [...(await readStored(tx, context.session.tenant, true)), ...added];
  await updateCustomFieldsHandler({ tx, context, input: { body: { fields } } });
}
