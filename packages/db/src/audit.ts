// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The one insert into app.audit_event (architecture rule 4). The tenant
// comes from the transaction, and each change keeps its values only when
// the classification map marks the field public or internal and not
// structured or free text (D12), and each value is a string, number,
// boolean or null, or a short list of them. A theme's logo and tokens are
// recorded by a derived value of a checked shape, never the stored bytes or
// document. Any other change, and every form field, is recorded by its id
// alone. A key that is neither a
// classified column nor a form field id is refused, and so are changes over
// 64 KiB. The audit writer in apps/api/src/audit checks the action and the
// actor before calling this; the database records the actor's member kind.

import { permissions, restrictableRecords, tokenPaths } from '@pixel-scientists/domain/platform';
import { sql, type Transaction } from 'kysely';

import { classification } from '../classification.ts';
import { notKept } from '../classification/app.ts';

/** A column's field id, `<schema>.<table>.<column>`. */
const COLUMN_FIELD_ID = /^([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)$/;
/** A form field's id (packages/domain forms), whose values are never kept. */
const FORM_FIELD_ID = /^f_[a-z0-9]{1,32}$/;
/** The most items a kept list may have. */
const MAX_LIST_ITEMS = 20;
/** The most bytes the stored changes may take, as app.audit_event checks. */
const MAX_CHANGES_BYTES = 65_536;
/** A SHA-256 digest in lower-case hex. */
const SHA256_HEX = /^[0-9a-f]{64}$/;
const TOKEN_PATHS: ReadonlySet<string> = new Set(tokenPaths);
const RESTRICTABLE: ReadonlySet<string> = new Set(restrictableRecords);
const PERMISSIONS: ReadonlySet<string> = new Set(Object.keys(permissions));

/** One field's change. A value left out, or not kept, is not recorded. */
export interface FieldChange {
  readonly before?: unknown;
  readonly after?: unknown;
}

/** What fields said before, by field id. Null and empty words are not kept: there was nothing to lose. */
export type EarlierValues = Readonly<Record<string, string | null>>;

/** Changes keyed by field id. */
export type AuditChanges = Readonly<Record<string, FieldChange>>;

export interface AuditEventRow {
  readonly requestId: string;
  readonly actorKind: 'user' | 'system' | 'operator';
  /** The acting membership, exactly when `actorKind` is `user`. */
  readonly actorId: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly changes: AuditChanges;
  /**
   * What fields said before, where `changes` may not hold it: personal or
   * free text (ADR 0141). Kept beside the event in app.earlier_value.
   */
  readonly earlier?: EarlierValues;
  /** The party the event is about, in the same tenant (ADR 0027). */
  readonly subjectPartyId?: string | null;
  /** The job that wrote a `system` event (ADR 0009); only app_worker may name one. */
  readonly job?: AuditJob;
  /** The API client a `system` event was written for (ADR 0044); only app_api may name one. */
  readonly client?: AuditClient;
  /** The agent connection a `user` event was made through (ADR 0048); only app_api may name one. */
  readonly connectionId?: string;
}

interface AuditClient {
  readonly clientId: string;
  /** The member who approved the client's changes, for a change (ADR 0066); null for a read. */
  readonly approvedBy: string | null;
}

interface AuditJob {
  readonly jobId: string;
  /** The membership whose request caused the job, in the same tenant, if any. */
  readonly originMembershipId: string | null;
}

/**
 * The changes as stored: `{ before, after }` when the field and both values
 * may be kept, and `{}` otherwise. Refuses a key that is not a classified
 * column or a form field id, so no value can be passed as a key.
 */
export function keptChanges(changes: AuditChanges): Record<string, FieldChange> {
  return Object.fromEntries(
    Object.entries(changes).map(([field, { before, after }]) => {
      const isKept = keptValueCheck(field);
      return [field, isKept && [before, after].every(isKept) ? { before, after } : {}];
    }),
  );
}

/**
 * Structured columns recorded by a derived value, never their own: a logo by
 * its SHA-256 digest, and theme tokens by the changed token paths and their
 * values, or by the marker for stored tokens that no longer pass. A tenant's
 * own words are recorded as a short list of `key: word`, and its default
 * stages as the list of their names, its menu layout as a short list of
 * changed sections and pages, its own fields as a short list of changed
 * definitions, and its consent purposes as a short list of changed purposes: all are set-up, never about a person.
 * A role's permissions are kept in full, however many, since who can do what
 * is what an auditor reads a role change for; each must be in the catalogue.
 * An application's countries are kept as the codes taken off or added, each
 * named with its list (`work GB`, `benefit KE`), up to both lists' worth.
 * The records an agent's call gave it are kept by id, a whole page of them.
 */
const derivedValues: Readonly<Record<string, (value: unknown) => boolean>> = {
  'app.tenant_theme.logo': (value) => typeof value === 'string' && SHA256_HEX.test(value),
  'app.tenant_theme.tokens': (value) => value === 'unusable' || isTokenMap(value),
  'app.portal_css.css': (value) => typeof value === 'string' && SHA256_HEX.test(value),
  'app.portal_css.draft': (value) => typeof value === 'string' && SHA256_HEX.test(value),
  'app.tenant.wording': (value) => isShortList(value, WORDING_ENTRY),
  'app.tenant.default_stages': (value) => isShortList(value, STAGE_NAME),
  'app.tenant.navigation': (value) => isShortList(value, NAVIGATION_ENTRY),
  'app.tenant.custom_fields': (value) => isShortList(value, CUSTOM_FIELD_ENTRY),
  'app.tenant.consent_purposes': (value) => isShortList(value, CONSENT_PURPOSE_ENTRY),
  'app.tenant_role.permissions': (value) =>
    Array.isArray(value) &&
    value.length <= PERMISSIONS.size &&
    value.every((item) => typeof item === 'string' && PERMISSIONS.has(item)),
  'grants.application_country.country_code': (value) =>
    Array.isArray(value) &&
    value.length <= MAX_COUNTRY_CHANGES &&
    value.every((item) => typeof item === 'string' && COUNTRY_CHANGE.test(item)),
  'connect.agent_call.record_ids': (value) =>
    Array.isArray(value) &&
    value.length <= MAX_CALL_RECORDS &&
    value.every((item) => typeof item === 'string' && RECORD_ID.test(item)),
};

/** `role.reviewer: Assessor`: a wording key, then the word, of 60 characters at most. */
const WORDING_ENTRY = /^[a-z][a-z0-9_.]{0,163}: .{1,60}$/u;
const STAGE_NAME = /^.{1,60}$/u;
/** `section admin: Ops` or `page crm: relationships`: a menu section's name or a page's section. */
const NAVIGATION_ENTRY = /^(?:section|page) [a-z][a-z0-9_]{0,39}: .{1,40}$/u;
/** `field region: Region (one choice from a list, grant, internal)`: one of the tenant's own fields. */
const CUSTOM_FIELD_ENTRY = /^field [a-z][a-z0-9_]{1,39}: .{1,160}$/u;
/** `purpose key: Label`, with ` (archived)` for one no longer offered. */
const CONSENT_PURPOSE_ENTRY = /^purpose [a-z][a-z0-9_]{1,39}: .{1,150}$/u;
/** `work GB` or `benefit KE`: a country code named with its list. */
const COUNTRY_CHANGE = /^(?:work|benefit) [A-Z]{2}$/;
/** Both lists' worth of countries: 60 each (grants contracts MAX_COUNTRIES). */
const MAX_COUNTRY_CHANGES = 120;
/** The most records connect.agent_call keeps of one call. */
const MAX_CALL_RECORDS = 50;
const RECORD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A list of at most MAX_LIST_ITEMS strings, each of the shape given. */
function isShortList(value: unknown, shape: RegExp): boolean {
  return (
    Array.isArray(value) &&
    value.length <= MAX_LIST_ITEMS &&
    value.every((item) => typeof item === 'string' && shape.test(item))
  );
}

/** The check a field's values must pass to be kept, or null if they never are. */
function keptValueCheck(field: string): ((value: unknown) => boolean) | null {
  if (!mayKeepValues(field)) return null;
  const derived = Object.hasOwn(derivedValues, field) ? derivedValues[field] : undefined;
  if (derived) return (value) => value === undefined || value === null || derived(value);
  return notKept.has(field) ? null : isKeptValue;
}

/** A plain object from known token paths to strings, numbers or null. */
function isTokenMap(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.entries(value).every(
    ([path, token]) =>
      TOKEN_PATHS.has(path) &&
      (token === null || typeof token === 'string' || typeof token === 'number'),
  );
}

const isPrimitive = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value);

