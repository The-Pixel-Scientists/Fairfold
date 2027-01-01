// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What people can agree to be contacted about (migration 0362). The settings
// page sends the purposes whole. A saved key stays, because consent rows,
// suppressions, mailings and unsubscribe links name it: a funder archives a
// purpose it no longer uses. A change writes a `platform.tenant`
// configuration version and `platform.tenant.updated` with the purposes that
// changed: purposes are configuration, never personal data.

import {
  consentPurposesChangeProblem,
  messages,
  readConsentPurposes,
  type ConsentPurposeDefinition,
} from '@pixel-scientists/domain/platform';
import type {
  ConfigDiff,
  getConsentPurposes,
  updateConsentPurposes,
} from '@pixel-scientists/domain/platform/settings';

import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import { settingsTables } from './tables.ts';

/** The most changed entries one audit event lists (the audit writer keeps 20). */
const MAX_AUDIT_ENTRIES = 20;

/** The tenant's purposes as stored, or the default where it has saved none. */
async function readStored(tx: TenantTransaction, tenant: string, lock = false) {
  const query = settingsTables(tx)
    .selectFrom('app.tenant')
    .select(['consent_purposes', 'updated_at'])
    .where('id', '=', tenant);
  const row = await (lock ? query.forUpdate() : query).executeTakeFirstOrThrow();
  return {
    purposes: readConsentPurposes(row.consent_purposes),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** A purpose in one line: `purpose key: Label (archived)`. */
const line = (purpose: ConsentPurposeDefinition): string =>
  `purpose ${purpose.key}: ${purpose.label}${purpose.archived ? ' (archived)' : ''}`.slice(0, 200);

const fingerprint = (purpose: ConsentPurposeDefinition) => JSON.stringify(purpose);

export const getConsentPurposesHandler: Handler<typeof getConsentPurposes> = async ({
  tx,
  context,
}) => readStored(tx, context.session.tenant);

export const updateConsentPurposesHandler: Handler<typeof updateConsentPurposes> = async ({
  tx,
  context,
  input,
}) => {
  const tenant = context.session.tenant;
  const stored = await readStored(tx, tenant, true);
  const was = stored.purposes;
  const now = input.body.purposes;
  const problem = consentPurposesChangeProblem(was, now);
  if (problem !== null) {
    throw new ApiError(400, messages.fixFields, {
      errors: [{ field: 'body.purposes', message: problem }],
      reason: 'purpose_removed',
    });
  }
  const changed = (
    from: readonly ConsentPurposeDefinition[],
    to: readonly ConsentPurposeDefinition[],
  ) => {
    const other = new Map(to.map((purpose) => [purpose.key, fingerprint(purpose)]));
    return from.filter((purpose) => other.get(purpose.key) !== fingerprint(purpose)).map(line);
  };
  const removed = changed(was, now);
  const added = changed(now, was);
  const order = (purposes: readonly ConsentPurposeDefinition[]) =>
    purposes.map(({ key }) => key).join(',');
  if (removed.length === 0 && added.length === 0 && order(was) === order(now)) {
    return stored;
  }

  const diff: ConfigDiff<'platform.tenant'> = [
    { field: 'consentPurposes', from: was.map(line), to: now.map(line) },
  ];
  const { updated_at: at } = await settingsTables(tx)
    .updateTable('app.tenant')
    .set({ consent_purposes: JSON.stringify({ purposes: now }) })
    .where('id', '=', tenant)
    .returning('updated_at')
    .executeTakeFirstOrThrow();
  await context.config.record('platform.tenant', tenant, diff);
  await context.audit.record({
    action: 'platform.tenant.updated',
    entityId: tenant,
    changes: {
      'app.tenant.consent_purposes': {
        before: removed.slice(0, MAX_AUDIT_ENTRIES),
        after: added.slice(0, MAX_AUDIT_ENTRIES),
      },
    },
  });
  return { purposes: now, updatedAt: at.toISOString() };
};
