// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Audit action codes (architecture rule 4, ADR 0016). Each module keeps a
// closed list of `<module>.<entity>.<event>` codes, such as
// `grants.decision.released`; the entity type is the code without its event.
// The audit writer accepts only codes for which isAuditAction() is true:
// those in a list defined once the modules' contracts have loaded.

import { authEventCodes } from '../auth/events.ts';
import type { ModuleId } from './modules.ts';

export type AuditAction<M extends ModuleId = ModuleId> = `${M}.${string}.${string}`;

/** The same pattern as the check on `app.audit_event.action`. */
export const auditActionPattern = /^[a-z]+\.[a-z][a-z_]*\.[a-z][a-z_]*$/;

/** Each defined code, with the list that defined it. */
const definedBy = new Map<string, string>();

/** Whether a code is in a defined list, for the audit writer. */
export function isAuditAction(code: string): boolean {
  return definedBy.has(code);
}

/**
 * A module's closed list. Refuses a code in the wrong form, for another
 * module, listed twice, or already defined by a different list. Defining the
 * same list again is allowed, since development servers re-run a module
 * when they reload it; after editing a list, reload the page.
 */
export function defineAuditActions<
  const M extends ModuleId,
  const A extends readonly AuditAction<M>[],
>(module: M, actions: A): A {
  for (const action of actions) {
    if (!auditActionPattern.test(action) || !action.startsWith(`${module}.`)) {
      throw new Error(`Audit action ${action} must be ${module}.<entity>.<event> in lower case.`);
    }
  }
  if (new Set(actions).size !== actions.length) {
    throw new Error(`The ${module} audit actions list a code twice.`);
  }
  const list = actions.join();
  for (const action of actions) {
    const owner = definedBy.get(action);
    if (owner !== undefined && owner !== list) {
      throw new Error(`Audit action ${action} is already defined by another list.`);
    }
  }
  for (const action of actions) definedBy.set(action, list);
  return actions;
}

/** `platform.membership.suspended` is about a `platform.membership`. */
export function auditEntityType(action: AuditAction): string {
  return action.slice(0, action.lastIndexOf('.'));
}