/** Left out, a primitive, or a list of at most MAX_LIST_ITEMS primitives. */
function isKeptValue(value: unknown): boolean {
  if (value === undefined || isPrimitive(value)) return true;
  return Array.isArray(value) && value.length <= MAX_LIST_ITEMS && value.every(isPrimitive);
}

/** Whether the field is a classified public or internal column. */
function mayKeepValues(field: string): boolean {
  if (FORM_FIELD_ID.test(field)) return false;
  const [, table = '', name = ''] = COLUMN_FIELD_ID.exec(field) ?? [];
  const fields = Object.hasOwn(classification, table) ? classification[table] : undefined;
  const column = fields && Object.hasOwn(fields, name) ? fields[name] : undefined;
  if (!column) {
    throw new Error('Audit changes are keyed by a classified column id or a form field id.');
  }
  return column.sensitivity === 'public' || column.sensitivity === 'internal';
}

/** Refuse special category data, which is never held twice (ADR 0141), and a field that is no classified column. */
function checkMayKeepEarlier(field: string): void {
  mayKeepValues(field);
  const [, table = '', name = ''] = COLUMN_FIELD_ID.exec(field) ?? [];
  if (classification[table]?.[name]?.sensitivity !== 'special_category') return;
  throw new Error('The earlier value of a special category field is not kept beside an event.');
}