export const platformAuditActions = defineAuditActions('platform', [
  'platform.tenant.created',
  'platform.tenant.updated',
  'platform.theme.changed',
  // The funder's own CSS for its portal (ADR 0046). Values are digests, never
  // the CSS. Publishing it records that the funder took on its accessibility.
  'platform.portal_css.drafted',
  'platform.portal_css.draft_removed',
  'platform.portal_css.published',
  'platform.portal_css.removed',
  // An origin allowed or no longer allowed to frame the tenant's embeds (ADR 0035).
  'platform.embed_origin.added',
  'platform.embed_origin.removed',
  'platform.module.switched_on',
  'platform.module.switched_off',
  'platform.invitation.sent',
  'platform.invitation.revoked',
  'platform.membership.created',
  'platform.membership.roles_changed',
  'platform.membership.suspended',
  'platform.membership.reinstated',
  'platform.membership.removed',
  // A member chose whose number and date formats they see (ADR 0064).
  'platform.membership.formats_changed',
  // A member made or stopped their own calendar link (ADR 0093). It has no values.
  'platform.calendar_feed.made',
  'platform.calendar_feed.stopped',
  // A role the funder made, or a shipped role whose permissions it changed or
  // put back (issue 90). Values are the key, name and permissions.
  'platform.role.created',
  'platform.role.changed',
  'platform.role.removed',
  // Single sign-on set up in the console (ADR 0010, SSO). Values are names,
  // addresses and which fields changed: never a client secret.
  'platform.sso.provider_added',
  'platform.sso.provider_changed',
  'platform.sso.provider_removed',
  'platform.sso.domain_added',
  'platform.sso.domain_verified',
  'platform.sso.domain_removed',
  // Teams and emergency access to restricted records (ADR 0037). Values are
  // ids and codes only: never a member's name, a reason's text or a
  // record's content.
  'platform.team.created',
  'platform.team.renamed',
  'platform.team.archived',
  'platform.team.restored',
  'platform.team_member.added',
  'platform.team_member.removed',
  'platform.break_glass.opened',
  'platform.break_glass.reviewed',
  'platform.warehouse.exported',
  // Warehouse feeds (#214): set up, changed, archived and a run asked for.
  // Values are the feed's name, kind, destination and schedule: never its
  // key or password.
  'platform.warehouse_feed.created',
  'platform.warehouse_feed.changed',
  'platform.warehouse_feed.archived',
  'platform.warehouse_feed.run_requested',
  // Figures that come back from the funder's warehouse (ADR 0130): a source
  // set up, changed, archived, a read asked for, and one that changed what
  // records show. Values are its name, table and schedule, and counts.
  'platform.warehouse_source.created',
  'platform.warehouse_source.changed',
  'platform.warehouse_source.archived',
  'platform.warehouse_source.read_requested',
  'platform.warehouse_source.figures_changed',
  // Personal data in the funder's own warehouse, chosen and unchosen (#368).
  'platform.warehouse_personal_data.turned_on',
  'platform.warehouse_personal_data.turned_off',
  // A list downloaded as CSV from the console (issue 174). Values are the
  // list's key, the number of rows and the filters chosen: never search text.
  'platform.list.downloaded',
  // The question bank (issue 196): a question saved, its wording or topic
  // changed, retired and restored. Values are its wording, type and topic.
  'platform.question.saved',
  'platform.question.changed',
  'platform.question.retired',
  'platform.question.restored',
  // A funder's currencies changed, and an exchange rate recorded (#144).
  // Values are currency codes, a rate and its date.
  'platform.currencies.updated',
  'platform.exchange_rate.recorded',
  // A funder's days off changed. Values are the whole list of dates, before and after.
  'platform.days_off.updated',
  // Bringing data in (ADR 0067): a system named, renamed or removed, and a
  // matching of a file's columns saved or removed. Values are names and kinds.
  'platform.import_source.added',
  'platform.import_source.renamed',
  'platform.import_source.removed',
  'platform.import_matching.saved',
  'platform.import_matching.removed',
  // A task changed: where it stands, who does it, when it is due (issue 179).
  // Values are ids, statuses and dates, never a title or its detail.
  'platform.task.added',
  'platform.task.changed',
  // A file stored clean, a file refused as infected or unchecked, and a staff
  // download (ADR 0047). Their values are ids, type, size and verdict, never
  // the file's name.
  'platform.file.uploaded',
  'platform.file.refused',
  'platform.file.downloaded',
  // A file withheld at a rescan, restored by the withheld recheck, or deleted
  // by staff while withheld, and one event per tenant for each sweep and
  // recheck run, with counts (ADR 0030). Ids, verdicts and counts only.
  'platform.file.withheld',
  'platform.file.restored',
  'platform.file.deleted',
  'platform.file_sweep.completed',
  'platform.file_recheck.completed',
  // Signature requests and generated documents (ADR 0040). Values are ids,
  // statuses, codes and SHA-256 hashes only: never a signer's name, email or
  // IP address, a file name or a callback reference. Downloading evidence is
  // a sensitive read; a signed file's download is platform.file.downloaded.
  'platform.signature.requested',
  'platform.signature.sent',
  'platform.signature.viewed',
  'platform.signature.signed',
  'platform.signature.declined',
  'platform.signature.expired',
  'platform.signature.cancelled',
  'platform.signature.failed',
  'platform.signature.callback_received',
  'platform.signature_evidence.downloaded',
  'platform.document.generated',
  'platform.document_template.published',
  // Retention, subject access, erasure and the audit log itself (E3, ADR
  // 0027). Values are ids, codes, days and counts by table, never a personal
  // value; an event about a person carries them as its subject party id.
  'platform.retention_policy.changed',
  'platform.retention.applied',
  'platform.subject_access.requested',
  'platform.subject_access.completed',
  'platform.subject_access.failed',
  'platform.erasure.requested',
  'platform.erasure.completed',
  'platform.erasure.failed',
  // The tools' part of erasing people again after a restore, one event per
  // tenant for each run (ADR 0027). Its entity is the restore's request id.
  'platform.erasure.reapplied',
  'platform.subject_key.destroyed',
  'platform.audit_event.purged',
  'platform.audit_log.exported',
  // An operator rewinding a consumer's event cursor to replay events (ADR 0034).
  // Values are the consumer code and the sequence range, never an event payload.
  'platform.event_cursor.rewound',
  // A tenant's copy of an auth event (ADR 0010), whose entity id is the auth event's id.
  // Accepting an invitation is one of them: `platform.auth.invitation_accepted`.
  ...authEventCodes.map((code) => `platform.auth.${code}` as const),
]);

export type PlatformAuditAction = (typeof platformAuditActions)[number];