/**
 * Insert one event in the transaction's tenant. The database sets its id,
 * occurred_at, retain_until and actor_member_kind, and refuses a subject
 * party or originating membership from another tenant. The job columns are
 * named only for a job's event, as app_api may not insert a job's id, and
 * the client column only for a client's, as app_worker may not insert it.
 *
 * An event whose entity is a restrictable record also names it as the
 * record it needs reach to, so the log leaves it out for a reader who cannot
 * open that record now (ADR 0037).
 */
export async function insertAuditEvent<DB>(
  trx: Transaction<DB>,
  row: AuditEventRow,
): Promise<void> {
  const earlier = Object.entries(row.earlier ?? {});
  for (const [field] of earlier) checkMayKeepEarlier(field);
  const changes = JSON.stringify({
    ...Object.fromEntries(earlier.map(([field]) => [field, {}])),
    ...keptChanges(row.changes),
  });
  if (Buffer.byteLength(changes) > MAX_CHANGES_BYTES) {
    throw new Error('Audit changes are larger than 65,536 bytes.');
  }
  if (row.job && row.actorKind !== 'system') {
    throw new Error('Only a system event names a job.');
  }
  if (row.client !== undefined && (row.actorKind !== 'system' || row.job)) {
    throw new Error('Only a system event that names no job names an API client.');
  }
  const jobColumns = row.job ? sql`, job_id, origin_membership_id` : sql``;
  const jobValues = row.job ? sql`, ${row.job.jobId}, ${row.job.originMembershipId}` : sql``;
  if (row.connectionId !== undefined && row.actorKind !== 'user') {
    throw new Error("Only a member's event names a connection.");
  }
  const clientColumn = row.client ? sql`, client_id, origin_membership_id` : sql``;
  const clientValue = row.client ? sql`, ${row.client.clientId}, ${row.client.approvedBy}` : sql``;
  const connectionColumn = row.connectionId === undefined ? sql`` : sql`, connection_id`;
  const connectionValue = row.connectionId === undefined ? sql`` : sql`, ${row.connectionId}`;
  const reaches = RESTRICTABLE.has(row.entityType);
  const reachColumns = reaches ? sql`, reach_record_type, reach_record_id` : sql``;
  const reachValues = reaches ? sql`, ${row.entityType}, ${row.entityId}` : sql``;
  const insert = sql<{ id: string }>`
    INSERT INTO app.audit_event
      (tenant_id, request_id, actor_kind, actor_id, action, entity_type, entity_id, changes,
       subject_party_id${jobColumns}${clientColumn}${connectionColumn}${reachColumns})
    VALUES (app.current_tenant_id(), ${row.requestId}, ${row.actorKind}, ${row.actorId},
            ${row.action}, ${row.entityType}, ${row.entityId}, ${changes}::jsonb,
            ${row.subjectPartyId ?? null}${jobValues}${clientValue}${connectionValue}${reachValues})
  `;
  const lost = earlier.filter(([, value]) => value !== null && value !== '');
  // Only a role that may read events gets one back, and only an event with earlier words needs it.
  if (lost.length === 0) {
    await insert.execute(trx);
    return;
  }
  const { rows } = await sql<{ id: string }>`${insert} RETURNING id`.execute(trx);
  const eventId = rows[0]?.id;
  // Nothing more is kept about somebody erased: the event still says that the field changed.
  for (const [field, value] of lost) {
    await sql`
      INSERT INTO app.earlier_value
        (tenant_id, audit_event_id, entity_id, subject_party_id, field_id, value)
      SELECT app.current_tenant_id(), ${eventId}, ${row.entityId}, ${row.subjectPartyId ?? null}::uuid,
             ${field}, ${value}
       WHERE NOT party.is_erased(app.current_tenant_id(), ${row.subjectPartyId ?? null}::uuid)
    `.execute(trx);
  }
}
